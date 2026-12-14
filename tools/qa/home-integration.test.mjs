// Exercise WorkerManager with a read-only repository lookup and simulated Git boundary.
import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { rolldown } from 'rolldown'

const source = process.cwd()
const root = execFileSync('/usr/bin/git', ['rev-parse','--show-toplevel'], {encoding:'utf8'}).trim()
const sha = execFileSync('/usr/bin/git', ['rev-parse','HEAD'], {encoding:'utf8'}).trim()
const base = execFileSync('/usr/bin/git', ['rev-parse','HEAD^'], {encoding:'utf8'}).trim()
const preview = 'src/renderer/src/lib/command-preview.ts'
const readFixture = (revision,path) => execFileSync('/usr/bin/git',['cat-file','blob',(revision==='sha'?sha:base)+':'+path])
const candidate = readFixture('sha',preview).toString()
const modified = candidate.replace('SHORT_INPUT_LENGTH = 160','SHORT_INPUT_LENGTH = 192')
const broken = candidate.replace('MAX_TOOL_PREVIEW_LENGTH = 80','MAX_TOOL_PREVIEW_LENGTH = 81')
// Simulate two immutable Git responses without creating any Git objects or refs.
// All base tests and supporting modules are read from the actual revision.
function objectId(kind, text) {
  return createHash('sha1').update(kind+' '+Buffer.byteLength(text)+'\0'+text).digest('hex')
}
const snapshots = [modified,broken].map(source => {
  const oid = objectId('blob',source)
  return {oid,source,sha:objectId('commit',base+' '+oid)}
})
const home = mkdtempSync(join(source, '.home-integration-'))
process.env.MANTA_HOME = home
after(() => rmSync(home, { recursive: true, force: true }))
const bundle = await rolldown({
  input: ['src/main/workers.ts','src/main/sessions.ts','src/main/integration-tests.ts','src/main/agents.ts','src/main/worker-git.ts',
    'src/main/integration-local.ts','src/main/integration-runtime/integration-runner.ts'], platform: 'node',
  external: ['electron', '@anthropic-ai/claude-agent-sdk'],
  plugins: [{
    name: 'simulated-worker-git',
    resolveId(source, importer) {
      if (source === './worker-git' && importer?.endsWith('/workers.ts')) return '\0simulated'
    },
    load(id) {
      if (id.endsWith('/worker-git.ts')) {
        const code = readFileSync(id,'utf8')
        const marker = '  const pending = execute('
        assert.ok(code.includes(marker))
        return code.replace(marker, () => `
          // The successful catalog fixture must not depend on whether HEAD deleted
          // keys relative to HEAD^. Use an unchanged committed dictionary as its base.
          if (args[0] === 'cat-file' && args[2] === '${base}:src/shared/locale-data.ts')
            args[2] = '${sha}:src/shared/locale-data.ts'
          for (const snapshot of ${JSON.stringify(snapshots)}) {
            if (args[0] === 'ls-tree' && args[2] === snapshot.sha)
              return Buffer.from('100644 blob '+snapshot.oid+'\\t${preview}\\0')
            if (args[0] === 'cat-file' && args[2] === snapshot.oid) return Buffer.from(snapshot.source)
            if (args[0] === 'cat-file' && args[2] === snapshot.sha+':src/renderer/src/lib/home-delivery.ts')
              args[2] = '${sha}:src/renderer/src/lib/home-delivery.ts'
          }
        ` + marker)
      }
      if (id === '\0simulated') return `
        export { checkIntegrationContent } from ${JSON.stringify(join(source, 'src/main/worker-git.ts'))}
        export function localMainHead() { return '${base}' }
        export function verifyWorkerTree() {}
        export function verifyWorkerScope() { throw Error('unexpected setup') }
        export function goWorkspaceIndex() { throw Error('unexpected Go workspace grant') }
        export function verifyLocalIntegration() { return 'policy' }
        export function integrateLocalCommit(scope, receipt, active, policy) {
          if (!active() || policy !== 'policy') throw Error('inactive or policy changed')
          return 'simulated ' + receipt.sha
        }
        export function createWorkerTree() { throw Error('unexpected checkout') }
        export function workerTreeMaintenance() { throw Error('unexpected maintenance') }
        export function offerLocalCommit(scope, record) {
          return { instruction:'fixture', finish(text,active) {
            if (!active() || text !== 'fixture') throw Error('unexpected worker')
            record({project:'repo', sha:'${sha}', base:'${base}', files:['src/shared/locale-data.ts']})
            return text
          }}
        }
      `
    }
  }]
})
await bundle.write({ dir: home, format: 'cjs', entryFileNames: '[name].js' })
await bundle.close()
const {testLocalTypescript} = (await import(join(home,'integration-local.js'))).default
const { WorkerManager } = (await import(join(home, 'workers.js'))).default
function save(dir, file, data) {
  mkdirSync(join(home, dir), { recursive: true })
  writeFileSync(join(home, dir, file + '.json'), JSON.stringify(data))
}
const bot = { name:'sample', folder:'sample', id:'one', agent:'codex', account:'demo', workers:[], boundProject:'repo' }
save('bots/sample', 'bot', bot)
save('projects/repo', 'project', { name:'repo', path:root, kind:'git' })
const id = 'wk-20261212001000-abcd'
const task = 'w-20261212001000-abcd'
const { SessionManager } = (await import(join(home, 'sessions.js'))).default
const { testCatalog, verifyTestPass } = (await import(join(home, 'integration-tests.js'))).default
const { privateKey, publicKey } = generateKeyPairSync('ed25519')
const key = publicKey.export({type:'spki',format:'der'}).toString('base64')
const proofFile = join(home,'integration-tests',sha+'.sig')
mkdirSync(join(home,'integration-tests'))
const payload = ['manta-tests-v1',bot.id,'repo',id,task,base,sha,'pass']
const proof = sign(null,Buffer.from(JSON.stringify(payload)),privateKey)
const branch = 'manta/sample/' + id
const worker = {
  id, botId:bot.id, botName:bot.name, workerName:'default', agent:'codex', account:'demo',
  chat:{kind:'home'}, status:'idle', origin:'bot', workdir:home, projectPath:root,
  branch, effectivePlacement:'worktree', placement:'new-top-level', latestTaskId:task,
  localCommitTaskId:task, taskCount:1, createdAt:new Date().toISOString(),
  localCommit:{ project:'repo', sha, base, files:['docs/DESIGN.md'] }
}
function setWorker(patch = {}) { save('bots/sample/workers', id, {...worker, ...patch}) }
save('bots/sample/dispatches', task, {
  id:task, workerId:id, botId:bot.id, botName:bot.name, status:'done', task:'finish', branch, workdir:home,
  projectPath:root, chat:{kind:'home'}
})
function fixture({ remembered = true } = {}) {
  setWorker()
  const settled = Promise.withResolvers()
  const prompts = []
  let turnCtx
  const manager = new WorkerManager((_, record) => {
    if (record.status !== 'running') settled.resolve(record)
  }, { onPrompt: p => prompts.push(p), coordinatorPermission: () => 'ask',
    homeTurnId: () => turnCtx })
  if (remembered) manager.rememberHostCommit(bot, worker, worker.localCommit)
  const deliver = (turn, input) => {
    turnCtx = turn
    manager.noteHomeDelivery(bot, turn, input)
  }
  return { manager, prompts, done: settled.promise, deliver, setTurn: turn => { turnCtx = turn } }
}

