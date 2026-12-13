// node --test tools/qa/model-cache-ttl.test.cjs
// #106: live Codex / OpenCode Go model lists are fetched on demand
// and reused for 15 minutes; every other result (Claude /
// Antigravity lists, and any probe failure) keeps the minute cache
// so a transient failure or a fresh login recovers quickly.
const { test, after } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const home = fs.mkdtempSync(join(tmpdir(), 'manta-model-ttl-'))
after(() => fs.rmSync(home, { recursive: true, force: true }))
process.env.MANTA_HOME = process.env.HOME = home
const electron = join(home, 'electron.cjs')
fs.writeFileSync(electron, 'module.exports = {}')
const load = require('jiti').createJiti(__filename, { fsCache: false, alias: { electron } })
const {
  MODEL_CACHE_LONG_TTL_MS,
  isModelCacheFresh,
  modelCacheTtlMs
} = load('../../src/main/model-resolution.ts')

test('only live Codex and OpenCode Go lists get the 15-minute TTL', () => {
  assert.equal(MODEL_CACHE_LONG_TTL_MS, 15 * 60_000)
  assert.equal(modelCacheTtlMs('codex', 'live'), 15 * 60_000)
  assert.equal(modelCacheTtlMs('opencode-go', 'live'), 15 * 60_000)
  // Probe failures stay on the minute cache, whatever the provider.
  assert.equal(modelCacheTtlMs('codex', 'catalog'), 60_000)
  assert.equal(modelCacheTtlMs('opencode-go', 'session'), 60_000)
  // The other providers keep the existing minute cache.
  assert.equal(modelCacheTtlMs('claude-code', 'live'), 60_000)
  assert.equal(modelCacheTtlMs('antigravity', 'live'), 60_000)
})

test('freshness follows the same boundary resolve and peek share', () => {
  const at = 1_000_000_000_000
  const entry = (source) => ({ source, probedAt: at })
  // Inside the window, and at the exact boundary (stale: `< TTL`).
  assert.equal(isModelCacheFresh('codex', entry('live'), at + 15 * 60_000 - 1), true)
  assert.equal(isModelCacheFresh('codex', entry('live'), at + 15 * 60_000), false)
  assert.equal(isModelCacheFresh('opencode-go', entry('live'), at + 14 * 60_000), true)
  assert.equal(isModelCacheFresh('opencode-go', entry('live'), at + 16 * 60_000), false)
  assert.equal(isModelCacheFresh('codex', entry('catalog'), at + 59_000), true)
  assert.equal(isModelCacheFresh('codex', entry('catalog'), at + 60_000), false)
  assert.equal(isModelCacheFresh('claude-code', entry('live'), at + 59_000), true)
  assert.equal(isModelCacheFresh('claude-code', entry('live'), at + 61_000), false)
  assert.equal(isModelCacheFresh('antigravity', entry('live'), at + 61_000), false)
  // A probedAt in the future (clock skew) reads as fresh, never stale.
  assert.equal(isModelCacheFresh('codex', entry('live'), at - 1), true)
})
