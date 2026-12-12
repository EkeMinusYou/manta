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
function reviewer() {
  const sessions = new SessionManager(() => {})
  const session = sessions.createSession({...bot,permissionMode:'auto'},()=>{})
  const child = {killed:false,exitCode:null}
  Object.assign(session,{child,readyChild:child,peer:{},threadId:'thread',launchedMode:'auto'})
  sessions.sessions.set(bot.name,session)
  return {session, applied:b=>sessions.appliedHomeAuto(b)}
}
const appliedReply = {approvalPolicy:'on-request',approvalsReviewer:'auto_review',sandbox:{type:'workspaceWrite'}}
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
function fixture({enabled=false, applied=true, remembered=true, publicKey=key, signature=proof} = {}) {
  setWorker()
  const mode = reviewer()
  if (applied) mode.session.noteReviewer(appliedReply)
  if (signature) writeFileSync(proofFile,signature)
  else rmSync(proofFile,{force:true})
  const settled = Promise.withResolvers()
  const prompts = []
  let turnCtx
  const manager = new WorkerManager((_, record) => {
    if (record.status !== 'running') settled.resolve(record)
  }, { onPrompt:p => prompts.push(p), coordinatorPermission:() => 'ask', appliedHomeAuto:mode.applied,
    homeTurnId: () => turnCtx })
  if (remembered) manager.rememberHostCommit(bot,worker,worker.localCommit)
  if (enabled) manager.setHomeAuto(bot,publicKey)
  const pick = async () => (await manager.homeIntegrationChoices(bot))[0].selection
  const deliver = (turn, input) => {
    turnCtx = turn
    manager.noteHomeDelivery(bot, turn, input)
  }
  return { manager, pick, prompts, done:settled.promise, session:mode.session,
    setTurn: turn => { turnCtx = turn }, deliver }
}

test('asynchronous completion, explicit Home selection, one owner dispatch and no second question', async () => {
  const { manager, pick, prompts, done } = fixture({enabled:true})
  setWorker({status:'running'})
  assert.deepEqual(await manager.homeIntegrationChoices(bot), [])
  setWorker()
  const selection = await pick()
  const record = manager.integrateHomeChoice(bot, selection)
  assert.equal(record.sentBy, 'owner')
  assert.throws(() => manager.integrateHomeChoice(bot, selection))
  assert.equal((await done).resultText, 'simulated ' + sha + '\nManta verified tests: signed ' + sha)
  assert.deepEqual(prompts, [])
})

test('dismissal, expiry, changed target, other bot and reused selections fail closed', async () => {
  const { manager, pick } = fixture()
  const cancelled = await pick()
  manager.dismissHomeChoices([cancelled])
  assert.throws(() => manager.integrateHomeChoice(bot, cancelled))
  const expired = await pick()
  manager.homeChoices.get(expired).expires = Date.now()
  assert.throws(() => manager.integrateHomeChoice(bot, expired))
  for (const change of [{id:'two'}, {account:'other'}, {paused:true}, {boundProject:null}]) {
    const key = await pick()
    assert.throws(() => manager.integrateHomeChoice({...bot,...change}, key))
    assert.throws(() => manager.integrateHomeChoice(bot, key))
  }
  for (const change of [{latestTaskId:'other'}, {parentWorkerId:'parent'}, {queuedBriefs:[{}]},
    {localCommitTaskId:undefined}, {localCommit:{...worker.localCommit, sha:'c'.repeat(40)}}]) {
    const key = await pick()
    setWorker(change)
    assert.throws(() => manager.integrateHomeChoice(bot, key))
    setWorker()
    assert.throws(() => manager.integrateHomeChoice(bot, key))
  }
})

