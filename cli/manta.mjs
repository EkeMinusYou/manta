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
  manta orchestration item-add --title <text> [--description <text> | --description-file <file>] [--done-means <text>] [--status planned|working] [--link <ref>] [--for <bot-name>]
  manta orchestration item-list [--all] [--status <status>]
  manta orchestration item-show --item <number>
  manta orchestration item-set --item <number> [--title <text>] [--description <text> | --description-file <file>] [--done-means <text>] [--status <status>] [--note <text>] [--ask <text>] [--comment <text> | --comment-file <file>] [--expected-version <n>]
  manta orchestration item-comment --item <number> --text <text> | --text-file <file>
  manta orchestration item-done --item <number> [--note <text>] [--force --reason <text>]
  manta orchestration item-cancel --item <number> --reason <text> [--force]
  manta orchestration item-link --item <number> <ref> [<ref> ...]
  manta orchestration item-reassign --item <number> --to <bot-name>|owner [--note <text>]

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

const ITEM_STATUS_TEXT = {
  planned: 'planned',
  working: 'in progress',
  waiting: 'waiting',
  needs_you: 'needs you',
  done: 'done',
  canceled: 'canceled'
}

function itemAssigneeText(item) {
  if (!item.assignee) return `bot ${item.ownerBotName}`
  if (item.assignee.kind === 'owner') return 'the owner'
  return `bot ${item.assignee.name ?? item.assignee.botId}`
}

function printItemLine(item) {
  const bits = [`#${item.number}`, ITEM_STATUS_TEXT[item.status] ?? item.status]
  if (item.group === 'snoozed') bits.push('(snoozed)')
  if (item.group === 'stale') bits.push('(stale)')
  bits.push(`"${head(item.title, 60)}"`)
  bits.push(`assignee: ${itemAssigneeText(item)}`)
  if (item.status === 'waiting' && item.wait) bits.push(`waiting on: ${head(item.wait.text, 60)}`)
  if (item.status === 'needs_you' && item.question) {
    bits.push(`question: ${head(item.question.text, 60)}`)
  }
  process.stdout.write(bits.join('  ') + '\n')
}

function printItemReceipt(verb, item, nextCommand) {
  process.stdout.write(`${verb} item #${item.number} "${head(item.title, 60)}" — now ${ITEM_STATUS_TEXT[item.status] ?? item.status}, assignee: ${itemAssigneeText(item)}.\n`)
  if (nextCommand) process.stdout.write(`next: ./manta orchestration ${nextCommand}\n`)
}

function printItemList(result) {
  const items = result.items ?? []
  if (items.length === 0) {
    process.stdout.write('No items match. Add one with item-add, or pass --all to include closed items.\n')
    return
  }
  for (const item of items) printItemLine(item)
}

function printItemShow(result) {
  const { item, events } = result
  process.stdout.write(`Item #${item.number} "${item.title}" — ${ITEM_STATUS_TEXT[item.status] ?? item.status}\n`)
  process.stdout.write(`Owner bot: ${item.ownerBotName} · assignee: ${itemAssigneeText(item)} · version ${item.version}\n`)
  if (item.description) process.stdout.write(`\n${item.description}\n`)
  if (item.doneMeans) process.stdout.write(`\nDone means: ${item.doneMeans}\n`)
  if (item.status === 'waiting' && item.wait) {
    process.stdout.write(`Waiting on: ${item.wait.text}\n`)
  }
  if (item.status === 'needs_you' && item.question) {
    process.stdout.write(`Question for the owner: ${item.question.text}\n`)
    process.stdout.write('The owner answers with a comment in the app; their answer wakes this bot and moves the item to in progress.\n')
  }
  if (item.snoozedUntil) {
    process.stdout.write(`Snoozed until ${new Date(item.snoozedUntil).toLocaleString()}.\n`)
  }
  if (item.closeNote) process.stdout.write(`Close note: ${item.closeNote}\n`)
  for (const link of item.links ?? []) {
    const state = link.kind === 'dispatch' ? ` (${link.state}${link.title ? `: ${head(link.title, 50)}` : ''})` : ''
    process.stdout.write(`Link: ${link.kind} ${link.ref}${state}\n`)
  }
  if (events && events.length > 0) {
    process.stdout.write('\nHistory:\n')
    for (const event of events) {
      const actor =
        event.actor.kind === 'owner'
          ? 'owner'
          : event.actor.kind === 'bot'
            ? `bot ${event.actor.botId}`
            : 'manta'
      const when = new Date(event.at).toLocaleString()
      const text = event.data?.text ?? event.data?.note ?? event.data?.ask ?? ''
      const to = event.data?.to ? ` → ${ITEM_STATUS_TEXT[event.data.to] ?? event.data.to}` : ''
      process.stdout.write(`  [${when}] ${actor} ${event.kind}${to}${text ? `: ${head(text, 100)}` : ''}\n`)
    }
  }
  if (item.status !== 'done' && item.status !== 'canceled') {
    process.stdout.write(`\nnext: ./manta orchestration item-set --item ${item.number} --status working | item-done --item ${item.number}\n`)
  }
}

