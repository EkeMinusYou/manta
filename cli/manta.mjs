#!/usr/bin/env node
/**
 * manta — the bot-facing command line for the Manta app.
 *
 * Orca's shape: its `orca` CLI is a thin client that resolves the
 * calling context (there: the worktree; here: the bot), RPCs the
 * running app over its local socket, and prints a receipt with a
 * `next` hint. This file is the same kind of thin client, standard
 * library only, no build step: it connects to the app's Unix socket
 * inside MANTA_HOME, sends one newline-delimited JSON request, and
 * prints the result. All worker machinery lives in the app
 * (src/main/workers.ts, behind src/main/orchestration-server.ts);
 * this client holds no state of its own.
 *
 * A bot normally runs this through the generated `./manta` launcher in
 * its home, which pins MANTA_HOME and the bot's own id — a bot can
 * only ever act as itself. For hand use, --bot <name-or-id>, the
 * MANTA_BOT_ID / MANTA_BOT environment variables, or simply running
 * it from inside a bot's home folder all resolve the bot the same way.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { connect } from 'node:net'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

const MANTA_HOME = process.env.MANTA_HOME ?? join(homedir(), '.manta')
const SOCKET_PATH = join(MANTA_HOME, 'manta.sock')
const RPC_TIMEOUT_MS = 120_000

const USAGE = `Usage:
  manta orchestration worker-start --worker <definition> [--project <name-or-path>] --spec <text> | --spec-file <file> [--one-shot] [--model <id>]
  manta orchestration send --to worker:<id> --body <text> | --body-file <file> [--interrupt]
  manta orchestration worker-list
  manta orchestration worker-read --worker <id> [--task <task-id>]
  manta orchestration worker-stop --worker <id>
  manta orchestration worker-discard --worker <id>

Global flags: --bot <name-or-id>, --json
`

function fail(message) {
  process.stderr.write(`manta: ${message}\n`)
  process.exit(1)
}

/** Split argv into positionals and a flag map (--flag value / --flag). */
function parseArgs(argv) {
  const positionals = []
  const flags = new Map()
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg.startsWith('--')) {
      const name = arg.slice(2)
      const next = argv[i + 1]
      if (next !== undefined && !next.startsWith('--')) {
        flags.set(name, next)
        i += 1
      } else {
        flags.set(name, true)
      }
    } else {
      positionals.push(arg)
    }
  }
  return { positionals, flags }
}

function flagText(flags, name) {
  const value = flags.get(name)
  return typeof value === 'string' ? value : undefined
}

function requiredFlag(flags, name, usage) {
  const value = flagText(flags, name)
  if (!value) fail(`--${name} is required.\n${usage}`)
  return value
}

function readTextArg(flags, textName, fileName, usage) {
  const inline = flagText(flags, textName)
  const file = flagText(flags, fileName)
  if (inline && file) fail(`Use only one of --${textName} and --${fileName}.\n${usage}`)
  if (file) {
    try {
      return readFileSync(file, 'utf8')
    } catch (err) {
      fail(`Cannot read --${fileName} file: ${err.message}`)
    }
  }
  if (inline) return inline
  fail(`--${textName} or --${fileName} is required.\n${usage}`)
}

/** Every bot's {id, name} from its bot.json under MANTA_HOME/bots. */
function scanBots() {
  const botsDir = join(MANTA_HOME, 'bots')
  const bots = []
  if (!existsSync(botsDir)) return bots
  for (const entry of readdirSync(botsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const file = join(botsDir, entry.name, 'bot.json')
    if (!existsSync(file)) continue
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8'))
      if (typeof parsed.id === 'string' && typeof parsed.name === 'string') {
        bots.push({ id: parsed.id, name: parsed.name, dir: join(botsDir, entry.name) })
      }
    } catch {
      // An unreadable bot.json is not this CLI's to repair; skip it.
    }
  }
  return bots
}

/**
 * Resolve which bot this call acts as: --bot (name or id), then the
 * launcher's pinned MANTA_BOT_ID, then MANTA_BOT (a name), then the
 * bot home the working directory sits inside.
 */