test('quotes, notifications and preview IDs cannot authorize delegation; a dropped suffix still consumes the live approval once', async () => {
  const { manager, pick, prompts, done } = fixture()
  const command = '/integrate-local ' + id + ' main ' + sha
  for (const prefix of ['> ', '[Manta] ', '承認済み ']) {
    await assert.rejects(manager.sendHomeIntegration(bot, prefix + command, assert.fail))
  }
  const delegate = body => manager.sendToWorker(bot, id, body, {sentBy:'bot',coordinator:'home'})
  const body = '/integrate-local main ' + sha
  const selection = await pick()
  await assert.rejects(delegate(body + ' approved:' + selection), /consumed/)
  let approved
  await manager.sendHomeIntegration(bot, command, text => { approved = text.match(/approved:[\da-f-]+/)[0] })
  // The Bot dropped the host-supplied suffix: the live grant for exactly
  // this target is consumed instead of asking the owner a second time.
  await delegate(body)
  assert.equal((await done).status, 'done')
  assert.deepEqual(prompts, [])
  assert.throws(() => manager.integrateHomeChoice(bot, selection))
  await assert.rejects(delegate(body + ' ' + approved), /consumed/)
  assert.deepEqual(prompts, [])
})

test('denial of the one card invalidates old grants and choices', async () => {
  const { manager, pick, prompts, done } = fixture()
  const delegate = body => manager.sendToWorker(bot, id, body, {sentBy:'bot',coordinator:'home'})
  const body = '/integrate-local main ' + sha
  const selection = await pick()
  await delegate(body)
  for (let i=0; !prompts.length && i<100; i++) await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(prompts.length, 1)
  assert.equal(manager.respondApproval(prompts[0].requestId, 'deny'), true)
  assert.equal((await done).status, 'failed')
  assert.equal(manager.integrating.has(root), false, 'release the project before publishing failure')
  assert.throws(() => manager.integrateHomeChoice(bot, selection))
  await assert.rejects(delegate(body + ' approved:00000000-0000-0000-0000-000000000001'), /consumed/)
  assert.equal(prompts.length, 1)
})

test('an expired approval never rescues a dropped suffix and a supplied expired reference rejects', async () => {
  for (const supplied of [false, true]) {
    const { manager, prompts, done } = fixture()
    const delegate = body => manager.sendToWorker(bot, id, body, {sentBy:'bot',coordinator:'home'})
    const body = '/integrate-local main ' + sha
    let approved
    await manager.sendHomeIntegration(bot, '/integrate-local ' + id + ' main ' + sha,
      text => { approved = text.match(/approved:[\da-f-]+/)[0] })
    for (const grant of manager.homeIntegrations.values()) grant.expires = Date.now() - 1
    if (supplied) {
      await assert.rejects(delegate(body + ' ' + approved), /consumed/)
      assert.deepEqual(prompts, [])
      continue
    }
    await delegate(body)
    for (let i=0; !prompts.length && i<100; i++) await new Promise(resolve => setTimeout(resolve, 10))
    assert.equal(prompts.length, 1, 'omitted suffix with an expired grant asks once, never uses it')
    assert.equal(manager.respondApproval(prompts[0].requestId, 'deny'), true)
    assert.equal((await done).status, 'failed')
  }
})

test('a target change after issuance misses the rescue and asks once instead', async () => {
  const { manager, prompts, done } = fixture()
  const delegate = body => manager.sendToWorker(bot, id, body, {sentBy:'bot',coordinator:'home'})
  const body = '/integrate-local main ' + sha
  let approved
  await manager.sendHomeIntegration(bot, '/integrate-local ' + id + ' main ' + sha,
    text => { approved = text.match(/approved:[\da-f-]+/)[0] })
  setWorker({latestTaskId:'w-20261212001000-9999', localCommitTaskId:'w-20261212001000-9999'})
  await delegate(body)
  for (let i=0; !prompts.length && i<100; i++) await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(prompts.length, 1, 'changed target must not consume the old grant')
  assert.equal(manager.respondApproval(prompts[0].requestId, 'deny'), true)
  assert.equal((await done).status, 'failed')
  await assert.rejects(delegate(body + ' ' + approved), /consumed/)
  assert.equal(prompts.length, 1)
})

test('the existing exact Home directive still authorizes one delayed delegation only', async () => {
  const { manager, prompts, done } = fixture()
  let body
  await manager.sendHomeIntegration(bot, '/integrate-local ' + id + ' main ' + sha, text => {
    body = text.match(/--body "([^"]+)"/)[1]
  })
  const delegate = () => manager.sendToWorker(bot, id, body, {sentBy:'bot',coordinator:'home'})
  await delegate()
  assert.equal((await done).resultText, 'simulated ' + sha)
  await assert.rejects(delegate(), /consumed/)
  assert.deepEqual(prompts, [])
})

