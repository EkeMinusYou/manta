// node --test tools/qa/opencode-go.test.cjs. Never call an installed agent.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const { setTimeout: sleep } = require('node:timers/promises')

function fakeCli() {
  const fs = require('node:fs')
  const env = process.env
  const log = text => fs.appendFileSync(env.HOME + '/trace', text + '\n')
  const config = JSON.parse(env.OPENCODE_CONFIG_CONTENT)
  if (env.OPENCODE_AUTH_CONTENT || env.OPENCODE_SERVER || env.OPENCODE_DB ||
      env.XDG_DATA_HOME !== env.HOME + '/data' || config.permissions[0].effect !== 'ask' ||
      process.argv.includes('--dangerously-skip-permissions')) process.exit(1)
  const allowed = config.permissions.filter(r=>r.effect==='allow' && r.resource==='*').map(r=>r.action).join(',')
  if (allowed && (!env.MANTA_WORKER_ID || allowed !== 'read,edit,shell' || config.permissions.at(-1).resource !== '.')) process.exit(1)
  if (!allowed && config.permissions.length !== 1) process.exit(1)
  const mode = fs.existsSync(env.HOME + '/mode') ? fs.readFileSync(env.HOME + '/mode','utf8') : 'console'
  if (process.argv[2] === 'auth') {
    if (process.argv.slice(3).join(' ') !== 'list --format json --standalone') process.exit(1)
    const key = mode === 'key'
    return console.log(JSON.stringify([{id:key?'opencode-go':mode==='other'?'other':'opencode',
      connections:[{type:'credential',method:key?'key':'oauth',label:'OpenCode Go'}]}]))
  }
  if (process.argv[2] === 'models' && mode === 'zen') return console.log('opencode/kimi-k3')
  if (process.argv[2] === 'models') return console.log('opencode-go/kimi-k3\nother/model\nopencode-go/glm-5.3')
  const launcher = env.PATH.split(':')[0] + '/manta'
  log((env.MANTA_WORKER_ID ? 'worker' : 'bot') + ' cli ' + env.MANTA_SESSION_BOT_ID + ' ' + launcher)
  const send = msg => console.log(JSON.stringify({jsonrpc:'2.0', ...msg}))
  const text = value => send({method:'session/update',params:{sessionId:'sid', update:{
    sessionUpdate:'agent_message_chunk',content:{type:'text',text:value}
  }}})
  let pending
  require('node:readline').createInterface({input:process.stdin}).on('line', line => {
    const {id, method, params, result} = JSON.parse(line)
    log(method || result.outcome.optionId)
    if (method === 'session/new' || method === 'session/load') log('policy '+method.slice(8)+' '+(allowed||'ask'))
    if (method === 'initialize') return send({id,result:{agentInfo:{name:'OpenCode',version:'2.5.1'},agentCapabilities:{loadSession:true}}})
    if (method === 'session/new') return send({id,result:{sessionId:'sid'}})
    if (method === 'session/load') {
      if (params.sessionId !== 'sid') process.exit(2)
      text('replay')
      return send({id,result:{}})
    }
    if (method === 'session/set_config_option') {
      log(params.value)
      const currentValue = params.value.endsWith('bad') ? 'other/model' : params.value
      return send({id,result:{configOptions:[{id:'model',currentValue}]}})
    }
    if (method === 'session/cancel') return send({id:pending,result:{stopReason:'cancelled'}})
    if (method === 'session/prompt') {
      pending = id
      const scenario = params.prompt[0].text.split('\n').at(-1)
      if (scenario.startsWith('probe-')) {
        const finish = stopReason => send({id,result:{stopReason}})
        if (scenario === 'probe-short') text('42')
        else if (scenario === 'probe-limit') { text('partial'); return finish('max_tokens') }
        else if (scenario !== 'probe-empty') {
          text('まずコードを')
          text('確認します。')
          if (scenario.startsWith('probe-tool')) {
            for (const [sessionUpdate,status] of [['tool_call','pending'],['tool_call_update','completed']]) {
              send({method:'session/update',params:{sessionId:'sid',update:{sessionUpdate,status,toolCallId:'read1'}}})
            }
            if (scenario === 'probe-tool-result') text('問題なし。')
          }
        }
        return finish('end_turn')
      }
      if (params.prompt[0].text === 'hold') return
      if (params.prompt[0].text.endsWith('ask')) return send({id:77,method:'session/request_permission',
        params:{sessionId:'sid',toolCall:{toolCallId:'call',title:'Test',kind:'execute'},
          options:['allow_once','allow_always','reject_once'].map(kind=>({kind,name:kind,optionId:kind}))}})
    }
    text('reply')
    send({id:pending,result:{stopReason:'end_turn'}})
  })
}

