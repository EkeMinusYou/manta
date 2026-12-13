import assert from 'node:assert/strict'
import test from 'node:test'
import { createJiti } from 'jiti'
import { resolve } from 'node:path'

const load = createJiti(import.meta.url, { fsCache: false, alias: { '@shared': resolve('src/shared') } })
const { dockFailures } = load('../../src/renderer/src/lib/worker-failures.ts')
const { workerDockGroups, workerDockSummaryOf, workerDockChipLabel } = load('../../src/shared/worker-dock.ts')
const home = {kind:'home'}
const side = {kind:'chat', chatId:'side'}
const now = Date.now()
const stamp = age => new Date(now-age).toISOString()
const task = (id, fields={}) => ({
  id, botId:'bot', workerId:'worker', projectPath:'/sample', chat:home, status:'failed',
  createdAt:stamp(1000), finishedAt:stamp(0), task:'same', ...fields
})
const worker = {id:'worker', botId:'bot', chat:home, status:'idle'}
const old = task('old')
const done = task('done',{status:'done'})
const retry = task('retry',{workerId:'other',retryOf:'old'})
const rows = (tasks, keys=new Set(), instance=worker) =>
  [...dockFailures('bot',[instance],tasks,key=>keys.has(key)).values()].flat()

test('a recorded retry or continuation replaces the failure at start, even across workers',()=>{
  assert.equal(rows([old,done]).length,1)
  assert.equal(rows([{...old,continuedByTaskId:'missing'}]).length,1)
  for(const status of ['running','failed','done']) {
    const child = {...retry,status}
    const visible = dockFailures('bot',[worker,{...worker,id:'other'}],[old,child],()=>false)
    assert.equal(visible.has('worker'),false)
    assert.equal(visible.get('other')?.[0].failure.taskId,status==='failed'?'retry':undefined)
    assert.equal(rows([{...old,continuedByTaskId:'retry'},{...child,retryOf:undefined}]).length,0)
  }
  const second = task('second',{retryOf:'old'})
  assert.deepEqual(rows([second,old]).map(row=>row.failure.taskId),['second'])
  assert.equal(rows([task('third',{status:'running',retryOf:'second'}),old,second]).length,0)
  for(const mismatch of [{chat:side},{botId:'elsewhere'},{projectPath:'/other'}]) {
    assert.equal(rows([old,{...retry,status:'done',...mismatch}]).length,1)
  }
})

test('captured settlements survive reload, stale snapshots and a new failure on the same worker',()=>{
  const [first] = rows([old])
  const saved = new Set([first.failure.key])
  assert.equal(rows([old],saved,{...worker,lastTask:old}).length,0)
  for(const fresh of [task('new'),{...old,finishedAt:stamp(-1)}]){
    assert.deepEqual(rows([fresh],saved,{...worker,lastTask:old}).map(row=>row.failure.taskId),[fresh.id])
  }
  assert.equal(rows([old],saved,{...worker,status:'discarded'}).length,0)
  assert.equal(rows([old],new Set(),{...worker,lastTask:{...old,status:'running'}}).length,1)
  assert.equal(rows([old,task('new')]).length,2)
  assert.equal(rows([old,task('new')],saved).length,1)
  assert.equal(dockFailures('other',[{...worker,botId:'other'}],[{...old,botId:'other'}],key=>saved.has(key)).size,1)
})

test('bulk snapshot covers the open roster only, counts live asks and running elsewhere independently',()=>{
  const here = rows([old,task('second')])
  const other = rows([{...old,chat:side}],new Set(),{...worker,chat:side})
  const known = {chatIds:new Set(['side'])}
  assert.equal(workerDockGroups(other,'home',{chatIds:new Set()}).own.length,0)
  const live = {...worker,id:'live',status:'running',updatedAt:'now'}
  const group = workerDockGroups([...here,...other,live,{...live,id:'ask',ask:true},{...live,id:'else',chat:side}], 'home',known)
  assert.deepEqual(workerDockSummaryOf(group.own),{total:4,failures:2,needsYou:1,running:1})
  assert.equal(group.elsewhere[0].running,1)
  const keys = new Set(group.own.flatMap(view=>view.failure?[view.failure.key]:[]))
  assert.equal(keys.size,2)
  assert.ok(!keys.has(other[0].failure.key))
  assert.equal(rows([old,task('second'),task('late')],keys).length,1)
})


