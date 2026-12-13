// Run after `pnpm run build`, on the host (outside a Workspace
// access shell, which gets no browser grants):
//
//   node tools/qa/code-block-streaming-screen.cjs [rendererDir]
//
// #126 real-operation QA with synthetic data only: a 400-line
// TypeScript fence streams into the home chat in 40 chunks (120ms
// apart, inside the 300ms quiet window) through the same session
// `text` events the live transcript consumes. Asserts, in the
// dedicated Chromium headless shell:
//   - during the burst the block shows PLAIN latest code (readable)
//     and the highlighted body never paints (no per-chunk shiki
//     flicker — the pre-fix build re-highlighted every chunk);
//   - the copy button works mid-stream and returns the latest
//     code text exactly;
//   - after the stream settles (turn_end), the block colors in
//     exactly once with shiki dual-theme spans.
// The highlighter call counts themselves are proven in
// code-block-highlight.test.cjs (node --test, real shiki); this
// script proves the rendered behavior. Not yet executed inside a
// Seatbelt workspace (the shell's own sandbox cannot nest there);
// host execution is the acceptance run.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { resolve } = require('node:path')
const launch = require('./headless-shell.cjs')

const root = resolve(process.argv[2] || 'out/renderer')
const outDir = resolve(process.argv[3] || 'out/code-block126')
fs.mkdirSync(outDir, { recursive: true })

function fixture() {
  const now = new Date().toISOString()
  const bot = {
    id: 'test', name: 'Studio', folder: 'Studio', agent: 'codex', account: 'demo',
    loginStatus: { loggedIn: true }, paused: false, firstRun: false, createdAt: now,
    workers: [], tools: [], disabledSkills: [], skillProjects: [], notifications: {},
    permissionMode: 'ask', model: null, effort: null
  }
  const handlers = {}
  const data = {
    listBots: [bot],
    getHistory: [],
    listItems: { items: [], corruptCount: 0 },
    getBotsEnabled: true,
    getPanelWidth: 350,
    getSidebarWidth: 220,
    getLanguage: { language: 'ja', locale: 'ja' },
    getHostAppearance: { theme: 'dark', appFontFamily: '', reduceVisualEffects: true },
    getAgentAvailability: { available: true },
    getBotAvatarData: null,
    getOrchestrationSettings: { maxWorkerDepth: 6 }
  }
  window.manta = new Proxy({}, {
    get(_, key) {
      if (key.startsWith('on')) {
        return (fn) => {
          handlers[key] = fn
          return () => delete handlers[key]
        }
      }
      return async () => (key in data ? data[key] : key.startsWith('list') ? [] : new Promise(() => {}))
    }
  })
  window.emitText = (text) =>
    handlers.onSessionEvent({ botName: 'Studio', event: { type: 'text', text } })
  window.emitTurnEnd = () =>
    handlers.onSessionEvent({ botName: 'Studio', event: { type: 'turn_end' } })
  // Count every paint of the highlighted body (legacy: once per chunk).
  window.__highlightPaints = 0
  new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (node.nodeType !== 1) continue
        window.__highlightPaints += node.querySelectorAll?.('.code-block-body').length
        if (node.classList?.contains('code-block-body')) window.__highlightPaints++
      }
    }
  }).observe(document, { childList: true, subtree: true })
  // Headless clipboard: capture exactly what the copy button writes.
  window.__copied = null
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: async (text) => { window.__copied = text } }
  })
}

async function run() {
  const browser = await launch()
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, locale: 'ja-JP' })
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.addInitScript(fixture)
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url())
      const file = resolve(root, '.' + url.pathname)
      if (url.host !== 'manta.invalid' || !file.startsWith(root + '/')) return route.abort()
      return route.fulfill({ path: file })
    })
    await page.goto('https://manta.invalid/index.html')
    await page.locator('.composer textarea').waitFor({ timeout: 15000 })

    const result = await page.evaluate(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
      const line = (i) => `export const value${i}: number = compute(${i}, "item-${i}") // line ${i}`
      const codeUpTo = (n) =>
        Array.from({ length: n }, (_, i) => line(i)).join('\n')
      window.emitText('```typescript\n' + codeUpTo(10))
      let midStreamCopy = null
      for (let n = 20; n <= 400; n += 10) {
        await sleep(120)
        window.emitText('\n' + Array.from({ length: 10 }, (_, k) => line(n - 10 + k)).join('\n'))
        if (n === 200) {
          await sleep(30) // let React paint the chunk just emitted
          // Mid-stream: plain latest code on screen, copy returns it exactly.
          const plain = document.querySelector('.code-block pre code')?.textContent ?? ''
          document.querySelector('.code-block button')?.click()
          await sleep(50)
          midStreamCopy = { plainMatchesLatest: plain === codeUpTo(200), copied: window.__copied }
        }
      }
      const paintsDuringBurst = window.__highlightPaints
      window.emitText('\n```')
      window.emitTurnEnd()
      // #144: long blocks apply in line slices from the worker
      // result, so wait for the full 400-line application rather
      // than the first token span. The container still paints once.
      const deadline = Date.now() + 15000
      while (Date.now() < deadline) {
        if (document.querySelectorAll('.code-block-body .shiki .line').length >= 400) break
        await sleep(25)
      }
      const body = document.querySelector('.code-block-body')
      const spans = body?.querySelectorAll('.shiki span') ?? []
      const lineCount = document.querySelectorAll('.code-block-body .shiki .line').length
      document.querySelector('.code-block button')?.click()
      await sleep(50)
      return {
        paintsDuringBurst,
        paintsTotal: window.__highlightPaints,
        spanCount: spans.length,
        lineCount,
        dualTheme: (body?.innerHTML ?? '').includes('--shiki-light') &&
          (body?.innerHTML ?? '').includes('--shiki-dark'),
        finalCopyMatches: window.__copied === codeUpTo(400),
        midStreamCopy
      }
    })

    assert.equal(result.midStreamCopy.plainMatchesLatest, true, 'plain latest code during burst')
    assert.equal(result.midStreamCopy.copied.split('\n').length, 200, 'mid-stream copy is the latest code')
    assert.equal(result.paintsDuringBurst, 0, 'highlighted body never paints mid-burst')
    assert.ok(result.spanCount > 100, `settled block tokenized (spans=${result.spanCount})`)
    assert.equal(result.lineCount, 400, 'chunked application applied all 400 lines')
    assert.equal(result.dualTheme, true, 'dual-theme shiki variables present')
    assert.equal(result.finalCopyMatches, true, 'final copy returns the exact code')
    assert.equal(result.paintsTotal, 1, 'highlighted body paints exactly once at settle')
    assert.deepEqual(errors, [])
    await page.screenshot({ path: resolve(outDir, 'final.png') })
    console.log('code-block streaming screen ok:', JSON.stringify(result))
  } finally {
    await browser.close()
  }
}

run().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
