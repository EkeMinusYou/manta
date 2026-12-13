#!/usr/bin/env node
// Manta ↔ Orca paired comparison (batch P, layer 3).
//
// For the five core surfaces (sidebar, chat view, bot panel, settings
// shell, creation dialog) this produces:
//   docs/qa/orca-compare.md    — a fact checklist: for each layout fact,
//                                 Orca's value (extracted from the clone's
//                                 source at ~/src/github.com/stablyai/orca)
//                                 next to Manta's (extracted from the
//                                 scaffold source), marked match / differs /
//                                 differs-by-design / manta-extra / unknown.
//   docs/qa/contact-sheet.html — Manta captures (from the ui-check
//                                 harness) beside the closest GENUINE Orca
//                                 visual. Orca is never launched here, and
//                                 no Orca screenshot is fabricated: where
//                                 the clone holds no real screenshot of a
//                                 surface, the sheet says so and points at
//                                 the checklist instead.
//   tools/qa/compare-results.json — machine-readable facts for run-all.
//
// Usage: node tools/qa/compare-orca.mjs [--orca <clone dir>]

import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const jsonIndex = process.argv.indexOf('--json')
const reportPath = jsonIndex >= 0 ? resolve(process.argv[jsonIndex + 1]) : join(here, 'compare-results.json')
const scaffoldRoot = resolve(here, '..', '..')
const qaDocs = join(scaffoldRoot, 'docs', 'qa')
const uiShots = resolve(scaffoldRoot, '..', 'ui-check', 'shots')
const orcaIdx = process.argv.indexOf('--orca')
const ORCA = orcaIdx >= 0 ? resolve(process.argv[orcaIdx + 1]) : resolve(process.env['HOME'] ?? '', 'src/github.com/stablyai/orca')

const read = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : null)
// #151: App.tsx split into feature modules (components/chat,
// composer, groups, items, layout, panel, schedule, settings,
// sidechat, sidebar, usage, worker + lib/*). The extractors below
// read the same surface text across the split — App root first,
// then the moved modules — so no fact is lost (#151 brief).
const SPLIT_DIRS = ['chat', 'composer', 'groups', 'items', 'layout', 'panel', 'schedule', 'settings', 'sidechat', 'sidebar', 'usage', 'worker']
function readSplitSurface() {
  const base = join(scaffoldRoot, 'src', 'renderer', 'src')
  const parts = [read(join(base, 'App.tsx')) ?? '']
  const walk = (dir) => {
    for (const name of readdirSync(dir).sort()) {
      const p = join(dir, name)
      if (statSync(p).isDirectory()) walk(p)
      else if (/\.(ts|tsx)$/.test(name)) parts.push(read(p) ?? '')
    }
  }
  for (const d of SPLIT_DIRS) {
    const dir = join(base, 'components', d)
    if (existsSync(dir)) walk(dir)
  }
  parts.push(read(join(base, 'components', 'ApprovalModeStatus.tsx')) ?? '')
  return parts.join('\n')
}
const mantaApp = readSplitSurface()

