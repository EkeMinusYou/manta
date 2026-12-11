#!/usr/bin/env node
// Manta mirror capture for the Orca comparison rig (2026-12-08).
//
// Launches the ui-check snapshot build of Manta under Xvfb against a
// rig fixture home — ONE bot, "Fixture Fox", mirroring the Orca rig's
// seeded bot: claude-code agent, account with no credentials
// （未ログイン), firstRun — at 1600x1000, dark theme, Japanese UI, and
// captures the same six surfaces as orca-rig/capture-orca.mjs:
//
//   state-home.png / a-sidebar.png / b-home-chat.png /
//   c-panel-home.png / d-panel-chats.png / e-bot-settings.png /
//   state-bot-settings.png / f-composer.png / metrics.json
//
//   node tools/qa/mirror-capture.mjs <outDir>
//
// The fixture home is materialized fresh into a temp dir on every run
// (the app writes journals/window state into it), from the template
// below — the template is the single source of truth. No app code is
// involved; this is harness tooling only. The snapshot app must
// already be built (orca-rig/compare.mjs refreshes it, or run
// sh ~/workspace/manta/ui-check/run.sh once).

import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const scaffoldRoot = resolve(here, '..', '..')
const mantaRoot = resolve(scaffoldRoot, '..')
const APP_DIR = process.env['MANTA_UI_APP'] ?? join(mantaRoot, 'ui-check', 'app')
const FIXTURE_BIN = join(mantaRoot, 'ui-check', 'fixtures', 'bin')
const OUT = resolve(process.argv[2] ?? join(mantaRoot, 'orca-rig', 'runs', 'manual-manta'))
const PORT = Number(process.env['CDP_PORT'] ?? 9226)
mkdirSync(OUT, { recursive: true })

// Batch AZ: computed-style probe helpers live with the rig (this
// driver is rig-only tooling). Missing probe file = no styles, the
// geometry comparison still runs.
let PROBE_PREAMBLE = ''
let USAGE_BARS_EXPR = ''
try {
  ;({ PROBE_PREAMBLE, USAGE_BARS_EXPR } = await import(join(mantaRoot, 'orca-rig', 'style-probe.mjs')))
} catch { console.log('[mirror-capture] WARN: style-probe.mjs not found; styles skipped') }

// Batch BI rich mode (MANTA_RIG_RICH=1): the matched panel +
// conversation fixture data, shared with the Orca driver.
const RICH_MODE = process.env['MANTA_RIG_RICH'] === '1'
// Batch BS rich2 mode (MANTA_RIG_RICH2=1): the live-like states on
// top of rich (suggestion mix, memory note, side chat, group room).
const RICH2_MODE = process.env['MANTA_RIG_RICH2'] === '1'
// Batch BS usage extension (MANTA_RIG_USAGE_CLAUDE=1): the Claude
// OAuth usage stub — a local HTTP server the app reads through its
// own MANTA_CLAUDE_USAGE_URL seam, so the credits row renders.
const USAGE_CLAUDE = process.env['MANTA_RIG_USAGE_CLAUDE'] === '1'
let RICH_FIXTURE = null
if (RICH_MODE || RICH2_MODE || USAGE_CLAUDE) {
  RICH_FIXTURE = await import(join(mantaRoot, 'orca-rig', 'rich-fixture.mjs'))
}
let claudeUsageServer = null
let CLAUDE_USAGE_URL = null
if (USAGE_CLAUDE) {
  const { createServer } = await import('node:http')
  claudeUsageServer = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify(RICH_FIXTURE.claudeUsagePayload(Date.now())))
  })
  await new Promise((res) => claudeUsageServer.listen(18444, '127.0.0.1', res))
  CLAUDE_USAGE_URL = 'http://127.0.0.1:18444/usage'
  console.log('[mirror-capture] claude usage stub listening on 127.0.0.1:18444')
  process.on('exit', () => { try { claudeUsageServer?.close() } catch {} })
}

// Batch AZ usage mode: a separate fixture home whose accounts carry
// seeded usage (Codex at 10/55/85/98 via the rig stub CLI, Claude via
// usage-claude.json), so filled bars render for the style diff.
const USAGE_MODE = process.env['MANTA_RIG_USAGE'] === '1'
const STUB_BIN = process.env['MANTA_RIG_STUB_BIN'] ?? ''
// Batch BA: light pass — the fixture home's theme follows the rig's
// requested mode (default dark, the historical pin).
const RIG_THEME = process.env['MANTA_RIG_THEME'] === 'light' ? 'light' : 'dark'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const log = (...a) => console.log('[mirror-capture]', ...a)

// ------------------------------------------------------------ fixture home
const HOME = mkdtempSync(join(tmpdir(), 'manta-rig-home-'))
const BOT_ID = '9f8e7d6c-5b4a-43f2-a1b0-c9d8e7f6a5b4'
if (USAGE_MODE) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
  const exp = Math.floor(Date.now() / 1000) + 30 * 24 * 3600
  const jwt = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({
    email: 'fixture@example.invalid', exp,
    'https://api.openai.com/auth': { chatgpt_account_id: 'fixture-acct', chatgpt_plan_type: 'team' },
    'https://api.openai.com/profile': { email: 'fixture@example.invalid' }
  })}.fixture`
  const authJson = JSON.stringify({
    auth_mode: 'chatgpt',
    tokens: { id_token: jwt, access_token: 'fixture-access', refresh_token: 'fixture-refresh', account_id: 'fixture-acct' },
    last_refresh: new Date().toISOString()
  }, null, 2) + '\n'
  const botBase = {
    purpose: null, sortOrder: 0, permissionMode: 'own',
    notifications: { needsPermission: false, taskComplete: false, couldNotFinish: false },
    notificationsMuted: false, model: null, paused: false, firstRun: false, kickoffCount: 1,
    projects: [], defaultProject: null, workers: [], createdAt: '2026-12-08T00:00:00.000Z'
  }
  const writeBot = (folder, id, name, agent, account) => {
    const dir = join(HOME, 'bots', folder)
    mkdirSync(join(dir, 'memory'), { recursive: true })
    writeFileSync(join(dir, 'bot.json'), JSON.stringify({
      ...botBase, id, name, avatar: 'mascot:P3', folder, agent, account
    }, null, 2) + '\n')
    writeFileSync(join(dir, 'SOUL.md'), `# ${name}\n`)
    writeFileSync(join(dir, 'MEMORY.md'), '# Memory\n')
    writeFileSync(join(dir, 'AGENTS.md'), `# ${name}\n`)
    writeFileSync(join(dir, 'CLAUDE.md'), '@AGENTS.md\n')
    writeFileSync(join(dir, 'manta'), '#!/bin/sh\nexit 0\n', { mode: 0o755 })
  }
  writeFileSync(join(HOME, 'settings.json'), JSON.stringify({ language: 'ja', appearance: { theme: RIG_THEME } }, null, 2) + '\n')
  writeFileSync(join(HOME, 'window-state.json'), JSON.stringify({ x: 0, y: 0, width: 1600, height: 1000, isMaximized: false }, null, 2) + '\n')
  // Claude: usage-claude.json is the app's own session-announcement
  // cache format (see ui-check/fixtures/manta-home/usage-claude.json).
  const claudeDir = join(HOME, 'accounts', 'claude-code', 'claude-work')
  mkdirSync(claudeDir, { recursive: true })
  writeFileSync(join(claudeDir, 'account.json'), JSON.stringify({ provider: 'claude-code', name: 'claude-work', createdAt: '2026-12-08T00:00:00.000Z' }, null, 2) + '\n')
  // Batch BS: the OAuth reader needs a token before it will call
  // the (stubbed) endpoint at all — a fabricated credentials file
  // in the account's Claude home.
  if (USAGE_CLAUDE) {
    writeFileSync(join(claudeDir, '.credentials.json'), RICH_FIXTURE.claudeCredentialsJson(Date.now()) + '\n')
  }
  const now = Date.now()
  writeFileSync(join(HOME, 'usage-claude.json'), JSON.stringify({
    'claude-code/claude-work': {
      at: new Date(now).toISOString(),
      windows: {
        five_hour: { status: 'allowed', resetsAt: new Date(now + 2 * 3600e3).toISOString(), usedPercent: 55 },
        seven_day: { status: 'allowed', resetsAt: new Date(now + 4 * 24 * 3600e3).toISOString(), usedPercent: 85 }
      }
    }
  }, null, 2) + '\n')
  writeBot('claude-usage', '11111111-2222-4333-8444-555555555501', 'Claude Usage', 'claude-code', 'claude-work')
  // Codex: one account per sweep level; the rig stub answers from
  // each account home's fixture-usage.json.
  for (const [i, level] of [10, 55, 85, 98].entries()) {
    const name = `lvl${level}`
    const dir = join(HOME, 'accounts', 'codex', name)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'account.json'), JSON.stringify({ provider: 'codex', name, createdAt: '2026-12-08T00:00:00.000Z' }, null, 2) + '\n')
    writeFileSync(join(dir, 'auth.json'), authJson)
    writeFileSync(join(dir, 'fixture-usage.json'), JSON.stringify({
      primary: level, secondary: Math.max(5, level - 15), planType: 'team', balance: '1234.5', resetCredits: 1
    }, null, 2) + '\n')
    writeBot(`codex-${name}`, `11111111-2222-4333-8444-55555555551${i}`, `Codex ${level}`, 'codex', name)
  }
  // Antigravity (batch BK): two accounts fed by the rig stub agy
  // (stub-bin/agy prints $HOME/fixture-usage-agy.json — the read
  // points HOME at the account folder). agy-pools mirrors the
  // owner's 2026-12-10 screenshot (Gemini pool + a Claude/GPT pool
  // at 0%); agy-3p has NO Gemini pool, so its buckets are primary.
  // Single-line, as real agy prints it — the reader scans stdout
  // line by line for the envelope, so a pretty-printed fixture
  // would never parse (batch BK's first run proved it).
  const agyEnvelope = (groups) => JSON.stringify({
    status: 'SUCCESS',
    command: { name: 'usage', data: { groups, description: 'rig fixture' } }
  }) + '\n'
  const agyBucket = (id, name, window, fraction, resetInMs) => ({
    id, name, window, remaining_fraction: fraction,
    reset_time: new Date(now + resetInMs).toISOString()
  })
  const writeAgy = (name, idSuffix, botName, groups) => {
    const dir = join(HOME, 'accounts', 'antigravity', name)
    mkdirSync(join(dir, '.gemini', 'antigravity-cli'), { recursive: true })
    writeFileSync(join(dir, 'account.json'), JSON.stringify({ provider: 'antigravity', name, createdAt: '2026-12-10T00:00:00.000Z' }, null, 2) + '\n')
    writeFileSync(join(dir, '.gemini', 'antigravity-cli', 'antigravity-oauth-token'), '{"fixture":true}\n')
    writeFileSync(join(dir, 'fixture-usage-agy.json'), agyEnvelope(groups))
    writeBot(`agy-${name}`, `11111111-2222-4333-8444-55555555552${idSuffix}`, botName, 'antigravity', name)
  }
  const HOUR = 3600e3
  writeAgy('agy-pools', '0', 'Agy Pools', [
    { name: 'Gemini Models', buckets: [
      agyBucket('gemini-5h', 'Five Hour limit remaining', '5h', 0.75, 2 * HOUR),
      agyBucket('gemini-weekly', 'Weekly limit remaining', 'weekly', 0.62, (4 * 24 + 6) * HOUR)
    ]},
    { name: 'Claude and GPT models', buckets: [
      agyBucket('3p-5h', 'Five Hour limit remaining', '5h', 1, (4 * 60 + 41) * 60e3),
      agyBucket('3p-weekly', 'Weekly limit remaining', 'weekly', 1, 3 * 24 * HOUR)
    ]}
  ])
  writeAgy('agy-3p', '1', 'Agy 3P', [
    { name: 'Claude and GPT models', buckets: [
      agyBucket('3p-5h', 'Five Hour limit remaining', '5h', 0.55, 2 * HOUR),
      agyBucket('3p-weekly', 'Weekly limit remaining', 'weekly', 0.4, 3 * 24 * HOUR)
    ]}
  ])
}
if (!USAGE_MODE) {
  // Settings: language + theme pinned; layout widths deliberately
  // omitted so the app's own defaults apply (defaults vs defaults).
  writeFileSync(join(HOME, 'settings.json'), JSON.stringify({
    language: 'ja',
    appearance: { theme: RIG_THEME }
  }, null, 2) + '\n')
  writeFileSync(join(HOME, 'window-state.json'), JSON.stringify({
    x: 0, y: 0, width: 1600, height: 1000, isMaximized: false
  }, null, 2) + '\n')
  const acctDir = join(HOME, 'accounts', 'claude-code', 'claude')
  mkdirSync(acctDir, { recursive: true })
  writeFileSync(join(acctDir, 'account.json'), JSON.stringify({
    provider: 'claude-code', name: 'claude', createdAt: '2026-12-08T00:00:00.000Z'
  }, null, 2) + '\n')
  const botDir = join(HOME, 'bots', 'fixture-fox')
  mkdirSync(join(botDir, 'memory'), { recursive: true })
  writeFileSync(join(botDir, 'bot.json'), JSON.stringify({
    id: BOT_ID,
    name: 'Fixture Fox',
    avatar: 'mascot:P3',
    purpose: null,
    sortOrder: 0,
    folder: 'fixture-fox',
    agent: 'claude-code',
    permissionMode: 'own',
    notifications: { needsPermission: false, taskComplete: false, couldNotFinish: false },
    notificationsMuted: false,
    account: 'claude',
    model: null,
    paused: false,
    firstRun: true,
    kickoffCount: 0,
    projects: [],
    defaultProject: null,
    workers: [],
    createdAt: '2026-12-08T00:00:00.000Z'
  }, null, 2) + '\n')
  writeFileSync(join(botDir, 'SOUL.md'),
    '# Fixture Fox\n\nDescribe Fixture Fox here: what it is for, how it talks, and what it must never do.\n')
  writeFileSync(join(botDir, 'MEMORY.md'),
    '# Memory\n\nOne line per fact, newest first. Longer notes go in memory/<topic>.md.\n')
  writeFileSync(join(botDir, 'AGENTS.md'),
    '# Fixture Fox\n\nYou are Fixture Fox, a bot that runs in Manta. This folder is your home.\n\n- SOUL.md says who you are and how you work. Change it only when your owner asks.\n')
  writeFileSync(join(botDir, 'CLAUDE.md'), '@AGENTS.md\n')
  writeFileSync(join(botDir, 'manta'),
    '#!/bin/sh\n# Generated by Manta — the worker-delegation CLI for this bot (rig fixture; inert).\n' +
    `MANTA_HOME='${HOME}' MANTA_BOT_ID='${BOT_ID}' ELECTRON_RUN_AS_NODE=1 exec '${join(APP_DIR, 'node_modules', 'electron', 'dist', 'electron')}' '${join(APP_DIR, 'cli', 'manta.mjs')}' "$@"\n`,
    { mode: 0o755 })
  // Batch BI rich mode: the matched panel + conversation life (the
  // same data the Orca driver seeds — orca-rig/rich-fixture.mjs).
  if (RICH_MODE) writeRichFixture(botDir)
}