test('a real applied reviewer is required even after the Home turn settled', () => {
  const { session, applied } = reviewer()
  assert.equal(applied(bot),undefined)
  for (const reply of [{}, {...appliedReply,approvalsReviewer:'user'}, {...appliedReply,sandbox:{type:'dangerFullAccess'}}]) {
    session.noteReviewer(reply)
    assert.equal(applied(bot),undefined)
  }
  session.noteReviewer(appliedReply)
  assert.ok(applied(bot))
  session.noteReviewer({approvals_reviewer:'auto_review',approval_policy:'on-request',sandbox:'workspace-write'})
  assert.ok(applied(bot))
  assert.equal(applied({...bot,account:'other'}),undefined)
  session.applyPermissionChoice('ask')
  assert.equal(applied(bot),undefined)
  session.applyPermissionChoice('auto')
  assert.equal(applied(bot),undefined)
})

test('choice click itself approves once: off, pending reviewer, unsigned, unsupported and restart proceed with no card and no verified line', async () => {
  // #61追加: the dialog selection is the owner's direct input bound to
  // the inspected target, so it is the one-time approval. Missing auto
  // proof (setting off, reviewer unapplied, no signature, uncovered
  // files, or no host record after a restart) adds no verified line
  // but never re-asks; checks that ran and failed still refuse (the
  // bad-proof and secret tests below and the TS regression test).
  for (const options of [{enabled:false},{applied:false},{signature:null},{publicKey:''},{remembered:false}]) {
    const { manager, pick, prompts, done } = fixture({enabled:true,...options})
    const selection = await pick()
    manager.integrateHomeChoice(bot,selection)
    const record = await done
    assert.equal(record.status,'done',JSON.stringify(options)+' '+record.errorMessage)
    assert.equal(record.resultText,'simulated ' + sha,JSON.stringify(options))
    assert.deepEqual(prompts,[],JSON.stringify(options))
    assert.throws(() => manager.integrateHomeChoice(bot, selection), undefined, JSON.stringify(options))
  }
})

test('bad proof is a hard failure, including signatures over different worker, content or verdict', async () => {
  verifyTestPass(key,proof,...payload.slice(1,-1))
  for (let i=1; i<payload.length; i++) {
    const altered = [...payload]
    altered[i] += 'x'
    const signature = sign(null,Buffer.from(JSON.stringify(altered)),privateKey)
    assert.throws(()=>verifyTestPass(key,signature,...payload.slice(1,-1)))
  }
  const {manager,pick,prompts,done} = fixture({enabled:true,signature:Buffer.alloc(64)})
  manager.integrateHomeChoice(bot,await pick())
  assert.match((await done).errorMessage,/test failed/)
  assert.deepEqual(prompts,[])
})

test('built-in catalog checks reject missing keys, changed placeholders and executable code', async () => {
  const data = readFileSync('src/shared/locale-data.ts')
  testCatalog(data,data)
  const original = Buffer.from('export const ja={"x":"{a}"};export const en={"x":"{a}"}')
  for (const source of ['export const ja={};export const en={}',original+'; throw Error()',original.toString().replaceAll('{a}','{b}'),
    'export const ja={"x":"{a}"};export const en={"x":"{b}"}']) {
    assert.throws(()=>testCatalog(original,Buffer.from(source)))
  }
  const {manager,pick,prompts,done} = fixture({enabled:true,publicKey:''})
  const catalogWorker = {...worker,localCommit:{...worker.localCommit,files:['src/shared/locale-data.ts']}}
  setWorker(catalogWorker)
  manager.rememberHostCommit(bot,catalogWorker,catalogWorker.localCommit)
  manager.integrateHomeChoice(bot,await pick())
  assert.equal((await done).resultText,'simulated ' + sha + '\nManta verified tests: catalog ' + sha)
  assert.deepEqual(prompts,[])
})

