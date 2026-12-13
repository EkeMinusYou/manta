#!/usr/bin/env node
// Host-side direct verification for the generic headless_run tool
// (#112 follow-up). Run on the host terminal OUTSIDE any Workspace
// access session, after `pnpm run build`:
//
//   pnpm run qa:headless-generic [spec.json] [out.png]
//   node tools/qa/headless-run-generic.cjs [spec.json] [out.png]
//
// Defaults to tools/qa/fixtures/headless-generic/sample.spec.json
// and writes the screenshot to out/headless-generic.png. The spec's
// `page` is resolved from this repo root. This drives the exact
// trusted launcher the MCP tool uses (toolLauncher from
// src/main/workspace-tools.ts) with the host-resolved dedicated
// shell -- no Workspace, no goWorkspace, no worker session. The
// dedicated shell is found from HEADLESS_SHELL (the host operator's
// own terminal choice), Manta's owned install under
// <MANTA_HOME>/tools/chrome-headless-shell (the same shape
// tools/qa/install-headless-shell.cjs writes), or the highest
//revision in the Playwright ms-playwright cache. Google Chrome is
// never used. Exit code is 0 only when the run reports ok:true.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const cp = require('node:child_process')

const repoRoot = fs.realpathSync(path.resolve(__dirname, '..', '..'))
const specPath = process.argv[2]
  ? path.resolve(process.argv[2])
  : path.join(repoRoot, 'tools/qa/fixtures/headless-generic/sample.spec.json')
const outPath = process.argv[3]
  ? path.resolve(process.argv[3])
  : path.join(repoRoot, 'out/headless-generic.png')
const spec = JSON.parse(fs.readFileSync(specPath, 'utf8'))

function isExec(p) {
  try { return fs.statSync(p).isFile() && (fs.statSync(p).mode & 0o111) !== 0 } catch { return false }
}
function versionCompare(a, b) {
  const pa = a.split('.').map(Number), pb = b.split('.').map(Number)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d) return d
  }
  return 0
}
function findShell() {
  // The env override must still name the dedicated shell binary
  // itself, never a full Chrome / everyday browser install: the
  // pass/fail judgment of this script is only meaningful for the
  // dedicated Headless Shell (same basename rule as
  // tools/qa/headless-shell.cjs).
  if (process.env.HEADLESS_SHELL && isExec(process.env.HEADLESS_SHELL) &&
      path.basename(process.env.HEADLESS_SHELL) === 'chrome-headless-shell') {
    return fs.realpathSync(process.env.HEADLESS_SHELL)
  }
  const suffix = process.arch === 'x64' ? 'mac-x64' : 'mac-arm64'
  const ownedBase = path.join(
    process.env.MANTA_HOME || path.join(os.homedir(), '.manta'),
    'tools/chrome-headless-shell', suffix)
  try {
    const versions = fs.readdirSync(ownedBase)
      .filter(n => /^\d+(\.\d+)+$/.test(n))
      .sort((a, b) => versionCompare(b, a))
    for (const v of versions) {
      const candidate = path.join(ownedBase, v, 'chrome-headless-shell')
      if (isExec(candidate)) return fs.realpathSync(candidate)
    }
  } catch { /* no owned install */ }
  const cache = path.join(os.homedir(), 'Library/Caches/ms-playwright')
  let best
  try {
    for (const name of fs.readdirSync(cache)) {
      const m = /^chromium_headless_shell-(\d+)$/.exec(name)
      if (!m) continue
      const candidate = path.join(cache, name, 'chrome-headless-shell-' + suffix, 'chrome-headless-shell')
      if (isExec(candidate) && (!best || Number(m[1]) > best.rev)) best = { rev: Number(m[1]), path: candidate }
    }
  } catch { /* no cache */ }
  return best?.path ? fs.realpathSync(best.path) : undefined
}

const shell = findShell()
if (!shell) {
  console.error('dedicated headless shell unavailable: no HEADLESS_SHELL, Manta-owned install, or Playwright-cache chrome-headless-shell found. Recovery: pnpm run qa:install-headless-shell')
  process.exit(2)
}

const load = require('jiti').createJiti(__filename, { fsCache: false })
const { toolLauncher } = load(path.join(repoRoot, 'src/main/workspace-tools.ts'))

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'manta-headless-generic-'))
try {
  const rootStat = fs.lstatSync(repoRoot)
  const policy = {
    roots: [{ path: repoRoot, dev: rootStat.dev, ino: rootStat.ino }],
    base: path.join(tmp, 'index'),
    temp: path.join(tmp, 'scratch'),
    reader: [],
    // Mirrors botRecords in src/main/opencode-workspace.ts.
    records: ['worktrees', 'workers', 'dispatches', 'gates', 'threads', 'account', 'attachments',
      'import', 'manta', 'permissions.json', 'queue.jsonl', 'schedules.json', 'schedule-runs.jsonl',
      'items.jsonl', 'items-seen.json', 'chats.json', 'soul-history.json'],
    browser: { shell }
  }
  fs.mkdirSync(policy.base)
  fs.mkdirSync(policy.temp)
  const launcherPath = path.join(tmp, 'tools.cjs')
  fs.writeFileSync(launcherPath, toolLauncher(policy))
  // Host spec files carry steps as an array (sample.spec.json);
  // accept the MCP tool's string form too, instead of double-encoding
  // it into an invalid steps payload.
  const args = { page: spec.page, steps: typeof spec.steps === 'string' ? spec.steps : JSON.stringify(spec.steps) }
  for (const k of ['viewport', 'theme', 'init', 'timeoutMs']) {
    if (spec[k] !== undefined) args[k] = String(spec[k])
  }
  const input = JSON.stringify({ id: 0, method: 'tools/call', params: { name: 'headless_run', arguments: args } }) + '\n'
  const r = cp.spawnSync(process.execPath, [launcherPath], { input, encoding: 'utf8', timeout: 120000, cwd: repoRoot })
  if (r.status !== 0) throw new Error('launcher failed: ' + String(r.stderr || r.stdout).slice(0, 400))
  const result = JSON.parse(r.stdout.trim().split('\n')[0]).result
  const text = result.content?.find(p => p.type === 'text')?.text || ''
  console.log(text)
  const img = result.content?.find(p => p.type === 'image')
  let verdict = result.isError ? 1 : 0
  if (img) {
    const png = Buffer.from(img.data, 'base64')
    fs.mkdirSync(path.dirname(outPath), { recursive: true })
    fs.writeFileSync(outPath, png)
    console.log('screenshot: ' + outPath)
    // The written PNG itself is part of the verdict: it must be a
    // real PNG whose dimensions match the launcher-reported
    // screenshot size (guards a corrupted/truncated image part
    // passing as a successful render).
    let reported = null
    try { reported = JSON.parse(text).screenshot } catch { /* verdict below */ }
    const isPng = png.length >= 24 &&
      [137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => png[i] === v)
    if (!isPng || !reported ||
        png.readUInt32BE(16) !== reported.width ||
        png.readUInt32BE(20) !== reported.height ||
        png.length !== reported.bytes) {
      console.error('screenshot verification failed: image part is not the reported PNG')
      verdict = 1
    }
  }
  // exitCode, not process.exit: process.exit() inside try skips the
  // finally cleanup and would leak the temp launcher/profile tree
  // on every host run (verified on this Node version).
  process.exitCode = verdict
} finally {
  fs.rmSync(tmp, { recursive: true, force: true })
}
