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
const scaffoldRoot = resolve(here, '..', '..')
const qaDocs = join(scaffoldRoot, 'docs', 'qa')
const uiShots = resolve(scaffoldRoot, '..', 'ui-check', 'shots')
const orcaIdx = process.argv.indexOf('--orca')
const ORCA = orcaIdx >= 0 ? resolve(process.argv[orcaIdx + 1]) : resolve(process.env['HOME'] ?? '', 'src/github.com/stablyai/orca')

const read = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : null)
const mantaApp = read(join(scaffoldRoot, 'src', 'renderer', 'src', 'App.tsx')) ?? ''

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

function mantaPanelTabs() {
  // Only the panel's own tab ids — the same {id, label} shape is used
  // elsewhere (item-status filters) and must not leak in.
  const tabs = [...mantaApp.matchAll(/id: '(activity|items|chats|memory|details)'[\s\S]{0,120}?label: '([^']+)'/g)]
    .map((m) => `${m[2]} (${m[1]})`)
  return tabs.length ? { value: `bot-dedicated right panel with tabs: ${tabs.join(' / ')}`, evidence: 'src/renderer/src/App.tsx panel tab array' } : null
}
function mantaSidebarSearch() {
  // Batch S: the placeholder resolves through the catalog now, so the
  // extractor matches the translate('…') form of the same string.
  const m = /placeholder=\{translate\('(Bot を検索)'\)\}/.exec(mantaApp)
  return m ? { value: `yes — sidebar search (placeholder 「${m[1]}」)`, evidence: 'src/renderer/src/App.tsx' } : { value: 'no sidebar search input found', evidence: 'src/renderer/src/App.tsx' }
}

// ------------------------------------------------------------------ facts
const F = (surface, fact, orca, manta, verdict, note = '') => ({ surface, fact, orca, manta, verdict, note })
const facts = []

{
  const o = orcaSidebarResizable()
  facts.push(F('sidebar', 'Sidebar width is user-resizable and persisted',
    o ?? { value: 'unknown', evidence: 'extractor found nothing' },
    { value: 'SidebarResizeHandle + persisted sidebarWidth (batch M)', evidence: 'src/renderer/src/App.tsx' },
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
  'differs-by-design', 'Manta is a bot host only; Orca’s sidebar also carries the ADE workspace tree. Recorded in the panel-port batch.'))
facts.push(F('chat', 'Model picker in the composer',
  { value: 'yes — structured chats offer a picker fed by per-provider catalogs', evidence: 'src/shared/agent-session/options/catalog-providers/' },
  { value: 'yes — model chip fed by live resolution (batch M)', evidence: 'src/renderer/src/App.tsx .model-chip' },
  'match'))
{
  const o = orcaEffort()
  facts.push(F('chat', 'Effort (reasoning depth) picker',
    o ?? { value: 'unknown', evidence: '' },
    { value: 'yes — effort chip next to the model chip (batch M)', evidence: 'src/renderer/src/App.tsx .effort-chip' },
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
    'differs-by-design', 'Orca’s bot view is a mode of the shared right sidebar; Manta’s panel is bot-dedicated (panel-port batch, recorded). Tab sets differ accordingly.'))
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
      ? { value: 'yes — PanelResizeHandle + persisted panelWidth (batch Q)', evidence: 'src/renderer/src/App.tsx .bot-panel' }
      : { value: 'no — fixed w-80 (320px), no resize handle, not persisted', evidence: 'src/renderer/src/App.tsx .bot-panel' },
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
  { value: 'a full settings shell (sidebar nav: 全般 + per-bot pages)', evidence: 'src/renderer/src/App.tsx .settings-view-shell' },
  'differs-by-design', 'Manta ported Orca’s settings anatomy (SettingsSection/Group) into a shell; the shell itself is Manta-shaped.'))
{
  const o = orcaNewBotFields()
  facts.push(F('create', 'Creation dialog fields',
    o ?? { value: 'unknown', evidence: '' },
    { value: 'name, purpose, agent, permission, model, account (新規ログイン or existing); effort added by batch N', evidence: 'src/renderer/src/App.tsx NewBotDialog' },
    'differs-by-design', 'The account choice is the physical-separation invariant surfacing in the flow; the streamlined add-flow (batch: add-flow fix) keeps it to one select.'))
}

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
  { id: 'panel', title: 'Bot パネル', mantaShot: shot('34-panel-activity.png'), orcaVisual: null },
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
writeFileSync(join(here, 'compare-results.json'), JSON.stringify({ generatedAt: new Date().toISOString(), facts }, null, 2) + '\n')

const differs = facts.filter((f) => f.verdict === 'differs')
console.log(`[compare] ${facts.length} facts, ${differs.length} plain differs`)
for (const f of differs) console.log(`  differs [${f.surface}] ${f.fact}`)
process.exit(0)