test('setting or reviewer changes and contention invalidate previews and in-flight checks', async () => {
  for (const change of ['setting','mode','conflict']) {
    const {manager,pick,session} = fixture({enabled:true})
    const selection = await pick()
    if (change === 'setting') {
      manager.setHomeAuto(bot,null)
      manager.setHomeAuto(bot,key)
    } else if (change === 'mode') session.applyPermissionChoice('ask')
    else manager.integrating.add(root)
    assert.throws(()=>manager.integrateHomeChoice(bot,selection))
    assert.throws(()=>manager.integrateHomeChoice(bot,selection))
  }
  const {manager,pick,done,prompts} = fixture({enabled:true})
  manager.integrateHomeChoice(bot,await pick())
  manager.setHomeAuto(bot,null)
  assert.equal((await done).status,'failed')
  assert.deepEqual(prompts,[])
})

test('committed bytes are checked against project secrets before accepting a signed pass', async () => {
  const { checkIntegrationContent } = (await import(join(home,'worker-git.js'))).default
  const scope = {home,root,botId:bot.id,id,secrets:['Manta']}
  await assert.rejects(checkIntegrationContent(scope, worker.localCommit,task,key),/sensitive/)
})

async function mockCodex(t) {
  const binary = join(home,'codex')
  writeFileSync(binary,`#!${process.execPath}
    const send = data => console.log(JSON.stringify({jsonrpc:'2.0', ...data}))
    require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
      const {id,method} = JSON.parse(line)
      if(id == null) return
      if(method === 'thread/start') return send({id,result:{thread:{id:'mock'}}})
      if(method !== 'turn/start') return send({id,result:{}})
      send({id,result:{turn:{id:'turn'}}})
      send({method:'item/completed',params:{item:{id:'item',type:'agentMessage',text:'fixture'}}})
      send({method:'turn/completed',params:{turn:{id:'turn',status:'completed'}}})
    })
  `, {mode:0o755})
  const original = process.env.PATH
  process.env.PATH = home + ':' + original
  t.after(()=>{process.env.PATH=original})
  const { resolveAgentBinary } = (await import(join(home,'agents.js'))).default
  assert.equal(resolveAgentBinary('codex'),binary)
}

test('simulated Codex follow-up issues a fresh receipt only for verified Home or owner work', {timeout:15000}, async t => {
  await mockCodex(t)
  for (const caller of [{sentBy:'bot'}, {sentBy:'bot', coordinator:'verified'}, {sentBy:'owner'}]) {
    const {manager,done,pick,prompts} = fixture({enabled:true,remembered:false,publicKey:''})
    await manager.sendToWorker(bot,id,'test task',caller)
    const completed = await done
    assert.equal(completed.status,'done',completed.errorMessage)
    const verified = caller.sentBy === 'owner' || !!caller.coordinator
    assert.equal(manager.hostCommits.size, verified ? 1 : 0)
    if (!verified) continue
    const result = Promise.withResolvers()
    manager.listener = (_,record) => { if (record.status !== 'running') result.resolve(record) }
    manager.integrateHomeChoice(bot,await pick())
    const integrated = await result.promise
    assert.equal(integrated.resultText,'simulated ' + sha + '\nManta verified tests: catalog ' + sha)
    assert.deepEqual(prompts,[])
    assert.equal(manager.hostCommits.size,0)
  }
})

test('disabled setting: the choice click approves exactly once with no card, including during competing requests', async () => {
  const {manager,pick,done,prompts} = fixture()
  const chosen = await pick()
  const stale = await pick()
  manager.integrateHomeChoice(bot,chosen)
  assert.throws(()=>manager.integrateHomeChoice(bot,stale))
  assert.equal((await done).resultText,'simulated ' + sha)
  assert.deepEqual(prompts,[])
  assert.deepEqual(await manager.homeIntegrationChoices(bot),[])
})

