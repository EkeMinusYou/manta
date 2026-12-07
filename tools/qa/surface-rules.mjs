#!/usr/bin/env node
// Manta surface-rules checker (batch P, layer 1).
//
// The logic drivers prove behavior; they cannot see SURFACE holes — the
// class of bug the owner kept finding by hand (a bare 「について」 nav
// label, a fixed sidebar width, a stale model catalog, English copy
// leftovers, raw ids rendered in chips). This checker scans the renderer
// source for that class, with line-based heuristics:
//
//   R1 copy-outside-catalog user-visible copy hardcoded as a literal
//                          instead of resolving through the batch S
//                          string catalog (translate('…')): literals in
//                          attributes, JSX text, nav/section labels, and
//                          any Japanese-bearing literal in the renderer
//                          that is not a catalog call's key
//   R2 bare-label          settings nav labels / section titles that are
//                          bare or ambiguous (denylist: the 「について」
//                          class)
//   R3 missing-description <SettingsSection>/<SettingsGroup> used
//                          without a description= prop
//   R4 icon-button-label   icon-only <button>/<Button> with no
//                          aria-label, no title and no text child
//   R5 raw-id-in-jsx       a label lookup that falls back to rendering a
//                          raw id (modelChoice / effortChoice / .id /
//                          ${….model}) in JSX text
//   R6 fixed-layout-width  primary layout surfaces (sidebar, bot panel)
//                          hard-coded to a fixed width with no resize
//                          handle / persisted width in the tree
//   R7 main-copy-outside-catalog (in checkMainCopy below)
//   R8 catalog-integrity   every t('…')/translate('…') key used in src
//                          exists in BOTH catalogs, and the ja/en key
//                          sets of src/shared/locale-data.ts are equal
//
// Usage:
//   node tools/qa/surface-rules.mjs [--root <dir>] [--json <path>]
//   node tools/qa/surface-rules.mjs --self-test
//
// Exit code: 0 when every finding is explained by tools/qa/allowlist.json,
// 1 when unexplained findings remain. The self-test scans
// tools/qa/fixtures/known-bad.tsx in a synthetic tree and asserts every
// rule fires; the fixture is never part of a real scan (the scan root is
// src/renderer/src only).

import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const scaffoldRoot = resolve(here, '..', '..')
const ALLOWLIST_PATH = join(here, 'allowlist.json')