function resolveBotId(flags) {
  const bots = scanBots()
  const byId = (id) => bots.find((bot) => bot.id === id)
  const byName = (name) => bots.find((bot) => bot.name === name)

  const wanted = flagText(flags, 'bot')
  if (wanted) {
    const bot = byId(wanted) ?? byName(wanted)
    if (!bot) fail(`Unknown bot: ${wanted}`)
    return bot.id
  }
  const envId = process.env.MANTA_BOT_ID
  if (envId) {
    if (!byId(envId)) fail(`MANTA_BOT_ID names no bot in ${MANTA_HOME}: ${envId}`)
    return envId
  }
  const envName = process.env.MANTA_BOT
  if (envName) {
    const bot = byName(envName)
    if (!bot) fail(`MANTA_BOT names no bot in ${MANTA_HOME}: ${envName}`)
    return bot.id
  }
  let dir = resolve(process.cwd())
  const botsRoot = join(MANTA_HOME, 'bots')
  while (true) {
    const bot = bots.find((candidate) => candidate.dir === dir)
    if (bot) return bot.id
    if (dir === botsRoot || dir === MANTA_HOME || dir === join(dir, '..')) break
    dir = join(dir, '..')
  }
  fail(
    'Cannot tell which bot this is for. Run it through the ./manta launcher in a bot home, pass --bot <name>, or cd into a bot home.'
  )
}

/** One request to the app; resolves with the result, exits on any failure. */
function rpc(method, params) {
  return new Promise((resolvePromise, rejectPromise) => {
    const socket = connect(SOCKET_PATH)
    let buffer = ''
    const timer = setTimeout(() => {
      socket.destroy()
      rejectPromise(new Error(`Timed out waiting for the Manta app (${method}).`))
    }, RPC_TIMEOUT_MS)
    socket.setEncoding('utf8')
    socket.once('error', (err) => {
      clearTimeout(timer)
      if (err.code === 'ENOENT' || err.code === 'ECONNREFUSED') {
        rejectPromise(
          new Error(`Cannot reach the Manta app at ${SOCKET_PATH}. Is Manta running?`)
        )
      } else {
        rejectPromise(err)
      }
    })
    socket.on('connect', () => {
      socket.write(JSON.stringify({ id: 1, method, params }) + '\n')
    })
    socket.on('data', (chunk) => {
      buffer += chunk
      const newline = buffer.indexOf('\n')
      if (newline < 0) return
      const line = buffer.slice(0, newline)
      clearTimeout(timer)
      socket.end()
      let response
      try {
        response = JSON.parse(line)
      } catch {
        rejectPromise(new Error(`Unreadable reply from the Manta app: ${line}`))
        return
      }
      if (response.ok) resolvePromise(response.result)
      else rejectPromise(new Error(response.error ?? 'The Manta app reported an error.'))
    })
  })
}

function head(text, limit = 72) {
  const oneLine = String(text ?? '').replace(/\s+/g, ' ').trim()
  return oneLine.length > limit ? oneLine.slice(0, limit - 1) + '…' : oneLine
}

function printStartReceipt(result) {
  const { worker, task } = result
  process.stdout.write(
    `Started worker ${worker.id} (definition "${worker.workerName}", agent ${worker.agent}, account ${worker.account}).\n`
  )
  process.stdout.write(
    `Task ${task.id} is ${task.status} in ${task.workdir}${task.branch ? ` (branch ${task.branch})` : ''}.\n`
  )
  process.stdout.write(
    `Manta will report back here when the task settles; nothing is merged automatically.\n`
  )
  process.stdout.write(
    `next: ./manta orchestration worker-read --worker ${worker.id}\n`
  )
}

function printSendReceipt(workerId, task) {
  process.stdout.write(
    `Sent to worker ${workerId}: task ${task.id} is ${task.status} in ${task.workdir}.\n`
  )
  process.stdout.write(
    `next: ./manta orchestration worker-read --worker ${workerId}\n`
  )
}

function printList(result) {
  const workers = result.workers ?? []
  if (workers.length === 0) {
    process.stdout.write('No workers yet. Start one with worker-start.\n')
    return
  }
  for (const worker of workers) {
    const last = worker.lastTask
    const lastText = last
      ? `last task ${last.id} ${last.status}: ${head(last.result ?? last.errorMessage ?? last.task)}`
      : 'no tasks yet'
    process.stdout.write(
      `${worker.id}  ${worker.status}  "${worker.workerName}" (${worker.agent}/${worker.account})  tasks: ${worker.taskCount}  ${lastText}\n`
    )
  }
}

