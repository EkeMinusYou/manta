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
  const workspace = config.permissions[0].effect==='deny'
  if (workspace && (env.MANTA_WORKER_ID || config.permissions.slice(1).some(r=>!r.action.startsWith('workspace_')))) process.exit(2)
  if (env.OPENCODE_AUTH_CONTENT || env.OPENCODE_SERVER || env.OPENCODE_DB ||
      env.XDG_DATA_HOME !== env.HOME + '/data' || (!workspace && config.permissions[0].effect !== 'ask') ||
      process.argv.includes('--dangerously-skip-permissions')) process.exit(1)
  const allowed = config.permissions.filter(r=>r.effect==='allow' && r.resource==='*').map(r=>r.action).join(',')
  if (allowed && !workspace) process.exit(1)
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
  let doneMarker = ''
  const doneReport = () => {
    if (doneMarker) text('\n' + doneMarker + JSON.stringify({outcome:'succeeded',summary:'fixture done'}))
  }
  require('node:readline').createInterface({input:process.stdin}).on('line', line => {
    const {id, method, params, result} = JSON.parse(line)
    log(method || result.outcome.optionId || result.outcome.outcome)
    if (method === 'session/new' || method === 'session/load') log('policy '+method.slice(8)+' '+(workspace?'workspace':allowed||'ask'))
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
      doneMarker = (params.prompt[0].text.match(/MANTA_DONE_[0-9a-f-]+ /) || [''])[0]
      const scenario = params.prompt[0].text.split('\n').at(-1)
      if (scenario === 'workspace-reads') {
        if (!workspace) process.exit(3)
        const [exe,...args] = config.mcp.workspace.command
        const calls = [['read',{path:'doc.md'}],['list',{}],['glob',{pattern:'*.md'}],['grep',{pattern:'check-data'}]]
        const input = calls.map(([name,a],id) => {
          if (!config.permissions.some(p=>p.action==='workspace_'+name && p.effect==='allow')) process.exit(4)
          return JSON.stringify({jsonrpc:'2.0',id,method:'tools/call',params:{name,arguments:a}})
        }).join('\n')+'\n'
        const reply = require('node:child_process').execFileSync(exe,args,{input,encoding:'utf8',env:{},timeout:5000})
        const rows = reply.trim().split('\n').map(row=>JSON.parse(row).result)
        if (rows.length!==4 || rows.some((r,i)=>r.isError ||
            !r.content[0].text.includes(i===0||i===3?'check-data':'doc.md'))) process.exit(5)
        text('four reads verified')
        doneReport()
        return send({id,result:{stopReason:'end_turn'}})
      }
      if (scenario.startsWith('probe-')) {
        const finish = stopReason => send({id,result:{stopReason}})
        if (scenario === 'probe-short') { text('42'); doneReport() }
        else if (scenario === 'probe-limit') { text('partial'); return finish('max_tokens') }
        else if (scenario === 'probe-fence') text('Orca旧差分の引継ぎと実コンポーネント検証を開始します — 現行pnpmツリーの該当ファイルと既存QA基盤を確認中。```')
        else if (scenario === 'probe-multi') {
          text('続行します…作業を開始します。')
          text('現在のワークツリーを確認し、旧差分・期待色・既存QA基盤を照合して実装します。')
        }
        else if (scenario !== 'probe-empty') {
          text('まずコードを')
          text('確認します。')
          if (scenario.startsWith('probe-tool')) {
            for (const [sessionUpdate,status] of [['tool_call','pending'],['tool_call_update','completed']]) {
              send({method:'session/update',params:{sessionId:'sid',update:{sessionUpdate,status,toolCallId:'read1'}}})
            }
            if (scenario === 'probe-tool-result') { text('問題なし。'); doneReport() }
          } else if (scenario.startsWith('probe-literal')) doneReport()
        }
        return finish('end_turn')
      }
      if (params.prompt[0].text === 'hold') return
      const wsAsk = params.prompt[0].text.match(/workspace-ask(?:-(unknown|similar|ambiguous|question|othersession))?$/)
      if (wsAsk) {
        if (!workspace) process.exit(3)
        const variant = wsAsk[1] || ''
        const name = variant === 'unknown' ? 'workspace_unknown'
          : variant === 'similar' ? 'workspace_read2'
          : variant === 'question' ? 'question' : 'workspace_read'
        const options = variant === 'ambiguous'
          ? [{kind:'allow_once',name:'a',optionId:'a'},{kind:'allow_once',name:'b',optionId:'b'},{kind:'reject_once',name:'r',optionId:'r'}]
          : ['allow_once','reject_once'].map(kind=>({kind,name:kind,optionId:kind}))
        return send({id:77,method:'session/request_permission',
          params:{sessionId:variant==='othersession'?'other-session':'sid',
            toolCall:{toolCallId:'call-ws',name,title:'Read',kind:variant==='question'?'question':'read',
            rawInput:{path:'doc.md'}},
            options}})
      }
      if (params.prompt[0].text.endsWith('askread') || params.prompt[0].text.endsWith('askoutside')) {
        const outside = params.prompt[0].text.endsWith('askoutside')
        return send({id:77,method:'session/request_permission',
          params:{sessionId:'sid',toolCall:{toolCallId:'call',name:'read',title:'Read',kind:'read',
            rawInput:{path:outside ? '/etc/passwd' : '.'}},
            options:['allow_once','reject_once'].map(kind=>({kind,name:kind,optionId:kind}))}})
      }
      if (params.prompt[0].text.endsWith('ask')) return send({id:77,method:'session/request_permission',
        params:{sessionId:'sid',toolCall:{toolCallId:'call',name:'shell',title:'Test',kind:'execute'},
          options:['allow_once','allow_always','reject_once'].map(kind=>({kind,name:kind,optionId:kind}))}})
    }
    text('reply')
    doneReport()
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
    {...reader,name:'explicit',permissionMode:'full-access',goFullAccess:true},
    {...reader,name:'old',permissionMode:'full-access'},
    {...reader,name:'malformed',permissionMode:'full-access',goFullAccess:'true'},
    {...tools,name:'ambiguous',permissionMode:'full-access',goFullAccess:true},
    {...tools,name:'other',agent:'codex',account:'other',permissionMode:'auto'}])
  const definitions = bots.getBot(bot.name).workers
  assert.equal(definitions[0].goWorktreeRead,undefined)
  assert.equal(definitions[1].goWorktreeRead,undefined)
  assert.equal(definitions[1].permissionMode,'ask')
  assert.deepEqual(definitions.filter(w=>w.goAutoTools || w.goWorkspaceAccess),[])
  assert.equal(definitions[2].permissionMode,'ask')
  assert.equal(definitions[3].goWorktreeRead,undefined)
  assert.equal(definitions.at(-1).permissionMode,'auto')
  assert.deepEqual(definitions.filter(w=>w.permissionMode==='full-access').map(w=>w.name),['explicit'])
  assert.deepEqual(definitions.filter(w=>w.goFullAccess).map(w=>w.name),['explicit'])
  const isolated = bots.createBot({agent,name:'Isolated',account:bot.account,permissionMode:'workspace',goWorkspaceAccess:true})
  assert.equal(bots.getBot(isolated.name).goWorkspaceAccess,true)
  assert.equal(bots.getBot(isolated.name).permissionMode,'workspace')
  assert.equal(bots.updateBotPermissionMode(isolated.name,'ask').goWorkspaceAccess,undefined)
  const fresh=bots.createBot({agent,name:'Explicit',account:bot.account,permissionMode:'full-access',goFullAccess:true})
  assert.equal(bots.getBot(fresh.name).permissionMode,'full-access')
  assert.equal(bots.updateBotPermissionMode(fresh.name,'own').permissionMode,'ask')
  assert.equal(bots.getBot(fresh.name).goFullAccess,undefined)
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
  // Issue #70 revised: builtin reads in Ask are NOT auto-allowed
  // (no runtime scope guarantee); in-tree and out-of-scope reads
  // alike park with the owner exactly once.
  events.length=0
  session.send('askread')
  const readApproval = await next('approval_request')
  assert.equal(events.filter(e=>e.type==='approval_request').length,1)
  session.respondApproval(readApproval.requestId,'deny')
  await next('turn_end')
  assert.match(trace(),/reject_once/)
  events.length=0
  session.send('askoutside')
  const outsideApproval = await next('approval_request')
  assert.equal(events.filter(e=>e.type==='approval_request').length,1)
  session.respondApproval(outsideApproval.requestId,'deny')
  await next('turn_end')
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
  const promptCount = () => trace().split('\n').filter(line => line === 'session/prompt').length
  assert.equal(promptCount(),4)
  for(const model of ['opencode-go/bad','other/model']) {
    events.length=0
    session.setModelChoice(model)
    session.send('blocked')
    await next('turn_end')
    assert(events.some(e=>e.type==='error'))
  }
  assert.equal(promptCount(),4)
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
  // Issue #70 revised: worker Ask reads park with the owner too; the
  // session-level approval assertions above cover the shared flow,
  // and this worker's shell prompt already proved the channel.
  assert.doesNotMatch(trace(),/policy .*read,edit,shell/)
  settled=Promise.withResolvers()
  const pending=Promise.withResolvers()
  const auto=new WorkerManager((_,task)=>{if(task.status!=='running')settled.resolve(task)},{onPrompt:pending.resolve})
  bots.setBotDefaultWorker(bot.id,'tools')
  const {worker: runner}=auto.startWorker(bots.getBot(bot.name),{workerName:'',task:'ask',origin:'ui'})
  assert.equal(runner.workerName,'tools')
  assert.equal(runner.inheritsBot,false)
  bots.setBotDefaultWorker(bot.id,null)
  // A stale settings submission cannot revive automatic shell grants.
  const extra=await pending.promise
  assert.equal(extra.ownerOnly,true)
  assert.equal(auto.respondApproval(extra.requestId,'allow_always'),false)
  assert(auto.respondApproval(extra.requestId,'deny'))
  assert.equal((await settled.promise).status,'done')
  settled=Promise.withResolvers()
  await auto.sendToWorker(bots.getBot(bot.name),runner.id,'resume')
  assert.equal((await settled.promise).status,'done')
  assert.deepEqual(trace().match(/policy .*/g).slice(-2),['policy new ask','policy load ask'])
  // Changing the model and revoking Full access must both reach the same resumed worker.
  const selected = {...reader,name:'tools',model:'opencode-go/glm-5.3',permissionMode:'full-access',goFullAccess:true}
  bots.updateBotWorkers(bot.name,definitions.map(w=>w.name==='tools'?selected:w))
  settled=Promise.withResolvers()
  await auto.sendToWorker(bots.getBot(bot.name),runner.id,'ask')
  assert.equal((await settled.promise).status,'done')
  assert.ok(trace().endsWith('opencode-go/glm-5.3\nsession/prompt\nallow_once\n'))
  bots.updateBotWorkers(bot.name,definitions.map(w=>w.name==='tools'?{...selected,model:null}:w))
  settled=Promise.withResolvers()
  await auto.sendToWorker(bots.getBot(bot.name),runner.id,'ask')
  assert.equal((await settled.promise).status,'done')
  assert.ok(trace().endsWith('opencode-go/kimi-k3\nsession/prompt\nallow_once\n'))
  bots.updateBotWorkers(bot.name,definitions.map(w=>w.name==='tools'?{...reader,name:'tools'}:w))
  settled=Promise.withResolvers()
  await auto.sendToWorker(bots.getBot(bot.name),runner.id,'back to default')
  assert.equal((await settled.promise).status,'done')
  assert.equal(trace().match(/policy .*/g).at(-1),'policy load ask')
  for (const [scenario,status] of [
    ['start','failed'],['empty','failed'],['limit','failed'],['tool','failed'],
    ['fence','failed'],['multi','failed'],
    ['tool-result','done'],['short','done'],['literal 「まずコードを確認します。」','done']
  ]) {
    settled=Promise.withResolvers()
    await auto.sendToWorker(bots.getBot(bot.name),runner.id,'probe-'+scenario)
    const task=await settled.promise
    assert.equal(task.status,status,scenario)
    if (['start','fence','multi'].includes(scenario)) {
      assert.match(task.errorMessage,/The worker ended after only announcing that it was starting, without an explicit completion report, so the task is recorded as incomplete instead of done\. Its report text is preserved for Home to judge\./)
      assert.match(task.resultText,/確認/) // the start-only text is preserved for Home
      assert.doesNotMatch(task.resultText,/MANTA_/)
    }
    if (scenario==='short') assert.equal(task.result,'42')
    if (scenario==='tool-result') assert.match(task.result,/問題なし。$/)
  }
  // Exercise a resumed worker through its actual MCP process. In both
  // environments the workspace must never restart in another permission mode.
  bots.updateBotWorkers(bot.name,definitions.map(w=>w.name==='tools'
    ? {...reader,name:'tools',permissionMode:'workspace',goWorkspaceAccess:true} : w))
  const prompts=[]
  const isolatedWorker=new WorkerManager((_,task)=>{if(task.status!=='running')settled.resolve(task)},
    {onPrompt:request=>prompts.push(request)})
  fs.writeFileSync(join(project,'doc.md'),'check-data')
  const alias=join(project,'hardlink')
  fs.linkSync(join(project,'doc.md'),alias)
  const before=trace()
  settled=Promise.withResolvers()
  await isolatedWorker.sendToWorker(bots.getBot(bot.name),runner.id,'workspace-reads')
  const failed=await settled.promise
  if(process.env.MANTA_TEST_SEATBELT==='1'){
    assert.match(trace().match(/policy .*/g).at(-1),/load workspace/,failed.errorMessage)
    assert.equal(failed.status,'failed') // The CLI fixture rejects an unreadable doc.md.
  }else{
    assert.equal(failed.status,'failed')
    assert.match(failed.errorMessage,/Workspace access.*Seatbelt/)
    assert.equal(trace(),before)
  }
  assert.deepEqual(prompts,[])
  fs.unlinkSync(alias)
  if(process.env.MANTA_TEST_SEATBELT==='1'){
    settled=Promise.withResolvers()
    await isolatedWorker.sendToWorker(bots.getBot(bot.name),runner.id,'workspace-reads')
    const checked=await settled.promise
    assert.equal(checked.status,'done',checked.errorMessage)
    assert.equal(checked.result,'four reads verified')
    assert.deepEqual(prompts,[])
    assert.equal(trace().match(/policy .*/g).at(-1),'policy load workspace')
    // Issue #96: the worker's dedicated workspace_* path answers
    // allow-once at the host too, with no owner prompt parked.
    const wsWorkerBefore=trace().length
    settled=Promise.withResolvers()
    await isolatedWorker.sendToWorker(bots.getBot(bot.name),runner.id,'workspace-ask')
    const wsChecked=await settled.promise
    assert.equal(wsChecked.status,'done',wsChecked.errorMessage)
    assert.deepEqual(prompts,[])
    assert.match(trace().slice(wsWorkerBefore),/allow_once/)
    // Review follow-up: only the registered workspace_<name> list
    // may be answered. Unregistered/similar names, ambiguous
    // options, a question tool and another session's request all
    // stay cancelled on the worker path too.
    for (const scenario of ['workspace-ask-unknown','workspace-ask-similar',
      'workspace-ask-ambiguous','workspace-ask-question','workspace-ask-othersession']) {
      const before=trace().length
      settled=Promise.withResolvers()
      await isolatedWorker.sendToWorker(bots.getBot(bot.name),runner.id,scenario)
      const result=await settled.promise
      assert.equal(result.status,'done',scenario+' '+(result.errorMessage||''))
      assert.deepEqual(prompts,[],scenario)
      assert.match(trace().slice(before),/cancelled/,scenario)
      assert.doesNotMatch(trace().slice(before),/allow_once/,scenario)
    }
  }
  bots.updateBotWorkers(bot.name,definitions)
  const instructions = fs.readFileSync(managed ? join(dir, 'bots', bot.id, 'AGENTS.md') : join(bots.botDir(bot.name),'.manta-opencode','AGENTS.md'), 'utf8')
  assert.match(instructions, /manta orchestration worker-start/)
  assert.doesNotMatch(instructions, /\.\/manta /)
  session.dispose()
  settled = Promise.withResolvers()
  const derived = workers.startWorker(bots.getBot(bot.name),{workerName:'',task:'inherit',origin:'ui'}).worker
  assert.equal(derived.inheritsBot,true)
  assert.equal((await settled.promise).status,'done')
  const full=bots.updateBotPermissionMode(bot.name,'full-access')
  assert.equal(bots.getBot(bot.name).goFullAccess,true)
  assert.equal(workers.defaultWorkerDef(full).permissionMode,'ask')
  assert.equal(workers.resolveWorkerDef(full,'explicit').permissionMode,'full-access')
  manager.setPermissionChoice(full,'ask')
  manager.noteBotPermissionChanged(full)
  assert.equal(manager.permissionChoiceFor(full),'ask')
  manager.clearPermissionChoice(full)
  assert.equal(manager.permissionChoiceFor(full),'full-access')
  // Issue #96: a mode string without its explicit flag resolves to
  // Ask through the record rule, however the in-memory record was
  // produced — launch/resume re-application must not re-grant it.
  assert.equal(manager.permissionChoiceFor({...full,goFullAccess:undefined}),'ask')
  assert.equal(manager.permissionChoiceFor({...full,permissionMode:'workspace',goWorkspaceAccess:true,goFullAccess:true}),'ask')
  session=open()
  events.length=0
  session.send('ask')
  session.applyPermissionChoice('ask')
  await next('turn_end')
  assert.equal(session.spawnResumed,true)
  assert.ok(!events.some(e=>e.type==='approval_request'))
  assert.match(trace(),/allow_once/)
  events.length=0
  session.send('ask')
  session.applyPermissionChoice('full-access')
  const held=await next('approval_request')
  session.respondApproval(held.requestId,'deny')
  await next('turn_end')
  session.dispose()
  session=manager.createSession(full,e=>events.push(e),{threadId:'other'})
  events.length=0
  session.send('ask')
  const side=await next('approval_request')
  session.respondApproval(side.requestId,'deny')
  await next('turn_end')
  session.dispose()
  // Issue #96: scoped creation sites apply the bot record's mode to
  // the new session; a scoped Go session must stay at Ask anyway.
  session=manager.createSession(full,e=>events.push(e),{threadId:'scoped-apply'})
  session.applyPermissionChoice(full.permissionMode)
  assert.equal(session.choice,'ask')
  session.dispose()
  const restricted=bots.updateBotPermissionMode(bot.name,'workspace')
  assert.equal(workers.defaultWorkerDef(restricted).permissionMode,'ask')
  manager.setPermissionChoice(restricted,'workspace')
  assert.equal(manager.goHomeOverride(restricted),'workspace')
  manager.clearPermissionChoice(restricted)
  assert.equal(manager.goHomeOverride(restricted),undefined)
  session=open()
  events.length=0
  session.send('ask')
  if (events.some(e=>e.type==='error')) {
    await next('turn_end')
    assert.match(events.find(e=>e.type==='error').message,/Workspace access.*[（(].+[）)]/)
    assert.equal(events.filter(e=>e.type==='approval_request').length,0)
  } else {
    await next('turn_end')
    assert.match(trace(),/policy load workspace[\s\S]*cancelled/)
    assert.ok(!events.some(e=>e.type==='approval_request'))
  }
  // Issue #96: in Workspace access a permission request for a
  // dedicated workspace_* tool is answered allow-once by the host
  // (the isolated launcher still re-checks scope at execution), so
  // read/grep/edit/shell through the dedicated path never park an
  // approval card; builtin requests stay cancelled (above).
  events.length=0
  const wsBefore=trace().length
  session.send('workspace-ask')
  await next('turn_end')
  if (events.some(e=>e.type==='error')) {
    assert.match(events.find(e=>e.type==='error').message,/Workspace access/)
    assert.equal(events.filter(e=>e.type==='approval_request').length,0)
  } else {
    assert.ok(!events.some(e=>e.type==='approval_request'))
    assert.match(trace().slice(wsBefore),/allow_once/)
  }
  // Review follow-up: unregistered workspace_* names, similar
  // names, ambiguous options, a question tool and another
  // session's request are never auto-answered on the home path
  // either — each stays cancelled with no approval card.
  for (const scenario of ['workspace-ask-unknown','workspace-ask-similar',
    'workspace-ask-ambiguous','workspace-ask-question','workspace-ask-othersession']) {
    events.length=0
    const before=trace().length
    session.send(scenario)
    await next('turn_end')
    if (events.some(e=>e.type==='error')) {
      assert.match(events.find(e=>e.type==='error').message,/Workspace access/,scenario)
      assert.equal(events.filter(e=>e.type==='approval_request').length,0,scenario)
    } else {
      assert.ok(!events.some(e=>e.type==='approval_request'),scenario)
      assert.match(trace().slice(before),/cancelled/,scenario)
      assert.doesNotMatch(trace().slice(before),/allow_once/,scenario)
    }
  }
  session.applyPermissionChoice('ask')
  events.length=0
  session.send('ask')
  const revoked=await next('approval_request')
  session.respondApproval(revoked.requestId,'deny')
  await next('turn_end')
  assert.equal(trace().match(/policy .*/g).at(-1),'policy load ask')
  session.dispose()
  const switched = bots.updateBotAccount(bot.name,second.account)
  assert.equal(switched.permissionMode,'ask')
  assert.equal(switched.goFullAccess,undefined)
  assert.equal(switched.goWorkspaceAccess,undefined)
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

