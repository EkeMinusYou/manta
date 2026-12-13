// Settings > Keyboard shortcuts screen check. Run after pnpm run build.
// Only the dedicated Playwright Chromium headless shell is allowed.
// Regression for the black screen when opening the shortcuts page:
// the page must render its catalog, survive a trip to another
// settings page and back, and keep its recorder operations working
// (Escape cancels, a chord captures through the real main-process
// settings store, Reset restores the catalog default) with zero
// page errors throughout.
const fs = require('node:fs')
const { join, resolve } = require('node:path')
const { tmpdir } = require('node:os')
const assert = require('node:assert/strict')
const launchHeadlessShell = require('./headless-shell.cjs')
const out = resolve(process.argv[2] || 'out/shortcuts-check')
fs.mkdirSync(out, { recursive: true })
const fake = fs.mkdtempSync(join(tmpdir(), 'manta-shortcuts-'))
process.env.MANTA_HOME = process.env.HOME = fake
process.env.ELECTRON_OVERRIDE_DIST_PATH = fake
const load = require('jiti').createJiti(__filename, { fsCache: false })
const settings = load('../../src/main/settings.ts')
const bot = { ...load('../../src/main/bots.ts').createBot({ name: 'Studio', agent: 'codex' }),
  loginStatus: { loggedIn: true }, identity: null, avatar: null, latestLine: null, firstRun: false }

function mocks({ bot }) {
  const data = {
    listBots: [bot], listItems: { items: [], corruptCount: 0 }, getBotsEnabled: true,
    getPanelWidth: 350, getSidebarWidth: 220, getLanguage: { language: 'ja', locale: 'ja' },
    getChatPermission: 'ask', getHistory: [], getPermissionRules: [], getBotMemory: null,
    getHostAppearance: { theme: 'dark', appFontFamily: '', reduceVisualEffects: true },
    getAgentAvailability: { available: true }, getBotAvatarData: null,
    getComposerCatalog: { models: [{ id: 'demo', label: 'Demo model' }], efforts: [], modelChoice: null, commands: [], skills: [] }
  }
  window.calls = []
  window.manta = new Proxy({}, { get(_, key) {
    if (key.startsWith('on')) return () => () => {}
    return async (...args) => {
      if (key === 'getKeybindings' || key === 'setKeybindingBindings') return window.backend(key, ...args)
      if (key in data) return data[key]
      if (key.startsWith('list')) return []
      return new Promise(() => {})
    }
  } })
}

async function run() {
  const browser = await launchHeadlessShell()
  const errors = []
  const calls = []
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 850 }, colorScheme: 'dark', locale: 'ja-JP' })
    page.setDefaultTimeout(5000)
    page.on('pageerror', (e) => { errors.push(e.message); console.error(e.stack?.slice(0, 500)) })
    await page.route('**/*', (route) => {
      const u = new URL(route.request().url())
      const file = resolve('out/renderer', '.' + u.pathname)
      if (u.host !== 'manta.invalid' || !file.startsWith(resolve('out/renderer') + '/')) return route.abort()
      return route.fulfill({ path: file })
    })
    await page.exposeFunction('backend', (key, actionId, bindings) => {
      calls.push([key, actionId, bindings ?? null])
      if (key === 'getKeybindings') return settings.getKeybindings()
      return settings.setKeybindingBindings(actionId, bindings ?? null)
    })
    await page.addInitScript(mocks, { bot })
    const shot = async (label) => {
      await page.mouse.move(1, 1)
      await page.waitForTimeout(220)
      await page.screenshot({ path: join(out, label + '.png'), animations: 'disabled' })
    }
    const navItem = (label) => page.locator('.settings-view-shell aside').getByRole('button', { name: label, exact: true })
    const recorder = (label) => page.getByRole('button', { name: label, exact: true })
    const openShortcuts = async () => {
      await navItem('キーボードショートカット').click()
      await page.getByRole('heading', { name: 'キーボードショートカット' }).waitFor()
      await page.getByText('設定を開く', { exact: true }).first().waitFor()
    }

    await page.goto('https://manta.invalid/index.html')
    await page.locator('.composer textarea').first().waitFor()
    await page.getByRole('button', { name: '設定', exact: true }).first().click()
    await openShortcuts()

    // The catalog renders: one recorder per effective default binding.
    assert.equal(await page.locator('[data-shortcut-recorder]').count(), 13)
    for (const title of ['サイドバーを表示 / 隠す', '拡大', '次の会話タブ', 'チャット内を検索', 'オートメーションを検索']) {
      await page.getByText(title, { exact: true }).first().waitFor()
    }
    await shot('list')

    // Search narrows to the zoom rows (3 + 2 + 1 bindings), then clears.
    await page.locator('#shortcut-filter-search').fill('zoom')
    await page.waitForFunction(() => document.querySelectorAll('[data-shortcut-recorder]').length === 6)
    await page.getByRole('button', { name: 'ショートカット検索をクリア' }).click()
    await page.waitForFunction(() => document.querySelectorAll('[data-shortcut-recorder]').length === 13)

    // Another settings page and back: the list renders again.
    await navItem('外観').click()
    await page.getByRole('heading', { name: '外観' }).first().waitFor()
    await openShortcuts()
    assert.equal(await page.locator('[data-shortcut-recorder]').count(), 13)
    await shot('reopened')

    // Escape cancels a recording without touching the stored map.
    const settingsRecorder = recorder('設定を開く のショートカットを変更')
    await settingsRecorder.click()
    await page.waitForFunction(() => document.querySelector('[data-shortcut-recorder-active]') !== null)
    await page.getByText(/Esc でキャンセル/).first().waitFor()
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => document.querySelector('[data-shortcut-recorder-active]') === null)
    assert.deepEqual(calls.filter(([key]) => key === 'setKeybindingBindings'), [])
    assert.deepEqual(settings.getKeybindings(), {})

    // A chord captures through the real settings store.
    await settingsRecorder.click()
    await page.waitForFunction(() => document.querySelector('[data-shortcut-recorder-active]') !== null)
    await page.keyboard.press('Meta+K')
    await page.waitForFunction(() => document.querySelector('[data-shortcut-recorder-active]') === null)
    assert.deepEqual(calls.filter(([key]) => key === 'setKeybindingBindings').at(-1),
      ['setKeybindingBindings', 'app.settings', ['Mod+K']])
    assert.deepEqual(settings.getKeybindings(), { 'app.settings': ['Mod+K'] })
    assert.match(await settingsRecorder.innerText(), /⌘/)
    assert.match(await settingsRecorder.innerText(), /K/)
    await page.getByText('変更済み', { exact: true }).first().waitFor()
    await shot('captured')

    // Reset restores the catalog default (Mod+Comma) and clears the store.
    await recorder('設定を開く を既定に戻す').click()
    await page.waitForFunction(() => !document.querySelector('[data-shortcut-recorder-active]'))
    assert.deepEqual(settings.getKeybindings(), {})
    assert.match(await settingsRecorder.innerText(), /⌘/)
    assert.match(await settingsRecorder.innerText(), /,/)
    await shot('reset')

    assert.deepEqual(errors, [])
    console.log('PASS shortcuts screen: list, reopen, escape-cancel, capture, reset; zero pageerrors')
  } finally {
    await browser.close()
    fs.rmSync(fake, { recursive: true, force: true })
  }
}

run().catch((error) => { console.error(error); process.exitCode = 1 })