const caller = { sentBy: 'bot', coordinator: 'home' }
const body = '/integrate-local main ' + sha
const delegate = manager => manager.sendToWorker(bot, id, body, caller)
function nextResult(manager) {
  const result = Promise.withResolvers()
  manager.listener = (_, record) => { if (record.status !== 'running') result.resolve(record) }
  return result.promise
}
async function waitPrompt(prompts) {
  for (let i = 0; !prompts.length && i < 200; i++) await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(prompts.length, 1)
  return prompts[0]
}

async function mockCodex(t) {
  const binary = join(home, 'codex')
  writeFileSync(binary, `#!${process.execPath}
    const send = data => console.log(JSON.stringify({jsonrpc:'2.0', ...data}))
    require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
      const {id,method,params} = JSON.parse(line)
      if(id == null) return
      if(method === 'thread/start') return send({id,result:{thread:{id:'mock'}}})
      if(method !== 'turn/start') return send({id,result:{}})
      const doneMarker = (params.input[0].text.match(/MANTA_DONE_[0-9a-f-]+ /) || [''])[0]
      send({id,result:{turn:{id:'turn'}}})
      send({method:'item/completed',params:{item:{id:'item',type:'agentMessage',text:'fixture\n' + doneMarker + JSON.stringify({outcome:'succeeded',summary:'fixture'})}})
      send({method:'turn/completed',params:{turn:{id:'turn',status:'completed'}}})
    })
  `, { mode: 0o755 })
  const original = process.env.PATH
  process.env.PATH = home + ':' + original
  t.after(() => { process.env.PATH = original })
  const { resolveAgentBinary } = (await import(join(home, 'agents.js'))).default
  assert.equal(resolveAgentBinary('codex'), binary)
}