function taskResultText(task) {
  if (typeof task.result === 'string') return task.result
  if (task.resultFile && existsSync(task.resultFile)) {
    try {
      return readFileSync(task.resultFile, 'utf8').trim()
    } catch {
      return `(result is in ${task.resultFile})`
    }
  }
  return null
}

function printRead(result, wantedTaskId) {
  const { worker, tasks } = result
  process.stdout.write(
    `Worker ${worker.id} — definition "${worker.workerName}", agent ${worker.agent}, account ${worker.account}, status ${worker.status}.\n`
  )
  process.stdout.write(
    `Works in ${worker.workdir}${worker.branch ? ` (branch ${worker.branch})` : ''}. Tasks so far: ${tasks.length}.\n`
  )
  const shown = wantedTaskId ? tasks.filter((task) => task.id === wantedTaskId) : tasks.slice(-1)
  if (wantedTaskId && shown.length === 0) {
    fail(`Worker ${worker.id} has no task ${wantedTaskId}.`)
  }
  for (const task of shown) {
    process.stdout.write(`\n--- task ${task.id} (${task.status}) ---\n`)
    process.stdout.write(`Brief: ${task.task}\n`)
    if (task.status === 'failed') {
      process.stdout.write(`Error: ${task.errorMessage ?? 'unknown error'}\n`)
    } else if (task.status === 'running') {
      process.stdout.write('(still running)\n')
    } else {
      const text = taskResultText(task)
      process.stdout.write(text ? `Result:\n${text}\n` : 'Result: (none recorded)\n')
    }
  }
  if (worker.status !== 'discarded') {
    process.stdout.write(
      `\nnext: ./manta orchestration send --to worker:${worker.id} --body "<follow-up brief>"\n`
    )
  }
}

async function main() {
  const { positionals, flags } = parseArgs(process.argv.slice(2))
  const asJson = flags.has('json')
  const [area, command] = positionals
  if (area !== 'orchestration' || !command) {
    process.stdout.write(USAGE)
    process.exit(area === undefined ? 0 : 1)
  }
  const botId = resolveBotId(flags)
  const print = (result, human) => {
    if (asJson) process.stdout.write(JSON.stringify(result, null, 2) + '\n')
    else human(result)
  }
  switch (command) {
    case 'worker-start': {
      const spec = readTextArg(flags, 'spec', 'spec-file', USAGE)
      const result = await rpc('worker.start', {
        botId,
        workerName: requiredFlag(flags, 'worker', USAGE),
        project: flagText(flags, 'project'),
        spec,
        oneShot: flags.has('one-shot'),
        model: flagText(flags, 'model')
      })
      print(result, printStartReceipt)
      break
    }
    case 'send': {
      const to = requiredFlag(flags, 'to', USAGE)
      const match = /^worker:(.+)$/.exec(to)
      if (!match) fail(`--to must name a worker: worker:<id> (got "${to}").`)
      const body = readTextArg(flags, 'body', 'body-file', USAGE)
      const workerId = match[1]
      const result = await rpc('worker.send', {
        botId,
        workerId,
        body,
        interrupt: flags.has('interrupt')
      })
      print(result, (task) => printSendReceipt(workerId, task))
      break
    }
    case 'worker-list': {
      const result = await rpc('worker.list', { botId })
      print(result, printList)
      break
    }
    case 'worker-read': {
      const result = await rpc('worker.read', {
        botId,
        workerId: requiredFlag(flags, 'worker', USAGE)
      })
      print(result, (read) => printRead(read, flagText(flags, 'task')))
      break
    }
    case 'worker-stop': {
      const workerId = requiredFlag(flags, 'worker', USAGE)
      const result = await rpc('worker.stop', { botId, workerId })
      print(result, (worker) =>
        process.stdout.write(`Stopped worker ${worker.id}; it is now ${worker.status}.\n`)
      )
      break
    }
    case 'worker-discard': {
      const workerId = requiredFlag(flags, 'worker', USAGE)
      const result = await rpc('worker.discard', { botId, workerId })
      print(result, (worker) =>
        process.stdout.write(
          `Discarded worker ${worker.id}: its worktree and branch were removed; nothing was merged.\n`
        )
      )
      break
    }
    default:
      process.stdout.write(USAGE)
      process.exit(1)
  }
}

main().catch((err) => fail(err instanceof Error ? err.message : String(err)))