// Seeds the rich fixture life into the standard fixture home: the bot
// becomes an established bot (firstRun off, one project, one worker
// definition), with 16 items, one daily schedule, one finished look
// with 4 suggestions, one pending bot proposal, one finished
// dispatch, and one finished conversation turn.
function writeRichFixture(botDir) {
  const fx = RICH_FIXTURE
  const now = Date.now()
  const at = (offset) => now + offset
  const iso = (offset) => new Date(at(offset)).toISOString()
  const write = (path, text) => writeFileSync(path, text)
  const botPath = join(botDir, 'bot.json')
  const bot = JSON.parse(readFileSync(botPath, 'utf8'))
  bot.firstRun = false
  bot.kickoffCount = 1
  bot.projects = [{ path: '/home/hatch/workspace/manta/orca-rig/home', name: 'rig-home', kind: 'folder' }]
  bot.defaultProject = '/home/hatch/workspace/manta/orca-rig/home'
  bot.workers = [{
    name: fx.DISPATCH.workerName, agent: fx.DISPATCH.agent, account: fx.DISPATCH.account,
    model: null, permissionMode: 'ask', placement: 'new-top-level'
  }]
  writeFileSync(botPath, JSON.stringify(bot, null, 2) + '\n')
  // Items: hand-written journal lines in ItemManager's own shapes.
  // A comment step folds into the following status step's ask
  // (Manta's ask rides the status event; Orca's rides a commented
  // event — same board, each store's own writer shape).
  const lines = []
  let seq = 0
  fx.ITEMS.forEach((spec, i) => {
    const number = i + 1
    const uid = `rig-item-${number}`
    let pendingAsk = null
    for (const step of spec.steps) {
      if (step.kind === 'comment') { pendingAsk = step.text; continue }
      seq += 1
      const base = { v: 1, itemUid: uid, id: seq, actor: { kind: 'bot', botId: BOT_ID }, at: at(step.at) }
      if (step.kind === 'made') {
        lines.push({ ...base, kind: 'made', data: { number, title: spec.title, status: step.status } })
      } else if (step.kind === 'status') {
        lines.push({
          ...base, kind: 'status',
          data: { to: step.to, ...(step.note ? { note: step.note } : {}), ...(pendingAsk ? { ask: pendingAsk } : {}) }
        })
        pendingAsk = null
      } else if (step.kind === 'snoozed') {
        lines.push({ ...base, kind: 'snoozed', data: { until: at(step.until) } })
      }
    }
  })
  write(join(botDir, 'items.jsonl'), lines.map((l) => JSON.stringify(l)).join('\n') + '\n')
  const { next, last } = fx.dailyNine(now)
  write(join(botDir, 'schedules.json'), JSON.stringify([{
    id: 's-rig-1', name: fx.AUTOMATION_NAME, prompt: fx.AUTOMATION_PROMPT,
    trigger: { kind: 'daily', time: '09:00' }, enabled: true,
    createdAt: iso(-7 * fx.D), lastRunAt: new Date(last).toISOString(), lastRunStatus: 'done',
    nextRunAt: new Date(next).toISOString(), lastThreadId: 'run-rig-1'
  }], null, 2) + '\n')
  mkdirSync(join(HOME, 'look-around'), { recursive: true })
  write(join(HOME, 'look-around', `${BOT_ID}.json`), JSON.stringify({
    armedAt: at(fx.LOOK_ARMED_AT),
    runs: [{ sessionId: fx.LOOK_RUN.sessionId, startedAt: at(fx.LOOK_RUN.startedAt), endedAt: at(fx.LOOK_RUN.endedAt) }],
    suggestions: fx.SUGGESTIONS.map((s) => ({
      id: s.id, title: s.title, why: s.why, ask: s.ask,
      ...(s.link ? { link: s.link } : {}), ...(s.source ? { source: s.source } : {}),
      createdAt: at(s.createdAt), runSessionId: fx.LOOK_RUN.sessionId, status: 'open'
    })),
    dismissals: [],
    seenAt: at(fx.LOOK_SEEN_AT)
  }, null, 2) + '\n')
  write(join(HOME, 'bot-proposals.json'), JSON.stringify([{
    id: fx.PROPOSAL.id, fromBotId: BOT_ID, fromBotName: 'Fixture Fox',
    name: fx.PROPOSAL.name, purpose: fx.PROPOSAL.purpose, agent: fx.PROPOSAL.agent,
    account: fx.PROPOSAL.account, permissionMode: fx.PROPOSAL.permissionMode,
    createdAt: iso(fx.PROPOSAL.createdAt), status: 'pending'
  }], null, 2) + '\n')
  mkdirSync(join(botDir, 'dispatches'), { recursive: true })
  write(join(botDir, 'dispatches', `${fx.DISPATCH.id}.json`), JSON.stringify({
    id: fx.DISPATCH.id, botName: 'Fixture Fox', workerName: fx.DISPATCH.workerName,
    agent: fx.DISPATCH.agent, account: fx.DISPATCH.account,
    projectPath: '/home/hatch/workspace/manta/orca-rig/home', projectName: fx.DISPATCH.projectName,
    placement: 'new-top-level', effectivePlacement: 'worktree',
    workdir: '/home/hatch/workspace/manta/orca-rig/home',
    branch: 'manta/fixture/rig-1', repoRoot: '/home/hatch/workspace/manta/orca-rig/home',
    task: fx.DISPATCH.task, status: 'done',
    createdAt: iso(fx.DISPATCH.createdAt), finishedAt: iso(fx.DISPATCH.finishedAt),
    result: fx.DISPATCH.result, chat: { kind: 'home' }
  }, null, 2) + '\n')
  write(join(botDir, 'conversation.jsonl'), [
    JSON.stringify({ role: 'user', text: fx.USER_TEXT, at: iso(fx.USER_AT) }),
    JSON.stringify({ role: 'assistant', text: fx.ASSISTANT_TEXT, at: iso(fx.ASSISTANT_AT) })
  ].join('\n') + '\n')
  if (RICH2_MODE) writeRich2Fixture(botDir)
}