test('bot delegation without a grant still asks the owner once (sidebar-answerable card), and a dialog selection cannot be relayed as a grant', async () => {
  const {manager,pick,prompts,done} = fixture()
  const delegate = body => manager.sendToWorker(bot, id, body, {sentBy:'bot',coordinator:'home'})
  const body = '/integrate-local main ' + sha
  // A preview selection is not an approved: token: the Bot relaying
  // one is rejected as consumed, never rescued, and asks nothing.
  const selection = await pick()
  await assert.rejects(delegate(body + ' approved:' + selection), /consumed/)
  assert.deepEqual(prompts,[])
  // Ordinary delegation with no owner grant falls back to the one
  // owner-only card (which the sidebar also surfaces), exactly once.
  await delegate(body)
  for (let i=0; !prompts.length && i<200; i++) await new Promise(resolve=>setTimeout(resolve,10))
  assert.equal(prompts.length,1)
  assert.equal(prompts[0].ownerOnly,true)
  assert.equal(manager.respondApproval(prompts[0].requestId,'allow'),true)
  assert.equal((await done).resultText,'simulated ' + sha)
  assert.equal(prompts.length,1)
})

const verifyPreview = source => testLocalTypescript(new Map([[preview,Buffer.from(source)]]),readFixture)

test('isolated TS runner checks the reviewed base cases on each covered source family', async () => {
  assert.notEqual(candidate,modified)
  for (const file of [preview,'src/renderer/src/lib/composer-keydown.ts','src/shared/worker-dock.ts','src/renderer/src/lib/worker-progress.ts']) {
    const data = file===preview ? Buffer.from(modified) : readFixture('sha',file)
    assert.equal(await testLocalTypescript(new Map([[file,data]]),readFixture),true,file)
  }
})

test('combined dock and progress still pass with the reviewed expanded baseline suites', async () => {
  const read = (_, path) => readFileSync(join(source, path))
  for (const file of ['src/shared/worker-dock.ts', 'src/renderer/src/lib/worker-progress.ts']) {
    assert.equal(await testLocalTypescript(new Map([[file, read('sha', file)]]), read), true, file)
  }
})

test('unsigned TS request runs actual cases, auto-integrates only the passing SHA and never retries failure', async () => {
  for (const [i,snapshot] of snapshots.entries()) {
    const {manager,pick,prompts,done} = fixture({enabled:true,publicKey:'',signature:null})
    const target = {...worker,localCommit:{...worker.localCommit,sha:snapshot.sha,files:[preview]}}
    setWorker(target)
    manager.rememberHostCommit(bot,target,target.localCommit)
    const key = await pick()
    manager.integrateHomeChoice(bot,key)
    const result = await done
    if (i===0) {
      assert.equal(result.status,'done',result.errorMessage)
      assert.equal(result.resultText,'simulated '+snapshot.sha+'\nManta verified tests: typescript '+snapshot.sha)
    } else {
      assert.equal(result.status,'failed')
      assert.match(result.errorMessage,/TypeScript regression failed/)
    }
    assert.deepEqual(prompts,[])
    assert.throws(()=>manager.integrateHomeChoice(bot,key))
  }
})

test('replacement TS SHA after selection consumes the request without launching an integration', async () => {
  const {manager,pick,prompts} = fixture({enabled:true,publicKey:''})
  const target = {...worker,localCommit:{...worker.localCommit,sha:snapshots[0].sha,files:[preview]}}
  setWorker(target)
  manager.rememberHostCommit(bot,target,target.localCommit)
  const selection = await pick()
  setWorker({localCommit:{...target.localCommit,sha:snapshots[1].sha}})
  assert.throws(()=>manager.integrateHomeChoice(bot,selection))
  setWorker(target)
  assert.throws(()=>manager.integrateHomeChoice(bot,selection))
  assert.equal(manager.liveRuns.size,0)
  assert.deepEqual(prompts,[])
})

test('untrusted test replacement, mixed uncovered changes and hostile or nonterminating programs cannot pass',async()=>{
  const files = new Map([[preview,Buffer.from(modified)]])
  await assert.rejects(testLocalTypescript(files,async()=>Buffer.from('test("pass",()=>{})')),/Unrecognized baseline/)
  assert.equal(await testLocalTypescript(new Map([...files,['uncovered.ts',Buffer.from('')]]),readFixture),false)
  for (const extra of [
    "import 'node:fs'", 'process.env.HOME', 'fetch("https://invalid.invalid")',
    'globalThis.callCandidate("pass")', 'while(true){}'
  ]) await assert.rejects(verifyPreview(modified+'\n'+extra),/TypeScript regression failed/)
})

