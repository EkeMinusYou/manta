// node --test tools/qa/worker-follow-up.test.cjs
const { test, after } = require('node:test')
const assert = require('node:assert/strict')
const { mkdirSync, mkdtempSync, readFileSync, rmSync } = require('node:fs')
const { join } = require('node:path')
const home = mkdtempSync(join(require('node:os').tmpdir(), 'manta-follow-up-'))
after(() => rmSync(home, { recursive: true, force: true }))
process.env.HOME = process.env.MANTA_HOME = home
const load = require('jiti').createJiti(__filename, { fsCache: false })
const { SessionManager } = load('../../src/main/sessions.ts')
const { AcpRpcError } = load('../../src/main/acp.ts')
const { loadSendQueue, loadJournal } = load('../../src/main/journal.ts')
const { recoveredDispatches } = load('../../src/renderer/src/lib/worker-progress.ts')

const failed = {
  id: 'a', workerId: 'wk', workerName: 'default', projectPath: '/project',
  task: 'first', createdAt: '01', finishedAt: '02', status: 'failed', errorMessage: 'test failed'
}
const done = { ...failed, id: 'b', createdAt: '03', finishedAt: '04', task: 'different', status: 'done' }

test('successful retries across workers, restart continuations and retry chains retain failed history', () => {
  const retry = { ...done, retryOf: 'a', workerId: 'wk2' }
  assert.deepEqual([...recoveredDispatches([failed, retry])], ['a'])
  assert.deepEqual([...recoveredDispatches([done, { ...failed, continuedByTaskId: 'b' }])], ['a'])
  const last = { ...done, id: 'c', createdAt: '05', retryOf: 'b' }
  assert.deepEqual(recoveredDispatches([failed, last, { ...retry, status: 'failed' }]), new Set(['a', 'b']))
  assert.equal(failed.status, 'failed')
  assert.equal(failed.errorMessage, 'test failed')
})

test('only equivalent or superseded legacy failures lose their active alert', () => {
  for (const errorMessage of ['Command failed: git -C /my repo worktree add -b invalid',
    'Interrupted by a follow-up brief.']) {
    const old = { ...failed, errorMessage }
    assert.deepEqual([...recoveredDispatches([done, old])], ['a'])
    for (const change of [{ workerId: 'other' }, { status: 'running' }, { status: 'failed' },
      { projectPath: '/elsewhere' }, { createdAt: '00' }]) {
      assert.equal(recoveredDispatches([old, { ...done, ...change }]).size, 0)
    }
  }
  assert.equal(recoveredDispatches([failed, done]).size, 0)
  assert.equal(recoveredDispatches([failed, { ...done, task: failed.task }]).size, 1)
  assert.equal(recoveredDispatches([failed, { ...done, status: 'running', retryOf: 'a' }]).size, 0)
})

function fixture(name, agent = 'codex') {
  mkdirSync(join(home, 'bots', name), { recursive: true })
  const bot = { id: name, name, agent }
  const events = []
  const manager = new SessionManager((_, event) => events.push(event))
  const state = manager.stateFor(bot)
  state.busy = true
  const turn = manager.beginTurn(bot, name)
  const session = manager.createSession(bot, () => {})
  manager.sessions.set(name, session)
  session.turnActive = true
  session.turnSettled = false
  session.turnId = 'active'
  session.threadId = 'thread'
  session.interruptTurn = session.stop = () => assert.fail('parent interrupted')
  const sent = []
  session.send = (text) => sent.push(text)
  return {
    manager, bot, session, state, sent, turn,
    send: (text, files) => manager.sendOwnerMessage(bot, text, files),
    queued: () => loadSendQueue(name).items,
    users: () => events.filter((e) => e.type === 'user_message')
  }
}

test('Codex gets text and image on the live parent once, preserving explicit queue and turn', async () => {
  const f = fixture('accepted')
  const calls = []
  f.session.peer = { call: async (...args) => calls.push(args) }
  f.manager.send(f.bot, 'explicit queue')
  const file = { name: 'photo.png', path: '/staged/photo.png', mimeType: 'image/png' }
  await f.send('owner', [file])
  assert.equal(calls.length, 1)
  const [[method, params]] = calls
  assert.equal(method, 'turn/steer')
  assert.equal(params.expectedTurnId, 'active')
  assert.equal(params.threadId, 'thread')
  assert.match(params.input[0].text, /^owner/)
  assert.equal(params.input[1].path, file.path)
  assert.equal(f.users().length, 1)
  assert.equal(f.users()[0].turnId, f.turn)
  assert.equal(f.users()[0].steered, true)
  assert.deepEqual(loadJournal(f.bot.name).map((entry) => entry.text), ['owner'])
  assert.deepEqual(f.queued().map((entry) => entry.text), ['explicit queue'])
  assert.deepEqual(f.sent, [])
})

