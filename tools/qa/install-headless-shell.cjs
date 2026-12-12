// Install Manta's dedicated Chromium Headless Shell (and the
// playwright-core copy the host-side QA launcher drives it with).
//
//   node tools/qa/install-headless-shell.cjs [--check|--shell-only|--pwcore-only]
//
// Run this on the host, in your own terminal, outside any Workspace
// access shell. It downloads the pinned Chrome for Testing
// chrome-headless-shell zip, verifies its exact size and SHA-256,
// extracts it with traversal/link/encryption checks, and publishes it
// atomically under <MANTA_HOME>/tools/chrome-headless-shell/. Nothing
// is executed during installation, and a failed check installs
// nothing. The dedicated Workspace tools find this install first
// (src/main/opencode-workspace.ts); the Playwright browser cache
// remains a fallback. Google Chrome is never used.
//
// Pins below (version, per-platform size and SHA-256) follow T3 Code's
// PreviewBrowser release table (MIT; see THIRD-PARTY-NOTICES.md).
// Update procedure: take the new version from Chrome for Testing's
// known-good versions list, record each platform zip's size and
// SHA-256 here, and never pin a shell below 156.0.8078.70 (the shell
// has no CRLSet; see T3's note in PreviewBrowser.ts).
const fs = require('node:fs')
const https = require('node:https')
const crypto = require('node:crypto')
const zlib = require('node:zlib')
const { spawnSync } = require('node:child_process')
const { join, dirname } = require('node:path')
const { homedir } = require('node:os')

const VERSION = '158.0.8127.88'
const PWCORE_VERSION = '1.64.1'
const RELEASES = {
  'mac-arm64': {
    bytes: 105060087,
    sha256: '69320f6869c4defbbdac8b8fa83aef65dc63975e83bbd06899b75dbea5c464b3'
  },
  'mac-x64': {
    bytes: 112314759,
    sha256: 'dc1ac31965cb2ec7794aed8c66127aceea304ae15353cd56fc4b8bde44091548'
  }
}

function platformName(platform = process.platform, arch = process.arch) {
  if (platform !== 'darwin') return undefined
  if (arch === 'arm64') return 'mac-arm64'
  if (arch === 'x64') return 'mac-x64'
  return undefined
}

function toolsRoot() {
  return join(process.env.MANTA_HOME || join(homedir(), '.manta'), 'tools')
}

function shellExecutable(root, platform, version = VERSION) {
  return join(root, 'chrome-headless-shell', platform, version, 'chrome-headless-shell')
}

function installedExecutable(root, platform, version = VERSION) {
  const executable = shellExecutable(root, platform, version)
  try {
    const stat = fs.statSync(executable)
    return stat.isFile() && (stat.mode & 0o111) !== 0 ? executable : undefined
  } catch { return undefined }
}

function pwcoreInstalled(root) {
  try {
    const pkg = JSON.parse(fs.readFileSync(join(root, 'playwright-core', 'package.json'), 'utf8'))
    return pkg.name === 'playwright-core' && pkg.version === PWCORE_VERSION
      ? join(root, 'playwright-core') : undefined
  } catch { return undefined }
}

