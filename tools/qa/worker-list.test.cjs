const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')

const load = require('jiti').createJiti(__filename, { fsCache: false })
const {
  moveWorkerBy,
  moveWorkerToIndex,
  moveWorkerToInsertIndex,
  workerInsertIndexAt,
  workerNameTaken
} = load('../../src/shared/worker-list.ts')
const { selectedWorker } = load('../../src/shared/worker-default.ts')

const named = (...names) => names.map((name) => ({ name }))
const names = (workers) => workers.map((worker) => worker.name)

test('keyboard and drag reorder share one array-order rule', () => {
  const workers = named('reader', 'reviewer', 'writer')
  assert.deepEqual(names(moveWorkerBy(workers, 'writer', -1)), ['reader', 'writer', 'reviewer'])
  assert.deepEqual(names(moveWorkerBy(workers, 'reader', 1)), ['reviewer', 'reader', 'writer'])
  // Ends and unknown names are no-ops, and the input is never mutated.
  assert.deepEqual(names(moveWorkerBy(workers, 'reader', -1)), ['reader', 'reviewer', 'writer'])
  assert.deepEqual(names(moveWorkerBy(workers, 'writer', 1)), ['reader', 'reviewer', 'writer'])
  assert.deepEqual(names(moveWorkerBy(workers, 'missing', 1)), ['reader', 'reviewer', 'writer'])
  assert.deepEqual(names(moveWorkerToIndex(workers, 'reader', 2)), ['reviewer', 'writer', 'reader'])
  assert.deepEqual(names(moveWorkerToIndex(workers, 'writer', 0)), ['writer', 'reader', 'reviewer'])
  assert.deepEqual(names(moveWorkerToIndex(workers, 'reader', 99)), ['reviewer', 'writer', 'reader'])
  assert.deepEqual(names(workers), ['reader', 'reviewer', 'writer'])
})

test('the pointer selects an insertion boundary by row half', () => {
  assert.equal(workerInsertIndexAt(0, 100, 100, 40), 0)
  assert.equal(workerInsertIndexAt(1, 119, 100, 40), 1)
  assert.equal(workerInsertIndexAt(1, 120, 100, 40), 2)
  assert.equal(workerInsertIndexAt(2, 139, 100, 40), 3)
  assert.equal(workerInsertIndexAt(2, 999, 100, 40), 3)
})

test('insertion-boundary moves land where the line was drawn, own edges are no-ops', () => {
  const workers = named('reader', 'reviewer', 'writer')
  assert.deepEqual(names(moveWorkerToInsertIndex(workers, 'writer', 0)), ['writer', 'reader', 'reviewer'])
  assert.deepEqual(names(moveWorkerToInsertIndex(workers, 'reader', 3)), ['reviewer', 'writer', 'reader'])
  assert.deepEqual(names(moveWorkerToInsertIndex(workers, 'reader', 2)), ['reviewer', 'reader', 'writer'])
  assert.deepEqual(names(moveWorkerToInsertIndex(workers, 'writer', 1)), ['reader', 'writer', 'reviewer'])
  assert.deepEqual(names(moveWorkerToInsertIndex(workers, 'reviewer', 1)), ['reader', 'reviewer', 'writer'])
  assert.deepEqual(names(moveWorkerToInsertIndex(workers, 'reviewer', 2)), ['reader', 'reviewer', 'writer'])
  assert.deepEqual(names(moveWorkerToInsertIndex(workers, 'writer', -5)), ['writer', 'reader', 'reviewer'])
  assert.deepEqual(names(moveWorkerToInsertIndex(workers, 'missing', 1)), ['reader', 'reviewer', 'writer'])
  assert.deepEqual(names(workers), ['reader', 'reviewer', 'writer'])
  const full = workers.map((w, i) => ({ ...w, model: `m${i}` }))
  assert.deepEqual(moveWorkerToInsertIndex(full, 'writer', 0)[0], { name: 'writer', model: 'm2' })
})