test('two refused sends each queue once, with no hidden provider retry', async () => {
  const f = fixture('refused')
  f.session.peer = { call: async () => { throw new AcpRpcError(-32601, 'unsupported') } }
  await Promise.all([f.send('one'), f.send('two')])
  assert.deepEqual(f.queued().map((entry) => entry.text), ['one', 'two'])
  assert.deepEqual(f.users(), [])
  for (let i = 0; i < 2; i++) {
    f.state.busy = false
    f.manager.dispatchNext(f.bot.name)
  }
  assert.deepEqual(f.sent, ['one', 'two'])
  assert.deepEqual(f.queued(), [])
})

test('late refusal after turn end delivers once, ambiguous transport errors never resend', async () => {
  const f = fixture('late')
  f.session.peer = { call: async () => {
    f.state.busy = false
    throw new AcpRpcError(-32600, 'turn ended')
  } }
  await f.send('next')
  assert.deepEqual(f.sent, ['next'])
  f.session.peer = { call: async () => { throw new Error('connection lost') } }
  await assert.rejects(f.send('uncertain'), /connection lost/)
  assert.deepEqual(f.sent, ['next'])
  assert.deepEqual(f.queued(), [])
  assert.equal(f.users().length, 1)
})

test('Claude injects directly, ACP and a starting Codex turn queue safely', async () => {
  const f = fixture('claude', 'claude-code')
  const rows = []
  f.session.sdkQuery = {}
  f.session.inbox = { push: (row) => rows.push(row) }
  await f.send('owner')
  assert.equal(rows[0].message.content[0].text, 'owner')
  assert.equal(f.users().length, 1)
  assert.deepEqual(f.queued(), [])
  for (const agent of ['antigravity', 'codex']) {
    const starting = fixture(agent, agent)
    starting.session.turnId = null
    await starting.send('wait')
    assert.equal(starting.queued().length, 1)
    assert.deepEqual(starting.users(), [])
  }
})

