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
  const raw = [
    { ...go, name: 'tools', goAutoTools: true },
    { ...go, name: 'reader', goWorktreeRead: true },
    { ...base, name: 'legacy', model: 'Old Model' },
    { ...base, name: 'custom', model: 'vendor/custom:2' }
  ]
  const name = 'Demo'
  const dir = join(home, 'bots', name)
  fs.mkdirSync(dir, { recursive: true })
  const file = join(dir, 'bot.json')
  fs.writeFileSync(file, JSON.stringify({ ...base, id: 'demo', name, folder: name, workers: raw, defaultWorker: 'reader' }))
  // Simulate a host that cannot start Seatbelt, independently of this test machine.
  const blocked = t.mock.method(require('node:child_process'),'execFileSync',()=>{throw Error('sandbox unavailable')})
  const existing = [
    {...go,name:'tools'},
    {...go,name:'reader'},...raw.slice(2)
  ]
  const prior = getBot(name).workers
  blocked.mock.restore()
  assert.deepEqual(prior, existing)
  updateBotWorkers(name,prior)
  assert.deepEqual(JSON.parse(fs.readFileSync(file)).workers,existing)
  const stored = JSON.parse(fs.readFileSync(file))
  const invalid = [{goAutoTools:'true'},{goWorktreeRead:true},{goFullAccess:true},
    {goWorkspaceAccess:true},{account:null},{account:'missing'},{permissionMode:'full-access'},
    {permissionMode:'unknown'},{permissionMode:undefined}]
  stored.workers = invalid.map((fields,i)=>({...raw[0],...fields,name:'unknown-'+i}))
  fs.writeFileSync(file,JSON.stringify(stored))
  const unknown = getBot(name).workers
  assert.equal(unknown.length,invalid.length)
  assert.ok(unknown.every(w=>w.permissionMode==='ask' && !w.goFullAccess && !w.goWorkspaceAccess))
  stored.workers = existing
  fs.writeFileSync(file,JSON.stringify(stored))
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
  const full = {...go,name:'full',permissionMode:'full-access',goFullAccess:true}
  updateBotWorkers(name,[...existing,full])
  assert.deepEqual(getBot(name).workers.at(-1),full)
  const changed = {...full,model:'opencode-go/other'}
  updateBotWorkers(name,[...existing,changed])
  assert.deepEqual(getBot(name).workers.at(-1),changed)
  const {goFullAccess:_removed,...legacy} = changed
  updateBotWorkers(name,[...existing,legacy])
  assert.deepEqual(getBot(name).workers.at(-1),{...legacy,permissionMode:'ask'})
  const workspace = {...legacy,permissionMode:'workspace',goWorkspaceAccess:true}
  updateBotWorkers(name,[...existing,workspace])
  assert.deepEqual(getBot(name).workers.at(-1),workspace)
  for(const invalid of [undefined,'true',false]) {
    updateBotWorkers(name,[...existing,{...workspace,goWorkspaceAccess:invalid}])
    assert.deepEqual(getBot(name).workers.at(-1),{...legacy,permissionMode:'ask'})
  }
  for(const conflict of [{goFullAccess:true},{goAutoTools:true},{goWorktreeRead:true}]) {
    updateBotWorkers(name,[...existing,{...workspace,...conflict}])
    assert.deepEqual(getBot(name).workers.at(-1),{...legacy,permissionMode:'ask'})
  }
  updateBotWorkers(name, existing)
  assert.deepEqual(getBot(name).workers, existing)
})
