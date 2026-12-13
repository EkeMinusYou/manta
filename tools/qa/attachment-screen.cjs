// pnpm run build && node tools/qa/attachment-screen.cjs
const fs = require('node:fs')
const assert = require('node:assert/strict')
const { join, resolve } = require('node:path')
const launch = require('./headless-shell.cjs')
const out = resolve('out/attachment-qa')
fs.mkdirSync(out, { recursive: true })
const home = fs.mkdtempSync(join(out, 'fixture-'))
process.env.HOME = process.env.MANTA_HOME = home
const { stageAttachmentData } = require('jiti').createJiti(__filename, { fsCache: false })(
  '../../src/main/attachments.ts'
)

function mock() {
  const bot = {
    id: 'b',
    name: 'Studio',
    folder: 'studio',
    agent: 'codex',
    account: 'demo',
    loginStatus: { loggedIn: true },
    avatar: null,
    purpose: '添付の確認',
    paused: false,
    firstRun: false,
    createdAt: new Date().toISOString(),
    workers: [],
    tools: [],
    boundProject: null,
    disabledSkills: [],
    skillProjects: [],
    notifications: {},
    permissionMode: 'ask'
  }
  const data = {
    listBots: [bot],
    listItems: { items: [], corruptCount: 0 },
    getBotsEnabled: true,
    getPanelWidth: 320,
    getSidebarWidth: 220,
    getLanguage: { language: 'ja', locale: 'ja' },
    getChatPermission: 'ask',
    getPermissionRules: [],
    getHostAppearance: { theme: 'dark', appFontFamily: '', reduceVisualEffects: true },
    getBotMemory: null,
    getMemoryUpkeep: null,
    getLookAround: null,
    getAgentAvailability: { available: true },
    getBotAvatarData: null,
    getHistory: []
  }
  window.sent = []
  window.revoked = []
  const revoke = URL.revokeObjectURL.bind(URL)
  URL.revokeObjectURL = (url) => {
    window.revoked.push(url)
    revoke(url)
  }
  const api = {
    getPathForFile: () => '',
    stageAttachmentData: (bot, name, bytes) =>
      window.stage(bot, name, Array.from(new Uint8Array(bytes))),
    sendMessage: async (...args) => {
      window.sent.push(structuredClone(args))
      if (window.sent.length === 1) throw new Error('テスト用の送信失敗')
      window.onSessionEvent({
        botName: 'Studio',
        event: { type: 'user_message', text: args[1], attachments: args[2].map((row) => row.name) }
      })
    }
  }
  window.manta = new Proxy(api, {
    get(target, key) {
      if (key in target) return target[key]
      if (key.startsWith('on'))
        return (fn) => {
          window[key] = fn
          return () => {}
        }
      return async () =>
        key in data ? data[key] : key.startsWith('list') ? [] : new Promise(() => {})
    }
  })
}

async function paste(field) {
  const transfer = new DataTransfer()
  for (const [color, label] of [
    ['#115e59', 'A'],
    ['#9f1239', 'B']
  ]) {
    const canvas = document.createElement('canvas')
    canvas.width = 880
    canvas.height = 560
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = color
    ctx.fillRect(0, 0, 880, 560)
    ctx.fillStyle = 'white'
    ctx.font = 'bold 250px sans-serif'
    ctx.textAlign = 'center'
    ctx.fillText(label, 440, 365)
    const blob = await new Promise((done) => canvas.toBlob(done))
    transfer.items.add(new File([blob], 'image.png', { type: 'image/png' }))
  }
  transfer.items.add(new File(['memo'], 'memo.txt', { type: 'text/plain' }))
  return field.dispatchEvent(
    new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true })
  )
}