for (const managed of [true,false])
test('Go bot, permission, resume, cancel, model refusal and worker, managed=' + managed, {timeout:20000}, async t => {
  const home = fs.mkdtempSync(join(tmpdir(),'manta-go-'))
  t.after(()=>fs.rmSync(home,{recursive:true,force:true}))
  process.env.MANTA_HOME = process.env.HOME = home
  process.env.MANTA_WORKER_ID = 'stale-worker'
  process.env.PATH = home + ':' + process.env.PATH
  process.env.OPENCODE_AUTH_CONTENT = process.env.OPENCODE_SERVER = 'forbidden'
  process.env.XDG_DATA_HOME = home + '/data'
  delete process.env.OPENCODE_DB
  fs.writeFileSync(join(home,'opencode'), '#!' + process.execPath + '\n(' + fakeCli + ')()', {mode:0o755})
  const electron = join(home,'electron.cjs')
  fs.writeFileSync(electron,'module.exports = {}')
  const load = require('jiti').createJiti(__filename,{fsCache:false,alias:{electron}})
  const bots = load('../../src/main/bots.ts')
  const {SessionManager} = load('../../src/main/sessions.ts')
  const {WorkerManager} = load('../../src/main/workers.ts')
  const {resolveAccountModels} = load('../../src/main/model-resolution.ts')
  const {goLoginCommand,goStatus,goEnv} = load('../../src/main/opencode-go.ts')
  const {GO_SYSTEM, GO_CREATE} = load('../../src/shared/opencode-account.ts')
  const {setLanguage} = load('../../src/main/settings.ts')
  const {requireGoV2,goMissingMessage} = load('../../src/main/opencode-go.ts')
  setLanguage('en')
  assert.throws(()=>requireGoV2(null), /OpenCode Go failed/)
  assert.match(goMissingMessage(), /is required/)
  setLanguage('ja')
  assert.throws(()=>requireGoV2(null), /処理に失敗/)
  const agent = 'opencode-go'
  const bot = bots.createBot({agent,name:'Sample',account:managed?GO_CREATE:undefined,permissionMode:'full-access',model:'opencode-go/kimi-k3'})
  assert.equal(bot.permissionMode,'ask')
  assert.throws(()=>bots.updateBotModel(bot.name,'opencode/other'))
  const dir = bots.agentEnv(bot).HOME
  const trace = () => fs.readFileSync(join(dir,'trace'),'utf8')
  assert.equal(bots.getBot(bot.name).agent,agent)
  const reader = {name:'reader',agent,account:bot.account,permissionMode:'ask'}
  const tools = {...reader,name:'tools',goAutoTools:true}
  load('../../src/main/accounts.ts').createAccount({provider:'codex',name:'other'})
  bots.updateBotWorkers(bot.name,[reader,{...reader,name:'opt-in',goWorktreeRead:true},tools,
    {...tools,name:'conflict',goWorktreeRead:true},
    {...tools,name:'invalid',goAutoTools:'true'},
    {...tools,name:'legacy',permissionMode:'full-access'},
    {...tools,name:'other',agent:'codex',account:'other',permissionMode:'auto'}])
  const definitions = bots.getBot(bot.name).workers
  assert.equal(definitions[0].goWorktreeRead,undefined)
  assert.equal(definitions[1].goWorktreeRead,true)
  assert.equal(definitions[1].permissionMode,'ask')
  assert.deepEqual(definitions.filter(w=>w.goAutoTools).map(w=>w.name),['tools'])
  assert.equal(definitions[2].permissionMode,'ask')
  assert.equal(definitions[3].goWorktreeRead,true)
  assert.equal(definitions.at(-1).permissionMode,'auto')
  bots.setBotDefaultWorker(bot.id,'opt-in')
  assert.equal(bots.getBot(bot.name).defaultWorker,'opt-in')
  const second = bots.createBot({agent,name:'Second',account:managed?GO_SYSTEM:GO_CREATE})
  assert.notEqual(dir,bots.agentEnv(second).HOME)
  assert.equal(dir === home,!managed)
  assert.equal(bot.account === GO_SYSTEM,!managed)
  const store = managed ? dir : null
  const login = goLoginCommand(store,"/tmp/Go's/opencode")
  assert.match(login,/auth login --standalone$/)
  assert(!login.includes('forbidden'))
  assert.equal(goEnv(store,{OPENCODE_DB:'forbidden'}).OPENCODE_DB,undefined)
  process.env.OPENCODE_DB = home + '/custom.db'
  assert.equal(goEnv(store).OPENCODE_DB,managed ? undefined : process.env.OPENCODE_DB)
  delete process.env.OPENCODE_DB
  for (const [mode,expected] of [
    ['key',{loggedIn:true,goCredential:'key'}],['other',{loggedIn:false}],
    ['zen',{loggedIn:false,goCredential:'console'}],['console',{loggedIn:true,goCredential:'console'}]
  ]) {
    fs.writeFileSync(join(dir,'mode'),mode)
    assert.deepEqual(await goStatus(store),expected)
  }
  const {LoginManager,checkGoLogin} = load('../../src/main/login.ts')
  const other = bots.agentEnv(second).HOME
  fs.writeFileSync(join(other,'mode'),'other')
  assert.equal((await checkGoLogin(second.account)).status.loggedIn,false)
  assert.equal((await checkGoLogin(second.account)).message,goLoginCommand(managed?null:other,join(home,'opencode')))
  assert.deepEqual(await checkGoLogin(bot.account),{status:{loggedIn:true,goCredential:'console'},message:''})
  assert.equal((await checkGoLogin(GO_SYSTEM)).status.loggedIn,!managed)
  assert.equal(fs.existsSync(join(home,'accounts',agent,GO_SYSTEM)),false)
  const checked = Promise.withResolvers()
  new LoginManager((target,event)=>checked.resolve({target,event})).startForBot(bot)
  const {target,event} = await checked.promise
  assert.deepEqual(target,{provider:agent,name:bot.account})
  assert.equal(event.status.goCredential,'console')
  assert.equal(event.message,'')
  assert(!event.message.includes('forbidden'))
  assert.deepEqual((await resolveAccountModels(agent,bot.account)).models.map(m=>m.id),['opencode-go/kimi-k3','opencode-go/glm-5.3'])
  const manager = new SessionManager(()=>{})
  const events = []
  const open = () => manager.createSession(bots.getBot(bot.name),e=>events.push(e))
  let session = open()
  t.after(()=>session.dispose())
  async function next(type) {
    for(let i=0;i<300;i++){
      const e = events.find(e=>e.type===type)
      if(e) return e
      await sleep(15)
    }
    assert.fail(JSON.stringify(events))
  }
  session.send('ask')
  const approval = await next('approval_request')
  assert.equal(approval.alwaysAllowLabel,undefined)
  session.respondApproval(approval.requestId,'deny')
  await next('turn_end')
  assert.match(trace(),/reject_once/)
  assert.equal((await next('text')).text,'reply')
  session.dispose()
  session = open()
  events.length=0
  session.setModelChoice('opencode-go/glm-5.3')
  session.send('hold')
  for(let i=0;i<300 && !trace().includes('glm-5.3\nsession/prompt');i++) await sleep(15)
  session.stop()
  await next('turn_end')
  assert.match(trace(),/session\/load[\s\S]*session\/cancel/)
  assert(!events.some(e=>e.type==='text'))
  for(const model of ['opencode-go/bad','other/model']) {
    events.length=0
    session.setModelChoice(model)
    session.send('blocked')
    await next('turn_end')
    assert(events.some(e=>e.type==='error'))
  }
  assert.equal(trace().match(/session\/prompt/g).length,2)
  const project=join(home,'projects','sample')
  fs.mkdirSync(project,{recursive:true})
  fs.writeFileSync(join(project,'project.json'),JSON.stringify({name:'sample',path:project,kind:'folder'}))
  const bound=bots.updateBotBoundProject(bot.name,'sample')
  let settled=Promise.withResolvers()
  const approvalReady = Promise.withResolvers()
  const workers=new WorkerManager((_,task)=>{if(task.status!=='running')settled.resolve(task)},{onPrompt:approvalReady.resolve})
  // An explicitly selected Go default must still launch with Ask in a plain folder.
  const {worker}=workers.startWorker(bound,{workerName:'',task:'ask',origin:'ui'})
  assert.equal(worker.workerName,'opt-in')
  assert.equal(worker.inheritsBot,false)
  bots.setBotDefaultWorker(bot.id,null)
  assert.equal(bots.getBot(bot.name).defaultWorker,null)
  const workerApproval = await approvalReady.promise
  assert.equal(workerApproval.ownerOnly,true)
  assert.equal(workers.respondApproval(workerApproval.requestId,'allow_always'),false)
  assert(workers.respondApproval(workerApproval.requestId,'deny'))
  const first=await settled.promise
  assert.equal(first.status,'done',first.errorMessage)
  settled=Promise.withResolvers()
  await workers.sendToWorker(bots.getBot(bot.name),worker.id,'again')
  assert.equal((await settled.promise).status,'done')
  assert.equal(trace().match(/session\/load/g).length,2)
  assert.doesNotMatch(trace(),/policy .*read,edit,shell/)
  settled=Promise.withResolvers()
  const pending=Promise.withResolvers()
  const auto=new WorkerManager((_,task)=>{if(task.status!=='running')settled.resolve(task)},{onPrompt:pending.resolve})
  bots.setBotDefaultWorker(bot.id,'tools')
  const {worker: runner}=auto.startWorker(bots.getBot(bot.name),{workerName:'',task:'ask',origin:'ui'})
  assert.equal(runner.workerName,'tools')
  assert.equal(runner.inheritsBot,false)
  bots.setBotDefaultWorker(bot.id,null)
  // Even in automatic mode, any remaining ACP request must reach the owner.
  const extra=await pending.promise
  assert.equal(extra.ownerOnly,true)
  assert.equal(auto.respondApproval(extra.requestId,'allow_always'),false)
  assert(auto.respondApproval(extra.requestId,'deny'))
  assert.equal((await settled.promise).status,'done')
  settled=Promise.withResolvers()
  await auto.sendToWorker(bots.getBot(bot.name),runner.id,'resume')
  assert.equal((await settled.promise).status,'done')
  assert.deepEqual(trace().match(/policy .*read,edit,shell/g),['policy new read,edit,shell','policy load read,edit,shell'])
  bots.updateBotWorkers(bot.name,definitions.map(w=>w.name==='tools'?{...reader,name:'tools'}:w))
  settled=Promise.withResolvers()
  await auto.sendToWorker(bots.getBot(bot.name),runner.id,'back to default')
  assert.equal((await settled.promise).status,'done')
  assert.equal(trace().match(/policy .*/g).at(-1),'policy load ask')
  for (const [scenario,status] of [
    ['start','failed'],['empty','failed'],['limit','failed'],['tool','failed'],
    ['tool-result','done'],['short','done'],['literal 「まずコードを確認します。」','done']
  ]) {
    settled=Promise.withResolvers()
    await auto.sendToWorker(bots.getBot(bot.name),runner.id,'probe-'+scenario)
    const task=await settled.promise
    assert.equal(task.status,status,scenario)
    if (scenario==='start') assert.match(task.errorMessage,/作業結果/)
    if (scenario==='short') assert.equal(task.result,'42')
    if (scenario==='tool-result') assert.match(task.result,/問題なし。$/)
  }
  const instructions = fs.readFileSync(managed ? join(dir, 'bots', bot.id, 'AGENTS.md') : join(bots.botDir(bot.name),'.manta-opencode','AGENTS.md'), 'utf8')
  assert.match(instructions, /manta orchestration worker-start/)
  assert.doesNotMatch(instructions, /\.\/manta /)
  session.dispose()
  settled = Promise.withResolvers()
  const derived = workers.startWorker(bots.getBot(bot.name),{workerName:'',task:'inherit',origin:'ui'}).worker
  assert.equal(derived.inheritsBot,true)
  assert.equal((await settled.promise).status,'done')
  const switched = bots.updateBotAccount(bot.name,second.account)
  events.length=0
  settled = Promise.withResolvers()
  await workers.sendToWorker(switched,worker.id,'keep explicit account')
  assert.equal((await settled.promise).status,'done')
  settled = Promise.withResolvers()
  await workers.sendToWorker(switched,derived.id,'different account')
  assert.equal((await settled.promise).status,'failed')
  session = manager.createSession(switched,e=>events.push(e))
  session.send('switched')
  await next('turn_end')
  assert.equal(session.spawnResumed,false)
  assert.doesNotMatch(fs.readFileSync(join(bots.agentEnv(switched).HOME,'trace'),'utf8'),/session\/load/)
  const launcher = join(bots.botCliEnv(bot).PATH.split(':')[0], 'manta')
  for (const role of ['bot', 'worker']) assert.ok(trace().includes(role + ' cli ' + bot.id + ' ' + launcher), trace())
})