// ------------------------------------------------------------- extractors
function orcaSidebarResizable() {
  const slice = read(join(ORCA, 'src/renderer/src/store/slices/ui/ui-slice-agent-actions.ts'))
  if (slice && slice.includes('setSidebarWidth')) {
    return { value: 'width held in the UI store with a setSidebarWidth action (drag-resizable, persisted in store)', evidence: 'store/slices/ui/ui-slice-agent-actions.ts' }
  }
  return null
}
function orcaBotSearch() {
  const p = join(ORCA, 'src/renderer/src/components/bots/BotSidebarSearch.tsx')
  return existsSync(p) ? { value: 'yes — a dedicated BotSidebarSearch component', evidence: 'components/bots/BotSidebarSearch.tsx' } : null
}
function orcaPanelTabs() {
  const fixture = read(join(ORCA, 'src/renderer/src/component-fixtures/fixture-bot-panel.tsx'))
  if (!fixture) return null
  const ids = [...new Set([...fixture.matchAll(/'(bot-[a-z-]+)'/g)].map((m) => m[1]))]
  return {
    value: `the bot panel rides the shared right sidebar; the fixture frames its real tabs over Activity / Chats (tab ids: ${ids.join(', ') || 'n/a'})`,
    evidence: 'component-fixtures/fixture-bot-panel.tsx'
  }
}
function orcaRightSidebarWidth() {
  const rs = read(join(ORCA, 'src/renderer/src/components/right-sidebar/RightSidebar.tsx'))
  if (!rs) return null
  const hasWidth = /rightSidebarWidth|sidebarWidth|width/.test(rs)
  return {
    value: hasWidth ? 'the right sidebar shell takes its width from layout state (see component)' : 'no width state found in the shell component',
    evidence: 'components/right-sidebar/RightSidebar.tsx'
  }
}
function orcaEffort() {
  const dir = join(ORCA, 'src/shared/agent-session/options')
  if (!existsSync(dir)) return null
  const stack = [dir]
  while (stack.length) {
    const d = stack.pop()
    for (const name of readdirSync(d)) {
      const p = join(d, name)
      if (statSync(p).isDirectory()) stack.push(p)
      else if (/effort/i.test(name) || /effort/i.test(read(p) ?? '')) {
        return { value: 'yes — reasoning effort is part of the agent-session options', evidence: relative(ORCA, p) }
      }
    }
  }
  return { value: 'no effort option found under src/shared/agent-session/options', evidence: 'src/shared/agent-session/options' }
}
function orcaNewBotFields() {
  const dlg = read(join(ORCA, 'src/renderer/src/components/bots/NewBotDialog.tsx'))
  if (!dlg) return null
  const keys = [...new Set([...dlg.matchAll(/bots\.new\.([\w.]+)/g)].map((m) => m[1]))]
  return {
    value: `name field + agent/host launch picker, composed from sub-pickers; i18n keys in the dialog: ${keys.join(', ')}; no named-account entity (bots ride host CLI logins)`,
    evidence: 'components/bots/NewBotDialog.tsx'
  }
}
function orcaAccountsEntity() {
  // Established by the batch-M audit and re-verified there: Orca's bot
  // types contain no account entity at all.
  const types = read(join(ORCA, 'src/shared/bot-types.ts')) ??
    read(join(ORCA, 'src/renderer/src/components/bots/bot-types.ts'))
  if (types == null) return null
  return {
    value: /account/i.test(types) ? 'bot types mention an account concept (re-check manually)' : 'no account entity in bot types — bots ride detected host CLI logins',
    evidence: 'bot types source'
  }
}