async function run() {
  const browser = await launch()
  const rows = []
  const errors = []
  try {
    const page = await browser.newPage({
      viewport: { width: 1100, height: 720 },
      colorScheme: 'dark'
    })
    page.setDefaultTimeout(4500)
    page.on('pageerror', (error) => errors.push(error.message))
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url())
      const file = resolve('out/renderer', '.' + url.pathname)
      if (url.host !== 'manta.invalid' || !file.startsWith(resolve('out/renderer') + '/'))
        return route.abort()
      return route.fulfill({ path: file })
    })
    await page.exposeFunction('stage', (bot, name, bytes) => {
      assert.equal(bot, 'Studio')
      const row = stageAttachmentData(bot, name, Buffer.from(bytes))
      rows.push(row)
      return row
    })
    await page.addInitScript(mock)
    await page.goto('https://manta.invalid/index.html')
    const shot = async (name) => {
      await page.mouse.move(1, 1)
      await page.waitForTimeout(220)
      await page.screenshot({ path: join(out, name + '.png'), animations: 'disabled' })
    }
    const field = page.locator('.composer textarea').first()
    const chips = page.locator('.attachment-chips')
    const thumbs = chips.locator('img')
    const dialog = page.getByRole('dialog')
    const text = '画像を確認してください'
    await field.fill(text)
    assert.equal(await field.evaluate(paste), false)
    await thumbs.nth(1).waitFor()
    await chips.getByText('memo.txt').waitFor()
    const urls = () => thumbs.evaluateAll((imgs) => imgs.map((img) => img.src))
    const originals = await urls()
    assert.equal(new Set(originals).size, 2)
    await field.press('End')
    await field.pressSequentially('1234567890')
    assert.deepEqual(await urls(), originals)
    const draft = text + '1234567890'
    const stored = () => page.evaluate(() => localStorage.getItem('manta.composer.drafts'))
    // Draft persistence coalesces (250ms window): wait for the
    // durable record instead of reading it synchronously per key.
    await page.waitForFunction(
      expected => Object.values(JSON.parse(localStorage.getItem('manta.composer.drafts') || '{}')).includes(expected),
      draft
    )
    assert.deepEqual(Object.values(JSON.parse(await stored())), [draft])
    await shot('01-paste')
    await thumbs.nth(1).click()
    const large = dialog.locator('img')
    await large.waitFor()
    assert.equal(await large.getAttribute('src'), originals[1])
    const bounds = await large.boundingBox()
    assert(bounds.width > 500)
    await shot('02-preview')
    await dialog.getByRole('button', { name: '拡大' }).click()
    assert.equal((await large.boundingBox()).width, 2 * bounds.width)
    await shot('03-zoom')
    await dialog.getByRole('button', { name: '縮小' }).click()
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(await thumbs.count(), 2)
    await chips.getByRole('button', { name: /1 · image.png を外す/ }).click()
    assert.deepEqual(await urls(), [originals[1]])
    assert.equal(await dialog.count(), 0)
    assert.equal(await field.inputValue(), draft)
    await shot('04-remove')
    await chips.getByRole('button', { name: /添付画像/ }).press('Enter')
    await dialog.getByRole('button', { name: '閉じる' }).click()
    await dialog.waitFor({ state: 'hidden' })
    await field.press('Enter')
    await page.waitForFunction(() => window.sent.length === 1)
    await thumbs.first().waitFor()
    assert.equal(await field.inputValue(), draft)
    await shot('05-restored')
    await field.press('Enter')
    await chips.waitFor({ state: 'hidden' })
    assert.equal(await field.inputValue(), '')
    const sent = await page.evaluate(() => window.sent)
    assert.equal(sent.length, 2)
    assert.equal(rows.length, 3)
    assert.notDeepEqual(fs.readFileSync(rows[0].path), fs.readFileSync(rows[1].path))
    for (const args of sent) assert.deepEqual(args.slice(0, 3), ['Studio', draft, rows.slice(1)])
    await page.getByText('image.png', { exact: true }).first().waitFor()
    await page.waitForFunction(
      (urls) => urls.every((url) => window.revoked.includes(url)),
      originals
    )
    await shot('06-send')
    await field.evaluate((el) => {
      const data = new DataTransfer()
      data.items.add(new File(['broken'], 'bad.png', { type: 'image/png' }))
      el.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: data, cancelable: true, bubbles: true })
      )
    })
    await chips.getByText('bad.png').waitFor()
    await page.waitForTimeout(200)
    assert.equal(await thumbs.count(), 0)
    await chips.getByRole('button', { name: /bad.png/ }).click()
    await chips.waitFor({ state: 'hidden' })
    assert.deepEqual(errors, [])
    console.log(
      'PASS paste, duplicate names, text, typing, zoom, keyboard, removal, failed send, retry'
    )
  } finally {
    await browser.close()
  }
}
run()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => fs.rmSync(home, { recursive: true, force: true }))