async function priorRequest(advance = false, ownerText = '先ほどの修正をローカルの main に統合しておいてください') {
  const f = fixture({ remembered: false })
  f.deliver('request', { owner: '修正してコミットして' })
  await f.manager.sendToWorker(bot, id, 'test task', caller)
  if (advance) f.deliver('advance', { owner: ownerText })
  const completed = await f.done
  assert.equal(completed.status, 'done', completed.errorMessage)
  return { ...f, completion: { id, taskId: completed.id } }
}

test('owner request after completion authorizes one exact delegation in any wording, then is spent', { timeout: 15000 }, async t => {
  await mockCodex(t)
  const { manager, prompts, deliver, completion } = await priorRequest()
  deliver('wake', { completion })
  deliver('ask', { owner: '先ほどの修正をローカルの main に統合しておいてください' })
  const done = nextResult(manager)
  await delegate(manager)
  const record = await done
  assert.equal(record.status, 'done', record.errorMessage)
  assert.equal(record.resultText, 'simulated ' + sha + '\nManta verified tests: catalog ' + sha)
  assert.deepEqual(prompts, [])
  // The approval is single-use: a second delegation takes the normal card.
  const again = nextResult(manager)
  await delegate(manager)
  const prompt = await waitPrompt(prompts)
  assert.equal(prompt.ownerOnly, true)
  assert.equal(manager.respondApproval(prompt.requestId, 'deny'), true)
  assert.equal((await again).status, 'failed')
  assert.equal(prompts.length, 1)
})

test('owner request while the task runs authorizes its completion-wake delegation once', { timeout: 15000 }, async t => {
  await mockCodex(t)
  const { manager, prompts, deliver, completion } = await priorRequest(true)
  deliver('wake', { completion })
  const done = nextResult(manager)
  await delegate(manager)
  const record = await done
  assert.equal(record.status, 'done', record.errorMessage)
  assert.equal(record.resultText, 'simulated ' + sha + '\nManta verified tests: catalog ' + sha)
  assert.deepEqual(prompts, [])
  const again = nextResult(manager)
  await delegate(manager)
  const prompt = await waitPrompt(prompts)
  assert.equal(manager.respondApproval(prompt.requestId, 'deny'), true)
  assert.equal((await again).status, 'failed')
})