test('Go no longer accepts legacy permission lists or automatic tools', () => {
  const {goEnv} = require('jiti').createJiti(__filename,{fsCache:false})('../../src/main/opencode-go.ts')
  const base = {PATH:'/bin', OPENCODE_CONFIG_CONTENT:'{}', OPENCODE_PERMISSION:'allow'}
  const env = goEnv('/fixture',base,undefined,'auto-tools')
  const config = JSON.parse(env.OPENCODE_CONFIG_CONTENT)
  assert.equal(env.OPENCODE_PERMISSION,undefined)
  assert.deepEqual(config.policies,[
    {action:'provider.use',resource:'*',effect:'deny'},
    {action:'provider.use',resource:'opencode-go',effect:'allow'}
  ])
  assert.deepEqual(config.permissions,[{action:'*',resource:'*',effect:'ask'}])
  assert.deepEqual(JSON.parse(goEnv('/fixture',base,undefined,['a.ts']).OPENCODE_CONFIG_CONTENT).permissions,config.permissions)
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
  // #90/#130: a trailing markdown fence and a multi-sentence announcement
  // chain must not wave a start announcement through as a result, while a
  // completed-tense, explanatory, or question sentence stays a valid reply.
  for (const reply of [
    'Orca旧差分の引継ぎと実コンポーネント検証を開始します — 現行pnpmツリーの該当ファイルと既存QA基盤を確認中。```',
    '続行します…作業を開始します。現在のワークツリーを確認し、旧差分・期待色・既存QA基盤を照合して実装します。'
  ]) assert.equal(goWorkerPreamble(reply,'inspect'),true,reply)
  for (const reply of [
    '確認しました。問題はありませんでした。',
    '設定を読み込みます。この関数はエラーを返します。',
    '確認しますか？'
  ]) assert.equal(goWorkerPreamble(reply,'inspect'),false,reply)
  // A question is never a preamble, however it is phrased or where it sits.
  for (const reply of ['確認します？','実行します？','まず確認します。続行します？']) {
    assert.equal(goWorkerPreamble(reply,'inspect'),false,reply)
  }
  // A standalone progressive status is a short valid answer, not a promise;
  // a promise plus a progressive clause is still only an announcement chain.
  for (const reply of ['実行中','作業中です','確認中です','実行しています。']) {
    assert.equal(goWorkerPreamble(reply,'inspect'),false,reply)
  }
  assert.equal(goWorkerPreamble('作業を開始します — 確認中です','inspect'),true)
})