// Batch BS: the rich2 layer on the rich fixture — the resolved
// suggestion mix, the home turn's record + memory-note lines, a side
// chat with its own turn and a settled worker, and a second bot so
// the group room has two members. Shapes are the writers' own
// (journal.ts / chats.ts / workers.ts / groups.ts field contracts).
function writeRich2Fixture(botDir) {
  const fx = RICH_FIXTURE
  const now = Date.now()
  const at = (offset) => now + offset
  const iso = (offset) => new Date(at(offset)).toISOString()
  // Look-around: append the mix + the dismissal refusal entry.
  const lookPath = join(HOME, 'look-around', `${BOT_ID}.json`)
  const look = JSON.parse(readFileSync(lookPath, 'utf8'))
  look.suggestions.push(...fx.SUGGESTION_MIX.map((s) => ({
    id: s.id, title: s.title, why: s.why, ask: s.ask,
    createdAt: at(s.createdAt), runSessionId: fx.LOOK_RUN.sessionId,
    status: s.status, resolvedAt: at(s.resolvedAt)
  })))
  const dismissed = fx.SUGGESTION_MIX.find((s) => s.status === 'dismissed')
  look.dismissals.push({ title: dismissed.title, at: at(dismissed.resolvedAt) })
  writeFileSync(lookPath, JSON.stringify(look, null, 2) + '\n')
  // Home conversation: the turn gains its id, its settled record,
  // and the memory-note receipt line (sessions.ts's own shapes).
  const turnId = 'turn-rig-1'
  writeFileSync(join(botDir, 'conversation.jsonl'), [
    JSON.stringify({ role: 'user', text: fx.USER_TEXT, at: iso(fx.USER_AT), turnId }),
    JSON.stringify({ role: 'assistant', text: fx.ASSISTANT_TEXT, at: iso(fx.ASSISTANT_AT) }),
    JSON.stringify({
      role: 'system', text: '7s で完了', at: iso(fx.ASSISTANT_AT),
      turn: {
        turnId, startedAt: iso(fx.USER_AT), completedAt: iso(fx.ASSISTANT_AT),
        durationMs: fx.TURN_DURATION_MS, outcome: 'success'
      }
    }),
    JSON.stringify({
      role: 'system', text: fx.MEMORY_NOTE_TEXT_MANTA, at: iso(fx.ASSISTANT_AT + 1000),
      memoryUpdated: fx.MEMORY_NOTE
    })
  ].join('\n') + '\n')
  // Side chat: registry row + its thread journal + a settled worker
  // (instance idle, its one dispatch done, both under the chat).
  const sc = fx.SIDE_CHAT
  writeFileSync(join(botDir, 'chats.json'), JSON.stringify({
    chats: [{
      id: sc.mantaId, title: sc.title,
      createdAt: iso(sc.createdAt), updatedAt: iso(sc.assistantAt)
    }]
  }, null, 2) + '\n')
  const threadsDir = join(botDir, 'threads')
  mkdirSync(threadsDir, { recursive: true })
  writeFileSync(join(threadsDir, `${sc.mantaId}.jsonl`), [
    JSON.stringify({ role: 'user', text: sc.userText, at: iso(sc.userAt), turnId: 'turn-rig-side-1' }),
    JSON.stringify({ role: 'assistant', text: sc.assistantText, at: iso(sc.assistantAt) }),
    JSON.stringify({
      role: 'system', text: '5s で完了', at: iso(sc.assistantAt),
      turn: {
        turnId: 'turn-rig-side-1', startedAt: iso(sc.userAt), completedAt: iso(sc.assistantAt),
        durationMs: sc.turnDurationMs, outcome: 'success'
      }
    })
  ].join('\n') + '\n')
  const w = sc.worker
  const projectPath = '/home/hatch/workspace/manta/orca-rig/home'
  mkdirSync(join(botDir, 'workers'), { recursive: true })
  writeFileSync(join(botDir, 'workers', `${w.mantaWorkerId}.json`), JSON.stringify({
    id: w.mantaWorkerId, botId: BOT_ID, botName: 'Fixture Fox',
    workerName: w.workerName, agent: w.agent, account: w.account,
    projectPath, projectName: 'rig-home', placement: 'new-top-level',
    effectivePlacement: 'worktree', workdir: projectPath,
    branch: 'manta/fixture/rig-side-1', repoRoot: projectPath,
    origin: 'bot', chat: { kind: 'chat', id: sc.mantaId },
    oneShot: false, status: 'idle', taskCount: 1,
    createdAt: iso(w.createdAt), updatedAt: iso(w.finishedAt)
  }, null, 2) + '\n')
  writeFileSync(join(botDir, 'dispatches', `${w.mantaDispatchId}.json`), JSON.stringify({
    id: w.mantaDispatchId, workerId: w.mantaWorkerId, origin: 'bot', sentBy: 'bot',
    botId: BOT_ID, botName: 'Fixture Fox', workerName: w.workerName,
    agent: w.agent, account: w.account,
    projectPath, projectName: 'rig-home',
    placement: 'new-top-level', effectivePlacement: 'worktree',
    workdir: projectPath, branch: 'manta/fixture/rig-side-1', repoRoot: projectPath,
    task: w.task, status: 'done',
    createdAt: iso(w.createdAt), finishedAt: iso(w.finishedAt),
    result: w.result, chat: { kind: 'chat', id: sc.mantaId }
  }, null, 2) + '\n')
  // Second bot (the group's other member) + the room itself.
  const wolf = fx.WOLF_BOT
  const wolfDir = join(HOME, 'bots', wolf.folder)
  mkdirSync(join(wolfDir, 'memory'), { recursive: true })
  writeFileSync(join(wolfDir, 'bot.json'), JSON.stringify({
    id: wolf.id, name: wolf.name, avatar: 'mascot:F2', purpose: null, sortOrder: 1,
    folder: wolf.folder, agent: 'claude-code', permissionMode: 'own',
    notifications: { needsPermission: false, taskComplete: false, couldNotFinish: false },
    notificationsMuted: false, account: 'claude', model: null, paused: false,
    firstRun: false, kickoffCount: 1, projects: [], defaultProject: null, workers: [],
    createdAt: iso(fx.GROUP.createdAt)
  }, null, 2) + '\n')
  writeFileSync(join(wolfDir, 'SOUL.md'), `# ${wolf.name}\n`)
  writeFileSync(join(wolfDir, 'MEMORY.md'), '# Memory\n')
  writeFileSync(join(wolfDir, 'AGENTS.md'), `# ${wolf.name}\n`)
  writeFileSync(join(wolfDir, 'CLAUDE.md'), '@AGENTS.md\n')
  const groupDir = join(HOME, 'groups', fx.GROUP.mantaId)
  mkdirSync(groupDir, { recursive: true })
  writeFileSync(join(groupDir, 'group.json'), JSON.stringify({
    id: fx.GROUP.mantaId, name: fx.GROUP.name,
    memberBotIds: [BOT_ID, wolf.id],
    replyMode: { kind: 'all' },
    createdAt: iso(fx.GROUP.createdAt), updatedAt: iso(fx.GROUP.wolfAt)
  }, null, 2) + '\n')
  writeFileSync(join(groupDir, 'journal.jsonl'), [
    JSON.stringify({ role: 'user', text: fx.GROUP.userText, at: iso(fx.GROUP.userAt) }),
    JSON.stringify({ role: 'assistant', botId: BOT_ID, botName: 'Fixture Fox', text: fx.GROUP.foxText, at: iso(fx.GROUP.foxAt) }),
    JSON.stringify({ role: 'assistant', botId: wolf.id, botName: wolf.name, text: fx.GROUP.wolfText, at: iso(fx.GROUP.wolfAt) })
  ].join('\n') + '\n')
}
log('fixture home:', HOME)

// ------------------------------------------------------------ launch
const electronBin = join(APP_DIR, 'node_modules', '.bin', 'electron')
const env = {
  ...process.env,
  MANTA_HOME: HOME,
  ELECTRON_DISABLE_SANDBOX: '1',
  PATH: `${USAGE_MODE && STUB_BIN ? `${STUB_BIN}:` : ''}${FIXTURE_BIN}:${process.env['PATH'] ?? ''}`,
  ...(USAGE_MODE ? { ORCA_RIG_STUB_LOG: join(OUT, 'stub-codex.log') } : {}),
  ...(USAGE_CLAUDE && CLAUDE_USAGE_URL ? { MANTA_CLAUDE_USAGE_URL: CLAUDE_USAGE_URL } : {})
}
const child = spawn('xvfb-run', ['-a', '-s', '-screen 0 1700x1100x24', electronBin, `--remote-debugging-port=${PORT}`, APP_DIR],
  { env, stdio: ['ignore', 'pipe', 'pipe'], detached: true })
