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
 * A bot normally runs this through the generated `manta` launcher on
 * its PATH, which pins MANTA_HOME and the bot's own id — a bot can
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
  manta skills list
  manta skills get <name> [--reference <name> | --references | --full]
  manta orchestration worker-start [--worker <definition>] (--spec <text> | --spec-file <file>) [--one-shot] [--model <id>] [--keep-open] [--retry-of <task-id>] [--gate <question>] [--item <number>]
    Runs in the bot's bound project. Omit --worker to use the bot's selected worker or inherit its agent, account, model and permissions if unset. --worker selects a definition by name. --item links the started dispatch to that item.
  manta orchestration send --to worker:<id> --body <text> | --body-file <file> [--interrupt] [--item <number>] [--continue-of <task-id>]
    --item links the follow-up dispatch to that item. --continue-of <task-id> explicitly designates this send as the successor of that resumable failed task (the earlier failure then leaves the dock as this task's history).
  manta orchestration worker-list
  manta orchestration worker-read --worker <id> [--task <task-id>]
  manta orchestration worker-stop --worker <id>
  manta orchestration worker-discard --worker <id>
  manta orchestration worker-release --worker <id>
  manta orchestration worker-keep-open --worker <id>
  manta orchestration diff-handoff --from <source-worker-id> --to <target-worker-id> --sha <full-SHA>
    Hands one verified host commit from a worker of this bot to another worker in the same bound project. Home (verified) or the owner only.
  manta orchestration gate-create --worker <id> --question <text> [--options <a,b,c>]
  manta orchestration gate-resolve --gate <id> --resolution <text>
  manta orchestration gate-list
  manta orchestration worker-prompt-answer --request <id> --decision allow|deny|allow_always
  manta orchestration item-add --title <text> [--description <text> | --description-file <file>] [--done-means <text>] [--status planned|working] [--link <ref>] [--for <bot-name>]
  manta orchestration item-list [--all] [--status <status>]
  manta orchestration item-show --item <number>
  manta orchestration item-set --item <number> [--title <text>] [--description <text> | --description-file <file>] [--done-means <text>] [--status <status>] [--note <text>] [--ask <text>] [--comment <text> | --comment-file <file>] [--expected-version <n>]
  manta orchestration item-comment --item <number> --text <text> | --text-file <file>
  manta orchestration item-done --item <number> [--note <text>] [--force --reason <text>]
  manta orchestration item-cancel --item <number> --reason <text> [--force]
  manta orchestration item-link --item <number> <ref> [<ref> ...]
  manta orchestration item-reassign --item <number> --to <bot-name>|owner [--note <text>]
  manta orchestration automation-list
  manta orchestration automation-add --name <text> --prompt <text> | --prompt-file <file> <trigger> [--timezone <IANA zone>] [--disabled] [--origin import]
  manta orchestration automation-edit --id <id> [--name <text>] [--prompt <text> | --prompt-file <file>] [<trigger>] [--timezone <IANA zone> | --no-timezone] [--enable | --disable]
  manta orchestration automation-delete --id <id>
  manta orchestration automation-run --id <id>
      <trigger> is exactly one of: --every <minutes> | --daily <HH:MM> | --weekdays <HH:MM> |
      --weekly <0-6> --time <HH:MM> | --once-at <ISO datetime> | --in <minutes> | --expr <expression>
  manta bot look-around
  manta bot suggest --title <text> --why <text> --ask <text> [--link <url>] (look-around runs only)
  manta bot propose --name <bot-name> [--purpose <text>] [--agent claude-code|codex|antigravity|opencode-go] [--account <account-name>] [--permission <mode>]
  manta bot import-sources
  manta bot import-read --path <path>
  manta bot import-plan --file <plan.json>
  manta bot import-done --file <done.json>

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
        bots.push({
          id: parsed.id,
          name: parsed.name,
          agent: typeof parsed.agent === 'string' ? parsed.agent : undefined,
          dir: join(botsDir, entry.name)
        })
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
  const id = requestedBotId(flags)
  const sessionBot = process.env.MANTA_SESSION_BOT_ID
  if (sessionBot && sessionBot !== id) fail('This command targets a different bot from the running session.')
  return id
}