// --- ZIP extraction with T3-style entry validation -------------------
// Central-directory reader (stored/deflate only). Rejects absolute or
// traversing names, non-regular/non-directory unix types (links,
// devices), encrypted entries, and anything outside the expected
// chrome-headless-shell-<platform>/ root. CRC and sizes are verified.

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(buffer) {
  let crc = 0xffffffff
  for (let i = 0; i < buffer.length; i++) crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function extractChromeZip(zipPath, destDir, platform) {
  const data = fs.readFileSync(zipPath)
  const fail = detail => new Error('unsafe or malformed archive: ' + detail)
  // Locate the End of Central Directory record.
  let eocd = -1
  for (let i = data.length - 22; i >= Math.max(0, data.length - 22 - 65536); i--) {
    if (data.readUInt32LE(i) === 0x06054b50) { eocd = i; break }
  }
  if (eocd < 0) throw fail('no end of central directory')
  const count = data.readUInt16LE(eocd + 10)
  const cdOffset = data.readUInt32LE(eocd + 16)
  if (count > 10000) throw fail('too many entries')
  fs.mkdirSync(destDir, { recursive: true })
  const rootPrefix = 'chrome-headless-shell-' + platform + '/'
  let total = 0
  let foundExecutable = false
  let pos = cdOffset
  for (let entry = 0; entry < count; entry++) {
    if (data.readUInt32LE(pos) !== 0x02014b50) throw fail('bad central directory entry')
    const flags = data.readUInt16LE(pos + 8)
    const method = data.readUInt16LE(pos + 10)
    const crc = data.readUInt32LE(pos + 16)
    const compSize = data.readUInt32LE(pos + 20)
    const uncompSize = data.readUInt32LE(pos + 24)
    const nameLen = data.readUInt16LE(pos + 28)
    const extraLen = data.readUInt16LE(pos + 30)
    const commentLen = data.readUInt16LE(pos + 32)
    const extAttrs = data.readUInt32LE(pos + 38)
    const localOffset = data.readUInt32LE(pos + 42)
    const name = data.toString('utf8', pos + 46, pos + 46 + nameLen)
    pos += 46 + nameLen + extraLen + commentLen
    const unixMode = extAttrs >>> 16
    const unixType = unixMode & 0o170000
    const isDirectory = name.endsWith('/')
    if ((flags & 1) !== 0) throw fail('encrypted entry ' + name)
    if (![0, 8].includes(method)) throw fail('unsupported compression for ' + name)
    if (unixType !== 0 && unixType !== (isDirectory ? 0o040000 : 0o100000)) throw fail('non-regular entry ' + name)
    if (!name.startsWith(rootPrefix)) throw fail('unexpected root for ' + name)
    const rel = name.slice(rootPrefix.length)
    if (rel.split('/').includes('..') || rel.startsWith('/') || rel.includes('\\')) throw fail('traversal in ' + name)
    total += uncompSize
    if (total > 2 * 1024 * 1024 * 1024) throw fail('archive too large')
    if (isDirectory || rel === '') {
      if (rel) fs.mkdirSync(join(destDir, rel), { recursive: true, mode: 0o755 })
      continue
    }
    const target = join(destDir, rel)
    if (!target.startsWith(destDir + '/')) throw fail('escape from ' + name)
    if (data.readUInt32LE(localOffset) !== 0x04034b50) throw fail('bad local header for ' + name)
    const localNameLen = data.readUInt16LE(localOffset + 26)
    const localExtraLen = data.readUInt16LE(localOffset + 28)
    const start = localOffset + 30 + localNameLen + localExtraLen
    const stored = data.subarray(start, start + compSize)
    const body = method === 8 ? zlib.inflateRawSync(stored) : Buffer.from(stored)
    if (body.length !== uncompSize) throw fail('size mismatch for ' + name)
    if (crc32(body) !== crc) throw fail('CRC mismatch for ' + name)
    fs.mkdirSync(dirname(target), { recursive: true })
    fs.writeFileSync(target, body, { flag: 'wx', mode: (unixMode & 0o777) || 0o644 })
    if (rel === 'chrome-headless-shell') foundExecutable = true
  }
  if (!foundExecutable) throw new Error('the archive does not contain chrome-headless-shell. Nothing was installed.')
  const binary = join(destDir, 'chrome-headless-shell')
  if ((fs.statSync(binary).mode & 0o111) === 0) fs.chmodSync(binary, 0o755)
}

// --- Downloads --------------------------------------------------------

function download(url, destFile, expected) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash(expected.hash === 'sha512' ? 'sha512' : 'sha256')
    let bytes = 0
    const out = fs.createWriteStream(destFile, { flags: 'wx', mode: 0o600 })
    const cleanup = err => { out.destroy(); fs.rmSync(destFile, { force: true }); reject(err) }
    const attempt = (target, redirects) => {
      const req = https.get(target, { headers: { 'user-agent': 'manta-headless-install' } }, res => {
        if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirects < 5) {
          res.resume()
          attempt(new URL(res.headers.location, target).toString(), redirects + 1)
          return
        }
        if (res.statusCode !== 200) { res.resume(); cleanup(new Error('download failed: HTTP ' + res.statusCode + ' from ' + target)); return }
        res.on('data', chunk => { bytes += chunk.length; hash.update(chunk) })
        res.on('error', cleanup)
        res.pipe(out)
        out.on('error', cleanup)
        out.on('finish', () => {
          const raw = hash.digest()
          resolve({ bytes, digest: raw.toString('hex'), digestBase64: raw.toString('base64') })
        })
      })
      req.on('error', cleanup)
      req.setTimeout(120000, () => req.destroy(new Error('download timed out: ' + target)))
    }
    attempt(url, 0)
  })
}