test('an upfront owner mention alone mints nothing: the wake delegation takes one normal card', { timeout: 15000 }, async t => {
  await mockCodex(t)
  const f = fixture({ remembered: false })
  f.deliver('request', { owner: '修正してコミットしてmainに統合して' })
  await f.manager.sendToWorker(bot, id, 'test task', caller)
  const completed = await f.done
  assert.equal(completed.status, 'done', completed.errorMessage)
  f.deliver('wake', { completion: { id, taskId: completed.id } })
  const done = nextResult(f.manager)
  await delegate(f.manager)
  const prompt = await waitPrompt(f.prompts)
  assert.equal(prompt.ownerOnly, true)
  assert.ok(prompt.toolName.includes('main'))
  assert.equal(f.manager.respondApproval(prompt.requestId, 'allow'), true)
  const record = await done
  assert.equal(record.status, 'done', record.errorMessage)
  assert.equal(record.resultText, 'simulated ' + sha + '\nManta verified tests: catalog ' + sha)
  assert.equal(f.prompts.length, 1)
})

test('unrelated, questioning and negating owner utterances never mint a lineage approval', { timeout: 30000 }, async t => {
  await mockCodex(t)
  for (const text of ['ありがとう', '統合して？', '統合しないで', '修正してコミットして']) {
    const { manager, prompts, deliver, completion } = await priorRequest(false, text)
    deliver('wake', { completion })
    deliver('ask', { owner: text })
    const done = nextResult(manager)
    await delegate(manager)
    const prompt = await waitPrompt(prompts)
    assert.equal(prompt.ownerOnly, true, text)
    assert.equal(manager.respondApproval(prompt.requestId, 'deny'), true)
    assert.equal((await done).status, 'failed', text)
    prompts.length = 0
  }
})

test('configured signature key verifies a present proof and a bad proof refuses', async () => {
  const { manager, prompts } = fixture()
  manager.setHomeAuto(bot, key)
  writeFileSync(proofFile, Buffer.alloc(64))
  const done = nextResult(manager)
  assert.equal((await manager.sendOwnerMessage(bot, id, body)).queued, false)
  const refused = await done
  assert.equal(refused.status, 'failed')
  assert.match(refused.errorMessage, /test failed/)
  assert.deepEqual(prompts, [])
  writeFileSync(proofFile, proof)
  const done2 = nextResult(manager)
  assert.equal((await manager.sendOwnerMessage(bot, id, body)).queued, false)
  const record = await done2
  assert.equal(record.status, 'done', record.errorMessage)
  assert.equal(record.resultText, 'simulated ' + sha + '\nManta verified tests: signed ' + sha)
  assert.deepEqual(prompts, [])
})

test('delegation without owner lineage asks once; denial and a changed target fail closed', async () => {
  const { manager, prompts } = fixture()
  const done = nextResult(manager)
  await delegate(manager)
  const prompt = await waitPrompt(prompts)
  assert.equal(prompt.ownerOnly, true)
  assert.equal(manager.respondApproval(prompt.requestId, 'deny'), true)
  assert.equal((await done).status, 'failed')
  assert.equal(manager.integrating.has(root), false)

  setWorker()
  const f2 = fixture()
  const done2 = nextResult(f2.manager)
  await delegate(f2.manager)
  const prompt2 = await waitPrompt(f2.prompts)
  setWorker({ localCommit: { ...worker.localCommit, sha: 'c'.repeat(40) } })
  assert.equal(f2.manager.respondApproval(prompt2.requestId, 'allow'), true)
  assert.equal((await done2).status, 'failed')
  setWorker()
  assert.equal(f2.manager.listPendingPrompts(bot.name).length, 0)
})