child.stderr.on('data', (d) => process.stderr.write('[manta] ' + d))
const cleanup = () => {
  try { process.kill(-child.pid, 'SIGTERM') } catch {}
  setTimeout(() => { try { process.kill(-child.pid, 'SIGKILL') } catch {} }, 2500).unref()
}
process.on('exit', cleanup)

// ------------------------------------------------------------ CDP
async function waitForPageTarget(timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/list`)
      const targets = await res.json()
      const page = targets.find((t) => t.type === 'page' && t.url.includes('index.html'))
      if (page) return page
    } catch { /* not up yet */ }
    await sleep(400)
  }
  throw new Error('Manta page target never appeared')
}

class Cdp {
  constructor(ws) {
    this.ws = ws
    this.nextId = 1
    this.pending = new Map()
    ws.addEventListener('message', (msg) => {
      const data = JSON.parse(msg.data)
      if (data.id && this.pending.has(data.id)) {
        const { resolve: res, reject: rej } = this.pending.get(data.id)
        this.pending.delete(data.id)
        if (data.error) rej(new Error(JSON.stringify(data.error)))
        else res(data.result)
      }
    })
  }
  send(method, params = {}) {
    const id = this.nextId++
    return new Promise((res, rej) => {
      const timer = setTimeout(() => { this.pending.delete(id); rej(new Error(`CDP ${method} timed out`)) }, 20000)
      this.pending.set(id, {
        resolve: (v) => { clearTimeout(timer); res(v) },
        reject: (e) => { clearTimeout(timer); rej(e) }
      })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }
  async evaluate(expression) {
    const result = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (result.exceptionDetails) {
      throw new Error('evaluate failed: ' + (result.exceptionDetails.exception?.description ?? ''))
    }
    return result.result.value
  }
  async shot(name, clip = null) {
    const params = { format: 'png', fromSurface: true }
    if (clip) params.clip = { x: clip.x, y: clip.y, width: clip.w, height: clip.h, scale: 1 }
    const { data } = await this.send('Page.captureScreenshot', params)
    writeFileSync(join(OUT, name), Buffer.from(data, 'base64'))
    log('saved', name)
  }
}

const target = await waitForPageTarget()
const ws = new WebSocket(target.webSocketDebuggerUrl)
await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej) })
const cdp = new Cdp(ws)
await cdp.send('Page.enable')
await cdp.send('Runtime.enable')

const waitFor = async (label, expr, timeoutMs = 20000) => {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    if (await cdp.evaluate(expr)) return
    if (Date.now() > deadline) throw new Error('timed out waiting for: ' + label)
    await sleep(400)
  }
}

// ------------------------------------------------------------ usage mode
if (USAGE_MODE) {
  // Wait until the strip has read every seeded account (the 98%
  // codex account is the last alphabetically-independent read).
  await waitFor('usage strip 98%', `document.body.innerText.includes('98%')`, 45000)
  // Batch BK: record the strip's COMPACT text before the verbose
  // pin below — the segment-anatomy comparison needs both
  // densities' words. The density is pinned explicitly: the
  // shared Electron profile's localStorage can carry a previous
  // run's verbose choice (the batch BC drift), so the first paint
  // is not necessarily compact. Waiting for the 'Gemini wk' pool
  // label proves both the compact form AND the agy reads (they
  // spawn processes and land after the codex ones).
  await cdp.evaluate(`(() => { try { localStorage.setItem('manta.usage.popoverMode', 'compact') } catch {} location.reload(); return true })()`)
  await sleep(2500)
  await waitFor('usage strip compact pool label', `document.body.innerText.includes('Gemini wk')`, 45000)
  await sleep(800)
  const compactStripText = await cdp.evaluate(
    `(() => document.querySelector('.usage-strip-bar')?.innerText ?? null)()`
  )
  // Batch AZ: bars render only in the strip's VERBOSE density (the
  // compact default is percent-only, as in Orca) — pin the popover
  // mode to verbose in localStorage and reload so the sweep measures
  // the same form the Orca side is patched to.
  await cdp.evaluate(`(() => { try { localStorage.setItem('manta.usage.popoverMode', 'verbose') } catch {} location.reload(); return true })()`)
  await sleep(2500)
  await waitFor('usage strip 98% (verbose)', `document.body.innerText.includes('98%')`, 45000)
  await sleep(1200)
  const usage = await cdp.evaluate(`(() => {
    ${PROBE_PREAMBLE}
    ${USAGE_BARS_EXPR}
    const stripBar = document.querySelector('.usage-strip-bar')
    const styles = {}
    if (stripBar) styles['usage.strip'] = __S(stripBar)
    // Batch BA: the strip CONTAINER is registered under its
    // status-bar key too (STYLE_COVERAGE) — the container is the
    // element whose surface drifted, not the segments inside it.
    if (stripBar) styles['usage.statusBar'] = __S(stripBar)
    const trigger = document.querySelector('.usage-strip')
    if (trigger) styles['usage.trigger'] = __S(trigger)
    const refresh = __btn(document.body, '使用量を更新')
    if (refresh) styles['usage.refresh'] = __S(refresh)
    const unit = stripBar ? __leaf(stripBar, '使用済み') ?? __leaf(stripBar, '残り') : null
    if (unit) styles['usage.unitLabel'] = __S(unit)
    // Batch AZ probe fix: record PER-ACCOUNT groups (each account's
    // segment span inside the one strip button), not the whole
    // button — the old whole-button segment made compare.mjs match
    // the same first bar (Claude 85%) for every level. Groups carry
    // the account name (lvl10/55/85/98) for exact matching.
    const strip = document.querySelector('.usage-strip')
    const firstSeg = strip ? [...strip.querySelectorAll('span')].filter((el) => el.querySelector('[data-usage-bar]'))[0] ?? null : null
    if (firstSeg) styles['usage.segment'] = __S(firstSeg)
    const segments = strip ? [...strip.querySelectorAll('span')].filter((el) => {
      const bars = el.querySelectorAll('[data-usage-bar]').length
      if (bars !== 1) return false
      let p = el.parentElement
      while (p && p !== strip) { if (p.querySelectorAll('[data-usage-bar]').length === 1 && p.tagName === 'SPAN') return false; p = p.parentElement }
      return true
    }).map((seg) => ({
      text: seg.textContent.trim().replace(/\\s+/g, ' ').slice(0, 160),
      bars: __usageSegments(seg)
    })) : []
    return { styles, segments, stripText: stripBar?.innerText ?? null }
  })()`)
  log('usage segments:', JSON.stringify(usage.segments.map((s) => s.text)))
  await cdp.shot('state-usage.png')
  await cdp.shot('u-usage-strip.png', { x: 0, y: 968, w: 1600, h: 32 })
  // Open the popover and probe its rows; expand the first row to
  // reach the health-tone detail bars.
  const opened = await cdp.evaluate(`(() => { const s = document.querySelector('.usage-strip'); if (s) { s.click(); return true } return false })()`)
  log('popover opened:', opened)
  await sleep(1500)
  const pop1 = await cdp.evaluate(`(() => {
    ${PROBE_PREAMBLE}
    const bars = [...document.querySelectorAll('[data-usage-bar]')].filter((e) => e.getBoundingClientRect().y < innerHeight - 40)
    // Batch AZ probe fix: the popover surface is the first ancestor
    // of .usage-popover that actually paints (the element itself is
    // a transparent layout wrapper inside the Radix content, which
    // carries bg-popover + radius + shadow).
    let pop = document.querySelector('.usage-popover')
    const paints = (e) => {
      const bg = getComputedStyle(e).backgroundColor
      if (bg === 'rgba(0, 0, 0, 0)') return false
      const slash = bg.lastIndexOf('/')
      if (slash >= 0) {
        const a = parseFloat(bg.slice(slash + 1))
        if (!Number.isNaN(a) && a < 1) return false
      }
      return true
    }
    while (pop && (!paints(pop) || pop.getBoundingClientRect().width < 300)) pop = pop.parentElement
    const styles = {}
    if (pop) styles['usage.popover'] = __S(pop)
    if (bars[0]) styles['usage.popoverRow'] = __S(__rowOf(bars[0], 200, 20, 64))
    // Batch BK: the popover's own words (every row's metric line) —
    // family names belong HERE, not in the strip.
    const popText = document.querySelector('.usage-popover')?.innerText ?? null
    return { styles, barCount: bars.length, popText }
  })()`)
  await cdp.shot('u-usage-popover.png')
  // Batch BS: with the OAuth stub live, wait for the Claude row's
  // credits line to land in the popover, then expand the Claude row
  // itself and record the detail card's words.
  let claudeDetail = null
  if (USAGE_CLAUDE) {
    const claudeDeadline = Date.now() + 45000
    for (;;) {
      const t = await cdp.evaluate(`document.querySelector('.usage-popover')?.innerText ?? ''`)
      if ((t.includes('Claude') && (t.includes('$') || t.includes('クレジット'))) || Date.now() > claudeDeadline) break
      await sleep(1500)
    }
    const clickedClaude = await cdp.evaluate(`(() => {
      const pop = document.querySelector('.usage-popover')
      if (!pop) return false
      const btns = [...pop.querySelectorAll('button[aria-expanded]')]
      const b = btns.find((e) => { let p = e; for (let i = 0; i < 5 && p; i++) { if ((p.textContent ?? '').includes('Claude')) return true; p = p.parentElement } return false })
      if (b) { if (b.getAttribute('aria-expanded') === 'false') b.click(); return true }
      return false
    })()`)
    log('claude row expand clicked:', clickedClaude)
    await sleep(1500)
    claudeDetail = await cdp.evaluate(`(() => {
      const pop = document.querySelector('.usage-popover')
      return pop ? pop.innerText.slice(0, 2000) : null
    })()`)
    await cdp.shot('u-usage-popover-detail.png')
    log('claude detail:', claudeDetail ? claudeDetail.slice(0, 160) : null)
  }
  const expanded = await cdp.evaluate(`(() => {
    const b = [...document.querySelectorAll('button[aria-expanded="false"]')].filter((e) => e.getBoundingClientRect().y < innerHeight - 40)[0]
    if (b) { b.click(); return true }
    return false
  })()`)
  log('popover row expanded:', expanded)
  await sleep(1200)
  const pop2 = await cdp.evaluate(`(() => {
    ${USAGE_BARS_EXPR}
    const bars = [...document.querySelectorAll('[data-usage-bar]')].filter((e) => e.getBoundingClientRect().y < innerHeight - 40)
    const holder = bars[0]?.closest('div')?.parentElement ?? document.body
    return { detailBars: bars.map((t) => {
      const fill = t.firstElementChild
      const tw = t.getBoundingClientRect().width
      return { fill: fill ? getComputedStyle(fill).backgroundColor : null, track: getComputedStyle(t).backgroundColor, ratio: tw > 0 ? Math.round((fill.getBoundingClientRect().width / tw) * 1000) / 1000 : null }
    }), text: holder.innerText?.slice(0, 300) ?? null }
  })()`)
  await cdp.shot('u-usage-popover-expanded.png')
  const { readFileSync } = await import('node:fs')
  let stubLog = null
  try { stubLog = readFileSync(join(OUT, 'stub-codex.log'), 'utf8') } catch { /* none */ }
  usage.compactStripText = compactStripText
  writeFileSync(join(OUT, 'metrics.json'), JSON.stringify({
    app: 'manta', mode: 'usage', capturedAt: new Date().toISOString(),
    usage, popover: pop1, expanded: pop2, claudeDetail, stubLog
  }, null, 2) + '\n')
  log('usage mode done')
  ws.close()
  cleanup()
  process.exit(0)
}

// Select the fixture bot and wait for its first-run screen.
await waitFor('bot item', `!!document.querySelector('.bot-item')`)
await cdp.evaluate(`(() => {
  const el = [...document.querySelectorAll('.bot-item')].find((e) => e.textContent.includes('Fixture Fox'))
  if (el) el.click()
  return !!el
})()`)
await waitFor(RICH_MODE ? 'chat surface' : 'first screen', RICH_MODE ? `!!document.querySelector('textarea')` : `!!document.querySelector('.bot-first-screen')`)
await sleep(800)

// Make sure the right Bot panel is open. Batch AP: the toggle
// lives in the titlebar band now (it renders only while the panel
// is closed); the chat header no longer carries one.
{
  const open = await cdp.evaluate(`document.querySelectorAll('.bot-panel').length`)
  if (!open) {
    await cdp.evaluate(`(() => {
      const b = document.querySelector('.app-titlebar button[aria-label="ボットパネル"]')
      if (b) b.click()
      return !!b
    })()`)
    await sleep(800)
  }
}

// ------------------------------------------------------------ metrics
const metrics = await cdp.evaluate(`(() => {
  const R = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) } }
  const aside = document.querySelector('aside')
  const botItem = [...document.querySelectorAll('.bot-item')].find((e) => e.textContent.includes('Fixture Fox')) ?? null
  const tree = document.querySelector('.bot-chat-tree')
  let homeRow = tree ? [...tree.querySelectorAll('*')].filter((e) => e.children.length <= 3 && e.textContent.trim().startsWith('Home Chat')).sort((a, b) => a.getBoundingClientRect().height - b.getBoundingClientRect().height)[0] ?? null : null
  while (homeRow && homeRow.getBoundingClientRect().height < 20) homeRow = homeRow.parentElement
  const panel = document.querySelector('.bot-panel')
  const panelTabs = [...document.querySelectorAll('[data-panel-tab]')].map((e) => e.textContent.trim())
  const header = document.querySelector('.chat-header')
  const firstScreen = document.querySelector('.bot-first-screen')
  const checklist = firstScreen ? [...firstScreen.querySelectorAll('*')].filter((e) => e.children.length === 0 && ['ボットを作成', 'Claude Code を起動', '最初のメッセージ'].includes(e.textContent.trim())).map((e) => e.textContent.trim()) : []
  const composerEl = document.querySelector('textarea, [contenteditable="true"]')
  let composer = composerEl
  while (composer && R(composer).h < 60) composer = composer.parentElement
  const searchInput = aside ? aside.querySelector('input') : null
  const usageStrip = [...document.querySelectorAll('body *')].filter((e) => e.children.length > 0 && e.textContent.includes('使用量はまだ取得できていません')).sort((a, b) => a.getBoundingClientRect().height - b.getBoundingClientRect().height)[0] ?? null
  const tabBar = R(document.querySelector('.conversation-tabs'))
  // Batch AP top-region metrics: the titlebar band, the first tab
  // pill, the panel's top strip row, and the home chat's banner pill.
  const titlebar = R(document.querySelector('.app-titlebar'))
  const tabPill = R(document.querySelector('.conversation-tabs [role="tab"]'))
  const panelStrip = R(panel?.firstElementChild?.nextElementSibling ?? null)
  const chatPill = R(document.querySelector('.bot-home-chip'))
  const chatPillAvatar = R(document.querySelector('.bot-home-chip > span:first-child > span'))
  return {
    viewport: { w: innerWidth, h: innerHeight },
    theme: document.documentElement.getAttribute('data-theme') ?? document.documentElement.className ?? null,
    sidebar: R(aside), botCard: R(botItem), botCardText: botItem?.innerText ?? null,
    homeRow: R(homeRow), treeText: tree?.innerText.slice(0, 300) ?? null,
    searchKind: searchInput ? 'input' : null, searchPlaceholder: searchInput?.getAttribute('placeholder') ?? null,
    titlebar, tabPill, panelStrip, chatPill, chatPillAvatar,
    panel: R(panel), panelTabs,
    panelText: panel?.innerText.slice(0, 600) ?? null,
    headerText: header?.innerText.slice(0, 200) ?? null, tabBar,
    composer: R(composer), composerPlaceholder: composerEl?.getAttribute('placeholder') ?? composerEl?.getAttribute('data-placeholder') ?? null,
    checklist: [...new Set(checklist)],
    firstScreenText: firstScreen?.innerText.slice(0, 500) ?? null,
    usageStrip: R(usageStrip), usageText: usageStrip?.innerText.slice(0, 200) ?? null,
    sidebarText: aside?.innerText.slice(0, 500) ?? null
  }
})()`)
log('metrics ok:', JSON.stringify({ sidebar: metrics.sidebar, botCard: metrics.botCard, panel: metrics.panel, panelTabs: metrics.panelTabs, composer: metrics.composer }))

// Batch AZ: computed-style probe (see orca-rig/style-probe.mjs).
// Keys are the shared registry compare.mjs diffs against Orca's.
// Batch BA: give the panel's async sections (items surface) a beat
// to land before probing — a leaf search over a half-loaded panel
// misses registered elements that are visibly on their way.
await sleep(900)
if (PROBE_PREAMBLE) {
  metrics.styles = await cdp.evaluate(`(() => {
    ${PROBE_PREAMBLE}
    const aside = document.querySelector('aside')
    const botItem = [...document.querySelectorAll('.bot-item')].find((e) => e.textContent.includes('Fixture Fox')) ?? null
    const tree = document.querySelector('.bot-chat-tree')
    let homeRow = tree ? [...tree.querySelectorAll('*')].filter((e) => e.children.length <= 3 && e.textContent.trim().startsWith('Home Chat')).sort((a, b) => a.getBoundingClientRect().height - b.getBoundingClientRect().height)[0] ?? null : null
    while (homeRow && homeRow.getBoundingClientRect().height < 20) homeRow = homeRow.parentElement
    const panel = document.querySelector('.bot-panel')
    const chip = document.querySelector('.bot-home-chip')
    const firstScreen = document.querySelector('.bot-first-screen')
    const composerEl = document.querySelector('textarea, [contenteditable="true"]')
    let composer = composerEl
    while (composer && __R(composer).h < 60) composer = composer.parentElement
    const composerBtns = composer ? [...composer.querySelectorAll('button')] : []
    // Batch AZ probe fix: banner.name is the chip's name span (the
    // generic leaf search latched the avatar's inner text at 13px);
    // sidebar.homeRow is the row's text leaf, matching Orca's probe.
    const homeLeaf = homeRow ? [...homeRow.querySelectorAll('*')].filter((e) => e.children.length === 0 && e.textContent.trim() === 'Home Chat')[0] ?? null : null
    const out = {}
    const put = (k, e) => { const s = __S(e); if (s) out[k] = s }
    put('tab.pill.active', document.querySelector('.conversation-tabs [role="tab"]'))
    put('banner.pill', chip)
    put('banner.name', chip ? (chip.querySelector('span.truncate') ?? __leaf(chip, 'Fixture Fox')) : null)
    put('sidebar.root', aside)
    put('sidebar.botCard', botItem)
    put('sidebar.botCardStatus', botItem ? __leaf(botItem, '未ログイン') : null)
    put('sidebar.homeRow', homeLeaf)
    put('sidebar.search', aside ? aside.querySelector('input') : null)
    put('panel.root', panel)
    put('panel.strip', panel?.firstElementChild?.nextElementSibling ?? null)
    put('panel.tab.active', document.querySelector('[data-panel-tab="activity"]'))
    put('panel.tab.inactive', document.querySelector('[data-panel-tab="chats"]'))
    put('composer.box', composer)
    // Batch AZ: the textarea is the comparable input surface (its
    // color reads transparent BY DESIGN — the AM markdown backdrop
    // paints the visible text; that row of the diff is classified
    // differs-by-design in BENCHMARK §52, not a probe miss).
    put('composer.input', composerEl)
    put('composer.send', composerBtns[composerBtns.length - 1])
    put('checklist.stepDone', firstScreen ? __leaf(firstScreen, 'ボットを作成') : null)
    put('checklist.stepFailed', firstScreen ? __leaf(firstScreen, 'Claude Code を起動') : null)
    put('button.primary', [...document.querySelectorAll('button')].find((e) => e.textContent.includes('ログインする')) ?? null)
    put('titlebar.band', document.querySelector('.app-titlebar'))
    // Batch BA coverage extension: containers and the elements the
    // first registry missed (see STYLE_COVERAGE in style-probe.mjs).
    put('titlebar.leftSegment', document.querySelector('.app-titlebar')?.firstElementChild ?? null)
    put('titlebar.tabStrip', document.querySelector('.conversation-tabs'))
    put('sidebar.header', aside ? aside.querySelector('[class*="sidebar-header"]') : null)
    put('sidebar.tree', tree)
    put('sidebar.automationsRow', aside ? __btn(aside, '自動化') : null)
    put('sidebar.botCardAvatar', botItem ? botItem.querySelector('span, img') : null)
    put('sidebar.botCardName', botItem ? __leaf(botItem, 'Fixture Fox') : null)
    put('banner.avatar', chip ? chip.querySelector('span, img') : null)
    let homeRoot = firstScreen
    while (homeRoot && (__R(homeRoot).h < 500 || __R(homeRoot).w < 380)) homeRoot = homeRoot.parentElement
    put('home.root', homeRoot)
    put('home.firstScreen', firstScreen)
    const stepDoneEl = firstScreen ? __leaf(firstScreen, 'ボットを作成') : null
    let checklistEl = stepDoneEl
    while (checklistEl && (__R(checklistEl).h < 70 || __R(checklistEl).w < 260)) checklistEl = checklistEl.parentElement
    put('home.checklist', checklistEl)
    put('checklist.stepPending', firstScreen ? __leaf(firstScreen, '最初のメッセージ') : null)
    const stripEl = panel?.firstElementChild?.nextElementSibling ?? null
    put('panel.stripSurface', __surfaceOf(stripEl))
    put('panel.body', stripEl ? stripEl.nextElementSibling : null)
    put('panel.close', panel ? __btn(panel, 'パネルを閉じる') : null)
    put('panel.itemsHeading', panel ? __leaf(panel, '項目') : null)
    const emptyLeaf = panel ? [...panel.querySelectorAll('*')].filter((e) => e.children.length === 0 && e.textContent.includes('項目はまだありません'))[0] ?? null : null
    put('panel.emptyText', emptyLeaf)
    put('composer.container', composer ? composer.parentElement : null)
    put('composer.action', composerBtns[0])
    put('usage.statusBar', document.querySelector('.usage-strip-bar'))
    return out
  })()`)
  log('styles probed:', Object.keys(metrics.styles).length)
}

const sb = metrics.sidebar ?? { x: 0, y: 0, w: 280, h: metrics.viewport.h }
const pn = metrics.panel ?? { x: metrics.viewport.w - 344, y: 0, w: 344, h: metrics.viewport.h }
const center = { x: sb.x + sb.w, y: 0, w: pn.x - (sb.x + sb.w), h: metrics.viewport.h }

// ------------------------------------------------------------ surfaces
await cdp.shot('state-home.png')
// Batch AP: the dedicated top-region crop (titlebar band, tab
// strip, chat banner pill, panel strip) in the home state.
await cdp.shot('g-top-region.png', { x: 0, y: 0, w: metrics.viewport.w, h: 128 })
await cdp.shot('a-sidebar.png', { x: 0, y: 0, w: sb.x + sb.w, h: metrics.viewport.h })
await cdp.shot('b-home-chat.png', center)
await cdp.shot('c-panel-home.png', { x: pn.x, y: 0, w: pn.w, h: metrics.viewport.h })
if (metrics.composer) {
  const c = metrics.composer
  await cdp.shot('f-composer.png', {
    x: Math.max(0, c.x - 8), y: Math.max(0, c.y - 8),
    w: c.w + 16, h: Math.min(metrics.viewport.h - (c.y - 8), c.h + 16)
  })
}

// (d) panel Chats tab.
const chatsClicked = await cdp.evaluate(`(() => {
  const t = document.querySelector('[data-panel-tab="chats"]')
  if (t) { t.click(); return true }
  return false
})()`)
if (chatsClicked) {
  await sleep(900)
  // Batch AR (rig L-2): the search field's placeholder lives on the
  // input element, never in innerText — read it directly, the way
  // capture-orca.mjs reads Orca's.
  metrics.panelChatsSearch = await cdp.evaluate(`document.querySelector('.bot-panel input')?.getAttribute('placeholder') ?? null`)
  metrics.panelChatsText = await cdp.evaluate(`document.querySelector('.bot-panel')?.innerText.slice(0, 600) ?? null`)
  await cdp.shot('d-panel-chats.png', { x: pn.x, y: 0, w: pn.w, h: metrics.viewport.h })
  // Batch BA: per-state style probes (STYLE_COVERAGE registry).
  if (PROBE_PREAMBLE) {
    metrics.styleStates = metrics.styleStates ?? {}
    metrics.styleStates.panelChats = await cdp.evaluate(`(() => {
      ${PROBE_PREAMBLE}
      const panel = document.querySelector('.bot-panel')
      const stripEl = panel?.firstElementChild?.nextElementSibling ?? null
      const out = {}
      const put = (k, e) => { const s = __S(e); if (s) out[k] = s }
      put('panel.root', panel)
      put('panel.stripSurface', __surfaceOf(stripEl))
      put('panel.chatSearch', panel ? panel.querySelector('input') : null)
      const homeLeaf = panel ? __leaf(panel, 'Home Chat') : null
      put('panel.chatRow', homeLeaf ? __rowOf(homeLeaf, 200, 20, 64) : null)
      const desc = panel ? [...panel.querySelectorAll('*')].filter((e) => e.children.length === 0 && (e.textContent.includes('/side') || e.textContent.includes('サイド会話はまだありません'))).sort((a, b) => a.textContent.length - b.textContent.length)[0] ?? null : null
      put('panel.chatText', desc)
      return out
    })()`)
  }
} else {
  log('WARN: panel chats tab not found')
}
await cdp.evaluate(`(() => { document.querySelector('[data-panel-tab="activity"]')?.click(); return true })()`)
await sleep(700)

// Batch BI rich pairing: probe the seeded panel home and chat
// surface (styleStates.panelHome / styleStates.chat) and take the
// dedicated screenshots compare.mjs pairs as surfaces (i) and (j).
if (RICH_MODE && PROBE_PREAMBLE) {
  // The standard states before this block mounted the board once, so
  // the seen mark already covers the seeded events; reset it and
  // reload so the rich probes read the first-load surface, whose
  // unseen flags the board keeps (the mark applies from the next load).
  try { writeFileSync(join(HOME, 'bots', 'fixture-fox', 'items-seen.json'), '{"seenEventId":0}\n') } catch {}
  await cdp.evaluate(`location.reload(); true`)
  await sleep(1200)
  await waitFor('chat surface after rich reload', `!!document.querySelector('textarea')`)
  const richDeadline = Date.now() + 25000
  for (;;) {
    const ok = await cdp.evaluate(`(() => {
      const panel = document.querySelector('.bot-panel')
      return panel ? (panel.innerText.includes('対応が必要') || panel.innerText.includes('対応待ち')) : false
    })()`)
    if (ok) break
    if (Date.now() > richDeadline) { log('WARN: rich panel items never rendered'); break }
    await sleep(700)
  }
  await sleep(800)
  metrics.styleStates = metrics.styleStates ?? {}
  const richProbe = (extra) => `(() => {
    ${PROBE_PREAMBLE}
    const __S2 = (e) => {
      if (!e) return null
      const s = __S(e); if (!s) return null
      const cs = getComputedStyle(e)
      s._lh = cs.lineHeight; s._td = cs.textDecorationLine
      s._tag = e.tagName + '.' + String(e.className ?? '').slice(0, 90)
      return s
    }
    const __anyLeaf = (root, texts) => {
      for (const t of texts) { const e = __leaf(root, t); if (e) return e }
      return null
    }
    const panel = document.querySelector('.bot-panel')
    const out = {}
    const put = (k, e) => { const s = __S(e); if (s) out[k] = s }
    const put2 = (k, e) => { const s = __S2(e); if (s) out[k] = s }
    ${extra}
    return out
  })()`
  metrics.styleStates.panelHome = await cdp.evaluate(richProbe(`
    if (panel) {
      put('panel.root', panel)
      const nameLeaf = __leaf(panel, 'Fixture Fox')
      put('panel.headerName', nameLeaf)
      put('panel.headerRow', nameLeaf ? __rowOf(nameLeaf, 200, 30, 72) : null)
      put('panel.gear', panel.querySelector('[data-bot-panel-gear]'))
      put('panel.filterBtn', panel.querySelector('[data-items-filter-button]'))
      const sub = nameLeaf ? [...nameLeaf.parentElement.querySelectorAll('*')].filter((e) => e.children.length === 0 && e.textContent.trim() && e.textContent.trim() !== 'Fixture Fox')[0] ?? null : null
      put('panel.headerSubtitle', sub)
      put('panel.groupNeedsYou', __anyLeaf(panel, ['対応が必要', '対応待ち']))
      put('panel.groupWorking', __leaf(panel, '進行中'))
      put('panel.groupClosed', __anyLeaf(panel, ['クローズ', '完了・終了']))
      const row1Title = __leaf(panel, '本番環境へのデプロイ確認')
      put('panel.itemRow', row1Title ? __rowOf(row1Title, 200, 16, 72) : null)
      put('panel.itemRowTitle', row1Title)
      const row2Title = __leaf(panel, '週次レポートの下書き作成')
      put('panel.itemRowWorking', row2Title ? __rowOf(row2Title, 200, 16, 72) : null)
      put('panel.autoHeader', __anyLeaf(panel, ['オートメーション', '自動化']))
      put('panel.workersHeader', __leaf(panel, 'ワーカー'))
      const workerTitle = __leaf(panel, 'README のセットアップ手順を今の画面に合わせて更新して')
      put('panel.workerRow', workerTitle ? __rowOf(workerTitle, 200, 16, 72) : null)
    }
  `))
  await cdp.evaluate(`(() => {
    const panel = document.querySelector('.bot-panel')
    const sc = panel ? [...panel.querySelectorAll('*')].filter((e) => e.scrollHeight > e.clientHeight + 40).sort((a, b) => b.scrollHeight - a.scrollHeight)[0] : null
    if (sc) sc.scrollTop = sc.scrollHeight
    return true
  })()`)
  await sleep(900)
  const richProbe2 = await cdp.evaluate(richProbe(`
    if (panel) {
      const tidy = __leaf(panel, 'メモリーを整理')
      put('panel.autoRowTidy', tidy ? __rowOf(tidy, 160, 16, 72) : null)
      const look = [...panel.querySelectorAll('*')].filter((e) => e.children.length === 0 && e.textContent.trim() === '見回り')[0] ?? null
      put('panel.autoRowLook', look ? __rowOf(look, 160, 16, 72) : null)
      const auto = __leaf(panel, '新着 Issue を毎日確認')
      put('panel.autoRow', auto ? __rowOf(auto, 160, 16, 72) : null)
      put('panel.autoRowTitle', auto)
      put('panel.upNextHeader', __leaf(panel, '提案'))
      const sug = __leaf(panel, '請求書 #1043 の下書きを作成')
      put('panel.suggRow', sug ? __rowOf(sug, 160, 16, 72) : null)
      put('panel.suggRowTitle', sug)
      const looked = [...panel.querySelectorAll('*')].filter((e) => e.children.length === 0 && e.textContent.includes('見回り済み'))[0] ?? null
      put('panel.lookedText', looked)
    }
  `))
  Object.assign(metrics.styleStates.panelHome, richProbe2)
  await cdp.shot('i-panel-rich-bottom.png', { x: pn.x, y: 0, w: pn.w, h: metrics.viewport.h })
  await cdp.evaluate(`(() => {
    const panel = document.querySelector('.bot-panel')
    const sc = panel ? [...panel.querySelectorAll('*')].filter((e) => e.scrollHeight > e.clientHeight + 40).sort((a, b) => b.scrollHeight - a.scrollHeight)[0] : null
    if (sc) sc.scrollTop = 0
    return true
  })()`)
  await sleep(500)
  await cdp.shot('i-panel-rich.png', { x: pn.x, y: 0, w: pn.w, h: metrics.viewport.h })
  const closedOpened = await cdp.evaluate(`(() => {
    const panel = document.querySelector('.bot-panel')
    if (!panel) return false
    const leaf = [...panel.querySelectorAll('*')].filter((e) => e.children.length === 0 && (e.textContent.trim() === 'クローズ' || e.textContent.trim() === '完了・終了'))[0]
    const btn = leaf ? leaf.closest('button') : null
    if (btn) { btn.click(); return true }
    return false
  })()`)
  log('rich: closed group opened:', closedOpened)
  await sleep(900)
  const richProbe3 = await cdp.evaluate(richProbe(`
    if (panel) {
      const row16Title = __leaf(panel, '請求書 #1042 の送付')
      put('panel.closedRow', row16Title ? __rowOf(row16Title, 200, 16, 72) : null)
      put('panel.closedRowTitle', row16Title)
      const num = [...panel.querySelectorAll('*')].filter((e) => e.children.length === 0 && e.textContent.trim() === '#16')[0] ?? null
      put('panel.closedRowNumber', num)
      const more = [...panel.querySelectorAll('button')].find((b) => b.textContent.trim().startsWith('さらに') || b.textContent.trim().startsWith('あと'))
      put('panel.showMore', more ?? null)
      if (more) out['panel.showMoreText'] = { text: more.textContent.trim() }
    }
  `))
  Object.assign(metrics.styleStates.panelHome, richProbe3)
  await cdp.shot('i-panel-rich-closed.png', { x: pn.x, y: 0, w: pn.w, h: metrics.viewport.h })
  metrics.richPanelText = await cdp.evaluate(`(() => {
    const panel = document.querySelector('.bot-panel')
    return panel ? panel.innerText.slice(0, 2000) : null
  })()`)
  metrics.styleStates.chat = await cdp.evaluate(richProbe(`
    const all = [...document.querySelectorAll('body *')]
    const bubble = all.filter((e) => (e.className ?? '').toString().includes('chat-user-surface'))[0] ?? null
    put2('chat.userBubble', bubble)
    put2('chat.userText', bubble ? __leaf(bubble, '先週の請求まわり、状況をまとめてくれる？あと、来週のリリースに向けた準備も確認したい。') : null)
    const link = all.filter((e) => e.tagName === 'A' && e.textContent.trim() === '項目 #16')[0] ?? null
    put2('chat.assistantLink', link)
    let prose = link
    while (prose && !(prose.textContent ?? '').includes('月次バックアップの確認も完了しています')) prose = prose.parentElement
    put2('chat.assistantText', prose)
    const turnLeaf = all.filter((e) => e.children.length === 0 && e.textContent.includes('で完了'))[0] ?? null
    put('chat.turnHeader', turnLeaf ? __rowOf(turnLeaf, 120, 16, 48) : null)
    if (turnLeaf) out['chat.turnHeaderText'] = { text: turnLeaf.textContent.trim() }
    const copyBtn = all.filter((e) => e.tagName === 'BUTTON' && e.getAttribute('aria-label') === 'メッセージをコピー').sort((a, b) => (b.getBoundingClientRect().top) - (a.getBoundingClientRect().top))[0] ?? null
    const actions = copyBtn ? copyBtn.parentElement : null
    put('chat.actionRow', actions)
    put('chat.actionBtn', copyBtn)
    const composerEl = document.querySelector('textarea')
    let composer = composerEl
    while (composer && __R(composer).h < 60) composer = composer.parentElement
    put('chat.composerBox', composer)
    put('chat.composerInput', composerEl)
    if (composerEl) out['chat.composerPlaceholder'] = { text: composerEl.getAttribute('placeholder') ?? '' }
    const cbtns = composer ? [...composer.querySelectorAll('button')] : []
    put('chat.composerAttach', cbtns.find((b) => (b.getAttribute('aria-label') ?? '').includes('添付')) ?? null)
    put('chat.composerSend', cbtns[cbtns.length - 1] ?? null)
    out['chat.composerButtons'] = { text: cbtns.map((b) => (b.getAttribute('aria-label') ?? b.textContent.trim()).slice(0, 40)).join(' | ') }
  `))
  metrics.richChatText = await cdp.evaluate(`document.body.innerText.slice(0, 2500)`)
  await cdp.shot('j-chat-rich.png', center)
  log('rich probes:', Object.keys(metrics.styleStates.panelHome).length, 'panelHome,', Object.keys(metrics.styleStates.chat).length, 'chat')
}

// Batch BS rich2 pairing: the sidebar tree in its seeded state
// (badge + fold probes), the side chat's surface, and the group
// room. Runs after the rich block; navigation returns to the home
// chat at the end so the settings flow below is unaffected.
if (RICH2_MODE) {
  // The badge's seen mechanics: the bot panel's Up-next section
  // marks its OWN bot seen the moment it mounts with unseen items
  // (App.tsx's seenMarkRef effect), so the fox's badge can only be
  // observed while another bot is selected. Select the wolf,
  // restore the fixture's seen mark in the look-around file, reload,
  // and probe the fox card in that state.
  await cdp.evaluate(`(() => {
    const el = [...document.querySelectorAll('.bot-item')].find((e) => e.textContent.includes('Fixture Wolf'))
    if (el) el.click()
    return !!el
  })()`)
  await sleep(600)
  try {
    const lookPath = join(HOME, 'look-around', `${BOT_ID}.json`)
    const look = JSON.parse(readFileSync(lookPath, 'utf8'))
    look.seenAt = Date.now() + RICH_FIXTURE.LOOK_SEEN_AT
    writeFileSync(lookPath, JSON.stringify(look, null, 2) + '\n')
  } catch { /* the probe below reports what it finds either way */ }
  await cdp.evaluate(`location.reload(); true`)
  await sleep(1200)
  await waitFor('bot item after rich2 reload', `!!document.querySelector('.bot-item')`)
  await sleep(800)
  const badgeProbe = await cdp.evaluate(`(() => {
    const botItem = [...document.querySelectorAll('.bot-item')].find((e) => e.textContent.includes('Fixture Fox')) ?? null
    const badgeEl = botItem ? [...botItem.querySelectorAll('[aria-label]')].find((e) => (e.getAttribute('aria-label') ?? '').includes('新規提案')) ?? null : null
    return badgeEl ? (badgeEl.getAttribute('aria-label').match(/\\d+/) ?? [null])[0] : null
  })()`)
  log('rich2 badge (wolf selected):', badgeProbe)
  // Back to the fox for the tree probes and surfaces.
  await cdp.evaluate(`(() => {
    const el = [...document.querySelectorAll('.bot-item')].find((e) => e.textContent.includes('Fixture Fox'))
    if (el) el.click()
    return !!el
  })()`)
  await sleep(600)
  metrics.rich2Sidebar = await cdp.evaluate(`(() => {
    const aside = document.querySelector('aside')
    const botItem = [...document.querySelectorAll('.bot-item')].find((e) => e.textContent.includes('Fixture Fox')) ?? null
    // The badge is a span whose count is a bare text node beside a
    // Lightbulb icon — find it by its aria-label, not by leaf text.
    const badgeEl = botItem ? [...botItem.querySelectorAll('[aria-label]')].find((e) => (e.getAttribute('aria-label') ?? '').includes('新規提案')) ?? null : null
    const badgeLeaf = badgeEl ? { textContent: (badgeEl.getAttribute('aria-label').match(/\\d+/) ?? [''])[0] } : null
    const tree = document.querySelector('.bot-chat-tree')
    return {
      sidebarText: aside ? aside.innerText.slice(0, 2500) : null,
      treeText: tree ? tree.innerText.slice(0, 1500) : null,
      badgeText: badgeLeaf ? badgeLeaf.textContent.trim() : null,
      botCardText: botItem ? botItem.innerText.slice(0, 300) : null,
      hasSideChat: aside ? aside.innerText.includes('請求書の内訳を確認') : false,
      hasGroup: aside ? aside.innerText.includes('Rig Room') : false,
      hasWolf: aside ? aside.innerText.includes('Fixture Wolf') : false
    }
  })()`)
  metrics.rich2Sidebar.badgeTextUnselected = badgeProbe
  if (metrics.rich2Sidebar.badgeText === null && badgeProbe !== null) {
    metrics.rich2Sidebar.badgeText = badgeProbe
  }
  log('rich2 sidebar:', JSON.stringify(metrics.rich2Sidebar).slice(0, 300))
  await cdp.shot('k-sidebar-rich2.png', { x: 0, y: 0, w: sb.x + sb.w, h: metrics.viewport.h })

  const clickTreeRow = async (title) => cdp.evaluate(`(() => {
    const aside = document.querySelector('aside')
    if (!aside) return false
    const leaf = [...aside.querySelectorAll('*')].filter((e) => e.children.length === 0 && e.textContent.trim() === ${JSON.stringify(title)})[0]
    if (!leaf) return false
    let row = leaf
    while (row && !(row.tagName === 'BUTTON' || row.getAttribute('role') === 'button' || row.onclick)) row = row.parentElement
    ;(row ?? leaf).click()
    return true
  })()`)
  const sideClicked = await clickTreeRow('請求書の内訳を確認')
  log('rich2: side chat clicked:', sideClicked)
  if (sideClicked) {
    await sleep(1500)
    metrics.rich2SideChatText = await cdp.evaluate(`document.body.innerText.slice(0, 2500)`)
    await cdp.shot('k-side-chat.png', center)
    // Unfold the chat in the tree (if folded) so the settled worker
    // row shows; the fold summary itself is live-only (see README).
    await cdp.shot('k-side-chat-tree.png', { x: 0, y: 0, w: sb.x + sb.w, h: metrics.viewport.h })
  }
  const groupClicked = await clickTreeRow('Rig Room')
  log('rich2: group clicked:', groupClicked)
  if (groupClicked) {
    await sleep(1500)
    metrics.rich2GroupText = await cdp.evaluate(`document.body.innerText.slice(0, 2500)`)
    await cdp.shot('o-group-room.png', center)
    await cdp.shot('state-group-room.png')
  }
  // Return to the home chat for the settings flow.
  await clickTreeRow('Home Chat')
  await sleep(800)
}

// (e) bot settings in the panel place, via the panel gear.
const gearClicked = await cdp.evaluate(`(() => {
  const g = document.querySelector('.bot-panel [data-bot-panel-gear]')
  if (g) { g.click(); return true }
  return false
})()`)
log('gear clicked:', gearClicked)
await sleep(1200)
// Batch AR (rig L-1): since batch AL the panel settings place is a
// drill-in — the root is a section list (rows carrying
// data-settings-page), and group headings exist only inside a
// drilled-in page. The old extractor queried group headings at the
// root and always returned []. Extract the root's section list, then
// drill into the first section and read its group headings.
metrics.settingsSections = await cdp.evaluate(`[...document.querySelectorAll('[data-panel-settings] [data-settings-screen="root"] [data-settings-page]')].map((e) => e.getAttribute('aria-label') ?? e.textContent.trim())`)
metrics.settingsText = await cdp.evaluate(`document.querySelector('[data-panel-settings]')?.innerText.slice(0, 800) ?? null`)
await cdp.shot('state-bot-settings.png')
await cdp.shot('e-bot-settings.png', { x: pn.x, y: 0, w: pn.w, h: metrics.viewport.h })
// Batch BA: per-state style probes (STYLE_COVERAGE registry).
if (PROBE_PREAMBLE) {
  metrics.styleStates = metrics.styleStates ?? {}
  metrics.styleStates.botSettings = await cdp.evaluate(`(() => {
    ${PROBE_PREAMBLE}
    const root = document.querySelector('[data-panel-settings]')
    const out = {}
    const put = (k, e) => { const s = __S(e); if (s) out[k] = s }
    put('settings.root', root)
    const foxLeaf = root ? __leaf(root, 'Fixture Fox') : null
    put('settings.botCard', foxLeaf ? __rowOf(foxLeaf, 240, 32, 90) : null)
    put('settings.header', foxLeaf ? __rowOf(foxLeaf, 240, 16, 48) : null)
    const row = root ? root.querySelector('[data-settings-screen="root"] [data-settings-page]') : null
    put('settings.sectionRow', row)
    // BA owner follow-up (2026-12-09 20:58): bot-settings ROOT
    // anatomy — same probe contract as capture-orca.mjs (section
    // label, group card, row label/value/chevron, toggle, delete,
    // bot card surface; geometry on row/card entries).
    const geo = (k, e) => {
      if (!e) return
      const s = __S(e); const r = __R(e); const cs = getComputedStyle(e)
      if (s && r) { s._h = r.h + 'px'; s._pt = cs.paddingTop; s._pb = cs.paddingBottom; s._pl = cs.paddingLeft; s._pr = cs.paddingRight; out[k] = s }
    }
    const cardOf = (el) => {
      let p = el ? el.parentElement : null
      while (p && p !== root) {
        const cs = getComputedStyle(p)
        if (cs.borderRadius !== '0px' && __anyPaint(p)) return p
        p = p.parentElement
      }
      return null
    }
    const agentRow = root ? (root.querySelector('[data-inset-row]') ?? row) : row
    geo('settings.sectionRow', agentRow)
    geo('settings.groupCard', cardOf(agentRow))
    const h3 = root ? [...root.querySelectorAll('h3')].find((e) => e.textContent.trim() === 'Agent') ?? null : null
    put('settings.sectionLabel', h3)
    put('settings.rowLabel', agentRow ? __leaf(agentRow, 'Agent') : null)
    put('settings.rowValue', agentRow ? [...agentRow.querySelectorAll('*')].filter((e) => e.textContent.includes('Claude Code')).sort((a, b) => (a.getBoundingClientRect().width * a.getBoundingClientRect().height) - (b.getBoundingClientRect().width * b.getBoundingClientRect().height))[0] ?? null : null)
    const rowSvgs = agentRow ? [...agentRow.querySelectorAll('svg')] : []
    put('settings.rowChevron', rowSvgs[rowSvgs.length - 1] ?? null)
    put('settings.toggle', root ? root.querySelector('[role="switch"]') : null)
    const delLeaf = root ? (__label(root, 'ボットを削除…') ?? __label(root, 'Delete bot…')) : null
    put('settings.delete', delLeaf ? (delLeaf.closest('button') ?? delLeaf) : null)
    const nameLeaves = root ? [...root.querySelectorAll('*')].filter((e) => e.children.length === 0 && e.textContent.trim() === 'Fixture Fox') : []
    let botCardSurface = null
    for (const leaf of nameLeaves) { const c = cardOf(leaf); if (c && __R(c).h <= 110) { botCardSurface = c; break } }
    geo('settings.botCardSurface', botCardSurface)
    return out
  })()`)
}
const drilled = await cdp.evaluate(`(() => {
  const row = document.querySelector('[data-panel-settings] [data-settings-screen="root"] [data-settings-page]')
  if (row) { row.click(); return true }
  return false
})()`)
log('settings drilled:', drilled)
await sleep(900)
// A drilled-in page is inset groups of rows, not SettingsGroup
// headings (those live on the shell's own pages) — the drill-in
// proof is the screen marker plus the page's first row titles.
metrics.settingsDrilledScreen = await cdp.evaluate(`document.querySelector('[data-panel-settings] [data-settings-screen]')?.getAttribute('data-settings-screen') ?? null`)
metrics.settingsPageRows = await cdp.evaluate(`[...document.querySelectorAll('[data-panel-settings] [data-settings-screen]:not([data-settings-screen="root"]) [data-inset-row]')].slice(0, 4).map((e) => e.textContent.trim().slice(0, 40))`)

// (h) the top-level Automations view (batch AV), from the sidebar's
// 自動化 row. The fixture bot has no schedules, so the view shows
// its empty state — the pair checks the page's anatomy (heading,
// tabs, toolbar), not seeded rows (capture-batchAV covers those).
const automationsClicked = await cdp.evaluate(`(() => {
  const b = [...document.querySelectorAll('.sidebar button')].find((e) => e.textContent.trim() === '自動化')
  if (b) { b.click(); return true }
  return false
})()`)
log('automations row clicked:', automationsClicked)
await sleep(1200)
metrics.automations = await cdp.evaluate(`(() => {
  const view = document.querySelector('[data-automations-view]')
  if (!view) return null
  return {
    hasCreate: view.innerText.includes('新しい自動化'),
    hasSearch: !!view.querySelector('[data-automations-search]'),
    hasFilter: !!view.querySelector('[data-automations-filter]'),
    tabs: [...view.querySelectorAll('[data-automations-tab]')].map((e) => e.getAttribute('data-automations-tab')),
    text: view.innerText.slice(0, 400)
  }
})()`)
await cdp.shot('h-automations.png')
// Batch BA: per-state style probes (STYLE_COVERAGE registry).
if (PROBE_PREAMBLE) {
  metrics.styleStates = metrics.styleStates ?? {}
  metrics.styleStates.automations = await cdp.evaluate(`(() => {
    ${PROBE_PREAMBLE}
    const view = document.querySelector('[data-automations-view]')
    const out = {}
    const put = (k, e) => { const s = __S(e); if (s) out[k] = s }
    put('automations.root', view)
    put('automations.create', view ? __btn(view, '新しい自動化') : null)
    put('automations.runsTab', view ? view.querySelector('[data-automations-tab="runs"]') : null)
    put('automations.search', view ? view.querySelector('[data-automations-search] input, [data-automations-search], input') : null)
    return out
  })()`)
}

writeFileSync(join(OUT, 'metrics.json'), JSON.stringify({ app: 'manta', version: 'ui-check snapshot (current scaffold)', capturedAt: new Date().toISOString(), ...metrics }, null, 2) + '\n')
log('done')
ws.close()
cleanup()
process.exit(0)