function itemNumber(flags) {
  const raw = requiredFlag(flags, 'item', USAGE)
  const number = Number(raw)
  if (!Number.isInteger(number) || number < 1) fail(`--item must be an item number (got "${raw}").`)
  return number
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
    case 'item-add': {
      const link = flagText(flags, 'link')
      const result = await rpc('items.add', {
        botId,
        title: requiredFlag(flags, 'title', USAGE),
        description:
          flags.has('description') || flags.has('description-file')
            ? readTextArg(flags, 'description', 'description-file', USAGE)
            : undefined,
        doneMeans: flagText(flags, 'done-means'),
        status: flagText(flags, 'status'),
        links: link ? [link] : [],
        forBotName: flagText(flags, 'for')
      })
      print(result, ({ item }) =>
        printItemReceipt('Added', item, `item-show --item ${item.number}`)
      )
      break
    }
    case 'item-list': {
      const result = await rpc('items.list', {
        botId,
        all: flags.has('all'),
        status: flagText(flags, 'status')
      })
      print(result, printItemList)
      break
    }
    case 'item-show': {
      const result = await rpc('items.show', { botId, number: itemNumber(flags) })
      print(result, printItemShow)
      break
    }
    case 'item-set': {
      const patch = {}
      if (flags.has('title')) patch.title = requiredFlag(flags, 'title', USAGE)
      if (flags.has('description') || flags.has('description-file')) {
        patch.description = readTextArg(flags, 'description', 'description-file', USAGE)
      }
      if (flags.has('done-means')) patch.doneMeans = flagText(flags, 'done-means')
      if (flags.has('status')) patch.status = flagText(flags, 'status')
      if (flags.has('note')) patch.note = flagText(flags, 'note')
      if (flags.has('ask')) patch.ask = flagText(flags, 'ask')
      if (flags.has('comment') || flags.has('comment-file')) {
        patch.comment = readTextArg(flags, 'comment', 'comment-file', USAGE)
      }
      if (flags.has('expected-version')) {
        patch.expectedVersion = Number(requiredFlag(flags, 'expected-version', USAGE))
      }
      const result = await rpc('items.set', { botId, number: itemNumber(flags), patch })
      print(result, ({ item }) =>
        printItemReceipt('Updated', item, `item-show --item ${item.number}`)
      )
      break
    }
    case 'item-comment': {
      const text = readTextArg(flags, 'text', 'text-file', USAGE)
      const result = await rpc('items.comment', { botId, number: itemNumber(flags), text })
      print(result, ({ item }) =>
        printItemReceipt('Commented on', item, `item-show --item ${item.number}`)
      )
      break
    }
    case 'item-done': {
      const result = await rpc('items.done', {
        botId,
        number: itemNumber(flags),
        note: flagText(flags, 'note'),
        force: flags.has('force'),
        reason: flagText(flags, 'reason')
      })
      print(result, ({ item }) => printItemReceipt('Closed', item, 'item-list --all'))
      break
    }
    case 'item-cancel': {
      const result = await rpc('items.cancel', {
        botId,
        number: itemNumber(flags),
        reason: requiredFlag(flags, 'reason', USAGE),
        force: flags.has('force')
      })
      print(result, ({ item }) => printItemReceipt('Canceled', item, 'item-list --all'))
      break
    }
    case 'item-link': {
      const refs = positionals.slice(2)
      const flagRef = flagText(flags, 'ref')
      if (flagRef) refs.push(flagRef)
      if (refs.length === 0) fail(`item-link needs at least one <ref>.\n${USAGE}`)
      const result = await rpc('items.link', { botId, number: itemNumber(flags), refs })
      print(result, ({ item }) =>
        printItemReceipt('Linked', item, `item-show --item ${item.number}`)
      )
      break
    }
    case 'item-reassign': {
      const result = await rpc('items.reassign', {
        botId,
        number: itemNumber(flags),
        to: requiredFlag(flags, 'to', USAGE),
        note: flagText(flags, 'note')
      })
      print(result, ({ item }) =>
        printItemReceipt('Reassigned', item, `item-show --item ${item.number}`)
      )
      break
    }
    default:
      process.stdout.write(USAGE)
      process.exit(1)
  }
}

main().catch((err) => fail(err instanceof Error ? err.message : String(err)))
