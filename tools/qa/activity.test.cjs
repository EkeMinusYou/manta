const { test } = require('node:test')
const assert = require('node:assert/strict')
const load = require('jiti').createJiti(__filename, { fsCache: false })
const { commandPreview } = load('../../src/renderer/src/lib/command-preview.ts')
const { appendDelivery, workerEventPlan } = load('../../src/renderer/src/lib/home-delivery.ts')

test('only unwrap a single, unambiguous shell argument before shortening', () => {
  assert.equal(commandPreview("/opt/homebrew/bin/zsh -lc 'manta  orchestration\n worker-read'"), 'manta orchestration worker-read')
  assert.equal(commandPreview('bash -c "echo \\"a b\\""'), 'echo "a b"')
  assert.equal(commandPreview("sh -c 'echo hi'"), 'echo hi')
  for (const raw of ["sh -c 'x' | cat", "sh -c 'x' -- arg", "sh -c 'x", "sh -c 'x';echo y",
    "echo fake /bin/sh -c 'hidden'", "echo;/bin/sh -c 'hidden'", "sh -c echo", "sh -c ''"]) {
    assert.equal(commandPreview(raw), raw)
  }
})
test('preview keeps the original argument boundary and never splits a surrogate pair', () => {
  const prefix = 'x'.repeat(78)
  assert.equal(commandPreview("zsh -lc '" + prefix + "🚀 test'"), prefix + '…')
  assert.equal(commandPreview('x'.repeat(80)), 'x'.repeat(80))
  assert.equal(commandPreview('x'.repeat(81)), 'x'.repeat(79)+'…')
})
test('merge only adjacent events from one known dispatch, preserving details and row indices', () => {
  const dispatches = new Map([['a', {}], ['b', {}]])
  const start = {kind:'worker',dispatchId:'a'}
  const wake = (id,text) => ({workerWakeId:'same',workerWakeName:'default',workerWakeTaskId:id,text})
  const rows = [start]
  appendDelivery(rows, wake('a','first'), false)
  appendDelivery(rows, wake('a','second'), false)
  appendDelivery(rows, wake('b','other'), false)
  const plan = workerEventPlan(rows, dispatches)
  assert.deepEqual([...plan.hidden],[0,1])
  assert.deepEqual([...plan.merged],[[2,{dispatchId:'a',reports:['first','second']}]])
  assert.equal(rows.length,4)
  for (const barrier of [{kind:'tool'}, {kind:'message',role:'user',text:'owner'}, {kind:'toolrun'}]) {
    assert.equal(workerEventPlan([start,barrier,rows[1]],dispatches).hidden.size,0)
  }
  assert.equal(workerEventPlan(rows,new Map()).hidden.size,0)
  for (const id of ['b', undefined]) {
    const batch = [start]
    for (const item of ['a',id]) appendDelivery(batch,{...wake(item,'update'),turnId:'shared'},true)
    assert.equal(workerEventPlan(batch,dispatches).hidden.size,0)
  }
})