test('Enter queues while active and the alternate steers independently of worker lifetime', () => {
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(main, /if \(!queue\) \{\s*return sessions.sendOwnerMessage/)
  const app = readFileSync('src/renderer/src/App.tsx', 'utf8')
  // #151: HomeComposer moved to components/composer/HomeComposer.tsx.
  const composer = readFileSync('src/renderer/src/components/composer/HomeComposer.tsx', 'utf8')
  assert.match(composer, /alternateSend: nativeFollowUp \? 'steer'/)
  assert.match(app, /const queue = !\(alternate && nativeFollowUp\)/)
  assert.match(main, /attachments\?: SessionAttachment\[\], queue = true/)
  assert.match(app, /setDrafts\(.*\[text, prev\[key\]\]/)
  assert.match(app, /appendAttachments\(botName, atts\)/)
})

test('a refusal racing an owner stop cannot release the queue or dispatch into a new session', async () => {
  const f = fixture('stopped')
  f.session.peer = { call: async () => {
    f.state.holdQueue = true
    f.state.busy = false
    throw new AcpRpcError(-32600, 'stopped')
  } }
  await assert.rejects(f.send('keep draft'), /下書き|draft/)
  assert.equal(f.state.holdQueue, true)
  assert.deepEqual(f.sent, [])
  assert.deepEqual(f.queued(), [])
})

test('an accepted steer stays attached to its original turn even if the reply was late', async () => {
  const f = fixture('accepted-late')
  f.session.peer = { call: async () => {
    f.manager.openTurns.delete(f.bot.name)
    f.manager.beginTurn(f.bot, f.bot.name)
    f.state.lastDeliveredText = 'new turn'
  } }
  await f.send('first')
  assert.equal(f.users()[0].turnId, f.turn)
  assert.equal(f.state.lastDeliveredText, 'new turn')
  assert.deepEqual(f.sent, [])
  assert.deepEqual(f.queued(), [])
})

const { writeFileSync } = require('node:fs')
const { attachmentsDir } = load('../../src/main/attachments.ts')
function staged(bot, name, mimeType) {
  const folder = attachmentsDir(bot.name)
  mkdirSync(folder, { recursive: true })
  const path = join(folder, name)
  writeFileSync(path, 'fixture')
  return { name, mimeType, path }
}

test('send-all delivers visible rows separately with both attachments and preserves every internal wake', async () => {
  const f = fixture('send-all')
  const { manager: m, bot, state } = f
  const image = staged(bot, 'shot.png', 'image/png')
  const note = staged(bot, 'note.txt', 'text/plain')
  m.send(bot, 'report', { worker: { id: 'wk', name: 'default' } })
  m.send(bot, 'first', { attachments: [image] })
  m.send(bot, 'item', { item: { uid: 'it', number: 1, title: 'item' } })
  m.send(bot, 'second', { attachments: [note] })
  m.send(bot, 'schedule', { schedule: { id: 's', name: 'sched' } })
  m.send(bot, 'continue', { autoContinue: true })
  m.send(bot, 'host', { hostTurn: 'compact' })
  const [, a, , b] = state.queue
  m.reorderQueued(bot, [b.id, a.id])
  const ids = [b.id, a.id]
  const calls = []
  const ack = Promise.withResolvers()
  f.session.peer = { call(method, params) {
    calls.push([method, params])
    return ack.promise
  } }
  await m.sendAllQueued(bot, [a.id, b.id])
  assert.equal(calls.length, 0)
  const sending = m.sendAllQueued(bot, ids)
  await m.sendAllQueued(bot, ids)
  assert.equal(calls.length, 1)
  const [[method, { input, expectedTurnId }]] = calls
  assert.equal(method, 'turn/steer')
  assert.equal(expectedTurnId, 'active')
  assert.match(input[0].text, /^second/)
  assert.ok(input[0].text.includes(note.path))
  assert.equal(input.length, 1)
  assert.deepEqual(f.users(), [])
  assert.equal(loadSendQueue(bot.name).held, true)
  assert.deepEqual(f.queued()[1].attachments, [note])
  m.send(bot, 'later')
  await m.steerQueued(bot, a.id)
  assert.equal(calls.length, 1)
  ack.resolve({})
  await sending
  assert.equal(loadSendQueue(bot.name).held, false)
  assert.deepEqual(calls[1][1].input[1], { type: 'localImage', path: image.path })
  assert.deepEqual(f.users().map(u => u.attachments), [['note.txt'], ['shot.png']])
  assert.deepEqual(f.users().map(u => u.text), ['second', 'first'])
  assert.ok(f.users().every(u => u.turnId === f.turn && u.steered))
  await m.sendAllQueued(bot, ids)
  for (let i = 0; i < 6; i++) {
    state.busy = false
    m.dispatchNext(bot.name)
  }
  assert.deepEqual(f.sent, ['report', 'item', 'schedule', 'continue', 'host', 'later'])
  assert.deepEqual(f.queued(), [])
  assert.equal(calls.length, 2)
})

test('explicit rejection keeps separate messages, keeping staged files across restart', async () => {
  const f = fixture('batch-refusal')
  const image = staged(f.bot, 'shot.png', 'image/png')
  f.manager.send(f.bot, 'one', { attachments: [image] })
  f.manager.send(f.bot, 'two')
  f.session.peer = { call: async () => { throw new AcpRpcError(-32601, 'unsupported') } }
  await f.manager.sendAllQueued(f.bot)
  assert.equal(loadSendQueue(f.bot.name).held, false)
  assert.equal(f.queued().length, 2)
  const restored = new SessionManager(() => {})
  const received = []
  restored.getSession = () => ({ send: (...args) => received.push(args) })
  restored.syncQueue(f.bot)
  restored.syncQueue(f.bot)
  assert.deepEqual(received, [['one', [image]]])
  assert.deepEqual(f.queued().map(i => i.text), ['two'])
})

test('ambiguous batch reply holds the intact message and prevents automatic replay', async () => {
  const f = fixture('batch-unknown')
  f.manager.send(f.bot, 'one')
  f.manager.send(f.bot, 'two')
  f.session.peer = { call: async () => { throw new Error('socket closed') } }
  await assert.rejects(f.manager.sendAllQueued(f.bot), /送信結果|uncertain/)
  f.state.busy = false
  f.manager.syncQueue(f.bot)
  assert.equal(loadSendQueue(f.bot.name).held, true)
  assert.deepEqual(f.queued().map((entry) => entry.text), ['one', 'two'])
  assert.deepEqual(f.sent, [])
  f.manager.releaseQueue(f.bot)
  assert.deepEqual(f.sent, ['one'])
  assert.deepEqual(f.queued().map(i => i.text), ['two'])
})

test('missing attachment leaves the original drafts and their IDs untouched', async () => {
  const f = fixture('batch-attachment')
  const file = staged(f.bot, 'lost.png', 'image/png')
  f.manager.send(f.bot, 'a', { attachments: [file] })
  f.manager.send(f.bot, 'b')
  const original = f.queued()
  rmSync(file.path)
  await assert.rejects(f.manager.sendAllQueued(f.bot), /添付|attachment/)
  assert.deepEqual(f.queued(), original)
  assert.deepEqual(f.state.queue, original)
  assert.deepEqual(f.users(), [])
})

test('Claude receives separate injections and ACP safely drains at turn end', async () => {
  const f = fixture('batch-claude', 'claude-code')
  const messages = []
  f.session.sdkQuery = {}
  f.session.inbox = { push: (row) => messages.push(row) }
  f.manager.send(f.bot, 'a')
  f.manager.send(f.bot, 'b')
  await f.manager.sendAllQueued(f.bot)
  assert.deepEqual(messages.map((row) => row.message.content[0].text), ['a', 'b'])
  assert.deepEqual(f.queued(), [])
  const acp = fixture('batch-acp', 'antigravity')
  acp.manager.send(acp.bot, 'c')
  acp.manager.send(acp.bot, 'd')
  await acp.manager.sendAllQueued(acp.bot)
  assert.deepEqual(acp.sent, [])
  acp.state.busy = false
  acp.manager.dispatchNext(acp.bot.name)
  acp.state.busy = false
  acp.manager.dispatchNext(acp.bot.name)
  assert.deepEqual(acp.sent, ['c', 'd'])
  assert.deepEqual(acp.queued(), [])
})

test('restart after uncertain delivery cannot resend the batch on an unrelated owner send', async () => {
  const f = fixture('uncertain-restart')
  f.manager.send(f.bot, 'one')
  f.manager.send(f.bot, 'two')
  f.session.peer = { call: async () => { throw new Error('closed') } }
  await assert.rejects(f.manager.sendAllQueued(f.bot))
  const restored = new SessionManager(() => {})
  const received = []
  restored.getSession = () => ({ send: (text) => received.push(text) })
  restored.syncQueue(f.bot)
  restored.send(f.bot, 'later')
  assert.deepEqual(received, [])
  assert.deepEqual(f.queued().map((entry) => entry.text), ['one', 'two', 'later'])
  restored.releaseQueue(f.bot)
  assert.deepEqual(received, ['one'])
  assert.deepEqual(f.queued().map((entry) => entry.text), ['two', 'later'])
})

test('pending approval survives startup, ordinary send, send-now and send-all', async () => {
  const f = fixture('approval')
  const image = staged(f.bot, 'screen.png', 'image/png')
  const calls = []
  f.session.peer = { call: async (_, args) => calls.push(args) }
  const approval = f.session.handleCommandApproval({itemId:'cmd', command:'pwd'})
  f.session.turnId = null
  f.session.turnReady = Promise.withResolvers()
  const sending = f.send('early', [image])
  assert.equal(calls.length, 0)
  f.session.handleNotification('turn/started', {turn: {id: 'started'}})
  await sending
  for (const text of ['first','now','last']) f.manager.send(f.bot, text, {attachments:[image]})
  const id = f.queued()[1].id
  await Promise.all([f.manager.steerQueued(f.bot,id), f.manager.steerQueued(f.bot,id)])
  await f.manager.sendAllQueued(f.bot)
  assert.deepEqual(f.users().map(row=>row.text), ['early','now','first','last'])
  assert.equal(calls.length, 4)
  assert.ok(calls.every(c=>c.expectedTurnId==='started' && c.input[1].path===image.path))
  assert.equal(f.session.pendingApprovals.size,1)
  f.session.respondApproval('codex-a-1','deny')
  await approval
})

for (const mode of ['refused', 'uncertain', 'ended', 'stopped']) {
  test('send-all keeps only the unacknowledged suffix on '+mode, async () => {
    const f = fixture('partial-'+mode)
    for (const text of ['a','b','c']) f.manager.send(f.bot,text)
    const original = f.queued()
    let count = 0
    f.session.peer = {call:async()=>{
      count++
      if (count === 1) {
        if (mode === 'ended') f.state.busy = false
        if (mode === 'stopped') {
          f.session.stop = () => {}
          f.manager.stop(f.bot)
        }
        return {}
      }
      if (mode === 'refused') throw new AcpRpcError(-32600,'refused')
      throw new Error('timeout')
    }}
    const send = f.manager.sendAllQueued(f.bot)
    if (mode==='uncertain') await assert.rejects(send)
    else await send
    assert.deepEqual(f.users().map(u=>u.text),mode==='ended'?['a','b']:['a'])
    assert.deepEqual(f.queued(),original.slice(mode==='ended'?2:1))
    assert.equal(loadSendQueue(f.bot.name).held,['uncertain','stopped'].includes(mode))
  })
}

test('dock omits completed workers but keeps pending prompts, failures and queued briefs',()=>{
  const {workerDockGroups}=load('../../src/shared/worker-dock.ts')
  const settled={status:'idle',lastTaskStatus:'done',chat:{kind:'home'},queuedBriefs:0,updatedAt:'01'}
  const rows=[{}, {status:'closed'}, {ask:true}, {lastTaskStatus:'failed'}, {queuedBriefs:1}, {status:'running'}]
    .map((change,i)=>({...settled,id:String(i),...change}))
  assert.deepEqual(workerDockGroups(rows,'home',{}).own.map(w=>w.id),['2','3','5','4'])
  assert.equal(rows.length,6)
})

test('explicit steer during a batch follows its receipts without waiting for turn end', async () => {
  const f = fixture('concurrent')
  const ack = Promise.withResolvers()
  const sent = []
  f.session.peer = { call: (_, params) => {
    sent.push(params.input[0].text)
    return ack.promise
  }}
  f.manager.send(f.bot, 'one')
  f.manager.send(f.bot, 'two')
  const batch = f.manager.sendAllQueued(f.bot)
  const next = f.send('next')
  assert.deepEqual(sent, ['one'])
  ack.resolve({})
  await Promise.all([batch, next])
  assert.deepEqual(sent, ['one','two','next'])
  assert.deepEqual(f.queued(), [])
})

function notification(name, origin = {worker:{id:'wk',name:'default',taskId:'task'}}) {
  const f = fixture(name)
  f.state.busy = false
  f.manager.send(f.bot, 'report', origin)
  return f
}

test('ordinary Enter joins a worker wake once, then queues behind the real owner response', async () => {
  const f = notification('wake-owner')
  const calls = []
  const ack = Promise.withResolvers()
  f.session.peer = {call(method,params) { calls.push([method,params]); return ack.promise }}
  const image = staged(f.bot,'photo.png','image/png')
  f.manager.send(f.bot,'owner',{attachments:[image]})
  f.manager.send(f.bot,'next')
  f.manager.send(f.bot,'another report',{worker:{id:'other',name:'default'}})
  assert.equal(calls.length,1)
  assert.equal(calls[0][0],'turn/steer')
  assert.equal(calls[0][1].input[1].path,image.path)
  assert.deepEqual(f.sent,['report'])
  ack.resolve()
  await f.state.pendingBatch.promise
  assert.deepEqual(f.users().map(e=>e.text),['report','owner'])
  assert.equal(f.users()[0].turnId,f.users()[1].turnId)
  assert.deepEqual(f.users()[1].attachments,['photo.png'])
  f.manager.send(f.bot,'third')
  assert.deepEqual(f.queued().map(e=>e.text),['next','another report','third'])
  assert.equal(calls.length,1)
})

test('a wake cannot overtake earlier mail, retry a refused steer, or replay a lost receipt', async () => {
  const f = notification('wake-refusal',{item:{uid:'i',number:1,title:'item'}})
  let attempts = 0
  f.session.peer = {call:async()=>{ attempts++; throw new AcpRpcError(-32600,'refused') }}
  f.manager.send(f.bot,'one')
  await f.state.pendingBatch?.promise
  f.manager.send(f.bot,'two')
  assert.equal(attempts,1)
  assert.deepEqual(f.queued().map(e=>e.text),['one','two'])
  const g = notification('wake-unknown')
  g.session.peer = {call:async()=>{throw new Error('lost')}}
  g.manager.send(g.bot,'uncertain')
  await g.state.pendingBatch?.promise
  assert.equal(loadSendQueue(g.bot.name).held,true)
  assert.deepEqual(g.queued().map(e=>e.text),['uncertain'])
  const h = notification('wake-order')
  h.session.peer = {call:()=>assert.fail('skipped the earlier report')}
  h.manager.send(h.bot,'prior',{worker:{id:'other',name:'default'}})
  h.manager.send(h.bot,'owner')
  assert.deepEqual(h.queued().map(e=>e.text),['prior','owner'])
})

test('an owner already queued behind a wake joins it and a late receipt cannot replay the row', async () => {
  const f = fixture('wake-race')
  const ack = Promise.withResolvers()
  let calls = 0
  f.session.peer = {call(){ calls++; return ack.promise }}
  f.manager.send(f.bot,'wake',{worker:{id:'one',name:'default'}})
  f.manager.send(f.bot,'first')
  f.manager.send(f.bot,'second')
  f.state.busy = false
  f.manager.dispatchNext(f.bot.name)
  await Promise.resolve()
  assert.equal(calls,1)
  f.state.busy = false
  f.manager.dispatchNext(f.bot.name)
  assert.deepEqual(f.sent,['wake'])
  ack.resolve()
  await f.state.pendingBatch.promise
  assert.deepEqual(f.sent,['wake','second'])
  assert.deepEqual(f.users().map(e=>e.text),['wake','first','second'])
  assert.deepEqual(f.queued(),[])
})

function compactError(kind = 'compact', code = -32600) {
  return new AcpRpcError(code, 'cannot steer a compact turn', {
    codexErrorInfo: { activeTurnNotSteerable: { turnKind: kind } }
  })
}

function compactDone(f, turnId = 'active', threadId = 'thread') {
  f.session.handleNotification('item/completed', {
    threadId, turnId, item: { type: 'contextCompaction', id: 'compact' }
  })
}

async function settle(f) {
  await new Promise(resolve => setImmediate(resolve))
  await f.state.pendingBatch?.promise
}

test('direct Compact refusal survives completion before reply and duplicate signals', async () => {
  const f = fixture('compact-direct')
  const image = staged(f.bot,'direct.png','image/png')
  const ack = Promise.withResolvers()
  const calls = []
  f.session.peer = {call: async (_, p) => { calls.push(p); if (calls.length === 1) return ack.promise; return {} }}
  f.manager.send(f.bot,'normal')
  const sending = f.send('direct',[image])
  compactDone(f)
  ack.reject(compactError())
  await sending
  f.session.handleNotification('thread/compacted',{threadId:'thread',turnId:'active'})
  await settle(f)
  assert.equal(calls.length,2)
  assert.deepEqual(calls[0].input,calls[1].input)
  assert.deepEqual(f.users().map(row=>row.text),['direct'])
  assert.deepEqual(f.queued().map(row=>row.text),['normal'])
})

test('send-all retries only the selected unsent suffix, preserving edits, order and files', async () => {
  const f = fixture('compact-all')
  const image = staged(f.bot,'shot.png','image/png')
  const calls = []
  f.session.peer = {call:async(_,p)=>{
    calls.push(p.input)
    if (calls.length === 2) throw compactError()
  }}
  for (const text of ['first','second','third']) f.manager.send(f.bot,text,{attachments:[image]})
  await f.manager.sendAllQueued(f.bot)
  const [second,third] = f.queued()
  f.manager.send(f.bot,'later')
  const later = f.queued().at(-1)
  f.manager.editQueued(f.bot,third.id,'edited')
  f.manager.reorderQueued(f.bot,[third.id,second.id,later.id])
  await f.manager.steerQueued(f.bot,second.id)
  compactDone(f,'other')
  compactDone(f,'active','other')
  await settle(f)
  assert.equal(calls.length,2)
  assert.equal(loadSendQueue(f.bot.name).held,false)
  compactDone(f)
  compactDone(f)
  await settle(f)
  assert.deepEqual(calls.map(input=>input[0].text.split('\n')[0]),['first','second','edited','second'])
  assert.ok(calls.every(input=>input[1].path===image.path))
  assert.deepEqual(f.users().map(row=>row.text),['first','edited','second'])
  assert.deepEqual(f.queued(),[later])
})

test('send-now retries once on legacy completion, then waits for ordinary FIFO', async () => {
  const f = fixture('compact-now')
  let calls = 0
  f.session.peer = {call:async()=>{calls++; throw compactError()}}
  f.manager.send(f.bot,'one')
  f.manager.send(f.bot,'two')
  const id = f.queued()[1].id
  await f.manager.steerQueued(f.bot,id)
  f.session.handleNotification('thread/compacted',{threadId:'thread',turnId:'active'})
  await settle(f)
  compactDone(f)
  await settle(f)
  assert.equal(calls,2)
  assert.deepEqual(f.users(),[])
  for (let i=0;i<2;i++) {
    f.state.busy=false
    f.manager.dispatchNext(f.bot.name)
  }
  assert.deepEqual(f.sent,['one','two'])
})

test('a lookalike message, review or wrong error code cannot arm automatic steering', async () => {
  const f = fixture('compact-shape')
  const errors = [new AcpRpcError(-32600,'cannot steer a compact turn'),compactError('review'),compactError('compact',-32601)]
  let calls = 0
  f.session.peer = {call:async()=>{throw errors[calls++]}}
  for (const text of ['one','two','three']) await f.send(text)
  compactDone(f)
  await settle(f)
  assert.equal(calls,3)
  assert.equal(f.queued().length,3)
})

for (const mode of ['stop','removed','ended','restart','lost']) {
  test('Compact during worker wake handles '+mode+' without replay',async()=>{
    const f = notification('compact-'+mode)
    let calls = 0
    f.session.peer = {call:async()=>{
      if (++calls===1) throw compactError()
      throw new Error('lost receipt')
    }}
    const image = staged(f.bot,'wake.png','image/png')
    f.manager.send(f.bot,'owner',{attachments:[image]})
    await settle(f)
    const id = f.queued()[0].id
    if (mode==='stop') {
      f.session.stop=()=>{}
      f.manager.stop(f.bot)
    }
    if (mode==='removed') f.manager.removeQueuedById(f.bot,id)
    if (mode==='ended') {
      f.state.busy=false
      f.manager.dispatchNext(f.bot.name)
    }
    if (mode!=='restart') compactDone(f)
    await settle(f)
    assert.equal(calls,mode==='lost'?2:1)
    assert.deepEqual(f.sent,mode==='ended'?['report','owner']:['report'])
    const restored = new SessionManager(()=>{})
    const sent = []
    restored.getSession=()=>({send:(...args)=>sent.push(args)})
    restored.syncQueue(f.bot)
    restored.syncQueue(f.bot)
    assert.deepEqual(sent,mode==='restart'?[['owner',[image]]]:[])
    if (mode==='lost') {
      assert.equal(loadSendQueue(f.bot.name).uncertainBatch,id)
      assert.deepEqual(f.queued()[0].attachments,[image])
    }
  })
}

test('independent selections use the displayed order on one completion',async()=>{
  const f = fixture('compact-order')
  const sent = []
  f.session.peer = {call:async(_,p)=>{
    sent.push(p.input[0].text)
    if (sent.length === 1) throw compactError()
  }}
  f.manager.send(f.bot,'first')
  f.manager.send(f.bot,'second')
  const [a,b] = f.queued()
  await f.manager.steerQueued(f.bot,b.id)
  await f.manager.steerQueued(f.bot,a.id)
  compactDone(f)
  await settle(f)
  assert.deepEqual(sent,['second','first','second'])
  assert.deepEqual(f.queued(),[])
})

test('send-now racing direct receipt waits, conflicting retry receipt stays held',async()=>{
  const f = fixture('compact-target')
  const ack = Promise.withResolvers()
  const calls = []
  f.session.peer = {call:async(_,p)=>{
    calls.push(p.input[0].text)
    if (calls.length===1) return ack.promise
    if (calls.length===2) throw compactError()
    return {turnId:'other'}
  }}
  const direct = f.send('direct')
  f.manager.send(f.bot,'next')
  const id = f.queued()[0].id
  const now = f.manager.steerQueued(f.bot,id)
  assert.deepEqual(calls,['direct'])
  ack.resolve({turnId:'active'})
  await Promise.all([direct, now])
  compactDone(f)
  await settle(f)
  assert.deepEqual(calls,['direct','next','next'])
  assert.equal(loadSendQueue(f.bot.name).uncertainBatch,id)
  assert.deepEqual(f.users().map(row=>row.text),['direct'])
})

const startRefusal = () => new AcpRpcError(-32603,
  'failed to submit turn input: ActiveTurnNotSteerable { turn_kind: Compact }')
const tick = () => new Promise(resolve => setImmediate(resolve))
const compactItem = { threadId: 'thread', turnId: 'active', item: { type: 'contextCompaction', id: 'c' } }

test('Compact steer refusal resumes the unsent suffix once, including a concurrent follow-up', async () => {
  const f = fixture('compact-suffix')
  const image = staged(f.bot, 'image.png', 'image/png')
  const calls = []
  const block = Promise.withResolvers()
  f.session.peer = { call: async (_, params) => {
    calls.push(params.input)
    if (calls.length === 2) return block.promise
  }}
  f.manager.send(f.bot, 'one')
  f.manager.send(f.bot, 'two', { attachments:[image] })
  f.manager.send(f.bot, 'three')
  const ids = f.queued().map(item => item.id)
  const batch = f.manager.sendAllQueued(f.bot, ids)
  await tick()
  const next = f.send('four')
  await f.manager.steerQueued(f.bot, ids[1])
  block.reject(startRefusal())
  await Promise.all([batch, next])
  assert.deepEqual(f.users().map(e => e.text), ['one'])
  assert.deepEqual(f.queued().map(e => e.text), ['two','three','four'])
  assert.equal(loadSendQueue(f.bot.name).held, false)
  f.session.handleNotification('thread/compacted', {threadId:'foreign'})
  assert.equal(calls.length, 2)
  f.session.handleNotification('item/completed', compactItem)
  f.session.handleNotification('thread/compacted', compactItem)
  await tick()
  assert.deepEqual(f.users().map(e => e.text), ['one','two','three','four'])
  assert.deepEqual(calls[1], calls[2])
  assert.equal(calls[2][1].path, image.path)
  assert.equal(calls.length, 5)
  assert.deepEqual(f.queued(), [])
})

test('send now and wake steering never spin on repeated Compact or replay unknown delivery', async () => {
  for (const mode of ['refused','lost']) {
    const f = notification('compact-old-' + mode)
    let attempts = 0
    f.session.peer = { call: async () => {
      if (++attempts === 2 && mode === 'lost') throw new Error(startRefusal().message)
      throw startRefusal()
    }}
    f.manager.send(f.bot, 'first')
    await tick()
    await f.manager.steerQueued(f.bot, f.queued()[0].id)
    for (let i = 0; i < 3; i++) {
      f.session.handleNotification('thread/compacted', compactItem)
      await tick()
    }
    assert.equal(attempts, 2)
    assert.equal(loadSendQueue(f.bot.name).held, mode === 'lost')
    const restored = new SessionManager(() => {})
    const starts = []
    restored.getSession = () => ({send: text => starts.push(text)})
    restored.syncQueue(f.bot)
    restored.syncQueue(f.bot)
    assert.deepEqual(starts, mode === 'lost' ? [] : ['first'])
  }
})

test('completion preceding a steer refusal cannot strand the draft', async () => {
  const f = fixture('compact-late-old')
  let attempts = 0
  f.session.peer = {call: async () => {
    if (++attempts === 1) {
      f.session.handleNotification('thread/compacted', compactItem)
      throw startRefusal()
    }
  }}
  await f.send('once')
  await tick()
  assert.equal(attempts, 2)
  assert.deepEqual(f.users().map(e => e.text), ['once'])
  assert.deepEqual(f.queued(), [])
})

function compactStart(name, call) {
  mkdirSync(join(home,'bots',name), {recursive:true})
  const bot = { name, folder:name, id:name, agent:'codex', account:'test', workers:[], tools:[] }
  const events = []
  const manager = new SessionManager((_, event) => events.push(event))
  const session = manager.getSession(bot)
  Object.assign(session, { ensure: () => ({}), readyPromise: Promise.resolve(true),
    threadId:'thread', modelsRequested:true, peer:{call} })
  return { manager, bot, session, events }
}

test('turn/start refused by Compact restores the original before later arrivals and records it once', async () => {
  const calls = []
  const f = compactStart('start-compact', async (method, params) => {
    assert.equal(method, 'turn/start')
    calls.push(params.input)
    if (calls.length === 1) throw startRefusal()
    return {turn:{id:'new'}}
  })
  const image = staged(f.bot, 'a.png', 'image/png')
  f.manager.send(f.bot, 'first', {attachments:[image]})
  f.manager.send(f.bot, 'second')
  await tick()
  assert.deepEqual(loadSendQueue(f.bot.name).items.map(i => i.text), ['first','second'])
  assert.equal(f.events.some(e => e.type === 'error'), false)
  f.session.handleNotification('thread/compacted', compactItem)
  await tick()
  assert.equal(calls.length, 2)
  assert.deepEqual(calls[0], calls[1])
  f.session.handleNotification('turn/completed', {turn:{id:'active',status:'completed'}})
  await tick()
  assert.equal(calls.length, 2)
  f.session.handleNotification('turn/completed', {turn:{id:'new',status:'completed'}})
  await tick()
  assert.equal(calls[2][0].text, 'second')
  assert.deepEqual(f.events.filter(e => e.type === 'user_message').map(e => e.text), ['first','second'])
  assert.deepEqual(loadSendQueue(f.bot.name).items, [])
})

test('restarted start retry holds after a second refusal, transport loss never auto-retries', async () => {
  for (const mode of ['repeated','transport']) {
    const name = 'compact-start-' + mode
    let calls = 0
    const call = async () => {
      calls++
      if (mode === 'transport') throw new Error(startRefusal().message)
      throw startRefusal()
    }
    const first = compactStart(name, call)
    first.manager.send(first.bot, 'keep')
    await tick()
    const f = compactStart(name, call)
    f.manager.syncQueue(f.bot)
    await tick()
    f.session.handleNotification('thread/compacted', compactItem)
    await tick()
    const restarted = compactStart(name, call)
    restarted.manager.syncQueue(f.bot)
    await tick()
    assert.equal(calls, mode === 'transport' ? 1 : 2)
    assert.equal(loadSendQueue(name).held, mode === 'repeated')
    assert.deepEqual(loadJournal(name).filter(e => e.role === 'user').map(e => e.text), ['keep'])
  }
})
