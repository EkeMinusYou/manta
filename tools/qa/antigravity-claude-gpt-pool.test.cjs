// node --test tools/qa/antigravity-claude-gpt-pool.test.cjs
// The bottom strip's Antigravity Claude/GPT pool visibility (owner
// request, 2026-12-12): the pool shows by default, hides on request
// (separator/whitespace go with it — they only exist between pool
// groups), and the preference persists in the host settings.
const { test, after } = require('node:test')
const assert = require('node:assert/strict')
const { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } = require('node:fs')
const { join } = require('node:path')

const home = mkdtempSync(join(require('node:os').tmpdir(), 'manta-claude-gpt-pool-'))
process.env.MANTA_HOME = home
after(() => rmSync(home, { recursive: true, force: true }))

// settings.ts reaches electron only through i18n/keep-awake; stub it
// the way the other jiti harnesses do so no Electron binary is needed.
const electronStub = join(home, 'electron.cjs')
writeFileSync(
  electronStub,
  "module.exports = { app: { getLocale: () => 'ja-JP' }, powerSaveBlocker: { start: () => 0, stop: () => {}, isStarted: () => false } }"
)
const load = require('jiti').createJiti(__filename, {
  fsCache: false,
  alias: { electron: electronStub }
})
const strip = load('../../src/shared/usage-strip.ts')
const settingsMod = load('../../src/main/settings.ts')

const RESET = new Date(Date.now() + 47 * 3600e3).toISOString()
const win = (label, usedPercent, extra = {}) => ({
  label,
  usedPercent,
  resetsAt: RESET,
  status: null,
  scoped: false,
  ...extra
})