test('Go worktree read rules only name clean, tracked, non-sensitive regular sources', async t => {
  const root = fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'go-read-')))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const load = require('jiti').createJiti(__filename,{fsCache:false})
  const {goReadFiles,goWorktreeReads} = load('../../src/main/worker-git.ts')
  const {goEnv} = load('../../src/main/opencode-go.ts')
  const dir = join(root,'tree')
  fs.mkdirSync(join(dir,'src'),{recursive:true})
  const names = ['src/main.ts','README.md','.env','.env.ts','secret.py','credentials.md',
    'token.js','config.json','*.ts','q?.ts','dirty.ts','ignored.ts','new.ts','binary.ts','keys.ts','local.go']
  for (const name of names) fs.writeFileSync(join(dir,name),'ordinary')
  fs.writeFileSync(join(dir,'binary.ts'),Buffer.from([0]))
  const id = require('node:crypto').randomUUID()
  const credentialFixture = JSON.stringify({ token: id })
  fs.writeFileSync(join(dir,'keys.ts'),'export default ' + credentialFixture)
  fs.writeFileSync(join(dir,'local.go'),'project-secret-value')
  fs.writeFileSync(join(root,'outside.ts'),'outside')
  fs.symlinkSync(root,join(dir,'linked'))
  fs.symlinkSync('../outside.ts',join(dir,'alias.ts'))
  fs.linkSync(join(root,'outside.ts'),join(dir,'hard.ts'))
  const tracked = [...names.filter(n=>n!=='new.ts'),'alias.ts','linked/outside.ts','hard.ts',
    '../outside.ts',join(root,'outside.ts'),'missing.ts'].map(n=>'H '+n).join('\0')
  const files = await goReadFiles(dir,tracked,new Set(['dirty.ts','ignored.ts']),['project-secret-value'])
  assert.deepEqual(files,['src/main.ts','README.md'])
  assert.deepEqual(await goWorktreeReads({workdir:dir,home:root,botId:'demo'}),[])
  const rules = paths => JSON.parse(goEnv(root,{PATH:'/bin'},undefined,paths).OPENCODE_CONFIG_CONTENT).permissions
  const ask = {action:'*',resource:'*',effect:'ask'}
  assert.deepEqual(rules(),[ask])
  assert.deepEqual(rules(files),[ask,...files.map(resource=>({action:'read',resource,effect:'allow'}))])
})