test('expired lineage approval falls back to one card; a changed task or SHA never consumes silently', { timeout: 15000 }, async t => {
  await mockCodex(t)
  const first = await priorRequest()
  first.deliver('wake', { completion: first.completion })
  first.deliver('ask', { owner: '統合して' })
  first.manager.homeRequests.get(bot.id).approval.expires = Date.now() - 1
  const done1 = nextResult(first.manager)
  await delegate(first.manager)
  const prompt1 = await waitPrompt(first.prompts)
  assert.equal(first.manager.respondApproval(prompt1.requestId, 'deny'), true)
  assert.equal((await done1).status, 'failed')

  const second = await priorRequest()
  second.deliver('wake', { completion: second.completion })
  second.deliver('ask', { owner: '統合して' })
  setWorker({ latestTaskId: 'w-20261212001000-9999', localCommitTaskId: 'w-20261212001000-9999' })
  const done2 = nextResult(second.manager)
  await delegate(second.manager)
  const prompt2 = await waitPrompt(second.prompts)
  assert.equal(second.manager.respondApproval(prompt2.requestId, 'deny'), true)
  assert.equal((await done2).status, 'failed')

  const third = await priorRequest()
  third.deliver('wake', { completion: third.completion })
  third.deliver('ask', { owner: '統合して' })
  setWorker({ localCommit: { ...worker.localCommit, sha: 'c'.repeat(40) } })
  await assert.rejects(delegate(third.manager), /Expected/)
  assert.deepEqual(third.prompts, [])
  setWorker()
})

test('bogus suffixes, worker senders and missing coordinators reject; owner-direct needs no card', async () => {
  const { manager, prompts } = fixture()
  await assert.rejects(manager.sendToWorker(bot, id, body + ' approved:00000000-0000-0000-0000-000000000001', caller), /Expected/)
  await assert.rejects(manager.sendToWorker(bot, id, body, { sentBy: 'worker', coordinator: 'home' }), /verified home/)
  await assert.rejects(manager.sendToWorker(bot, id, body, { sentBy: 'bot' }), /verified home/)
  await assert.rejects(manager.sendOwnerMessage(bot, id, body + ' push'), /Expected/)
  assert.deepEqual(prompts, [])
  const done = nextResult(manager)
  assert.equal((await manager.sendOwnerMessage(bot, id, body)).queued, false)
  const record = await done
  assert.equal(record.status, 'done', record.errorMessage)
  assert.equal(record.resultText, 'simulated ' + sha)
  assert.deepEqual(prompts, [])
})

const otherTask = 'w-20261212002000-ef01'
function setOtherWorker(other) {
  const workdir = join(home, other)
  mkdirSync(workdir, { recursive: true })
  const otherBranch = 'manta/sample/' + other
  save('bots/sample/workers', other, { ...worker, id: other, workdir, branch: otherBranch,
    latestTaskId: otherTask, localCommitTaskId: otherTask })
  save('bots/sample/dispatches', otherTask, { id: otherTask, workerId: other, branch: otherBranch,
    botId: bot.id, botName: bot.name, status: 'done', task: 'finish', workdir, projectPath: root, chat: { kind: 'home' } })
}

test('two dispatches in one owner turn are ambiguous: no lineage approval for either', { timeout: 15000 }, async t => {
  await mockCodex(t)
  const other = 'wk-20261212002000-ef01'
  setOtherWorker(other)
  try {
    const f = fixture({ remembered: false })
    f.deliver('request', { owner: '両方直して' })
    await f.manager.sendToWorker(bot, id, 'test task', caller)
    await f.manager.sendToWorker(bot, other, 'test task', caller)
    const completed = await f.done
    assert.equal(completed.status, 'done', completed.errorMessage)
    for (let i = 0; f.manager.liveRuns.size && i < 200; i++) await new Promise(resolve => setTimeout(resolve, 10))
    f.deliver('wake', { completion: { id, taskId: completed.id } })
    f.deliver('ask', { owner: '統合して' })
    const done = nextResult(f.manager)
    await delegate(f.manager)
    const prompt = await waitPrompt(f.prompts)
    assert.equal(f.manager.respondApproval(prompt.requestId, 'deny'), true)
    assert.equal((await done).status, 'failed')
  } finally {
    rmSync(join(home, 'bots/sample/workers', other + '.json'))
    rmSync(join(home, 'bots/sample/dispatches', otherTask + '.json'))
  }
})