function orcaConversationTabs() {
  const pinned = read(join(ORCA, 'src/renderer/src/components/tab-bar/model/pinned-home-tab.ts'))
  const bar = existsSync(join(ORCA, 'src/renderer/src/components/tab-bar/TabBar.tsx'))
  if (!pinned || !bar) return null
  return {
    value: 'a workspace tab bar (components/tab-bar) whose strip also carries bot home / conversation tabs, the bot Home pinned in a fixed left slot (model/pinned-home-tab.ts)',
    evidence: 'components/tab-bar/'
  }
}
function orcaStatusBarUsage() {
  const area = existsSync(join(ORCA, 'src/renderer/src/components/status-bar/StatusBarUsageArea.tsx'))
  const bar = read(join(ORCA, 'src/renderer/src/components/status-bar/StatusBarSurface.tsx'))
  if (!area || !bar) return null
  return {
    value: 'a bottom status bar (h-6, one line) whose left usage area shows per-provider segments — mini bar + percent per window, the tightest window driving the tone, warning at 80%',
    evidence: 'components/status-bar/StatusBarSurface.tsx + StatusBarUsageArea.tsx'
  }
}
function mantaPanelTabs() {
  // Only the panel's own tab ids — the same {id, label} shape is used
  // elsewhere (item-status filters) and must not leak in. Batch AD
  // narrowed the set to Orca's two (activity / chats) and the labels
  // now resolve through the catalog (translate('…') form, batch S).
  const tabs = [...mantaApp.matchAll(/id: '(activity|chats)'[\s\S]{0,120}?label: translate\('([^']+)'\)/g)]
    .map((m) => `${m[2]} (${m[1]})`)
  return tabs.length ? { value: `bot-dedicated right panel with tabs: ${tabs.join(' / ')}`, evidence: 'src/renderer/src/components/panel/BotPanel.tsx panel tab array' } : null
}
function mantaSidebarSearch() {
  // Batch S: the placeholder resolves through the catalog now, so the
  // extractor matches the translate('…') form of the same string.
  const m = /placeholder=\{translate\('(ボットを検索)'\)\}/.exec(mantaApp)
  return m ? { value: `yes — sidebar search (placeholder 「${m[1]}」)`, evidence: 'src/renderer/src/App.tsx' } : { value: 'no sidebar search input found', evidence: 'src/renderer/src/App.tsx' }
}

// ------------------------------------------------------------------ facts
const F = (surface, fact, orca, manta, verdict, note = '') => ({ surface, fact, orca, manta, verdict, note })
const facts = []

{
  const o = orcaSidebarResizable()
  facts.push(F('sidebar', 'Sidebar width is user-resizable and persisted',
    o ?? { value: 'unknown', evidence: 'extractor found nothing' },
    { value: 'SidebarResizeHandle + persisted sidebarWidth (batch M)', evidence: 'src/renderer/src/components/layout/ResizeHandles.tsx' },
    o ? 'match' : 'unknown'))
}
{
  const o = orcaBotSearch()
  const m = mantaSidebarSearch()
  facts.push(F('sidebar', 'Bot list can be searched', o ?? { value: 'unknown', evidence: '' }, m,
    o && m.value.startsWith('yes') ? 'match' : 'differs'))
}
facts.push(F('sidebar', 'What the sidebar lists',
  { value: 'workspace/bot navigation with a bot chats tree (BotSidebarChats, BotSidebarOlderChats)', evidence: 'components/bots/' },
  { value: 'flat bot list + グループ section; conversations live in the bot panel 会話 tab', evidence: 'src/renderer/src/App.tsx' },
  'differs-by-design', 'Manta is a bot host only; Orca’s sidebar also carries the ADE workspace tree. Recorded in the panel-port batch. per-use: register#sidebar, register#tabs, register#panel'))
facts.push(F('chat', 'Model picker in the composer',
  { value: 'yes — structured chats offer a picker fed by per-provider catalogs', evidence: 'src/shared/agent-session/options/catalog-providers/' },
  { value: 'yes — model chip fed by live resolution (batch M)', evidence: 'src/renderer/src/App.tsx .model-chip' },
  'match'))
{
  const o = orcaEffort()
  facts.push(F('chat', 'Effort (reasoning depth) picker',
    o ?? { value: 'unknown', evidence: '' },
    { value: 'yes — one combined pill: model + effort (+ mode while on) in a single chip menu (batch BO)', evidence: 'src/renderer/src/App.tsx .model-chip' },
    o && o.value.startsWith('yes') ? 'match' : 'unknown'))
}
facts.push(F('chat', 'Permission mode is changeable per conversation',
  { value: 'yes — four modes with per-conversation stickiness', evidence: 'Orca docs / bot panel (gap audit S1)' },
  { value: 'yes — permission chip with four modes (batch E)', evidence: 'src/renderer/src/App.tsx .permission-chip' },
  'match'))
{
  const o = orcaPanelTabs()
  const m = mantaPanelTabs()
  facts.push(F('panel', 'Bot panel tabs / shape',
    o ?? { value: 'unknown', evidence: '' },
    m ?? { value: 'unknown', evidence: '' },
    'differs-by-design', 'Orca’s bot view is a mode of the shared right sidebar; Manta’s panel is bot-dedicated (panel-port batch, recorded). Batch AD aligned the tab set itself (activity / chats) and the Activity sections (state groups, automations, suggestions); the host difference remains. per-use: register#panel, register#tabs, register#sidebar'))
}
{
  const o = orcaRightSidebarWidth()
  // The Manta side is measured, not asserted (batch Q): the panel
  // gained its drag handle and persisted width in batch Q, so the
  // fact reads the tree the same way rule R6 does.
  const mantaResizable = /PanelResizeHandle/.test(mantaApp) && /panelWidth/.test(mantaApp)
  facts.push(F('panel', 'Panel width is user-resizable',
    o ?? { value: 'unknown', evidence: '' },
    mantaResizable
      ? { value: 'yes — PanelResizeHandle + persisted panelWidth (batch Q)', evidence: 'src/renderer/src/components/layout/ResizeHandles.tsx + panel/BotPanel.tsx' }
      : { value: 'no — fixed w-80 (320px), no resize handle, not persisted', evidence: 'src/renderer/src/components/layout/ResizeHandles.tsx + panel/BotPanel.tsx' },
    mantaResizable ? 'match' : 'differs', mantaResizable ? '' : 'Same hole as static rule R6.'))
}
{
  const o = orcaAccountsEntity()
  facts.push(F('settings', 'Accounts are a settings entity',
    o ?? { value: 'unknown', evidence: '' },
    { value: 'yes — first-class accounts page; bots reference an account (physical separation)', evidence: 'src/renderer/src/App.tsx settings nav アカウント' },
    'differs-by-design', 'The physical-separation invariant is Manta’s reason to exist; Orca deliberately has no account entity.'))
}
facts.push(F('settings', 'Where bot settings live',
  { value: 'bot settings open from the bot panel/sidebar (bot-settings-open.ts)', evidence: 'components/bots/bot-settings-open.ts' },
  { value: 'both hosts — the same per-bot settings render in the bot panel (settings place, batch AD) and in the settings shell', evidence: 'src/renderer/src/App.tsx renderBotSettings + BotPanel settings place' },
  'match', 'Batch AD (AE #8) ported Orca’s openBotSettingsPanel shape: one settings implementation, hosted by the panel place the gear/links were clicked in, plus the shell. per-use: register#sidebar, register#panel'))
{
  const o = orcaNewBotFields()
  facts.push(F('create', 'Creation dialog fields',
    o ?? { value: 'unknown', evidence: '' },
    { value: 'name, purpose, agent, permission, model, account (新規ログイン or existing); effort added by batch N', evidence: 'src/renderer/src/App.tsx NewBotDialog' },
    'differs-by-design', 'The account choice is the physical-separation invariant surfacing in the flow; the streamlined add-flow (batch: add-flow fix) keeps it to one select. per-use: register#dialog'))
}

{
  const o = orcaConversationTabs()
  const hasTabs = /ConversationTabs/.test(mantaApp)
  facts.push(F('chat', 'Conversation tabs above the chat area',
    o ?? { value: 'unknown', evidence: 'extractor found nothing' },
    hasTabs
      ? { value: 'yes — a conversation tab bar (batch T): the main conversation pinned first, opened side/group chats closable, the open set persisted per bot', evidence: 'src/renderer/src/components/sidebar/SidebarChrome.tsx ConversationTabs + lib/conversation-tabs.ts' }
      : { value: 'no conversation tab bar found', evidence: 'src/renderer/src/App.tsx' },
    hasTabs ? 'differs-by-design' : 'differs',
    'Same element, different scope: Orca’s strip is workspace-scoped, Manta’s is conversation-scoped (BENCHMARK §20). per-use: workspace surfaces = ADE-only, bot conversations = reflected (batch T), pinned bot home slot = reflected, right-panel sections = reflected, tab cycling / order = ADE-only. per-use: register#panel'))
}
{
  const o = orcaStatusBarUsage()
  const hasStrip = /UsageStrip/.test(mantaApp)
  facts.push(F('chat', 'Bottom status bar with account usage',
    o ?? { value: 'unknown', evidence: 'extractor found nothing' },
    hasStrip
      ? { value: 'yes — a bottom usage strip (batch T, h-8; anatomy batch AN) showing the selected bot’s account: ONE mini bar for the tightest window (≥80% turns amber, §20), then every window’s own segment — percent + its own reset duration — joined by " · ", plus reset-credit / credit-balance lines where the provider reports them; a click opens Settings → Accounts', evidence: 'src/renderer/src/components/usage/UsageStrip.tsx' }
      : { value: 'no bottom usage strip found', evidence: 'src/renderer/src/App.tsx' },
    hasStrip ? 'differs-by-design' : 'differs',
    'Orca’s bar is a general status bar with a provider roster; Manta’s strip is usage-only for the one selected bot (BENCHMARK §20). per-use: account usage = reflected (batch T), attention / notifications = reflected (dock badge + needs-you, batch E), source control = ADE-only, plugin segments = ADE-only, app status = not-adopted. per-use: register#badge'))
}

// ------------------------------------------- structural audit (batch T)
// The tabs miss of 2026-12-07: the audits classified a structural UI
// element wholesale ("No ADE tab strip") and the bot-conversation use
// was swept into the ADE bucket. Countermeasure: every structural
// element carries a per-use breakdown in docs/qa/structural-
// register.md, and any differs-by-design classification whose text
// mentions a structural element must carry that breakdown — inline
// (per-use: … naming at least two of the element's uses, or
// per-use: single-use — reason) or by reference (per-use:
// register#<element>). This audit scans compare-orca's own facts and
// every differs-by-design row of docs/qa/orca-settings-parity.md.
const STRUCTURAL_UI = [
  { id: 'tabs', patterns: [/\btabs?\b/i, /タブ/] },
  { id: 'status-bar', patterns: [/status bar/i, /ステータスバー/] },
  { id: 'sidebar', patterns: [/sidebar/i, /サイドバー/] },
  { id: 'panel', patterns: [/\bpanels?\b/i, /パネル/] },
  { id: 'dialog', patterns: [/\bdialogs?\b/i, /ダイアログ/] },
  { id: 'menu', patterns: [/\bmenus?\b/i, /メニュー/] },
  { id: 'search', patterns: [/\bsearch\b/i, /検索/] },
  { id: 'badge', patterns: [/\bbadges?\b/i, /バッジ/, /\bunread\b/i, /未読/] },
  // Batch X: the register grows past the original eight. Patterns stay
  // narrow on purpose — a broad pattern floods the parity ledger with
  // false mentions; a missed mention is cheaper than a noisy audit.
  { id: 'split-view', patterns: [/split view/i, /分割表示/] },
  { id: 'toast', patterns: [/\btoasts?\b/i, /トースト/] },
  { id: 'popover', patterns: [/\bpopovers?\b/i, /ポップオーバー/] },
  { id: 'composer', patterns: [/\bcomposer\b/i, /コンポーザ/] },
  { id: 'titlebar', patterns: [/titlebar/i, /タイトルバー/] },
  { id: 'drag-and-drop', patterns: [/drag[- ]and[- ]drop/i, /ドラッグ＆ドロップ/] },
  { id: 'empty-state', patterns: [/empty state/i, /空状態/] },
  { id: 'loading', patterns: [/\bloading\b/i, /ローディング/] },
  { id: 'os-notification', patterns: [/OS notifications?/i, /システム通知/] },
  { id: 'shortcuts', patterns: [/\bshortcuts?\b/i, /ショートカット/] }
]
const DISPOSITIONS = ['reflected', 'ADE-only', 'not-adopted', 'n/a']

function parseStructuralRegister(text) {
  const register = {}
  if (!text) return register
  let current = null
  for (const line of text.split('\n')) {
    const heading = /^##\s+([a-z-]+)\s*$/.exec(line.trim())
    if (heading) {
      current = heading[1]
      register[current] = register[current] ?? []
      continue
    }
    if (!current || !line.trim().startsWith('|')) continue
    const cells = line.split('|').slice(1, -1).map((c) => c.trim())
    if (cells.length < 2 || cells[0] === 'use' || /^-+$/.test(cells[0])) continue
    register[current].push({ use: cells[0], disposition: cells[1] })
  }
  return register
}

function structuralMentions(text) {
  return STRUCTURAL_UI.filter((el) => el.patterns.some((p) => p.test(text)))
}

function hasPerUseBreakdown(text, el, register) {
  const idx = text.indexOf('per-use:')
  if (idx < 0) return false
  const tail = text.slice(idx)
  if (/single-use/i.test(tail)) return true
  if (tail.includes(`register#${el.id}`)) return true
  const uses = (register[el.id] ?? []).map((row) =>
    row.use.toLowerCase().split(/\s+/).slice(0, 2).join(' ')
  )
  const named = uses.filter((u) => u && tail.toLowerCase().includes(u)).length
  return named >= 2
}

function auditStructural(register, entries) {
  const findings = []
  for (const el of STRUCTURAL_UI) {
    const rows = register[el.id]
    if (!rows || rows.length < 2) {
      findings.push({
        element: el.id,
        where: 'docs/qa/structural-register.md',
        problem: `register has no per-use breakdown for "${el.id}" (needs at least two uses)`
      })
      continue
    }
    for (const row of rows) {
      if (!DISPOSITIONS.some((d) => row.disposition.startsWith(d))) {
        findings.push({
          element: el.id,
          where: 'docs/qa/structural-register.md',
          problem: `use "${row.use}" carries no recognized disposition ("${row.disposition}")`
        })
      }
    }
  }
  for (const entry of entries) {
    for (const el of structuralMentions(entry.text)) {
      if (!hasPerUseBreakdown(entry.text, el, register)) {
        findings.push({
          element: el.id,
          where: entry.where,
          problem: `differs-by-design classification mentions "${el.id}" without a per-use breakdown: ${entry.text.slice(0, 160)}`
        })
      }
    }
  }
  return findings
}

function parityClassificationEntries(parityText) {
  const entries = []
  for (const line of (parityText ?? '').split('\n')) {
    if (!line.startsWith('|')) continue
    const cells = line.split('|').slice(1, -1).map((c) => c.trim())
    if (cells.length < 4 || cells[cells.length - 1] !== 'differs-by-design') continue
    entries.push({
      where: `docs/qa/orca-settings-parity.md: ${cells[0]}`,
      text: `${cells[0]} | ${cells[1]} | ${cells.slice(2, -1).join(' | ')}`
    })
  }
  return entries
}

if (process.argv.includes('--self-test')) {
  const fakeRegister = parseStructuralRegister(
    '## tabs\n\n| use | disposition | note |\n| --- | --- | --- |\n| workspace surfaces | ADE-only | x |\n| bot conversations | reflected | y |\n'
  )
  const cases = []
  const bare = auditStructural(fakeRegister, [
    { where: 'sample', text: 'Tab order | §1 General > Tabs | No ADE tab strip' }
  ])
  cases.push(['bare element-level classification is flagged', bare.some((f) => f.element === 'tabs' && /without a per-use/.test(f.problem))])
  cases.push(['incomplete register is flagged', bare.some((f) => /no per-use breakdown/.test(f.problem))])
  const referenced = auditStructural(fakeRegister, [
    { where: 'sample', text: 'Tab order | No ADE tab strip. per-use: register#tabs' }
  ])
  cases.push(['register reference satisfies the rule', !referenced.some((f) => /without a per-use/.test(f.problem))])
  const inline = auditStructural(fakeRegister, [
    { where: 'sample', text: 'Tabs | per-use: workspace surfaces = ADE-only, bot conversations = reflected' }
  ])
  cases.push(['inline breakdown naming two uses satisfies the rule', !inline.some((f) => /without a per-use/.test(f.problem))])
  let failed = 0
  for (const [name, ok] of cases) {
    console.log(`${ok ? 'ok' : 'FAIL'} - structural audit: ${name}`)
    if (!ok) failed++
  }
  process.exit(failed ? 1 : 0)
}

const structuralRegister = parseStructuralRegister(
  read(join(qaDocs, 'structural-register.md'))
)
const structuralFindings = auditStructural(structuralRegister, [
  ...facts
    .filter((f) => f.verdict === 'differs-by-design')
    .map((f) => ({
      where: `compare-orca fact [${f.surface}] ${f.fact}`,
      text: `${f.fact} | ${f.orca.value} | ${f.manta.value} | ${f.note ?? ''}`
    })),
  ...parityClassificationEntries(read(join(qaDocs, 'orca-settings-parity.md')))
])

// -------------------------------------------------------------- artifacts
const shot = (name) => (existsSync(join(uiShots, name)) ? name : null)
const surfaces = [
  {
    id: 'sidebar', title: 'サイドバー', mantaShot: shot('01-initial.png'),
    orcaVisual: existsSync(join(ORCA, 'docs/site/public/docs/ways-to-run-local-sidebar.png'))
      ? { path: join(ORCA, 'docs/site/public/docs/ways-to-run-local-sidebar.png'), caption: 'Orca docs-site screenshot of Orca’s app sidebar (ADE surface, from the clone’s docs — genuine, but not the Bot list)' }
      : null
  },
  { id: 'chat', title: 'チャット画面', mantaShot: shot('02-chat-claude-logged-in.png'), orcaVisual: null },
  { id: 'panel', title: 'ボットパネル', mantaShot: shot('34-panel-activity.png'), orcaVisual: null },
  { id: 'settings', title: '設定シェル', mantaShot: shot('30-settings-accounts.png'), orcaVisual: null },
  { id: 'create', title: 'Bot 作成ダイアログ', mantaShot: shot('04-bot-create-dialog.png'), orcaVisual: null }
]

const rel = (from, to) => relative(from, to).split('\\').join('/')
let md = `# Orca 対照チェックリスト（batch P, layer 3）\n\n生成: ${new Date().toISOString()}\nOrca clone: \`${ORCA}\`（起動はしていない。事実はソースからの抽出）\n\n`
for (const s of surfaces) {
  md += `## ${s.title}\n\n| 事実 | Orca | Manta | 判定 |\n|---|---|---|---|\n`
  for (const f of facts.filter((x) => x.surface === s.id)) {
    md += `| ${f.fact} | ${f.orca.value} | ${f.manta.value} | ${f.verdict} |\n`
  }
  const notes = facts.filter((x) => x.surface === s.id && x.note)
  for (const f of notes) md += `\n- ${f.fact}: ${f.note}\n`
  md += `\n`
}
md += `## 構造要素の per-use 監査（batch T）\n\n`
md += structuralFindings.length
  ? structuralFindings.map((f) => `- ⚠ [${f.element}] ${f.where} — ${f.problem}\n`).join('')
  : `問題なし: 全ての differs-by-design 分類が、言及した構造要素について per-use 分解（docs/qa/structural-register.md）を備えている。\n`
writeFileSync(join(qaDocs, 'orca-compare.md'), md)

let html = `<!doctype html>\n<meta charset="utf-8">\n<title>Manta ↔ Orca contact sheet</title>\n<style>body{font-family:system-ui;background:#111;color:#eee}table{border-collapse:collapse}td{vertical-align:top;padding:8px;border:1px solid #444}img{max-width:520px;display:block}.cap{font-size:12px;color:#bbb;max-width:520px}</style>\n<h1>Manta ↔ Orca contact sheet</h1>\n<p>Manta captures come from the ui-check harness on this VM. Orca is never launched; where the clone holds no genuine screenshot of a surface, the Orca side shows the source-derived checklist verdicts instead — nothing is fabricated.</p>\n<table>\n<tr><th>Surface</th><th>Manta</th><th>Orca</th></tr>\n`
for (const s of surfaces) {
  const mantaImg = s.mantaShot
    ? `<img src="${rel(qaDocs, join(uiShots, s.mantaShot))}"><div class="cap">Manta — ui-check/shots/${s.mantaShot}</div>`
    : '<div class="cap">Manta capture missing — run sh ~/workspace/manta/ui-check/run.sh</div>'
  const orcaCell = s.orcaVisual
    ? `<img src="${rel(qaDocs, s.orcaVisual.path)}"><div class="cap">${s.orcaVisual.caption}</div>`
    : `<div class="cap">No genuine Orca screenshot of this surface exists in the clone. See orca-compare.md for the source-derived checklist (${facts.filter((f) => f.surface === s.id).map((f) => `${f.fact}: ${f.verdict}`).join('; ')}).</div>`
  html += `<tr><td>${s.title}</td><td>${mantaImg}</td><td>${orcaCell}</td></tr>\n`
}
html += '</table>\n'
writeFileSync(join(qaDocs, 'contact-sheet.html'), html)
writeFileSync(reportPath, JSON.stringify({ generatedAt: new Date().toISOString(), facts, structuralFindings }, null, 2) + '\n')

const differs = facts.filter((f) => f.verdict === 'differs')
console.log(`[compare] ${facts.length} facts, ${differs.length} plain differs`)
for (const f of differs) console.log(`  differs [${f.surface}] ${f.fact}`)
console.log(`[compare] structural audit: ${structuralFindings.length} findings`)
for (const f of structuralFindings) console.log(`  structural [${f.element}] ${f.where} — ${f.problem}`)
process.exit(0)