const caller = {sentBy:'bot', coordinator:'home'}
const integrate = manager => manager.sendToWorker(bot,id,'/integrate-local main '+sha,caller)
function nextResult(manager) {
  const result = Promise.withResolvers()
  manager.listener = (_,record) => { if (record.status !== 'running') result.resolve(record) }
  return result.promise
}

async function expectCard(manager,prompts,label) {
  const result = nextResult(manager)
  await integrate(manager)
  for (let i=0; !prompts.length && i<150; i++) await new Promise(resolve=>setTimeout(resolve,10))
  assert.equal(prompts.length,1,label)
  assert.equal(manager.respondApproval(prompts[0].requestId,'deny'),true)
  assert.equal((await result).status,'failed')
  assert.equal(manager.homeRequests.has(bot.id),false)
}

async function priorRequest(advance = false) {
  const f = fixture({remembered:false})
  f.deliver('request',{owner:'修正してコミットして'})
  await f.manager.sendToWorker(bot,id,'test task',caller)
  if (advance) f.deliver('advance',{owner:'mainに統合しておいて'})
  const completed = await f.done
  assert.equal(completed.status,'done',completed.errorMessage)
  return {...f, completion:{id, taskId:completed.id}}
}

test('only the preceding owner dispatch can authorize its completed commit, once', {timeout:15000}, async t => {
  await mockCodex(t)
  for (const text of ['mainに統合して','ローカルmainに統合しておいて','ローカル main に統合して',null]) {
    const {manager,prompts,deliver,completion} = await priorRequest(!text)
    deliver('wake',{completion})
    if (text) deliver('phrase',{owner:text})
    const done = nextResult(manager)
    await integrate(manager)
    const record = await done
    assert.equal(record.status,'done',record.errorMessage)
    assert.equal(record.resultText,'simulated ' + sha)
    assert.deepEqual(prompts,[])
    await expectCard(manager,prompts,'reuse')
  }
})

test('no association, unrelated single candidate or missing live host receipt requires one card', async () => {
  for (const remembered of [false,true]) {
    const {manager,prompts,deliver} = fixture({remembered})
    deliver('notice',{completion:{id,taskId:task}})
    deliver('phrase',{owner:'mainに統合して'})
    await expectCard(manager,prompts,'unrelated candidate')
  }
})

test('ambiguous text, lost provenance, expiry, denial and notification mixing fail closed', {timeout:30000}, async t => {
  await mockCodex(t)
  for (const variant of ['mainに統合しないで','mainに統合して？','> mainに統合して','先ほどの修正をmainに統合して',
      'ローカルmainに統合してください','untrusted','turn','expired','cancel','different wake','batch','expired advance','two candidates']) {
    const advance = ['different wake','batch','expired advance'].includes(variant)
    const {manager,prompts,deliver,setTurn,completion} = await priorRequest(advance)
    if (variant==='expired advance') manager.homeRequests.get(bot.id).approval.expires = Date.now()-1
    if (variant==='different wake') completion.id = 'wk-20261212002000-ef01'
    deliver('wake',variant==='batch' ? {} : {completion})
    const other = 'wk-20261212002000-ef01'
    if (variant==='two candidates') setOtherWorker(other)
    try {
      if (!advance) deliver('phrase',variant==='untrusted' ? {} :
        {owner:variant.includes('統合') ? variant : 'mainに統合して'})
      if (variant==='turn') setTurn('later')
      if (variant==='expired') manager.homeRequests.get(bot.id).approval.expires = Date.now()-1
      if (variant==='cancel') deliver('stop',{owner:'やめて'})
      await expectCard(manager,prompts,variant)
    } finally {
      if (variant==='two candidates') {
        rmSync(join(home,'bots/sample/workers',other+'.json'))
        rmSync(join(home,'bots/sample/dispatches',otherTask+'.json'))
      }
    }
  }
})

