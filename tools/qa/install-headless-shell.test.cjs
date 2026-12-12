// Installer contract, offline: the pinned release table shape, the
// ZIP extraction validation (traversal, links, wrong root, missing
// binary all install nothing), the installed check, and --check
// reporting. Downloads themselves are not exercised here; the size
// and SHA-256 verification runs before extraction in installShell.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const zlib = require('node:zlib')
const { spawnSync } = require('node:child_process')
const { tmpdir } = require('node:os')
const { join, dirname } = require('node:path')
const {
  VERSION, RELEASES, crc32, extractChromeZip, installedExecutable, shellExecutable
} = require('./install-headless-shell.cjs')

function buildZip(entries) {
  const locals = []
  const centrals = []
  let offset = 0
  for (const e of entries) {
    const name = Buffer.from(e.name)
    const body = e.body || Buffer.alloc(0)
    const stored = e.method === 8 ? zlib.deflateRawSync(body) : body
    const crc = crc32(body)
    const method = e.method || 0
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(e.flags || 0, 6)
    local.writeUInt16LE(method, 8)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(stored.length, 18)
    local.writeUInt32LE(body.length, 22)
    local.writeUInt16LE(name.length, 26)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE((3 << 8) | 20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(e.flags || 0, 8)
    central.writeUInt16LE(method, 10)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(stored.length, 20)
    central.writeUInt32LE(body.length, 24)
    central.writeUInt16LE(name.length, 28)
    central.writeUInt32LE(((e.unixMode || 0) << 16) >>> 0, 38)
    central.writeUInt32LE(offset, 42)
    locals.push(local, name, stored)
    centrals.push(Buffer.concat([central, name]))
    offset += local.length + name.length + stored.length
  }
  const cd = Buffer.concat(centrals)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(cd.length, 12)
  eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, cd, eocd])
}

const ROOT = 'chrome-headless-shell-mac-arm64/'
const EXEC = 0o100755
const REG = 0o100644

function fixture(t) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'manta-install98-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('pinned release table is complete for both mac platforms', () => {
  assert.match(VERSION, /^\d+\.\d+\.\d+\.\d+$/)
  for (const platform of ['mac-arm64', 'mac-x64']) {
    const release = RELEASES[platform]
    assert.ok(release, platform + ' pin exists')
    assert.match(release.sha256, /^[0-9a-f]{64}$/)
    assert.ok(release.bytes > 50 * 1024 * 1024, platform + ' size is plausible')
  }
})

test('extracts a well-formed archive with exec bit and content intact', t => {
  const dir = fixture(t)
  const zip = buildZip([
    { name: ROOT, unixMode: 0o40755 },
    { name: ROOT + 'chrome-headless-shell', body: Buffer.from('fake-binary'), unixMode: EXEC },
    { name: ROOT + 'lib/libfoo.dylib', body: Buffer.from('library'), unixMode: REG, method: 8 }
  ])
  const zipPath = join(dir, 'in.zip')
  fs.writeFileSync(zipPath, zip)
  const dest = join(dir, 'browser')
  extractChromeZip(zipPath, dest, 'mac-arm64')
  const binary = join(dest, 'chrome-headless-shell')
  assert.equal(fs.readFileSync(binary, 'utf8'), 'fake-binary')
  assert.notEqual(fs.statSync(binary).mode & 0o111, 0)
  assert.equal(fs.readFileSync(join(dest, 'lib/libfoo.dylib'), 'utf8'), 'library')
})

test('rejects traversal, links, foreign roots, encryption, and missing binary', t => {
  const dir = fixture(t)
  const cases = [
    [{ name: ROOT + '../evil', body: Buffer.from('x'), unixMode: REG }],
    [{ name: ROOT + 'link', body: Buffer.from('x'), unixMode: 0o120777 }],
    [{ name: 'other/chrome-headless-shell', body: Buffer.from('x'), unixMode: EXEC }],
    [{ name: ROOT + 'chrome-headless-shell', body: Buffer.from('x'), unixMode: EXEC, flags: 1 }],
    [{ name: ROOT + 'chrome-headless-shell', body: Buffer.from('x'), unixMode: EXEC, method: 99 }],
    [{ name: ROOT + 'libfoo.dylib', body: Buffer.from('x'), unixMode: REG }]
  ]
  cases.forEach((entries, i) => {
    const zipPath = join(dir, 'bad' + i + '.zip')
    fs.writeFileSync(zipPath, buildZip(entries))
    assert.throws(() => extractChromeZip(zipPath, join(dir, 'out' + i), 'mac-arm64'), /unsafe|malformed|does not contain/, 'case ' + i)
  })
})

test('installed check requires an executable file at the pinned path', t => {
  const dir = fixture(t)
  const root = join(dir, 'tools')
  const target = shellExecutable(root, 'mac-arm64')
  assert.equal(installedExecutable(root, 'mac-arm64'), undefined)
  fs.mkdirSync(dirname(target), { recursive: true })
  fs.writeFileSync(target, 'fake')
  assert.equal(installedExecutable(root, 'mac-arm64'), undefined, 'non-executable is not installed')
  fs.chmodSync(target, 0o755)
  assert.equal(installedExecutable(root, 'mac-arm64'), target)
})

test('--check reports missing and present installs without downloading', t => {
  const dir = fixture(t)
  const manhome = join(dir, '.manta')
  fs.mkdirSync(manhome, { recursive: true })
  const env = { PATH: process.env.PATH, HOME: dir, MANTA_HOME: manhome, TMPDIR: dir, OPENSSL_CONF: '/dev/null' }
  const script = join(__dirname, 'install-headless-shell.cjs')
  const missing = spawnSync(process.execPath, [script, '--check'], { encoding: 'utf8', env, timeout: 30000 })
  assert.equal(missing.status, 1, missing.stdout + missing.stderr)
  assert.match(missing.stdout, /NOT INSTALLED/)
  const platform = process.arch === 'x64' ? 'mac-x64' : 'mac-arm64'
  const target = shellExecutable(join(manhome, 'tools'), platform)
  fs.mkdirSync(dirname(target), { recursive: true })
  fs.writeFileSync(target, 'fake')
  fs.chmodSync(target, 0o755)
  const present = spawnSync(process.execPath, [script, '--check'], { encoding: 'utf8', env, timeout: 30000 })
  assert.equal(present.status, 0, present.stdout + present.stderr)
  assert.match(present.stdout, /headless shell: \//)
})
