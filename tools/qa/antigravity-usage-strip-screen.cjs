// Run after pnpm run build. Local renderer and mock IPC only; the
// dedicated Playwright Chromium headless shell is the only browser
// (tools/qa/headless-shell.cjs), never Google Chrome.
const assert = require('node:assert/strict')
const { resolve } = require('node:path')
const launchHeadlessShell = require('./headless-shell.cjs')

function mocks() {
  // The strip's verbose density is the owner's perch for this check;
  // pin it the way the capture rigs do (localStorage, not settings).
  try {
    window.localStorage.setItem('manta.usage.popoverMode', 'verbose')
  } catch {}
  const now = Date.now()
  const at = (ms) => new Date(now + ms).toISOString()
  const win = (label, usedPercent, extra = {}) => ({
    label,
    usedPercent,
    resetsAt: at(47 * 3600e3),
    status: null,
    scoped: false,
    ...extra
  })
  // Mirrors main/usage.ts's antigravityWindows for the owner's
  // 2026-12-10 shape: Gemini 0% 5h / 98% wk beside Claude/GPT 0%/0%.
  const antigravityWindows = [
    win('5時間', 0, { windowMinutes: 300 }),
    win('週間', 98, { windowMinutes: 10080 }),
    win('Gemini models · 5 Hour', 0, { group: 'Gemini models', windowMinutes: 300 }),
    win('Gemini models · Weekly', 98, { group: 'Gemini models', windowMinutes: 10080 }),
    win('Claude and GPT models · 5 Hour', 0, {
      group: 'Claude and GPT models',
      windowMinutes: 300,
      scoped: true
    }),
    win('Claude and GPT models · Weekly', 0, {
      group: 'Claude and GPT models',
      windowMinutes: 10080,
      scoped: true
    })
  ]
  const codexWindows = [
    win('5時間', 10, { windowMinutes: 300 }),
    win('週間', 55, { windowMinutes: 10080 })
  ]
  const usageFor = (provider, account) => ({
    provider,
    account,
    readAt: new Date().toISOString(),
    source: 'live',
    windows: provider === 'antigravity' ? antigravityWindows : codexWindows,
    plan: null,
    resetCredits: null,
    resetCreditExpiresAt: null,
    creditBalance: null,
    spendBalance: null,
    error: null
  })
  const bot = {
    id: 'agy1',
    name: 'Agy demo',
    folder: 'agy-demo',
    agent: 'antigravity',
    account: 'agy-pools',
    loginStatus: { loggedIn: true },
    firstRun: false,
    permissionMode: 'ask',
    purpose: '',
    workers: [],
    tools: [],
    notifications: {},
    disabledSkills: [],
    skillProjects: [],
    model: null
  }
  const accounts = [
    {
      provider: 'antigravity',
      name: 'agy-pools',
      displayName: null,
      loginStatus: { loggedIn: true },
      referencingBots: []
    },
    {
      provider: 'codex',
      name: 'demo',
      displayName: null,
      loginStatus: { loggedIn: true },
      referencingBots: []
    }
  ]
  // The mock's settings store: localStorage stands in for the host
  // settings file the real setter writes, so a page reload re-reads
  // the toggled value through the getter exactly like the app does.
  const poolKey = 'mock.showAntigravityClaudeGptPool'
  window.poolCalls = []
  const data = {
    listBots: [bot],
    listAccounts: accounts,
    listItems: { items: [], corruptCount: 0 },
    getBotsEnabled: true,
    getPanelWidth: 340,
    getSidebarWidth: 220,
    getLanguage: { language: 'ja', locale: 'ja' },
    getChatPermission: 'ask',
    getPermissionRules: [],
    getHostAppearance: { theme: 'dark' },
    getChatAppearance: {
      fontFamily: null,
      fontSize: 13,
      codeFontSize: 12,
      lineHeight: 1.5,
      width: 'comfortable',
      contrast: 100
    },
    getUsagePercentageDisplay: 'used',
    getHistory: [],
    getBotMemory: null,
    getMemoryUpkeep: null,
    getLookAround: null,
    getAgentAvailability: { available: true },
    getComposerCatalog: {
      models: [],
      efforts: [],
      modelChoice: null,
      commands: [],
      skills: []
    }
  }
  const handlers = {}
  window.manta = new Proxy(
    {},
    {
      get(_, key) {
        if (key.startsWith('on'))
          return (fn) => {
            handlers[key] = fn
            return () => {
              delete handlers[key]
            }
          }
        return async (...args) => {
          if (key === 'getAccountUsage') return usageFor(args[0], args[1])
          if (key === 'getShowAntigravityClaudeGptPool')
            return window.localStorage.getItem(poolKey) !== '0'
          if (key === 'setShowAntigravityClaudeGptPool') {
            window.poolCalls.push(args[0])
            window.localStorage.setItem(poolKey, args[0] ? '1' : '0')
            return args[0]
          }
          if (key === 'setUsagePercentageDisplay') return args[0]
          if (key in data) return data[key]
          if (key.startsWith('list')) return []
          return new Promise(() => {})
        }
      }
    }
  )
}