test('Go record mode requires the exact explicit flag combination', () => {
  const {goRecordMode} = require('jiti').createJiti(__filename,{fsCache:false})('../../src/main/opencode-permission.ts')
  assert.equal(goRecordMode({permissionMode:'workspace',goWorkspaceAccess:true}),'workspace')
  assert.equal(goRecordMode({permissionMode:'full-access',goFullAccess:true}),'full-access')
  for (const record of [
    {permissionMode:'workspace'},
    {permissionMode:'workspace',goWorkspaceAccess:true,goFullAccess:true},
    {permissionMode:'workspace',goWorkspaceAccess:'true'},
    {permissionMode:'workspace',goWorkspaceAccess:true,goFullAccess:false},
    {permissionMode:'full-access'},
    {permissionMode:'full-access',goFullAccess:true,goWorkspaceAccess:true},
    {permissionMode:'full-access',goFullAccess:true,goWorkspaceAccess:false},
    {permissionMode:'full-access',goFullAccess:'true'},
    {permissionMode:'full',goFullAccess:true},
    {permissionMode:'own'},
    {permissionMode:'accept-edits'},
    {permissionMode:'auto'},
    {permissionMode:'ask',goWorkspaceAccess:true},
    {permissionMode:'ask',goFullAccess:true},
    {}
  ]) assert.equal(goRecordMode(record),'ask',JSON.stringify(record))
})