test('Go automatic tools keep provider, external paths, hidden files and other actions guarded', () => {
  const {goEnv} = require('jiti').createJiti(__filename,{fsCache:false})('../../src/main/opencode-go.ts')
  const base = {PATH:'/bin', OPENCODE_CONFIG_CONTENT:'{}', OPENCODE_PERMISSION:'allow'}
  const env = goEnv('/fixture',base,undefined,'auto-tools')
  const config = JSON.parse(env.OPENCODE_CONFIG_CONTENT)
  assert.equal(env.OPENCODE_PERMISSION,undefined)
  assert.deepEqual(config.policies,[
    {action:'provider.use',resource:'*',effect:'deny'},
    {action:'provider.use',resource:'opencode-go',effect:'allow'}
  ])
  assert.deepEqual(config.permissions[0],{action:'*',resource:'*',effect:'ask'})
  assert.deepEqual(config.permissions.filter(r=>r.effect!=='ask'),
    [...['read','edit','shell'].map(action=>({action,resource:'*',effect:'allow'})),
      {action:'read',resource:'.',effect:'allow'}])
  assert.deepEqual(config.permissions.at(-1),{action:'read',resource:'.',effect:'allow'})
  for (const action of ['read','edit']) {
    const rest = config.permissions.slice(1+config.permissions.findIndex(r=>r.action===action && r.effect==='allow'))
    for (const resource of ['/*','.*','*/.*','*.env','*.key','*secret*']) {
      assert.ok(rest.some(r=>r.action===action && r.resource===resource && r.effect==='ask'))
    }
  }
})

test('Go preambles are distinct from concise reports and requested literal replies', () => {
  const {goWorkerPreamble} = require('jiti').createJiti(__filename,{fsCache:false})('../../src/main/opencode-go.ts')
  for (const reply of ['まずコードを確認します。','承知しました。これから調査します。','作業に着手します。',"I’ll inspect src/index.ts first."]) {
    assert.equal(goWorkerPreamble(reply,'inspect'),true,reply)
    assert.equal(goWorkerPreamble(reply,'次の通り返信してください「'+reply+'」'),false)
  }
  for (const reply of ['OK','42','異常なし。','確認しました。','この関数は入力を検証します。','まず確認します。問題はありません。','I checked it.']) {
    assert.equal(goWorkerPreamble(reply,'inspect'),false,reply)
  }
})