test('a Claude home session attests its coordinator only during its own active turn', () => {
  const botClaude = { ...bot, agent: 'claude-code' }
  save('bots/sample', 'bot', botClaude)
  try {
    const sessions = new SessionManager(() => {})
    const session = sessions.createSession(botClaude, () => {})
    sessions.sessions.set(botClaude.name, session)
    Object.assign(session, { coordinator: 'tok', disposed: false, stopping: false, turnActive: true })
    assert.equal(sessions.coordinatorPermission(botClaude, 'tok'), 'ask')
    assert.equal(sessions.coordinatorPermission(botClaude, 'other'), undefined)
    session.turnActive = false
    assert.equal(sessions.coordinatorPermission(botClaude, 'tok'), undefined)
    session.turnActive = true
    session.scope = { key: 'look' }
    assert.equal(sessions.coordinatorPermission(botClaude, 'tok'), undefined)
  } finally {
    save('bots/sample', 'bot', bot)
  }
})

test('a Claude bot delegates through the same owner lineage with no card', async () => {
  const botClaude = { ...bot, agent: 'claude-code' }
  const workerClaude = { ...worker, agent: 'claude-code' }
  save('bots/sample', 'bot', botClaude)
  save('bots/sample/workers', id, workerClaude)
  try {
    const settled = Promise.withResolvers()
    const prompts = []
    let turnCtx
    const manager = new WorkerManager((_, record) => {
      if (record.status !== 'running') settled.resolve(record)
    }, { onPrompt: p => prompts.push(p), coordinatorPermission: () => 'ask', homeTurnId: () => turnCtx })
    manager.rememberHostCommit(botClaude, workerClaude, workerClaude.localCommit)
    const deliver = (turn, input) => { turnCtx = turn; manager.noteHomeDelivery(botClaude, turn, input) }
    deliver('request', { owner: '修正してコミットして' })
    manager.homeRequests.get(botClaude.id).dispatch = { workerId: id, taskId: task }
    deliver('ask', { owner: '先ほどの成果をmainに入れて' })
    await manager.sendToWorker(botClaude, id, body, { sentBy: 'bot', coordinator: 'home' })
    const record = await settled.promise
    assert.equal(record.status, 'done', record.errorMessage)
    assert.equal(record.resultText, 'simulated ' + sha)
    assert.deepEqual(prompts, [])
  } finally {
    save('bots/sample', 'bot', bot)
    setWorker()
  }
})

test('simulated Codex follow-up records host commits only for verified Home or owner work', { timeout: 15000 }, async t => {
  await mockCodex(t)
  for (const callerKind of [{ sentBy: 'bot' }, { sentBy: 'bot', coordinator: 'verified' }, { sentBy: 'owner' }]) {
    const { manager } = fixture({ remembered: false })
    await manager.sendToWorker(bot, id, 'test task', callerKind)
    // The settle records the host commit inside runTask; wait for the
    // live-run wrapper to finish before asserting on the map.
    for (let i = 0; i < 200 && manager.liveRuns.size; i++) await new Promise(resolve => setTimeout(resolve, 10))
    const verified = callerKind.sentBy === 'owner' || !!callerKind.coordinator
    assert.equal(manager.hostCommits.size, verified ? 1 : 0)
    if (!verified) continue
    const done = nextResult(manager)
    assert.equal((await manager.sendOwnerMessage(bot, id, body)).queued, false)
    const integrated = await done
    assert.equal(integrated.status, 'done', integrated.errorMessage)
    assert.equal(integrated.resultText, 'simulated ' + sha + '\nManta verified tests: catalog ' + sha)
    assert.equal(manager.hostCommits.size, 0)
  }
})