test('Go only selects a unique allow-once for an ordinary tool in the active session', () => {
  const {goToolOnce}=require('jiti').createJiti(__filename,{fsCache:false})('../../src/main/opencode-permission.ts')
  const call={toolCallId:'one',name:'read'}
  const once={kind:'allow_once',optionId:'once'}
  const always={kind:'allow_always',optionId:'always'}
  const decide=(tool,options=[once,always],sessionId='one')=>goToolOnce('one',{sessionId},tool,options)
  assert.equal(decide(call),'once')
  assert.equal(decide(call,[always]),undefined)
  assert.equal(decide(call,[once,once]),undefined)
  assert.equal(decide(call,[once],'other'),undefined)
  for(const fields of [{toolCallId:'interaction_1'},{name:'question'},{kind:'question'},{name:''}]) {
    assert.equal(decide({...call,...fields}),undefined)
  }
})

test('Go workspace answer requires an exact registered workspace tool name', () => {
  const {GO_WORKSPACE_TOOLS,goWorkspaceToolOnce} =
    require('jiti').createJiti(__filename,{fsCache:false})('../../src/main/opencode-permission.ts')
  // The shared list is the one opencode-workspace.ts grants.
  assert.deepEqual([...GO_WORKSPACE_TOOLS],
    ['read','list','grep','glob','write','edit','shell','diff','headless_check','headless_usage_check','pull_request_create','headless_run'])
  const once={kind:'allow_once',optionId:'once'}
  const reject={kind:'reject_once',optionId:'reject'}
  const decide=(tool,options=[once,reject],sessionId='one')=>
    goWorkspaceToolOnce('one',{sessionId},tool,options)
  const call={toolCallId:'call-ws'}
  // Every registered dedicated tool keeps its allow-once answer.
  for (const name of GO_WORKSPACE_TOOLS) {
    assert.equal(decide({...call,name:'workspace_'+name}),'once',name)
  }
  // Unregistered, merely similar, builtin and question names never do.
  for (const name of ['workspace_unknown','workspace_read2','workspace_reads',
    'workspace_','workspace_Read','Workspace_read','workspace_question',
    'workspace_read ',' workspace_read','read','shell','question']) {
    assert.equal(decide({...call,name}),undefined,name)
  }
  assert.equal(decide({...call,name:'workspace_read',kind:'question'}),undefined)
  assert.equal(decide({...call,name:'workspace_read',toolCallId:'interaction_1'}),undefined)
  // Another session, and ambiguous or missing allow-once choices, never do.
  assert.equal(decide({...call,name:'workspace_read'},[once,reject],'other'),undefined)
  assert.equal(decide({...call,name:'workspace_read'},[once,once]),undefined)
  assert.equal(decide({...call,name:'workspace_read'},
    [once,{kind:'allow_once',optionId:'second'},reject]),undefined)
  assert.equal(decide({...call,name:'workspace_read'},[reject]),undefined)
  assert.equal(decide({...call,name:'workspace_read'},
    [{kind:'allow_always',optionId:'always'},reject]),undefined)
})
