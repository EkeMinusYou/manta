// Settings > Workers (issue #118) worktree-cleanup screen check.
// Run after npm run build, on the host. Only the dedicated
// Playwright Chromium headless shell is allowed (see
// headless-shell.cjs). The settings page must render the cleanup
// toggle, the worktree usage line and the per-tree verdict rows
// (削除候補 with its rule, 保持 with its protection reason), the
// manual run must fire, and the toggle must persist through the
// mocked bridge — with zero page errors throughout.
const fs = require('node:fs')
const { join, resolve } = require('node:path')
const { tmpdir } = require('node:os')
const assert = require('node:assert/strict')
const launchHeadlessShell = require('./headless-shell.cjs')
const out = resolve(process.argv[2] || 'out/worktree-cleanup-check')
fs.mkdirSync(out, { recursive: true })
const fake = fs.mkdtempSync(join(tmpdir(), 'manta-wt-cleanup-screen-'))
process.env.MANTA_HOME = process.env.HOME = fake
process.env.ELECTRON_OVERRIDE_DIST_PATH = fake
const load = require('jiti').createJiti(__filename, { fsCache: false })
const bot = { ...load('../../src/main/bots.ts').createBot({ name: 'Studio', agent: 'codex' }),
  loginStatus: { loggedIn: true }, identity: null, avatar: null, latestLine: null, firstRun: false }

function mocks({ bot }) {
  const data = {
    listBots: [bot], listItems: { items: [], corruptCount: 0 }, getBotsEnabled: true,
    getPanelWidth: 350, getSidebarWidth: 220, getLanguage: { language: 'ja', locale: 'ja' },
    getChatPermission: 'ask', getHistory: [], getPermissionRules: [], getBotMemory: null,
    getHostAppearance: { theme: 'dark', appFontFamily: '', reduceVisualEffects: true },
    getAgentAvailability: { available: true }, getBotAvatarData: null,
    getComposerCatalog: { models: [{ id: 'demo', label: 'Demo model' }], efforts: [], modelChoice: null, commands: [], skills: [] },
    getOrchestrationSettings: {
      maxWorkerDepth: 4, coordinatorApproveWorkerPrompts: false,
      workerAutoReleaseEnabled: false, worktreeCleanupEnabled: true
    },
    getWorktreeCleanupReport: {
      totalBytes: 1536 + 2048 + 1024,
      candidateBytes: 1536 + 1024,
      rows: [
        {
          botName: 'Studio', workerName: 'default', workerId: 'wk-fixture-1',
          workdir: '/fixture/worktrees/bot/wk-fixture-1', branch: 'manta/studio/wk-fixture-1',
          repoRoot: '/fixture/repo', sizeBytes: 1536, exists: true,
          action: 'delete', reason: 'merged', taskStatus: 'done',
          finishedAt: '2026-12-13T10:00:00.000Z'
        },
        {
          botName: 'Studio', workerName: 'helper', workerId: 'wk-fixture-2',
          workdir: '/fixture/worktrees/bot/wk-fixture-2', branch: 'manta/studio/wk-fixture-2',
          repoRoot: '/fixture/repo', sizeBytes: 2048, exists: true,
          action: 'keep', reason: 'recovery', taskStatus: 'failed',
          finishedAt: '2026-12-13T10:00:00.000Z'
        },
        {
          botName: 'Studio', workerName: 'closer', workerId: 'wk-fixture-3',
          workdir: '/fixture/worktrees/bot/wk-fixture-3', branch: 'manta/studio/wk-fixture-3',
          repoRoot: '/fixture/repo', sizeBytes: 1024, exists: true,
          action: 'delete', reason: 'items-completed', taskStatus: 'done',
          finishedAt: '2026-12-13T10:00:00.000Z', linkedItems: 2
        }
      ]
    },
    listCleanupActivity: []
  }
  window.calls = []
  window.manta = new Proxy({}, { get(_, key) {
    if (key.startsWith('on')) return () => () => {}
    return async (...args) => {
      window.calls.push([key, ...args])
      if (key === 'setOrchestrationSettings') return { ...data.getOrchestrationSettings, ...args[0] }
      if (key === 'cleanupWorkersNow') return []
      if (key in data) return data[key]
      if (key.startsWith('list')) return []
      return new Promise(() => {})
    }
  } })
}

async function run() {
  const browser = await launchHeadlessShell()
  const errors = []
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 950 }, colorScheme: 'dark', locale: 'ja-JP' })
    page.setDefaultTimeout(5000)
    page.on('pageerror', (e) => { errors.push(e.message); console.error(e.stack?.slice(0, 500)) })
    await page.route('**/*', (route) => {
      const u = new URL(route.request().url())
      const file = resolve('out/renderer', '.' + u.pathname)
      if (u.host !== 'manta.invalid' || !file.startsWith(resolve('out/renderer') + '/')) return route.abort()
      return route.fulfill({ path: file })
    })
    await page.addInitScript(mocks, { bot })

    await page.goto('https://manta.invalid/index.html')
    await page.locator('.composer textarea').first().waitFor()
    await page.getByRole('button', { name: '設定', exact: true }).first().click()
    await page.locator('.settings-view-shell aside').getByRole('button', { name: 'ワーカー連携', exact: true }).click()
    await page.getByRole('heading', { name: 'ワーカー連携' }).first().waitFor()

    // Toggle rendered on, usage line and both verdict rows rendered.
    const toggle = page.getByRole('switch', { name: 'ワークツリーを自動で片付ける', exact: true })
    await toggle.waitFor()
    assert.equal(await toggle.getAttribute('aria-checked'), 'true')
    await page.getByText(/ワークツリーの使用容量：/).first().waitFor()
    await page.getByText(/4\.5 KiB/).first().waitFor()
    await page.getByText(/削除候補（ローカル main に統合済み）/).first().waitFor()
    await page.getByText(/未統合の差分も削除されます/).first().waitFor()
    await page.getByText(/保持（復旧対象）/).first().waitFor()
    await page.screenshot({ path: join(out, 'cleanup-panel.png'), animations: 'disabled' })

    // Manual run fires the shared sweep exactly once per click.
    await page.getByRole('button', { name: '今すぐ片付ける', exact: true }).click()
    await page.waitForFunction(() =>
      window.calls.some(([key]) => key === 'cleanupWorkersNow'))
    await page.waitForTimeout(300)
    const callsAfterRun = await page.evaluate(() => window.calls.map(([key]) => key))
    assert.equal(callsAfterRun.filter((key) => key === 'cleanupWorkersNow').length, 1)

    // Turning the toggle off persists the new rule value.
    await toggle.click()
    await page.waitForFunction(() =>
      window.calls.some(([key, patch]) =>
        key === 'setOrchestrationSettings' && patch && patch.worktreeCleanupEnabled === false))
    await page.screenshot({ path: join(out, 'cleanup-panel-off.png'), animations: 'disabled' })

    assert.deepEqual(errors, [])
    console.log('PASS worktree cleanup screen: toggle, usage, candidates, manual run; zero pageerrors')
  } finally {
    await browser.close()
    fs.rmSync(fake, { recursive: true, force: true })
  }
}

run().catch((error) => {
  console.error(error)
  process.exit(1)
})