function bothPools() {
  return [
    win('5時間', 0, { windowMinutes: 300 }),
    win('週間', 98, { windowMinutes: 10080 }),
    win('Gemini models · 5 Hour', 0, {
      group: 'Gemini models',
      windowMinutes: 300
    }),
    win('Gemini models · Weekly', 98, {
      group: 'Gemini models',
      windowMinutes: 10080
    }),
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
}

function claudeOnly() {
  return [
    win('5時間', 45, { windowMinutes: 300 }),
    win('週間', 60, { windowMinutes: 10080 }),
    win('Claude and GPT models · 5 Hour', 45, {
      group: 'Claude and GPT models',
      windowMinutes: 300
    }),
    win('Claude and GPT models · Weekly', 60, {
      group: 'Claude and GPT models',
      windowMinutes: 10080
    })
  ]
}

test('the preference defaults to shown; only an explicit false hides', () => {
  assert.equal(strip.DEFAULT_SHOW_ANTIGRAVITY_CLAUDE_GPT_POOL, true)
  for (const value of [undefined, null, true, 'false', 0, {}]) {
    assert.equal(strip.normalizeShowAntigravityClaudeGptPool(value), true, String(value))
  }
  assert.equal(strip.normalizeShowAntigravityClaudeGptPool(false), false)
})

test('the Claude/GPT pool is identified by its shortened group label', () => {
  const claude = win('Claude and GPT models · Weekly', 0, {
    group: 'Claude and GPT models',
    windowMinutes: 10080
  })
  assert.equal(strip.isAntigravityClaudeGptPoolWindow(claude), true)
  assert.equal(
    strip.isAntigravityClaudeGptPoolWindow({ ...claude, group: 'Claude/GPT' }),
    true
  )
  assert.equal(
    strip.isAntigravityClaudeGptPoolWindow({
      ...claude,
      group: 'Gemini models',
      label: 'Gemini models · Weekly'
    }),
    false
  )
  assert.equal(strip.isAntigravityClaudeGptPoolWindow(win('週間', 0)), false)
})

test('shown (the default): both pools stand in first-appearance order', () => {
  for (const options of [undefined, { showClaudeGptPool: true }]) {
    const verbose = strip.usageStripVerboseSections(bothPools(), options)
    assert.equal(verbose.hasPools, true)
    assert.deepEqual(verbose.plain, [])
    assert.deepEqual(
      verbose.pools.map((pool) => pool.group),
      ['Gemini models', 'Claude and GPT models']
    )
    assert.deepEqual(
      verbose.pools.map((pool) => pool.groupLabel),
      ['Gemini', 'Claude/GPT']
    )
    assert.deepEqual(
      verbose.pools[0].windows.map((entry) => entry.windowName),
      ['5h', 'wk']
    )
    assert.deepEqual(
      verbose.pools[1].windows.map((entry) => entry.window.usedPercent),
      [0, 0]
    )
  }
})

test('hidden: only the Claude/GPT pool leaves — Gemini and its windows stay', () => {
  const verbose = strip.usageStripVerboseSections(bothPools(), {
    showClaudeGptPool: false
  })
  assert.equal(verbose.hasPools, true)
  assert.deepEqual(verbose.plain, [])
  assert.deepEqual(
    verbose.pools.map((pool) => pool.group),
    ['Gemini models']
  )
  assert.deepEqual(
    verbose.pools[0].windows.map((entry) => entry.window.usedPercent),
    [0, 98]
  )
})

test('hidden Claude/GPT-only account: no pool, no plain fall-back leak', () => {
  const hidden = strip.usageStripVerboseSections(claudeOnly(), {
    showClaudeGptPool: false
  })
  assert.equal(hidden.hasPools, true)
  assert.deepEqual(hidden.pools, [])
  assert.deepEqual(hidden.plain, [])
  const shown = strip.usageStripVerboseSections(claudeOnly())
  assert.deepEqual(
    shown.pools.map((pool) => pool.groupLabel),
    ['Claude/GPT']
  )
})

test('providers without pools are untouched by the preference', () => {
  const windows = [
    win('5時間', 10, { windowMinutes: 300 }),
    win('週間', 55, { windowMinutes: 10080 })
  ]
  for (const options of [undefined, { showClaudeGptPool: false }]) {
    const verbose = strip.usageStripVerboseSections(windows, options)
    assert.equal(verbose.hasPools, false)
    assert.deepEqual(verbose.pools, [])
    assert.deepEqual(verbose.plain, windows)
  }
})

test('the headline stays on Gemini either way for a two-pool account', () => {
  for (const showClaudeGptPool of [true, false]) {
    const headline = strip.usageStripHeadline('antigravity', bothPools(), {
      showClaudeGptPool
    })
    assert.equal(headline.group, 'Gemini models')
    assert.equal(headline.usedPercent, 98)
    assert.equal(
      strip.usageStripCompactLabel(bothPools(), headline),
      'Gemini wk'
    )
  }
})

test('a hidden pool never headlines a Claude/GPT-only account', () => {
  const shown = strip.usageStripHeadline('antigravity', claudeOnly())
  assert.equal(shown.group, 'Claude and GPT models')
  assert.equal(strip.usageStripCompactLabel(claudeOnly(), shown), 'Claude/GPT wk')

  const hidden = strip.usageStripHeadline('antigravity', claudeOnly(), {
    showClaudeGptPool: false
  })
  assert.equal(hidden.group, undefined)
  assert.equal(hidden.label, '週間')
  assert.equal(strip.usageStripCompactLabel(claudeOnly(), hidden), '')
})

test('the preference persists in the host settings and preserves other fields', () => {
  const file = join(home, 'settings.json')
  assert.equal(existsSync(file), false)
  assert.equal(settingsMod.getShowAntigravityClaudeGptPool(), true)

  assert.equal(settingsMod.setShowAntigravityClaudeGptPool(false).showAntigravityClaudeGptPool, false)
  assert.equal(settingsMod.getShowAntigravityClaudeGptPool(), false)
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).showAntigravityClaudeGptPool, false)

  assert.equal(settingsMod.setShowAntigravityClaudeGptPool(true).showAntigravityClaudeGptPool, true)
  assert.equal(settingsMod.getShowAntigravityClaudeGptPool(), true)

  // A pre-feature settings file (no field) reads as shown, and a
  // hand-written false reads as hidden.
  writeFileSync(file, JSON.stringify({ usagePercentageDisplay: 'remaining' }))
  assert.equal(settingsMod.getShowAntigravityClaudeGptPool(), true)
  assert.equal(settingsMod.loadHostSettings().usagePercentageDisplay, 'remaining')
  writeFileSync(file, JSON.stringify({ showAntigravityClaudeGptPool: false }))
  assert.equal(settingsMod.getShowAntigravityClaudeGptPool(), false)

  // Writing the preference does not clobber the sibling usage setting.
  writeFileSync(
    file,
    JSON.stringify({ usagePercentageDisplay: 'remaining', showAntigravityClaudeGptPool: true })
  )
  settingsMod.setShowAntigravityClaudeGptPool(false)
  const stored = settingsMod.loadHostSettings()
  assert.equal(stored.usagePercentageDisplay, 'remaining')
  assert.equal(stored.showAntigravityClaudeGptPool, false)
})

test('the wiring runs settings → appearance row → strip', () => {
  const read = (path) => readFileSync(join(__dirname, '..', '..', path), 'utf8')
  const app = read('src/renderer/src/App.tsx')
  assert.match(app, /getShowAntigravityClaudeGptPool/)
  assert.match(app, /setShowAntigravityClaudeGptPool\(show\)/)
  assert.match(app, /Antigravity の Claude\/GPT 使用量を表示/)
  // #151: the strip's prop forwarding moved to components/usage/UsageStrip.tsx.
  assert.match(read('src/renderer/src/components/usage/UsageStrip.tsx'), /showClaudeGptPool: props\.showAntigravityClaudeGptPool/)
  assert.match(read('src/preload/index.ts'), /app:getShowAntigravityClaudeGptPool/)
  assert.match(read('src/main/index.ts'), /app:setShowAntigravityClaudeGptPool/)
  assert.match(read('src/main/settings.ts'), /showAntigravityClaudeGptPool/)
})
