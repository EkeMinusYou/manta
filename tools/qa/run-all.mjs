#!/usr/bin/env node
// Manta QA surface loop (batch P) — one command, three layers:
//
//   node tools/qa/run-all.mjs
//
//   1. surface-rules.mjs  — static surface rules over the renderer source
//   2. journeys.mjs       — first-time-user walk-throughs on the built app
//   3. compare-orca.mjs   — fact checklist + contact sheet vs Orca
//
// and writes the dated hole list to docs/qa/holes-YYYY-MM-DD.md with every
// hole classified:
//   small-fix          copy / label / size class — fixed in the next batch
//                      without asking the owner (see docs/qa/README.md)
//   needs-batch        a real behavior/structure gap for a future batch
//   real-machine-only  cannot be proven in the fixture environment
//
// Exit code is 0 when the machinery ran (holes are data, not failure);
// non-zero only when a layer itself failed to run.

import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const scaffoldRoot = resolve(here, '..', '..')
const qaDocs = join(scaffoldRoot, 'docs', 'qa')
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo' }).format(new Date())

// A crashed layer can exit 1 just like a successful scan with findings.
// Require output from this invocation before accepting that exit status.
function run(script, report, args = []) {
  const dir = mkdtempSync(join(tmpdir(), 'manta-qa-'))
  try {
    const path = report && join(dir, report)
    const result = spawnSync(process.execPath, [join(here, script), ...args, ...(path ? ['--json', path] : [])], {
      encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 15 * 60 * 1000
    })
    if (result.error) throw result.error
    if (result.stderr) process.stderr.write(result.stderr)
    if (report) process.stdout.write(result.stdout)
    else console.log(result.stdout.trim().split('\n').pop())
    if (result.status !== 0 && !(report && result.status === 1)) {
      throw new Error(`${script} failed (${result.signal ?? result.status})`)
    }
    if (!report) return
    const raw = readFileSync(path, 'utf8')
    const data = JSON.parse(raw)
    const findings = data.unexplained ?? data.holes
    if (data.harnessError || (result.status === 1 && !findings?.length)) {
      throw new Error(`${script} failed: ${data.harnessError || 'no findings reported'}`)
    }
    if (script !== 'surface-rules.mjs') writeFileSync(join(here, report), raw)
    return data
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

console.log('=== layer 1: surface rules')
const findings = run('surface-rules.mjs', 'findings.json')
run('surface-rules.mjs', null, ['--self-test'])

console.log('=== layer 2: journeys')
const journeyData = run('journeys.mjs', 'journeys-results.json')

console.log('=== layer 3: Orca comparison')
const compareData = run('compare-orca.mjs', 'compare-results.json')

// ------------------------------------------------------- classification
const holes = []
for (const f of findings.unexplained) {
  holes.push({
    cls: f.rule === 'R6' ? 'needs-batch' : 'small-fix',
    source: `static ${f.rule}`,
    title: f.message,
    where: `${f.file}:${f.line}`,
    detail: f.snippet
  })
}
for (const h of journeyData?.holes ?? []) {
  let cls = 'needs-batch'
  if (h.kind === 'label-not-japanese' || h.kind === 'no-label') cls = 'small-fix'
  if (h.kind === 'step-error' && /timed out|timeout/i.test(h.detail)) cls = 'real-machine-only'
  // A live dispatch cannot complete in the fixture environment: the
  // fixture project paths are Mac paths that do not exist on this VM
  // and the fixture CLI shim waits at a sign-in URL. Whether feedback
  // arrives promptly on a real dispatch is a real-machine question.
  if (h.journey === 'e' && /submit the dispatch/.test(h.step)) {
    cls = 'real-machine-only'
    h.detail += ' [fixture では実 dispatch が完了しない: プロジェクトパスは Mac 上のもので VM には無く、CLI shim はサインイン URL で待機する]'
  }
  holes.push({
    cls, source: `journey ${h.journey}`,
    title: `${h.kind} at step 「${h.step}」`,
    where: `journey ${h.journey} / ${h.step}`,
    detail: h.detail + (h.capture ? ` (captures: docs/qa/shots/${h.capture}-before.png, -after.png)` : '')
  })
}
for (const f of compareData?.facts ?? []) {
  if (f.verdict === 'differs') {
    holes.push({
      cls: 'needs-batch', source: 'orca-compare',
      title: `${f.fact} — Orca: ${f.orca.value} / Manta: ${f.manta.value}`,
      where: `surface: ${f.surface}`,
      detail: f.note ?? ''
    })
  }
}
for (const f of compareData?.structuralFindings ?? []) {
  holes.push({
    cls: 'needs-batch', source: 'structural-audit',
    title: f.problem,
    where: f.where,
    detail: '構造要素は use ごとに分解してから分類する（docs/qa/structural-register.md、batch T の教訓）'
  })
}

const byClass = { 'small-fix': [], 'needs-batch': [], 'real-machine-only': [] }
for (const h of holes) byClass[h.cls].push(h)

let md = `# 穴リスト ${today}（batch P: qa:surface）\n\n`
md += `生成: ${new Date().toISOString()} — \`node tools/qa/run-all.mjs\`\n\n`
md += `## サマリ\n\n| 分類 | 件数 |\n|---|---|\n`
for (const cls of Object.keys(byClass)) md += `| ${cls} | ${byClass[cls].length} |\n`
md += `| allowlist で説明済み（穴ではない） | ${findings.explained.length} |\n`
if (journeyData?.harnessError) md += `\n⚠ ジャーニーのハーネス自体が失敗した: ${journeyData.harnessError}\n`
md += `\n分類の意味: small-fix = 文言・ラベル・サイズ級（次のバッチで確認なしに直す） / needs-batch = 振る舞い・構造の不足（バッチ化する） / real-machine-only = フィクスチャ環境では証明できない（実機確認が要る）。\n`

const section = (cls, heading) => {
  if (!byClass[cls].length) return
  md += `\n## ${heading}（${byClass[cls].length}）\n\n`
  byClass[cls].forEach((h, i) => {
    md += `${i + 1}. **[${h.source}]** ${h.title}\n   - 場所: \`${h.where}\`\n   - 詳細: ${h.detail}\n`
  })
}
section('small-fix', 'small-fix')
section('needs-batch', 'needs-batch')
section('real-machine-only', 'real-machine-only')

md += `\n## ジャーニー結果\n\n`
for (const j of journeyData?.journeys ?? []) {
  const bad = j.steps.filter((s) => !s.ok)
  md += `- (${j.id}) ${j.title}: ${j.steps.length - bad.length}/${j.steps.length} steps ok${bad.length ? ` — 失敗: ${bad.map((s) => s.step).join(', ')}` : ''}\n`
}
md += `\n## Orca 対照\n\n詳細は [orca-compare.md](./orca-compare.md) と [contact-sheet.html](./contact-sheet.html)。differs-by-design / manta-extra は穴に数えない。\n`
for (const f of compareData?.facts ?? []) {
  if (f.verdict === 'differs-by-design' || f.verdict === 'manta-extra') {
    md += `- [${f.surface}] ${f.fact}: ${f.verdict}${f.note ? ` — ${f.note}` : ''}\n`
  }
}
md += `\n## allowlist で説明済み\n\n`
for (const f of findings.explained) md += `- ${f.rule} ${f.file}:${f.line} — ${f.snippet}\n`
md += `\n（理由は tools/qa/allowlist.json に記録）\n`

const outPath = join(qaDocs, `holes-${today}.md`)
writeFileSync(outPath, md)
console.log(`\n[run-all] hole list written: ${outPath}`)
console.log(`[run-all] small-fix ${byClass['small-fix'].length} / needs-batch ${byClass['needs-batch'].length} / real-machine-only ${byClass['real-machine-only'].length} / explained ${findings.explained.length}`)