test('session admits only standalone trusted Home input and isolated worker notifications', () => {
  const sessions = new SessionManager(() => {})
  sessions.getSession = () => ({ send() {} })
  const state = sessions.stateFor(bot)
  const seen = []
  sessions.onHomeDelivery = (_, turn, input) => seen.push(input)
  const owner = '先ほどの修正を統合して'
  const completion = { id, taskId: task, name: 'default' }
  sessions.send(bot, owner, undefined, true)
  assert.equal(seen.pop().owner, owner)
  for (const options of [{ attachments: [{ name: 'file' }] }, { hostTurn: 'import-update' },
      { schedule: { id: 's', name: 'schedule' } }, { item: { uid: 'it', number: 1, title: 'item' } }, { autoContinue: true }]) {
    sessions.deliver(state, { id: 'msg', text: owner, ...options }, [], true)
    assert.equal(seen.pop().owner, undefined)
  }
  const notice = { id: 'hello', text: owner, worker: completion }
  sessions.deliver(state, notice, [], true)
  assert.deepEqual(seen.pop(), { owner: undefined, completion })
  sessions.deliver(state, notice, [{ ...notice, id: 'world' }])
  assert.deepEqual(seen.pop(), { owner: undefined, completion: undefined })
  sessions.deliver(state, { id: 'untrusted', text: owner })
  assert.equal(seen.pop().owner, undefined)
  sessions.deliver(state, { id: 'retry', text: owner, compactRetry: 'previous' }, [], true)
  assert.equal(seen.pop().owner, undefined)
})

test('bad proof is a hard failure, including signatures over different worker, content or verdict', async () => {
  verifyTestPass(key, proof, ...payload.slice(1, -1))
  for (let i = 1; i < payload.length; i++) {
    const altered = [...payload]
    altered[i] += 'x'
    const signature = sign(null, Buffer.from(JSON.stringify(altered)), privateKey)
    assert.throws(() => verifyTestPass(key, signature, ...payload.slice(1, -1)))
  }
})

test('built-in catalog checks reject missing keys, changed placeholders and executable code', async () => {
  const data = readFileSync('src/shared/locale-data.ts')
  testCatalog(data, data)
  const original = Buffer.from('export const ja={"x":"{a}"};export const en={"x":"{a}"}')
  for (const source of ['export const ja={};export const en={}', original + '; throw Error()', original.toString().replaceAll('{a}', '{b}'),
    'export const ja={"x":"{a}"};export const en={"x":"{b}"}']) {
    assert.throws(() => testCatalog(original, Buffer.from(source)))
  }
})

test('committed bytes are checked against project secrets before accepting a signed pass', async () => {
  const { checkIntegrationContent } = (await import(join(home, 'worker-git.js'))).default
  const scope = { home, root, botId: bot.id, id, secrets: ['Manta'] }
  await assert.rejects(checkIntegrationContent(scope, worker.localCommit, task, key), /sensitive/)
})

const verifyPreview = source => testLocalTypescript(new Map([[preview, Buffer.from(source)]]), readFixture)

test('isolated TS runner checks the reviewed base cases on each covered source family', async () => {
  assert.notEqual(candidate, modified)
  for (const file of [preview, 'src/renderer/src/lib/composer-keydown.ts', 'src/shared/worker-dock.ts', 'src/renderer/src/lib/worker-progress.ts']) {
    const data = file === preview ? Buffer.from(modified) : readFixture('sha', file)
    assert.equal(await testLocalTypescript(new Map([[file, data]]), readFixture), true, file)
  }
})

test('combined dock and progress still pass with the reviewed expanded baseline suites', async () => {
  const read = (_, path) => readFileSync(join(source, path))
  for (const file of ['src/shared/worker-dock.ts', 'src/renderer/src/lib/worker-progress.ts']) {
    assert.equal(await testLocalTypescript(new Map([[file, read('sha', file)]]), read), true, file)
  }
})

test('untrusted test replacement, mixed uncovered changes and hostile or nonterminating programs cannot pass', async () => {
  const files = new Map([[preview, Buffer.from(modified)]])
  await assert.rejects(testLocalTypescript(files, async () => Buffer.from('test("pass",()=>{})')), /Unrecognized baseline/)
  assert.equal(await testLocalTypescript(new Map([...files, ['uncovered.ts', Buffer.from('')]]), readFixture), false)
  for (const extra of [
    "import 'node:fs'", 'process.env.HOME', 'fetch("https://invalid.invalid")',
    'globalThis.callCandidate("pass")', 'while(true){}'
  ]) await assert.rejects(verifyPreview(modified + '\n' + extra), /TypeScript regression failed/)
})