async function check() {
  const browser = await launchHeadlessShell()
  try {
    const page = await browser.newPage({
      viewport: { width: 1600, height: 900 },
      colorScheme: 'dark',
      locale: 'ja-JP'
    })
    page.setDefaultTimeout(5000)
    const errors = []
    page.on('pageerror', (error) => {
      errors.push(error.message)
      console.error(error.message)
    })
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url())
      const file = resolve('out/renderer', '.' + url.pathname)
      if (url.host !== 'manta.invalid' || !file.startsWith(resolve('out/renderer') + '/'))
        return route.abort()
      return route.fulfill({ path: file })
    })
    await page.addInitScript(mocks)
    await page.goto('https://manta.invalid/index.html')

    const bar = page.locator('.usage-strip-bar')
    await bar.waitFor()
    const refresh = bar.getByRole('button', { name: '使用量を更新' })
    const divider = bar.locator('span[aria-hidden="true"].bg-border')
    const stripText = async () => (await bar.innerText()).replace(/\s+/g, ' ').trim()

    // Shown by default: Gemini beside Claude/GPT, one divider between
    // the pools, the other provider and the refresh action present.
    await page.waitForFunction(() =>
      document.querySelector('.usage-strip-bar')?.innerText.includes('Claude/GPT')
    )
    let text = await stripText()
    assert.match(text, /Gemini 0% 5h · 98% wk \(\d+d \d+h\)/)
    assert.match(text, /Claude\/GPT 0% 5h · 0% wk/)
    assert.match(text, /55%/)
    assert.equal(await divider.count(), 1)
    assert.ok(await refresh.isVisible())
    await page.screenshot({ path: 'out/antigravity-claude-gpt-shown.png' })

    // The toggle lives beside the existing 使用率 (usage percentages)
    // row on Settings → Appearance, on by default.
    await page.getByRole('button', { name: '設定', exact: true }).first().click()
    await page.locator('[data-settings-page="appearance"]').click()
    const toggle = page.getByRole('switch', {
      name: 'Antigravity の Claude/GPT 使用量を表示'
    })
    await toggle.waitFor()
    assert.equal(await toggle.getAttribute('aria-checked'), 'true')
    await toggle.scrollIntoViewIfNeeded()
    await toggle.click()
    assert.equal(await toggle.getAttribute('aria-checked'), 'false')
    assert.deepEqual(await page.evaluate(() => window.poolCalls), [false])

    // Immediate reflection on return: the pool, its divider, and the
    // whitespace they carried are gone; Gemini, Codex, and refresh stay.
    await page.getByText('チャットに戻る', { exact: true }).click()
    await bar.waitFor()
    await page.waitForFunction(
      () =>
        !document.querySelector('.usage-strip-bar')?.innerText.includes('Claude/GPT') &&
        document.querySelector('.usage-strip-bar')?.innerText.includes('Gemini')
    )
    text = await stripText()
    assert.doesNotMatch(text, /Claude\/GPT/)
    assert.match(text, /Gemini 0% 5h · 98% wk \(\d+d \d+h\)/)
    assert.match(text, /55%/)
    assert.doesNotMatch(text, /[·|]\s*$/)
    assert.equal(await divider.count(), 0)
    assert.ok(await refresh.isVisible())
    await page.screenshot({ path: 'out/antigravity-claude-gpt-hidden.png' })

    // Persistence: a reload re-reads the stored preference, in the
    // strip and in the settings switch alike.
    await page.reload()
    await bar.waitFor()
    await page.waitForFunction(() =>
      document.querySelector('.usage-strip-bar')?.innerText.includes('Gemini')
    )
    text = await stripText()
    assert.doesNotMatch(text, /Claude\/GPT/)
    assert.equal(await divider.count(), 0)
    await page.getByRole('button', { name: '設定', exact: true }).first().click()
    await page.locator('[data-settings-page="appearance"]').click()
    await toggle.waitFor()
    assert.equal(await toggle.getAttribute('aria-checked'), 'false')

    // Turning it back on restores the pool and its divider.
    await toggle.scrollIntoViewIfNeeded()
    await toggle.click()
    assert.equal(await toggle.getAttribute('aria-checked'), 'true')
    assert.deepEqual(await page.evaluate(() => window.poolCalls), [true])
    await page.getByText('チャットに戻る', { exact: true }).click()
    await page.waitForFunction(() =>
      document.querySelector('.usage-strip-bar')?.innerText.includes('Claude/GPT')
    )
    assert.equal(await divider.count(), 1)
    assert.ok(await refresh.isVisible())

    assert.deepEqual(errors, [])
    console.log(
      'PASS Antigravity Claude/GPT pool toggle: default shown, hides with its divider, persists across reload, restores'
    )
  } finally {
    await browser.close()
  }
}
check().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