function requestedBotId(flags) {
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
    'Cannot tell which bot this is for. Use the manta launcher on the bot’s PATH, pass --bot <name>, or cd into a bot home.'
  )
}

/** The agent of an already resolved bot, read from its bot.json. */
function botAgentById(id) {
  return scanBots().find((bot) => bot.id === id)?.agent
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

function printWorkerWait(origin) {
  if (origin === 'ui') {
    process.stdout.write('This worker reports on its card. No automatic Home wake. Do not poll.\n')
  } else if (process.env.MANTA_WORKER_ID) {
    process.stdout.write('Completion goes to the bot in Home. Report outstanding work and end your turn. Do not poll.\n')
  } else {
    process.stdout.write(
      'Manta reports completion in Home. If only waiting for workers or a decision, end your turn. Do not poll.\n'
    )
  }
}

function printStartReceipt(result) {
  const { worker, task, gate, itemNumber } = result
  process.stdout.write(
    `Started worker ${worker.id} (definition "${worker.workerName}", agent ${worker.agent}, account ${worker.account}).\n`
  )
  if (gate) {
    // A gated start (batch K): no task exists until the gate resolves.
    process.stdout.write(
      `Decision gate ${gate.id} is parked: "${gate.question}". The first task starts when the gate is resolved.\n`
    )
    process.stdout.write(
      `Only if authorized to decide: manta orchestration gate-resolve --gate ${gate.id} --resolution <answer>\n`
    )
    printWorkerWait(worker.origin)
    return
  }
  process.stdout.write(
    `Task ${task.id} is ${task.status} in ${task.workdir}${task.branch ? ` (branch ${task.branch})` : ''}.\n`
  )
  if (itemNumber !== undefined) {
    process.stdout.write(`Linked to item #${itemNumber}.\n`)
  }
  if (task.retryOf) {
    // --retry-of (#116): say how it differs from send, because the
    // two are easy to conflate — retry-of is a NEW worker in the
    // same workspace with a fresh provider session; send reuses
    // the same worker and tries to resume its stored session.
    process.stdout.write(
      `Retry (--retry-of ${task.retryOf}): new worker ${worker.id} in the source workspace with a FRESH provider session. ` +
        'Unlike send, this does not keep the original worker id or resume its stored session.\n'
    )
  }
  process.stdout.write('Nothing is merged automatically.\n')
  printWorkerWait(worker.origin)
}

/** The planned provider context of a just-sent task (#116): intent only, never proof of acceptance. */
function plannedContextText(task) {
  if (task.localIntegration || task.diffHandoff) {
    return 'Host operation: no agent runs and no provider session is opened.'
  }
  if (task.resumeSessionId) {
    return (
      'Provider context: resuming the stored session is PLANNED. This receipt does not prove the provider accepted it — ' +
      'the actual outcome (resumed / fresh in a different session) is recorded on the task; check with worker-read if it matters.'
    )
  }
  return 'Provider context: fresh — no stored session to resume; this task starts a new conversation in the same workspace.'
}

/**
 * The actual provider context recorded on a task (#116).
 *
 * `fresh-after-expired` is a legacy record value kept for
 * compatibility with existing records: a changed session id proves
 * only that a DIFFERENT session ran — the record does not say why
 * (expiry is one possibility among several), so the display must
 * not assert a cause. Likewise, a planned resume with no recorded
 * outcome reads differently while running (not yet opened) versus
 * after settling (ended without recording one).
 */
function actualContextText(task) {
  switch (task.sessionContext) {
    case 'resumed':
      return 'Provider context: resumed the stored session (the provider accepted the planned handle).'
    case 'fresh':
      return 'Provider context: fresh — no stored session was resumed; this task ran a new conversation in the same workspace.'
    case 'fresh-after-expired':
      return (
        'Provider context: FRESH in a different session — the planned session was not continued. ' +
        'Same workspace, but a new conversation; the earlier provider context was not carried over. ' +
        '(The record shows a different session ran; it does not say why.)'
      )
    default:
      if (!task.resumeSessionId || task.localIntegration || task.diffHandoff) return null
      return task.status === 'running'
        ? 'Provider context: resume planned; outcome not yet recorded (the run has not opened its session yet).'
        : 'Provider context: resume was planned, but this task settled without recording an outcome — ' +
          'treat the provider context as unconfirmed (no session outcome was recorded before the run ended).'
  }
}

function printSendReceipt(workerId, task) {
  process.stdout.write(
    `Sent to worker ${workerId} (same worker id and workspace): task ${task.id} is ${task.status} in ${task.workdir}.\n`
  )
  if (task.itemNumber !== undefined) {
    process.stdout.write(`Linked to item #${task.itemNumber}.\n`)
  }
  // #148: name the failure lineage either way — a linked send
  // replaces the earlier failure in the dock; an unlinked one
  // leaves it standing, and the receipt must not hide that.
  if (task.retryOf) {
    process.stdout.write(
      `Continues failed task ${task.retryOf}: linked as its successor, so the earlier failure is history under this task (its record stays in history).\n`
    )
  }
  if (task.unlinkedPreviousFailureId) {
    process.stdout.write(
      `Note: previous failed task ${task.unlinkedPreviousFailureId} on this worker was NOT linked as continued ` +
      '(no explicit --continue-of and no certain same-item grounds); it remains in the dock/history. ' +
      `Re-send with --continue-of ${task.unlinkedPreviousFailureId} (or --item for its item) when a brief continues that work.\n`
    )
  }
  process.stdout.write(`${plannedContextText(task)}\n`)
  printWorkerWait(task.origin)
}

/**
 * The reuse judgement for one listed worker (#116), from the
 * host's `reuse` field. The fallback covers a host that predates
 * the field: discarded/cleaned still read correctly from the
 * record fields themselves, and anything else is reported without
 * a session claim.
 */
function reuseSummaryText(worker) {
  const reuse = worker.reuse
  if (!reuse) {
    if (worker.status === 'discarded') return 'not reusable (discarded)'
    if (worker.worktreeCleanedAt) return 'not reusable (worktree auto-cleaned)'
    return worker.status === 'running' ? 'busy' : 'reusable (same worker/workspace)'
  }
  if (!reuse.reusable) return `not reusable (${reuse.state})${reuse.reason ? ` — ${reuse.reason}` : ''}`
  const plan =
    reuse.sessionContext === 'resume-planned'
      ? 'provider-session resume planned (not yet confirmed by the provider)'
      : reuse.sessionContext === 'fresh'
        ? 'fresh provider context in the same workspace'
        : 'same worker/workspace'
  return `reusable — same worker/workspace; ${plan}`
}

function printList(result) {
  const workers = result.workers ?? []
  if (workers.length === 0) {
    process.stdout.write('No reusable workers yet. Start one with worker-start.\n')
    return
  }
  for (const worker of workers) {
    const last = worker.lastTask
    const lastText = last
      ? `last task ${last.id} ${last.status}: ${head(last.result ?? last.errorMessage ?? last.task)}`
      : 'no tasks yet'
    process.stdout.write(
      `${worker.id}  ${worker.status}  "${worker.workerName}" (${worker.agent}/${worker.account})  tasks: ${worker.taskCount}  ${lastText}  reuse: ${reuseSummaryText(worker)}\n`
    )
    if (worker.reuse?.next) {
      process.stdout.write(`  next: ${worker.reuse.next}\n`)
    }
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
  if (worker.reuse) {
    process.stdout.write(`Reuse: ${reuseSummaryText(worker)}\n`)
    if (worker.reuse.next) process.stdout.write(`next: ${worker.reuse.next}\n`)
  }
  const shown = wantedTaskId ? tasks.filter((task) => task.id === wantedTaskId) : tasks.slice(-1)
  if (wantedTaskId && shown.length === 0) {
    fail(`Worker ${worker.id} has no task ${wantedTaskId}.`)
  }
  for (const task of shown) {
    process.stdout.write(`\n--- task ${task.id} (${task.status}) ---\n`)
    const contextText = actualContextText(task)
    if (contextText) process.stdout.write(`${contextText}\n`)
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
  if (worker.status !== 'discarded' && worker.status !== 'running') {
    process.stdout.write(
      `\nOnly if more work is needed: manta orchestration send --to worker:${worker.id} --body "<follow-up brief>"\n`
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
  if (nextCommand) process.stdout.write(`next: manta orchestration ${nextCommand}\n`)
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
    process.stdout.write(`\nnext: manta orchestration item-set --item ${item.number} --status working\nnext: manta orchestration item-done --item ${item.number}\n`)
  }
}

function itemNumber(flags) {
  const raw = requiredFlag(flags, 'item', USAGE)
  const number = Number(raw)
  if (!Number.isInteger(number) || number < 1) fail(`--item must be an item number (got "${raw}").`)
  return number
}

/** The optional --item on worker-start/send: absent stays absent. */
function optionalItemNumber(flags) {
  if (!flags.has('item')) return undefined
  const raw = flagText(flags, 'item')
  const number = Number(raw)
  if (!Number.isInteger(number) || number < 1) fail(`--item must be an item number (got "${raw}").`)
  return number
}

const TRIGGER_FLAGS = ['every', 'daily', 'weekdays', 'weekly', 'once-at', 'in', 'expr']

/**
 * The trigger the flags name, or null when no trigger flag is given
 * (automation-edit leaves the stored trigger alone then). Exactly
 * one trigger flag is required when any is given.
 */
function triggerFromFlags(flags, required) {
  const given = TRIGGER_FLAGS.filter((name) => flags.has(name))
  if (given.length === 0) {
    if (required) {
      fail(`Give a trigger: --every, --daily, --weekdays, --weekly, --once-at, --in or --expr.\n${USAGE}`)
    }
    return null
  }
  if (given.length > 1) {
    fail(`Give exactly one trigger (got ${given.map((name) => `--${name}`).join(', ')}).\n${USAGE}`)
  }
  switch (given[0]) {
    case 'every': {
      const minutes = Number(requiredFlag(flags, 'every', USAGE))
      if (!Number.isInteger(minutes) || minutes < 1) fail('--every must be a whole number of minutes.')
      return { kind: 'interval', everyMinutes: minutes }
    }
    case 'daily':
      return { kind: 'daily', time: requiredFlag(flags, 'daily', USAGE) }
    case 'weekdays':
      return { kind: 'weekdays', time: requiredFlag(flags, 'weekdays', USAGE) }
    case 'weekly': {
      const day = Number(requiredFlag(flags, 'weekly', USAGE))
      if (!Number.isInteger(day) || day < 0 || day > 6) fail('--weekly must be a day of week, 0 (Sunday) to 6.')
      return { kind: 'weekly', dayOfWeek: day, time: requiredFlag(flags, 'time', USAGE) }
    }
    case 'once-at': {
      const at = requiredFlag(flags, 'once-at', USAGE)
      if (Number.isNaN(Date.parse(at))) fail(`--once-at must be a datetime (got "${at}").`)
      return { kind: 'once', at: new Date(at).toISOString() }
    }
    case 'in': {
      const minutes = Number(requiredFlag(flags, 'in', USAGE))
      if (!Number.isInteger(minutes) || minutes < 1) fail('--in must be a whole number of minutes.')
      return { kind: 'once', at: new Date(Date.now() + minutes * 60_000).toISOString() }
    }
    case 'expr':
      return { kind: 'custom', expression: requiredFlag(flags, 'expr', USAGE) }
    default:
      return null
  }
}

function triggerText(trigger) {
  switch (trigger.kind) {
    case 'interval':
      return `every ${trigger.everyMinutes} minutes`
    case 'daily':
      return `daily at ${trigger.time}`
    case 'weekdays':
      return `weekdays at ${trigger.time}`
    case 'weekly':
      return `weekly on day ${trigger.dayOfWeek} at ${trigger.time}`
    case 'once':
      return `once at ${trigger.at}`
    case 'custom':
      return `expression ${trigger.expression}`
    default:
      return String(trigger.kind)
  }
}

function printAutomationLine(schedule) {
  const origin =
    schedule.origin === 'bot'
      ? 'created by you'
      : schedule.origin === 'import'
        ? 'from an import'
        : 'created by your owner'
  process.stdout.write(
    `${schedule.id}  "${schedule.name}"  ${triggerText(schedule.trigger)}${schedule.timezone ? ` (${schedule.timezone})` : ''}  ${schedule.enabled ? 'enabled' : 'paused'}  ${origin}  next: ${schedule.enabled && schedule.nextRunAt ? schedule.nextRunAt : '—'}\n`
  )
}

function printAutomationDelivery(schedule) {
  const delivery = schedule.resultsTo === 'none' ? 'Results stay in the run thread.' : 'Results post to Home.'
  process.stdout.write(`${delivery} Do not poll for completion.\n`)
}

function printAutomationReceipt(verb, schedule) {
  process.stdout.write(
    `${verb} automation ${schedule.id} "${schedule.name}" — ${triggerText(schedule.trigger)}${schedule.timezone ? ` (${schedule.timezone})` : ''}, ${schedule.enabled ? 'enabled' : 'paused'}.\n`
  )
  process.stdout.write(
    `It runs in its own thread in this bot, and shows in the app next to your owner's own automations.\n`
  )
  printAutomationDelivery(schedule)
}

function printProposalReceipt(result) {
  const { proposal } = result
  process.stdout.write(
    `Proposed bot "${proposal.name}" (${proposal.agent}, ${proposal.account ? `account ${proposal.account}` : 'new login'}, permission ${proposal.permissionMode}).\n`
  )
  if (proposal.purpose) process.stdout.write(`Purpose: ${proposal.purpose}\n`)
  process.stdout.write(
    'Nothing has been created. The proposal waits in the app until your owner presses Create.\n'
  )
}

const IMPORT_APP_LABELS = {
  openclaw: 'OpenClaw',
  hermes: 'Hermes',
  openbot: 'OpenBot'
}

function printImportSources(result) {
  const sources = result.sources ?? []
  if (sources.length === 0) {
    process.stdout.write('No OpenClaw, Hermes or OpenBot bots on this computer.\n')
    return
  }
  for (const source of sources) {
    const label = IMPORT_APP_LABELS[source.app] ?? source.app
    process.stdout.write(`${label} (${source.home})\n`)
    if (!source.bots || source.bots.length === 0) {
      process.stdout.write('  No bots found.\n')
      continue
    }
    for (const bot of source.bots) {
      const imported = bot.importedAs ? `  imported as ${bot.importedAs.name}` : ''
      process.stdout.write(`  ${bot.name}  agent: ${bot.agent}  folder: ${bot.path}${imported}\n`)
    }
  }
}

function readJsonFileArg(flags, name) {
  const file = requiredFlag(flags, name, USAGE)
  let text
  try {
    text = readFileSync(file, 'utf8')
  } catch (err) {
    fail(`Cannot read --${name} file: ${err.message}`)
  }
  try {
    return JSON.parse(text)
  } catch (err) {
    fail(`--${name} file is not valid JSON: ${err.message}`)
  }
}

async function main() {
  const { positionals, flags } = parseArgs(process.argv.slice(2))
  const asJson = flags.has('json')
  const [area, command] = positionals
  if (area === 'skills') {
    const { skillGuide } = await import('./skills.mjs')
    return skillGuide(positionals, flags)
  }
  const orchestrationCommands = new Set([
    'worker-start',
    'send',
    'worker-list',
    'worker-read',
    'worker-stop',
    'worker-discard',
    'worker-release',
    'worker-keep-open',
    'diff-handoff',
    'gate-create',
    'gate-resolve',
    'gate-list',
    'worker-prompt-answer',
    'item-add',
    'item-list',
    'item-show',
    'item-set',
    'item-comment',
    'item-done',
    'item-cancel',
    'item-link',
    'item-reassign',
    'automation-list',
    'automation-add',
    'automation-edit',
    'automation-delete',
    'automation-run'
  ])
  const botCommands = new Set([
    'look-around',
    'suggest',
    'propose',
    'import-sources',
    'import-read',
    'import-plan',
    'import-done'
  ])
  if (
    !command ||
    (area === 'orchestration' && !orchestrationCommands.has(command)) ||
    (area === 'bot' && !botCommands.has(command)) ||
    (area !== 'orchestration' && area !== 'bot')
  ) {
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
      if ([...flags.keys()].some((key) => key === 'project' || key.startsWith('project='))) {
        fail("--project is no longer supported. Workers run in the bot's bound project.")
      }
      const workerName = flags.has('worker') ? requiredFlag(flags, 'worker', USAGE) : undefined
      const spec = readTextArg(flags, 'spec', 'spec-file', USAGE)
      const result = await rpc('worker.start', {
        botId,
        workerName,
        chat: process.env.MANTA_CHAT || undefined,
        coordinator: process.env.MANTA_COORDINATOR || undefined,
        spec,
        oneShot: flags.has('one-shot'),
        model: flagText(flags, 'model'),
        keepOpen: flags.has('keep-open'),
        retryOf: flagText(flags, 'retry-of'),
        gate: flagText(flags, 'gate')
          ? { question: flagText(flags, 'gate') }
          : undefined,
        item: optionalItemNumber(flags),
        // Nesting: a call from inside a worker run carries that
        // run's identity in its environment (the app set it when the
        // run launched); forwarding it nests the new worker under
        // the caller, depth-capped by the host's setting.
        parentWorkerId: process.env.MANTA_WORKER_ID || undefined,
        parentTaskId: process.env.MANTA_TASK_ID || undefined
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
        coordinator: process.env.MANTA_COORDINATOR || undefined,
        parentWorkerId: process.env.MANTA_WORKER_ID || undefined,
        body,
        interrupt: flags.has('interrupt'),
        continueOf: flagText(flags, 'continue-of'),
        item: optionalItemNumber(flags)
      })
      print(result, (task) => printSendReceipt(workerId, task))
      break
    }
    case 'diff-handoff': {
      const toWorkerId = requiredFlag(flags, 'to', USAGE)
      const result = await rpc('worker.diffHandoff', {
        botId,
        fromWorkerId: requiredFlag(flags, 'from', USAGE),
        toWorkerId,
        sha: requiredFlag(flags, 'sha', USAGE),
        coordinator: process.env.MANTA_COORDINATOR || undefined
      })
      print(result, (task) => {
        process.stdout.write(
          `Diff handoff to worker ${toWorkerId}: task ${task.id} is ${task.status} in ${task.workdir}.\n` +
          'The host transplants the verified diff onto the target branch; no agent runs yet.\n'
        )
        printWorkerWait(task.origin)
      })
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
    case 'worker-release': {
      const workerId = requiredFlag(flags, 'worker', USAGE)
      const result = await rpc('worker.release', { botId, workerId })
      print(result, (worker) =>
        process.stdout.write(
          `Released worker ${worker.id}: its session is closed; its records and worktree stay.\n`
        )
      )
      break
    }
    case 'worker-keep-open': {
      const workerId = requiredFlag(flags, 'worker', USAGE)
      const result = await rpc('worker.keepOpen', { botId, workerId })
      print(result, (worker) =>
        process.stdout.write(
          `Worker ${worker.id} now stays open for follow-ups (status ${worker.status}).\n`
        )
      )
      break
    }
    case 'gate-create': {
      const options = flagText(flags, 'options')
      const result = await rpc('gate.create', {
        botId,
        workerId: requiredFlag(flags, 'worker', USAGE),
        question: requiredFlag(flags, 'question', USAGE),
        options: options
          ? options
              .split(',')
              .map((option) => option.trim())
              .filter(Boolean)
          : undefined
      })
      print(result, (gate) =>
        process.stdout.write(
          `Gate ${gate.id} parked on worker ${gate.workerId}: "${head(gate.question)}"\n` +
            `The first answer wins and goes to this task directly or in a continuation.\n` +
            'If this decision blocks you, end your turn. Do not poll.\n'
        )
      )
      break
    }
    case 'gate-resolve': {
      const result = await rpc('gate.resolve', {
        botId,
        gateId: requiredFlag(flags, 'gate', USAGE),
        resolution: requiredFlag(flags, 'resolution', USAGE)
      })
      print(result, (gate) =>
        process.stdout.write(
          `Gate ${gate.id} resolved: "${head(gate.resolution ?? '')}" (by ${gate.resolvedBy ?? 'coordinator'}).\n`
        )
      )
      break
    }
    case 'gate-list': {
      const result = await rpc('gate.list', { botId })
      print(result, ({ gates }) => {
        if (!gates || gates.length === 0) {
          process.stdout.write('No gates.\n')
          return
        }
        for (const gate of gates) {
          process.stdout.write(
            `${gate.id}  ${gate.status}  worker ${gate.workerId}  "${head(gate.question)}"` +
              (gate.status === 'resolved'
                ? `  → "${head(gate.resolution ?? '')}" (by ${gate.resolvedBy ?? '?'})`
                : '') +
              '\n'
          )
        }
      })
      break
    }
    case 'worker-prompt-answer': {
      const result = await rpc('worker.promptAnswer', {
        botId,
        requestId: requiredFlag(flags, 'request', USAGE),
        decision: requiredFlag(flags, 'decision', USAGE)
      })
      print(result, (answer) =>
        process.stdout.write(
          `Answered prompt ${answer.requestId}: the first answer wins, and yours landed.\n`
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
    case 'automation-list': {
      const result = await rpc('schedules.list', { botId })
      print(result, ({ schedules }) => {
        if (!schedules || schedules.length === 0) {
          process.stdout.write('No automations yet. Create one with automation-add.\n')
          return
        }
        for (const schedule of schedules) printAutomationLine(schedule)
      })
      break
    }
    case 'automation-add': {
      const prompt = readTextArg(flags, 'prompt', 'prompt-file', USAGE)
      const input = {
        name: requiredFlag(flags, 'name', USAGE),
        prompt,
        trigger: triggerFromFlags(flags, true)
      }
      if (flags.has('timezone')) input.timezone = requiredFlag(flags, 'timezone', USAGE)
      if (flags.has('disabled')) input.enabled = false
      if (flags.has('origin')) {
        const origin = requiredFlag(flags, 'origin', USAGE)
        if (origin !== 'import') fail(`--origin must be "import" when given (got "${origin}").`)
        input.origin = origin
      }
      const result = await rpc('schedules.add', { botId, input })
      print(result, ({ schedule }) => printAutomationReceipt('Created', schedule))
      break
    }
    case 'automation-edit': {
      const patch = {}
      if (flags.has('name')) patch.name = requiredFlag(flags, 'name', USAGE)
      if (flags.has('prompt') || flags.has('prompt-file')) {
        patch.prompt = readTextArg(flags, 'prompt', 'prompt-file', USAGE)
      }
      const trigger = triggerFromFlags(flags, false)
      if (trigger) patch.trigger = trigger
      if (flags.has('timezone') && flags.has('no-timezone')) {
        fail(`Use only one of --timezone and --no-timezone.\n${USAGE}`)
      }
      if (flags.has('timezone')) patch.timezone = requiredFlag(flags, 'timezone', USAGE)
      if (flags.has('no-timezone')) patch.timezone = null
      if (flags.has('enable') && flags.has('disable')) {
        fail(`Use only one of --enable and --disable.\n${USAGE}`)
      }
      if (flags.has('enable')) patch.enabled = true
      if (flags.has('disable')) patch.enabled = false
      if (Object.keys(patch).length === 0) {
        fail(`automation-edit needs at least one change.\n${USAGE}`)
      }
      const result = await rpc('schedules.update', {
        botId,
        scheduleId: requiredFlag(flags, 'id', USAGE),
        patch
      })
      print(result, ({ schedule }) => printAutomationReceipt('Updated', schedule))
      break
    }
    case 'automation-delete': {
      const result = await rpc('schedules.remove', {
        botId,
        scheduleId: requiredFlag(flags, 'id', USAGE)
      })
      print(result, ({ schedule }) =>
        process.stdout.write(`Deleted automation ${schedule.id} "${schedule.name}".\n`)
      )
      break
    }
    case 'automation-run': {
      const scheduleId = requiredFlag(flags, 'id', USAGE)
      const result = await rpc('schedules.runNow', { botId, scheduleId })
      print(result, ({ schedules }) => {
        const schedule = (schedules ?? []).find((entry) => entry.id === scheduleId)
        if (schedule) {
          process.stdout.write(
            `Requested a run of ${schedule.id} "${schedule.name}".\n`
          )
        } else {
          process.stdout.write(`Requested a run of ${scheduleId}.\n`)
        }
        if (schedule) printAutomationDelivery(schedule)
      })
      break
    }
    case 'look-around': {
      const view = await rpc('bots.lookAround.get', { botId })
      process.stdout.write(JSON.stringify(view, null, 2) + '\n')
      break
    }
    case 'suggest': {
      const lookRunId = process.env.MANTA_LOOK_RUN
      if (!lookRunId) fail('Suggestions require an active look-around run.')
      const result = await rpc('bots.suggest', {
        botId, lookRunId,
        title: requiredFlag(flags, 'title', USAGE),
        why: requiredFlag(flags, 'why', USAGE),
        ask: requiredFlag(flags, 'ask', USAGE),
        link: flagText(flags, 'link')
      })
      print(result, ({ suggestion }) => process.stdout.write(`Suggested ${suggestion.id}.\n`))
      break
    }
    case 'propose': {
      const agent = flagText(flags, 'agent') ?? botAgentById(botId)
      if (!agent) fail(`--agent is required because the proposing bot's agent is unknown.\n${USAGE}`)
      const result = await rpc('bots.propose', {
        botId,
        name: requiredFlag(flags, 'name', USAGE),
        purpose: flagText(flags, 'purpose'),
        agent,
        account: flagText(flags, 'account'),
        permissionMode: flagText(flags, 'permission')
      })
      print(result, printProposalReceipt)
      break
    }
    case 'import-sources': {
      const result = await rpc('bot.importSources', { botId })
      print(result, printImportSources)
      break
    }
    case 'import-read': {
      const result = await rpc('bot.importRead', {
        botId,
        path: requiredFlag(flags, 'path', USAGE)
      })
      print(result, ({ text }) => process.stdout.write(text.endsWith('\n') ? text : `${text}\n`))
      break
    }
    case 'import-plan': {
      const result = await rpc('bot.importPlan', {
        botId,
        plan: readJsonFileArg(flags, 'file')
      })
      print(result, ({ message }) => process.stdout.write(`${message}\n`))
      break
    }
    case 'import-done': {
      const result = await rpc('bot.importDone', {
        botId,
        done: readJsonFileArg(flags, 'file')
      })
      print(result, ({ message }) => process.stdout.write(`${message}\n`))
      break
    }
    default:
      process.stdout.write(USAGE)
      process.exit(1)
  }
}

main().catch((err) => fail(err instanceof Error ? err.message : String(err)))