async function installShell(root, platform) {
  const release = RELEASES[platform]
  if (!release) throw new Error('no pinned chrome-headless-shell release for ' + platform)
  const installRoot = join(root, 'chrome-headless-shell', platform)
  fs.mkdirSync(installRoot, { recursive: true })
  const staging = fs.mkdtempSync(join(installRoot, '.install-'))
  try {
    const archive = join(staging, 'download.zip')
    const url = 'https://storage.googleapis.com/chrome-for-testing-public/' + VERSION + '/' +
      platform + '/chrome-headless-shell-' + platform + '.zip'
    process.stdout.write('downloading chrome-headless-shell ' + VERSION + ' (' + platform + ')...\n')
    const got = await download(url, archive, { hash: 'sha256' })
    if (got.bytes !== release.bytes || got.digest !== release.sha256) {
      throw new Error('download failed its size or SHA-256 check (' + got.bytes + ' bytes). Nothing was installed.')
    }
    const unpacked = join(staging, 'browser')
    extractChromeZip(archive, unpacked, platform)
    const destination = join(installRoot, VERSION)
    fs.rmSync(destination, { recursive: true, force: true })
    fs.renameSync(unpacked, destination)
    // Keep the previous version as a fallback; drop older ones and
    // stale staging directories (shared homes may be mid-install).
    const names = fs.readdirSync(installRoot).filter(n => n !== VERSION)
    const previous = names.filter(n => /^\d+(\.\d+)+$/.test(n)).sort().pop()
    for (const name of names) {
      if (name === previous) continue
      const target = join(installRoot, name)
      if (name.startsWith('.install-')) {
        try { if (Date.now() - fs.statSync(target).mtimeMs < 3600000) continue } catch { continue }
      }
      fs.rmSync(target, { recursive: true, force: true })
    }
    return shellExecutable(root, platform)
  } finally {
    fs.rmSync(staging, { recursive: true, force: true })
  }
}

async function installPwcore(root) {
  const metaRes = await fetch('https://registry.npmjs.org/playwright-core/' + PWCORE_VERSION)
  if (!metaRes.ok) throw new Error('could not read the playwright-core registry metadata (HTTP ' + metaRes.status + ')')
  const meta = await metaRes.json()
  const tarball = meta.dist && meta.dist.tarball
  const integrity = meta.dist && meta.dist.integrity
  if (!tarball || !integrity || !integrity.startsWith('sha512-')) {
    throw new Error('registry metadata for playwright-core ' + PWCORE_VERSION + ' has no usable integrity')
  }
  fs.mkdirSync(root, { recursive: true })
  const staging = fs.mkdtempSync(join(root, '.pwcore-install-'))
  try {
    const archive = join(staging, 'playwright-core.tgz')
    process.stdout.write('downloading playwright-core ' + PWCORE_VERSION + '...\n')
    const got = await download(tarball, archive, { hash: 'sha512' })
    if ('sha512-' + got.digestBase64 !== integrity) {
      throw new Error('playwright-core tarball failed its registry integrity check. Nothing was installed.')
    }
    const tar = spawnSync('/usr/bin/tar', ['-xzf', archive, '-C', staging], { encoding: 'utf8', timeout: 120000 })
    if (tar.status !== 0) throw new Error('could not unpack playwright-core tarball with /usr/bin/tar')
    const pkgDir = join(staging, 'package')
    const pkg = JSON.parse(fs.readFileSync(join(pkgDir, 'package.json'), 'utf8'))
    if (pkg.name !== 'playwright-core' || pkg.version !== PWCORE_VERSION) {
      throw new Error('unpacked package is not playwright-core ' + PWCORE_VERSION + '. Nothing was installed.')
    }
    const destination = join(root, 'playwright-core')
    fs.rmSync(destination, { recursive: true, force: true })
    fs.renameSync(pkgDir, destination)
    return destination
  } finally {
    fs.rmSync(staging, { recursive: true, force: true })
  }
}

async function main(argv = process.argv.slice(2)) {
  const platform = platformName()
  if (!platform) {
    console.error('Manta-only: this installer supports macOS arm64/x64 hosts (this is ' +
      process.platform + '-' + process.arch + ').')
    process.exitCode = 1
    return
  }
  const root = toolsRoot()
  if (argv.includes('--check')) {
    const shell = installedExecutable(root, platform)
    const pwcore = pwcoreInstalled(root)
    console.log('platform: ' + platform)
    console.log('headless shell: ' + (shell || 'NOT INSTALLED (run without --check)'))
    console.log('playwright-core: ' + (pwcore || 'NOT INSTALLED'))
    if (!shell) process.exitCode = 1
    return
  }
  try {
    if (!argv.includes('--pwcore-only')) {
      if (installedExecutable(root, platform)) {
        console.log('headless shell already installed: ' + shellExecutable(root, platform))
      } else {
        console.log('installed: ' + await installShell(root, platform))
      }
    }
    if (!argv.includes('--shell-only')) {
      if (pwcoreInstalled(root)) {
        console.log('playwright-core already installed: ' + join(root, 'playwright-core'))
      } else {
        console.log('installed: ' + await installPwcore(root))
      }
    }
    console.log('Done. Restart Manta (or rerun the QA command) so the dedicated tools pick it up.')
  } catch (error) {
    console.error('install failed: ' + (error && error.message ? error.message : String(error)))
    console.error('Nothing was published. Check network access to storage.googleapis.com and registry.npmjs.org, then rerun.')
    process.exitCode = 1
  }
}

if (require.main === module) main()

module.exports = {
  VERSION,
  PWCORE_VERSION,
  RELEASES,
  platformName,
  toolsRoot,
  shellExecutable,
  installedExecutable,
  pwcoreInstalled,
  crc32,
  extractChromeZip
}