test('moving and renaming keep the default designation reachable, Bot inheritance untouched', () => {
  const workers = named('reader', 'reviewer', 'writer')
  // Reorder alone: every name still resolves, so the designation follows.
  const moved = moveWorkerBy(workers, 'reviewer', 1)
  assert.equal(selectedWorker({ workers: moved, defaultWorker: 'reviewer' }), 'reviewer')
  assert.equal(selectedWorker({ workers: moved, defaultWorker: null }), null)
  // A rename makes main's selectedWorker drop the vanished name; the
  // settings save then re-points the designation at the new name.
  const renamed = workers.map((w) => (w.name === 'reviewer' ? { name: 'critic' } : w))
  assert.equal(selectedWorker({ workers: renamed, defaultWorker: 'reviewer' }), null)
  assert.equal(selectedWorker({ workers: renamed, defaultWorker: 'critic' }), 'critic')
  assert.equal(selectedWorker({ workers: renamed, defaultWorker: null }), null)
})

test('duplicate-name validation knows the row being edited', () => {
  const workers = named('reader', 'reviewer', 'writer')
  assert.equal(workerNameTaken(workers, 'reviewer', null), true)
  assert.equal(workerNameTaken(workers, 'reviewer', 'reviewer'), false)
  assert.equal(workerNameTaken(workers, 'writer', 'reviewer'), true)
  assert.equal(workerNameTaken(workers, 'critic', 'reviewer'), false)
  assert.equal(workerNameTaken(workers, '', null), false)
  // Retry after the rename already landed: the save path re-points
  // the editing name at the landed name, so its own row is not a
  // clash — but renaming onward onto another row still is.
  const renamed = workers.map((w) => (w.name === 'reviewer' ? { name: 'critic' } : w))
  assert.equal(workerNameTaken(renamed, 'critic', 'critic'), false)
  assert.equal(workerNameTaken(renamed, 'reader', 'critic'), true)
  assert.equal(workerNameTaken(renamed, 'reader', 'reviewer'), true)
})

test('reorder and rename persist through bot.json and reload intact', (t) => {
  const home = fs.mkdtempSync(join(tmpdir(), 'manta-worker-list-'))
  t.after(() => fs.rmSync(home, { recursive: true, force: true }))
  process.env.MANTA_HOME = process.env.HOME = home
  const electron = join(home, 'electron.cjs')
  fs.writeFileSync(electron, 'module.exports = {}')
  const loadMain = require('jiti').createJiti(__filename, {
    fsCache: false,
    alias: { electron }
  })
  const { createAccount } = loadMain('../../src/main/accounts.ts')
  const { getBot, setBotDefaultWorker, updateBotWorkers } = loadMain(
    '../../src/main/bots.ts'
  )
  createAccount({ provider: 'codex', name: 'demo' })
  const base = {
    agent: 'codex',
    account: 'demo',
    model: null,
    permissionMode: 'ask',
    placement: 'new-top-level'
  }
  const workers = ['reader', 'reviewer', 'writer'].map((name) => ({ ...base, name }))
  const dir = join(home, 'bots', 'Demo')
  fs.mkdirSync(dir, { recursive: true })
  const file = join(dir, 'bot.json')
  fs.writeFileSync(
    file,
    JSON.stringify({ ...base, id: 'demo', name: 'Demo', folder: 'Demo', workers, defaultWorker: 'reviewer' })
  )

  // Reorder: stored order and the default designation both survive a reload.
  const reordered = moveWorkerBy(getBot('Demo').workers, 'writer', -1)
  updateBotWorkers('Demo', reordered)
  assert.deepEqual(names(getBot('Demo').workers), ['reader', 'writer', 'reviewer'])
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).workers.map((w) => w.name), [
    'reader',
    'writer',
    'reviewer'
  ])
  assert.equal(getBot('Demo').defaultWorker, 'reviewer')

  // Rename of the default: main alone falls back to Bot inheritance,
  // and the settings follow-up (setBotDefaultWorker) restores it.
  const renamed = getBot('Demo').workers.map((w) =>
    w.name === 'reviewer' ? { ...w, name: 'critic' } : w
  )
  updateBotWorkers('Demo', renamed)
  assert.equal(getBot('Demo').defaultWorker, null)
  setBotDefaultWorker(getBot('Demo').id, 'critic')
  assert.deepEqual(names(getBot('Demo').workers), ['reader', 'writer', 'critic'])
  assert.equal(getBot('Demo').defaultWorker, 'critic')

  // Duplicate names remain refused by the store itself.
  assert.throws(
    () => updateBotWorkers('Demo', [...renamed, { ...base, name: 'reader' }]),
    /Duplicate worker name/
  )
})