test('completed/canceled linked items leave the dock through the retry lineage (#133)',()=>{
  const item = (status, refs, extra={}) => ({status, links:refs.map(ref=>({kind:'dispatch',ref})), ...extra})
  const withItems = (tasks, items) =>
    [...dockFailures('bot',[worker],tasks,()=>false,Date.now(),items).values()].flat()
  // Direct link: done and canceled both close the case; the failure
  // record itself stays in history untouched.
  for (const status of ['done','canceled']) {
    assert.equal(withItems([old],[item(status,['old'])]).length,0,status)
  }
  // Open evidence keeps the failure: working, a waiting question on a
  // done item, an unreadable ledger (null) and no link at all.
  assert.equal(withItems([old],[item('working',['old'])]).length,1)
  assert.equal(withItems([old],[item('done',['old'],{question:{text:'次は？'}})]).length,1)
  assert.equal(withItems([old],null).length,1)
  assert.equal(withItems([old],[]).length,1)
  assert.equal(withItems([old],[item('done',['unrelated'])]).length,1)
  // A successor with no link of its own resolves through its retry
  // chain to the original task's closed item (two hops included) —
  // the re-failed successor is history too, not a fresh card.
  const second = task('second',{retryOf:'old'})
  assert.equal(withItems([old,second],[item('done',['old'])]).length,0)
  const third = task('third',{retryOf:'second'})
  assert.equal(withItems([old,second,third],[item('done',['old'])]).length,0)
  // A hop that cannot be proven (different project) stops the walk:
  // the failure stays visible instead of being silently dropped.
  assert.equal(withItems([old,{...second,projectPath:'/other'}],[item('done',['old'])]).length,1)
  // Mixed ledger: only the closed case's failure leaves.
  const other = task('otherfail')
  assert.deepEqual(
    withItems([old,other],[item('done',['old']),item('working',['otherfail'])]).map(row=>row.failure.taskId),
    ['otherfail'])
})

test('four hours is exclusive and measured from settlement, not launch',()=>{
  const windowMs=4*60*60*1000
  const tasks=[windowMs+1,windowMs,windowMs-1].map((age,i)=>
    task(String(i),{createdAt:stamp(windowMs*2),finishedAt:stamp(age)}))
  const at=time=>dockFailures('bot',[worker],tasks,()=>false,time).get(worker.id) ?? []
  assert.deepEqual(at(now).map(row=>row.failure.taskId),['2'])
  assert.equal(at(now)[0].failure.expiresAt,now+1)
  assert.equal(at(now+1).length,0)
})

test('four newest per chat, binary tie break, refill after clear, live rows outside the limit',()=>{
  const failures=['e','d','c','b','a','f'].map(id=>task(id,{finishedAt:stamp(id==='f'?1:10)}))
  const live={...worker,id:'live',status:'running',updatedAt:stamp(0)}
  const own=keys=>workerDockGroups([...rows(failures,keys),live,{...live,id:'prompt',ask:true}], 'home',{}).own
  const ids=list=>list.filter(row=>row.failure).map(row=>row.failure.taskId)
  const first=own()
  assert.deepEqual(ids(first),['f','a','b','c'])
  const summary=workerDockSummaryOf(first)
  assert.deepEqual(summary,{total:6,failures:4,needsYou:1,running:1})
  const t=(key,{count})=>key.replace('{count}',String(count))
  assert.equal(workerDockChipLabel(summary,0,t),'5 件の対応待ち · 6 件のワーカー')
  // #138: a running roster names its subject so the chip never
  // reads as a tool run's own 実行中 count in the same view.
  assert.equal(workerDockChipLabel({total:2,failures:0,needsYou:0,running:2},0,t),'ワーカー 2 件が実行中')
  assert.equal(workerDockChipLabel({total:0,failures:0,needsYou:0,running:0},3,t),'ワーカー 3 件が実行中')
  const keys=new Set(first.flatMap(row=>row.failure?[row.failure.key]:[]))
  assert.deepEqual(ids(own(keys)),['d','e'])
})
