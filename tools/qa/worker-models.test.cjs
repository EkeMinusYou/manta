const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')

test('worker replacement preserves existing models and grants, validates changed rows and reloads IDs', t => {
  const home = fs.mkdtempSync(join(tmpdir(), 'manta-models-'))
  t.after(() => fs.rmSync(home, { recursive: true, force: true }))
  process.env.MANTA_HOME = process.env.HOME = home
  const electron = join(home, 'electron.cjs')
  fs.writeFileSync(electron, 'module.exports = {}')
  const load = require('jiti').createJiti(__filename, { fsCache: false, alias: { electron } })
  const { createAccount } = load('../../src/main/accounts.ts')
  const { getBot, updateBotWorkers } = load('../../src/main/bots.ts')
  const { parseCodexModelRow } = load('../../src/main/models.ts')
  const { GO_SYSTEM } = load('../../src/shared/opencode-account.ts')
  createAccount({ provider: 'codex', name: 'demo' })
  const base = { agent: 'codex', account: 'demo', permissionMode: 'ask', placement: 'new-top-level' }
  const go = { ...base, agent: 'opencode-go', account: GO_SYSTEM, model: 'opencode-go/test' }
  const existing = [
    { ...go, name: 'tools', goAutoTools: true },
    { ...go, name: 'reader', goWorktreeRead: true },
    { ...base, name: 'legacy', model: 'Old Model' },
    { ...base, name: 'custom', model: 'vendor/custom:2' }
  ]
  const name = 'Demo'
  const dir = join(home, 'bots', name)
  fs.mkdirSync(dir, { recursive: true })
  const file = join(dir, 'bot.json')
  fs.writeFileSync(file, JSON.stringify({ ...base, id: 'demo', name, folder: name, workers: existing, defaultWorker: 'reader' }))
  const prior = getBot(name).workers
  assert.deepEqual(prior, existing)
  const row = parseCodexModelRow({ id: 'metadata', model: 'test-model', displayName: 'Test Model 1' })
  const worker = { ...base, name: 'new', model: row.id }
  for (const model of [row.label, 'a'.repeat(201), 'a\0b']) {
    assert.throws(() => updateBotWorkers(name, [...prior, { ...worker, model }]), /Invalid model id/)
  }
  assert.throws(() => updateBotWorkers(name, [{ ...go, name: 'bad', model: row.id }]), /OpenCode Go/)
  assert.throws(() => updateBotWorkers(name, [{ ...prior[2], placement: 'current' }]), /Invalid model id/)
  const saved = [...existing, worker, { ...base, name: 'auto', model: null }]
  updateBotWorkers(name, saved)
  assert.deepEqual(JSON.parse(fs.readFileSync(file)).workers, saved)
  assert.deepEqual(getBot(name).workers, saved)
  assert.equal(getBot(name).defaultWorker, 'reader')
  updateBotWorkers(name, existing)
  assert.deepEqual(getBot(name).workers, existing)
})
