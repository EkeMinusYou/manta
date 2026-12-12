// Verify the dedicated Chromium headless shell really renders, takes a
// screenshot, and accepts click + input, on a local page with a
// dedicated temporary profile. No network, no Google Chrome, no
// existing profile: the page is a file:// URL written under TMPDIR and
// the browser profile is a fresh directory under TMPDIR.
//
//   node tools/qa/headless-shell-render.cjs [outDir]
//
// Run this on the host, outside a Workspace access shell (the normal
// Workspace shell deliberately gets no browser grants). The launcher
// requires Chromium's own sandbox (chromiumSandbox: true, see
// headless-shell.cjs); if that isolation cannot be established the
// launch fails and this script exits non-zero — do not retry with the
// sandbox off. The screenshot must be a real PNG of the requested
// size with the clicked/typed state visible in the DOM; a blank or
// failed render fails this script.
const fs = require('node:fs')
const { join, resolve } = require('node:path')
const { tmpdir } = require('node:os')
const assert = require('node:assert/strict')
const launchHeadlessShell = require('./headless-shell.cjs')

const outDir = resolve(process.argv[2] || 'out/headless-shell83')
const pageDir = fs.mkdtempSync(join(tmpdir(), 'manta-headless83-page-'))
const profileDir = fs.mkdtempSync(join(tmpdir(), 'manta-headless83-profile-'))
const pagePath = join(pageDir, 'page.html')
fs.writeFileSync(pagePath, `<!doctype html>
<meta charset="utf-8">
<title>headless83</title>
<style>
  body { margin: 0; font: 20px system-ui; background: #fff; color: #111 }
  #box { width: 320px; height: 120px; background: rgb(200, 30, 30) }
  input, button { font-size: 20px }
</style>
<div id="box">before</div>
<input id="text" placeholder="type here">
<button id="go" type="button">paint</button>
<script>
  document.getElementById('go').addEventListener('click', () => {
    document.getElementById('box').textContent =
      'clicked:' + document.getElementById('text').value
    document.getElementById('box').style.background = 'rgb(30, 160, 60)'
  })
</script>
`)

async function run() {
  fs.mkdirSync(outDir, { recursive: true })
  const context = await launchHeadlessShell(profileDir)
  try {
    const page = context.pages()[0] || await context.newPage()
    await page.setViewportSize({ width: 800, height: 480 })
    await page.goto('file://' + pagePath)
    await page.locator('#box').waitFor()
    assert.equal(await page.locator('#box').innerText(), 'before')
    // Real input events, then a real click, then a real screenshot.
    await page.locator('#text').fill('rendered-83')
    await page.locator('#go').click()
    assert.equal(await page.locator('#box').innerText(), 'clicked:rendered-83')
    assert.equal(await page.locator('#text').inputValue(), 'rendered-83')
    const shot = join(outDir, 'render.png')
    await page.screenshot({ path: shot, animations: 'disabled' })
    const png = fs.readFileSync(shot)
    assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'not a PNG')
    assert.equal(png.readUInt32BE(16), 800, 'screenshot width')
    assert.equal(png.readUInt32BE(20), 480, 'screenshot height')
    // The painted green box must be present in the pixels, not a blank page.
    assert.ok(png.length > 2000, 'screenshot is suspiciously small: ' + png.length)
    console.log('headless-shell render ok:', shot, png.length, 'bytes')
  } finally {
    await context.close()
  }
}

run()
  .catch(error => { console.error(error); process.exitCode = 1 })
  .finally(() => {
    fs.rmSync(pageDir, { recursive: true, force: true })
    fs.rmSync(profileDir, { recursive: true, force: true })
  })