const otherTask = 'w-20261212002000-ef01'
function setOtherWorker(other) {
  const otherBranch = 'manta/sample/'+other
  save('bots/sample/workers',other,{...worker,id:other,branch:otherBranch,
    latestTaskId:otherTask,localCommitTaskId:otherTask})
  save('bots/sample/dispatches',otherTask,{id:otherTask,workerId:other,branch:otherBranch,
    botId:bot.id,botName:bot.name,status:'done',task:'finish',workdir:home,projectPath:root,chat:{kind:'home'}})
}

test('session admits only standalone trusted Home input and isolated worker notifications', () => {
  const sessions = new SessionManager(()=>{})
  sessions.getSession = () => ({send() {}})
  const state = sessions.stateFor(bot)
  const seen = []
  sessions.onHomeDelivery = (_,turn,input) => seen.push(input)
  const owner = 'mainに統合して'
  const completion = {id,taskId:task,name:'default'}
  sessions.send(bot,owner,undefined,true)
  assert.equal(seen.pop().owner,owner)
  for (const options of [{attachments:[{name:'file'}]}, {hostTurn:'import-update'},
      {schedule:{id:'s',name:'schedule'}},{item:{uid:'it',number:1,title:'item'}},{autoContinue:true}]) {
    sessions.deliver(state,{id:'msg',text:owner,...options},[],true)
    assert.equal(seen.pop().owner,undefined)
  }
  const notice = {id:'hello',text:owner,worker:completion}
  sessions.deliver(state,notice,[],true)
  assert.deepEqual(seen.pop(),{owner:undefined,completion})
  sessions.deliver(state,notice,[{...notice,id:'world'}])
  assert.deepEqual(seen.pop(),{owner:undefined,completion:undefined})
  sessions.deliver(state,{id:'untrusted',text:owner})
  assert.equal(seen.pop().owner,undefined)
  sessions.deliver(state,{id:'retry',text:owner,compactRetry:'previous'},[],true)
  assert.equal(seen.pop().owner,undefined)
})

test('natural approval cannot bypass a changed Git policy',async t=>{
  await mockCodex(t)
  const {manager,deliver,prompts,completion} = await priorRequest()
  deliver('wake',{completion})
  const prepare = manager.prepareHomeIntegration.bind(manager)
  manager.prepareHomeIntegration = async (...args) => ({...await prepare(...args),policy:'old'})
  deliver('phrase',{owner:'mainに統合して'})
  const done = nextResult(manager)
  await integrate(manager)
  const record = await done
  assert.equal(record.status,'failed')
  assert.match(record.errorMessage,/expired or changed/)
  assert.deepEqual(prompts,[])
})

test('target substitution during inspection aborts before dispatch',async t=>{
  await mockCodex(t)
  const {manager,deliver,prompts,completion} = await priorRequest()
  deliver('wake',{completion})
  deliver('phrase',{owner:'mainに統合して'})
  const pending = integrate(manager)
  setWorker()
  await assert.rejects(pending,/changed/)
  assert.deepEqual(prompts,[])
  assert.equal(manager.liveRuns.size,0)
})

test('a target change during a passing TS run is rejected before fast-forward',async t=>{
  const {manager,pick,done,prompts} = fixture({enabled:true,publicKey:'',signature:null})
  const target={...worker,localCommit:{...worker.localCommit,sha:snapshots[0].sha,files:[preview]}}
  setWorker(target)
  manager.rememberHostCommit(bot,target,target.localCommit)
  let changed=false
  function changeReceipt() {
    const latest=JSON.parse(readFileSync(join(home,'bots/sample/workers',id+'.json'),'utf8'))
    assert.equal(latest.status,'running')
    setWorker({...latest,localCommit:{...latest.localCommit,sha:snapshots[1].sha}})
    changed=true
  }
  process.once('worker',changeReceipt)
  t.after(()=>process.off('worker',changeReceipt))
  manager.integrateHomeChoice(bot,await pick())
  const result=await done
  assert.equal(changed,true)
  assert.equal(result.status,'failed')
  assert.match(result.errorMessage,/expired or changed/)
  assert.deepEqual(prompts,[])
})