const hasJapanese = (s) => /[\u3040-\u30ff\u3400-\u9fff\uff66-\uff9f]/.test(s)
const englishWords = (s) => s.match(/[A-Za-z][A-Za-z'-]*/g) ?? []

function loadAllowlist() {
  if (!existsSync(ALLOWLIST_PATH)) return []
  try {
    return JSON.parse(readFileSync(ALLOWLIST_PATH, 'utf8')).entries ?? []
  } catch {
    return []
  }
}

function isAllowed(allowlist, finding) {
  return allowlist.some(
    (e) =>
      e.rule === finding.rule &&
      finding.file.endsWith(e.file) &&
      finding.snippet.includes(e.match)
  )
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (/\.tsx?$/.test(name)) out.push(p)
  }
  return out
}

const lineOf = (content, index) => content.slice(0, index).split('\n').length

// --- R1: copy outside the string catalog ------------------------------------
// Batch S moved every user-facing string into the shared catalog, keyed
// by its Japanese source string and resolved through translate('…').
// The hole class is now a BYPASS: copy written as a raw literal. Three
// shapes are scanned: (a) user-visible attributes carrying a literal,
// (b) JSX text nodes, (c) raw label arguments of nav items and section
// components, and (d) any line whose Japanese survives once the
// translate('…')/t('…') call spans are removed (a Japanese literal that
// is not a catalog key). English copy is caught by (a)/(b)/(c) as
// before; Japanese copy — invisible to the old English-only rule — is
// caught by all four.
// Only the KEY literal is stripped, not the whole call: the vars object
// of a multi-line call spans lines and carries nested braces, and a
// double-quoted key form exists too (long JSX copy the migration
// wrapped in translate("…")). What remains Japanese after stripping is
// a literal that never became a key.
const CATALOG_KEY = /\b(?:translate|t)\(\s*(?:'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")/g
function stripCatalogCalls(line) {
  return line.replace(CATALOG_KEY, '')
}
// Lines inside a /* … */ block are comments, not copy. Returns the set
// of line indexes (0-based) that sit inside a block comment; a line
// that opens or closes a block mid-line is approximated as code.
function blockCommentLines(lines) {
  const inside = new Set()
  let open = false
  lines.forEach((line, i) => {
    if (open) {
      inside.add(i)
      if (line.includes('*/')) open = false
      return
    }
    const at = line.indexOf('/*')
    if (at >= 0 && !line.slice(at).includes('*/')) open = true
  })
  return inside
}
function japaneseOutsideComment(line) {
  // Index of the first Japanese character that is not inside a //
  // comment (the codebase's Japanese comments are not copy).
  const commentAt = line.indexOf('//')
  const m = /[぀-ヿ一-鿿]/.exec(line)
  if (!m) return -1
  if (commentAt >= 0 && m.index > commentAt) return -1
  return m.index
}

function checkEnglishCopy(file, content, lines, findings) {
  const push = (line, snippet, why) =>
    findings.push({ rule: 'R1', file, line, snippet: snippet.trim().slice(0, 120), message: `User-facing copy outside the string catalog (${why}) — route it through translate('…')` })

  for (const m of content.matchAll(/(placeholder|title|aria-label|alt)\s*=\s*"([^"]*)"/g)) {
    const value = m[2]
    if (!value) continue
    if (hasJapanese(value)) {
      push(lineOf(content, m.index), m[0], `attribute ${m[1]}`)
      continue
    }
    const words = englishWords(value)
    if (words.length >= 2 || (words.length === 1 && words[0].length >= 4 && words[0] !== words[0].toUpperCase())) {
      push(lineOf(content, m.index), m[0], `attribute ${m[1]}`)
    }
  }
  // (d) Japanese literals that are not catalog keys, any renderer file.
  const commented = blockCommentLines(lines)
  lines.forEach((lineText, i) => {
    const trimmed = lineText.trim()
    if (commented.has(i) || trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) return
    if (japaneseOutsideComment(stripCatalogCalls(lineText)) >= 0) {
      push(i + 1, lineText, 'Japanese literal is not a catalog key')
    }
  })
  // JSX text and label arguments only make sense in .tsx files; in .ts
  // files the same regexes match generics and ternaries, not copy.
  if (file.endsWith('.tsx')) {
    for (const m of content.matchAll(/>\s*([^<>{}\n]+?)\s*</g)) {
      const text = m[1].trim()
      if (!text) continue
      // Code fragments (ternaries, comparisons, calls) are not copy.
      if (/[(){}?:;&|=]/.test(text) || text.includes('===') || text.includes('=>')) continue
      const line = lineOf(content, m.index)
      const sourceLine = (lines[line - 1] ?? '').trim()
      if (sourceLine.startsWith('//') || sourceLine.startsWith('*')) continue
      if (hasJapanese(text) || (englishWords(text).length >= 2 && text.length >= 4)) {
        push(line, text, 'JSX text')
      }
    }
    // Raw (non-catalog) label arguments only: the translate('…') form
    // is the catalog route and is checked by R8 instead.
    const labelPatterns = [
      /settingsNavItem\(\s*'[^']*'\s*,[\s\S]{0,120}?,\s*'([^']*)'\s*\)/g,
      /<(?:SettingsSection|SettingsGroup|PanelSection)\b[^>]*?\btitle="([^"]*)"/g
    ]
    for (const re of labelPatterns) {
      for (const m of content.matchAll(re)) {
        const label = m[1]
        if (!label) continue
        if (hasJapanese(label) || englishWords(label).length >= 1) {
          push(lineOf(content, m.index), m[0], 'nav/section label')
        }
      }
    }
  }
}

// --- R2: bare / ambiguous labels -------------------------------------------
const BARE_DENYLIST = new Set(['について', '設定', '詳細', '情報', 'その他', 'ホーム', 'タイトル', 'こちら'])
function checkBareLabels(file, content, findings) {
  // Labels arrive raw ('…') or catalog-routed (translate('…')); the
  // denylist applies to the resolved label either way.
  const labelPatterns = [
    /settingsNavItem\(\s*'[^']*'\s*,[\s\S]{0,120}?,\s*(?:translate\(\s*)?'([^']*)'/g,
    /<SettingsSection\b[^>]*?\btitle=(?:"([^"]*)"|\{translate\(\s*'([^']*)'\s*\))/g
  ]
  for (const re of labelPatterns) {
    for (const m of content.matchAll(re)) {
      const label = m[1] ?? m[2] ?? ''
      if (BARE_DENYLIST.has(label) || label.length <= 1) {
        findings.push({
          rule: 'R2', file, line: lineOf(content, m.index),
          snippet: m[0].trim().slice(0, 120),
          message: `Bare or ambiguous label 「${label}」 — a nav item / section title must say what it is about`
        })
      }
    }
  }
}

// --- R3: settings sections/groups without a description ---------------------
function openingTagSpan(content, start) {
  // From the '<' of the opening tag, find its closing '>' at brace depth 0
  // outside quotes (props here are string literals and simple values).
  let depth = 0
  let quote = null
  for (let i = start; i < Math.min(content.length, start + 1600); i++) {
    const c = content[i]
    if (quote) {
      if (c === quote) quote = null
      continue
    }
    if (c === '"' || c === "'" || c === '`') quote = c
    else if (c === '{') depth++
    else if (c === '}') depth--
    else if (c === '>' && depth === 0) return content.slice(start, i + 1)
  }
  return content.slice(start, start + 1600)
}

function checkDescriptions(file, content, findings) {
  for (const m of content.matchAll(/<(SettingsSection|SettingsGroup)\b/g)) {
    const span = openingTagSpan(content, m.index)
    if (!/\bdescription=/.test(span)) {
      const title = /\btitle="([^"]*)"/.exec(span)?.[1] ?? '(no literal title)'
      findings.push({
        rule: 'R3', file, line: lineOf(content, m.index),
        snippet: span.split('\n')[0].trim().slice(0, 120),
        message: `<${m[1]}> 「${title}」 has no description — the settings pattern is title + one line saying what the section does`
      })
    }
  }
}

