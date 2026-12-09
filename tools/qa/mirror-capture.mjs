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
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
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

// Batch AZ usage mode: a separate fixture home whose accounts carry
// seeded usage (Codex at 10/55/85/98 via the rig stub CLI, Claude via
// usage-claude.json), so filled bars render for the style diff.
const USAGE_MODE = process.env['MANTA_RIG_USAGE'] === '1'
const STUB_BIN = process.env['MANTA_RIG_STUB_BIN'] ?? ''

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
  writeFileSync(join(HOME, 'settings.json'), JSON.stringify({ language: 'ja', appearance: { theme: 'dark' } }, null, 2) + '\n')
  writeFileSync(join(HOME, 'window-state.json'), JSON.stringify({ x: 0, y: 0, width: 1600, height: 1000, isMaximized: false }, null, 2) + '\n')
  // Claude: usage-claude.json is the app's own session-announcement
  // cache format (see ui-check/fixtures/manta-home/usage-claude.json).
  const claudeDir = join(HOME, 'accounts', 'claude-code', 'claude-work')
  mkdirSync(claudeDir, { recursive: true })
  writeFileSync(join(claudeDir, 'account.json'), JSON.stringify({ provider: 'claude-code', name: 'claude-work', createdAt: '2026-12-08T00:00:00.000Z' }, null, 2) + '\n')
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
}
if (!USAGE_MODE) {
  // Settings: language + theme pinned; layout widths deliberately
  // omitted so the app's own defaults apply (defaults vs defaults).
  writeFileSync(join(HOME, 'settings.json'), JSON.stringify({
    language: 'ja',
    appearance: { theme: 'dark' }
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
}
log('fixture home:', HOME)

// ------------------------------------------------------------ launch
const electronBin = join(APP_DIR, 'node_modules', '.bin', 'electron')
const env = {
  ...process.env,
  MANTA_HOME: HOME,
  ELECTRON_DISABLE_SANDBOX: '1',
  PATH: `${USAGE_MODE && STUB_BIN ? `${STUB_BIN}:` : ''}${FIXTURE_BIN}:${process.env['PATH'] ?? ''}`,
  ...(USAGE_MODE ? { ORCA_RIG_STUB_LOG: join(OUT, 'stub-codex.log') } : {})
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
    const unit = stripBar ? __leaf(stripBar, '使用済み') ?? __leaf(stripBar, '残り') : null
    if (unit) styles['usage.unitLabel'] = __S(unit)
    // Batch AZ probe fix: record PER-ACCOUNT groups (each account's
    // segment span inside the one strip button), not the whole
    // button — the old whole-button segment made compare.mjs match
    // the same first bar (Claude 85%) for every level. Groups carry
    // the account name (lvl10/55/85/98) for exact matching.
    const strip = document.querySelector('.usage-strip')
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
    return { styles, barCount: bars.length }
  })()`)
  await cdp.shot('u-usage-popover.png')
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
  writeFileSync(join(OUT, 'metrics.json'), JSON.stringify({
    app: 'manta', mode: 'usage', capturedAt: new Date().toISOString(),
    usage, popover: pop1, expanded: pop2, stubLog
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
await waitFor('first screen', `!!document.querySelector('.bot-first-screen')`)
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
} else {
  log('WARN: panel chats tab not found')
}
await cdp.evaluate(`(() => { document.querySelector('[data-panel-tab="activity"]')?.click(); return true })()`)
await sleep(700)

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

writeFileSync(join(OUT, 'metrics.json'), JSON.stringify({ app: 'manta', version: 'ui-check snapshot (current scaffold)', capturedAt: new Date().toISOString(), ...metrics }, null, 2) + '\n')
log('done')
ws.close()
cleanup()
process.exit(0)