// --- R4: icon-only buttons without a label ----------------------------------
function checkIconButtons(file, content, findings) {
  for (const m of content.matchAll(/<(button|Button)\b/g)) {
    const start = m.index
    const closeTag = m[1] === 'button' ? '</button>' : '</Button>'
    const end = content.indexOf(closeTag, start)
    if (end === -1 || end - start > 1600) continue
    const block = content.slice(start, end)
    const openEnd = block.indexOf('>')
    if (openEnd === -1) continue
    const openTag = block.slice(0, openEnd)
    if (/aria-label=|title=/.test(openTag)) continue
    const children = block.slice(openEnd + 1)
    // Strip nested tags and simple {expressions}; what remains is text.
    const textOnly = children.replace(/<[^>]+>/g, '').replace(/\{[^}]*\}/g, (expr) => {
      // An expression child that is not just an icon component may render
      // text (e.g. {bot.name}); only treat pure icon-ish expressions as
      // textless to keep the noise down.
      return /^[{(<\s]*[A-Z][\w.]*\b/.test(expr) && !/\./.test(expr) ? '' : 'x'
    })
    if (textOnly.trim().length > 0) continue
    const iconSized = /size="icon/.test(openTag) || /size-\d/.test(children)
    if (!iconSized) continue
    findings.push({
      rule: 'R4', file, line: lineOf(content, start),
      snippet: openTag.split('\n').slice(0, 2).join(' ').trim().slice(0, 120),
      message: 'Icon-only button with no aria-label, title, or text — a screen reader (and a confused owner) gets nothing'
    })
  }
}

// --- R5: raw ids rendered in JSX text ---------------------------------------
function checkRawIds(file, content, lines, findings) {
  const patterns = [
    { re: /\?\?\s*[A-Za-z_$][\w.]*\.(modelChoice|effortChoice)\b/g, why: 'label lookup falls back to the raw value' },
    { re: /\$\{\s*[A-Za-z_$][\w.]*\.(model|modelId)\s*\}/g, why: 'raw model id interpolated into visible text' },
    { re: /\{\s*[A-Za-z_$][\w.]*\.id\s*\}/g, why: 'raw .id rendered as JSX text' }
  ]
  lines.forEach((lineText, i) => {
    for (const { re, why } of patterns) {
      re.lastIndex = 0
      const m = re.exec(lineText)
      if (!m) continue
      // React keys, data-* attributes and object/template construction
      // are not rendered text; only a brace that sits in JSX text
      // position (after a tag, or standing alone as a child) counts.
      if (why.includes('.id')) {
        const before = lineText.slice(0, m.index)
        if (
          /(key|value|data-[\w-]+|id)\s*=\s*$/.test(before) ||
          before.includes('`') ||
          /(key|id)\s*:/.test(before) ||
          /^\s*(const|let|var)\b/.test(lineText)
        ) {
          continue
        }
      }
      findings.push({
        rule: 'R5', file, line: i + 1,
        snippet: lineText.trim().slice(0, 120),
        message: `Raw id in user-visible text (${why}) — resolve it to a label, or fall back to a Japanese word`
      })
    }
  })
}

// --- R6: fixed widths on primary layout surfaces ----------------------------
// Curated surfaces: the app sidebar and the right Bot panel. A surface is
// fine only when the tree also carries its resize/persistence mechanism.
function checkLayoutWidths(files, findings) {
  const all = files.map((f) => ({ file: f.path, content: f.content }))
  const joined = all.map((f) => f.content).join('\n')

  const panelFile = all.find((f) => f.content.includes('bot-panel'))
  if (panelFile) {
    const idx = panelFile.content.indexOf('bot-panel')
    const lineText = panelFile.content.slice(0, idx).split('\n').length
    const classMatch = /bot-panel[^"]*?\b(w-\d+)\b/.exec(panelFile.content.slice(idx, idx + 200))
    if (classMatch && !/panelWidth|PanelResizeHandle/.test(joined)) {
      findings.push({
        rule: 'R6', file: panelFile.file, line: lineText,
        snippet: `bot-panel … ${classMatch[1]}`,
        message: `Bot panel is fixed at ${classMatch[1]} with no resize handle or persisted width in the tree (the sidebar got one in batch M; the panel did not)`
      })
    }
  }

  const sidebarFile = all.find((f) => /sidebarWidth/.test(f.content))
  if (sidebarFile && !/SidebarResizeHandle/.test(joined)) {
    const idx = sidebarFile.content.indexOf('sidebarWidth')
    findings.push({
      rule: 'R6', file: sidebarFile.file, line: sidebarFile.content.slice(0, idx).split('\n').length,
      snippet: 'sidebarWidth (state only)',
      message: 'Sidebar width exists as state but no SidebarResizeHandle is rendered — the width cannot be changed by the user'
    })
  }
}

// --- R7: main-process copy outside the string catalog -----------------------
// (batch R, BUG 3; redefined batch S) The renderer scan cannot see the
// strings main emits as session-event messages and notices — the class
// that shipped an English turn-stopped notice and English session-open
// failures to a Japanese UI. Since batch S those strings resolve
// through the catalog via t('…'); the hole class is now a bypass in
// EITHER language. The scan covers (a) `message:` / `notice:` / `text:`
// string literals in src/main carrying Japanese or sentence-like
// English (three or more words), and (b) any line whose Japanese
// survives once t('…') call spans are removed. Protocol strings
// (JSON-RPC error objects) and agent-facing orchestration copy are
// allowlisted with their reasons.
function checkMainCopy(file, content, findings) {
  const push = (line, snippet) =>
    findings.push({
      rule: 'R7', file, line, snippet: snippet.trim().slice(0, 120),
      message: 'Main-process user-facing copy outside the string catalog — route it through t(\'…\')'
    })
  const patterns = [
    /(?:message|notice|text):\s*'([^'\n]*)'/g,
    /(?:message|notice|text):\s*`([^`\n]*)`/g
  ]
  for (const re of patterns) {
    for (const m of content.matchAll(re)) {
      const value = m[1]
      if (!value) continue
      if (hasJapanese(value) || englishWords(value).length >= 3) push(lineOf(content, m.index), m[0])
    }
  }
  const lines = content.split('\n')
  const commented = blockCommentLines(lines)
  lines.forEach((lineText, i) => {
    const trimmed = lineText.trim()
    if (commented.has(i) || trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) return
    if (japaneseOutsideComment(stripCatalogCalls(lineText)) >= 0) {
      push(i + 1, lineText)
    }
  })
}

// --- R8: catalog integrity --------------------------------------------------
// Every key the code asks for must exist in BOTH languages — a missing
// key silently falls back to the Japanese source string, which in an
// English UI is exactly the leak batch S exists to prevent — and the
// ja/en key sets must be identical. The catalog file is generated
// (one "key": "value" entry per line), so keys are extracted line-wise
// and JSON-unescaped; used keys come from t('…')/translate('…') call
// sites across src (the same extraction driver-batchS verifies).
function catalogKeys(catalogText, blockStart, blockEnd) {
  const lines = catalogText.split('\n').slice(blockStart, blockEnd)
  const keys = new Set()
  for (const line of lines) {
    const m = /^\s*"((?:[^"\\]|\\.)*)"\s*:/.exec(line)
    if (m) {
      try { keys.add(JSON.parse(`"${m[1]}"`)) } catch { /* not an entry line */ }
    }
  }
  return keys
}

export function scanCatalog(srcRoot) {
  const findings = []
  const catalogPath = join(srcRoot, 'shared', 'locale-data.ts')
  if (!existsSync(catalogPath)) {
    findings.push({
      rule: 'R8', file: relative(scaffoldRoot, catalogPath), line: 1,
      snippet: '(catalog file missing)',
      message: 'String catalog src/shared/locale-data.ts not found'
    })
    return findings
  }
  const catalogText = readFileSync(catalogPath, 'utf8')
  const catalogLines = catalogText.split('\n')
  const jaAt = catalogLines.findIndex((l) => /^export const ja\b/.test(l))
  const enAt = catalogLines.findIndex((l) => /^export const en\b/.test(l))
  const jaKeys = catalogKeys(catalogText, jaAt, enAt)
  const enKeys = catalogKeys(catalogText, enAt, catalogLines.length)
  const rel = relative(scaffoldRoot, catalogPath)
  const onlyJa = [...jaKeys].filter((k) => !enKeys.has(k))
  const onlyEn = [...enKeys].filter((k) => !jaKeys.has(k))
  if (onlyJa.length || onlyEn.length) {
    findings.push({
      rule: 'R8', file: rel, line: (enAt >= 0 ? enAt : jaAt) + 1,
      snippet: `ja ${jaKeys.size} keys / en ${enKeys.size} keys; ja-only: ${onlyJa.slice(0, 3).join(' · ') || '—'}; en-only: ${onlyEn.slice(0, 3).join(' · ') || '—'}`,
      message: 'Catalog key sets differ between ja and en — every key must exist in both languages'
    })
  }
  const usedRe = /\b(?:t|translate)\(\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)")/g
  for (const p of walk(srcRoot)) {
    if (p === catalogPath) continue
    const content = readFileSync(p, 'utf8')
    for (const m of content.matchAll(usedRe)) {
      const key = (m[1] ?? m[2]).replace(/\\'/g, "'").replace(/\\"/g, '"').replace(/\\n/g, '\n')
      if (!jaKeys.has(key) || !enKeys.has(key)) {
        findings.push({
          rule: 'R8', file: relative(scaffoldRoot, p), line: lineOf(content, m.index),
          snippet: m[0].trim().slice(0, 120),
          message: `Catalog key used in code is missing from ${!jaKeys.has(key) ? 'ja' : 'en'}: 「${key.slice(0, 60)}」`
        })
      }
    }
  }
  findings.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line)
  return findings
}

export function scanMainTree(rootDir) {
  const files = walk(rootDir).map((p) => ({
    path: relative(scaffoldRoot, p),
    content: readFileSync(p, 'utf8')
  }))
  const findings = []
  for (const f of files) checkMainCopy(f.path, f.content, findings)
  findings.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line)
  return findings
}

export function scanTree(rootDir) {
  const files = walk(rootDir).map((p) => ({
    path: relative(scaffoldRoot, p),
    abs: p,
    content: readFileSync(p, 'utf8'),
    lines: readFileSync(p, 'utf8').split('\n')
  }))
  const findings = []
  for (const f of files) {
    checkEnglishCopy(f.path, f.content, f.lines, findings)
    checkBareLabels(f.path, f.content, findings)
    checkDescriptions(f.path, f.content, findings)
    checkIconButtons(f.path, f.content, findings)
    checkRawIds(f.path, f.content, f.lines, findings)
  }
  checkLayoutWidths(files, findings)
  findings.sort((a, b) => a.rule.localeCompare(b.rule) || a.file.localeCompare(b.file) || a.line - b.line)
  return findings
}

function selfTest() {
  // Build a synthetic tree: the known-bad fixture as its only renderer
  // file, then assert every rule fires at least once.
  const tmp = join(here, '.self-test-tree')
  mkdirSync(join(tmp, 'src', 'renderer', 'src'), { recursive: true })
  writeFileSync(
    join(tmp, 'src', 'renderer', 'src', 'known-bad.tsx'),
    readFileSync(join(here, 'fixtures', 'known-bad.tsx'), 'utf8')
  )
  mkdirSync(join(tmp, 'src', 'main'), { recursive: true })
  writeFileSync(
    join(tmp, 'src', 'main', 'known-bad-main.ts'),
    readFileSync(join(here, 'fixtures', 'known-bad-main.ts'), 'utf8')
  )
  // R8 seed: a minimal catalog whose ja side carries a key the en side
  // lacks, while known-bad.tsx asks for a key neither side has.
  mkdirSync(join(tmp, 'src', 'shared'), { recursive: true })
  writeFileSync(
    join(tmp, 'src', 'shared', 'locale-data.ts'),
    [
      'export const ja: Record<string, string> = {',
      '  "保存": "保存",',
      '  "テスト節": "テスト節"',
      '}',
      'export const en: Record<string, string> = {',
      '  "保存": "Save"',
      '}',
      ''
    ].join('\n')
  )
  const findings = [
    ...scanTree(join(tmp, 'src', 'renderer', 'src')),
    ...scanMainTree(join(tmp, 'src', 'main')),
    ...scanCatalog(join(tmp, 'src'))
  ]
  rmSync(tmp, { recursive: true, force: true })
  const byRule = {}
  for (const f of findings) byRule[f.rule] = (byRule[f.rule] ?? 0) + 1
  const expected = ['R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7', 'R8']
  const missing = expected.filter((r) => !byRule[r])
  console.log('[self-test] findings per rule:', JSON.stringify(byRule))
  for (const f of findings) console.log(`  ${f.rule} ${f.file}:${f.line} — ${f.message}`)
  if (missing.length) {
    console.error(`[self-test] FAIL: rules that did not fire on the seeded fixture: ${missing.join(', ')}`)
    process.exit(1)
  }
  console.log('[self-test] PASS: every rule fires on its seeded violation')
}

function main() {
  const args = process.argv.slice(2)
  if (args.includes('--self-test')) {
    selfTest()
    return
  }
  const rootIdx = args.indexOf('--root')
  const scanRoot = rootIdx >= 0 ? resolve(args[rootIdx + 1]) : join(scaffoldRoot, 'src', 'renderer', 'src')
  const jsonIdx = args.indexOf('--json')
  const findings = [
    ...scanTree(scanRoot),
    ...scanMainTree(join(scaffoldRoot, 'src', 'main')),
    ...scanCatalog(join(scaffoldRoot, 'src'))
  ]
  const allowlist = loadAllowlist()
  const explained = []
  const unexplained = []
  for (const f of findings) (isAllowed(allowlist, f) ? explained : unexplained).push(f)

  for (const f of unexplained) console.log(`${f.rule} ${f.file}:${f.line} — ${f.message}\n    ${f.snippet}`)
  console.log(`\n[surface-rules] ${unexplained.length} unexplained finding(s), ${explained.length} allowlisted (see tools/qa/allowlist.json)`)
  if (jsonIdx >= 0) {
    writeFileSync(args[jsonIdx + 1], JSON.stringify({ unexplained, explained }, null, 2) + '\n')
  }
  process.exit(unexplained.length ? 1 : 0)
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  main()
}
