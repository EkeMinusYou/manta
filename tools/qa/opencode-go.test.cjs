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
  if (process.argv[2] === 'auth') return console.log('OpenCode Go  OpenCode Go    stored')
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
      if (params.prompt[0].text === 'hold') return
      if (params.prompt[0].text.endsWith('ask')) return send({id:77,method:'session/request_permission',
        params:{sessionId:'sid',toolCall:{toolCallId:'call',title:'Test',kind:'execute'},
          options:['allow_once','allow_always','reject_once'].map(kind=>({kind,name:kind,optionId:kind}))}})
    }
    text('reply')
    send({id:pending,result:{stopReason:'end_turn'}})
  })
}

test('Go bot, isolated ACP, permission, resume, cancel, model refusal and worker', {timeout:20000}, async t => {
  const home = fs.mkdtempSync(join(tmpdir(),'manta-go-'))
  t.after(()=>fs.rmSync(home,{recursive:true,force:true}))
  process.env.MANTA_HOME = process.env.HOME = home
  process.env.MANTA_WORKER_ID = 'stale-worker'
  process.env.PATH = home + ':' + process.env.PATH
  process.env.OPENCODE_AUTH_CONTENT = process.env.OPENCODE_SERVER = process.env.OPENCODE_DB = 'forbidden'
  fs.writeFileSync(join(home,'opencode'), '#!' + process.execPath + '\n(' + fakeCli + ')()', {mode:0o755})
  const electron = join(home,'electron.cjs')
  fs.writeFileSync(electron,'module.exports = {}')
  const load = require('jiti').createJiti(__filename,{fsCache:false,alias:{electron}})
  const bots = load('../../src/main/bots.ts')
  const {SessionManager} = load('../../src/main/sessions.ts')
  const {WorkerManager} = load('../../src/main/workers.ts')
  const {resolveAccountModels} = load('../../src/main/model-resolution.ts')
  const {goLoginCommand,goSignedIn,goEnv} = load('../../src/main/opencode-go.ts')
  const agent = 'opencode-go'
  const bot = bots.createBot({agent,name:'Sample',permissionMode:'full-access',model:'opencode-go/kimi-k3'})
  assert.equal(bot.permissionMode,'ask')
  assert.throws(()=>bots.updateBotModel(bot.name,'opencode/other'))
  const dir = bots.agentEnv(bot).HOME
  const trace = () => fs.readFileSync(join(dir,'trace'),'utf8')
  assert.equal(bots.getBot(bot.name).agent,agent)
  assert.notEqual(dir,bots.agentEnv(bots.createBot({agent,name:'Second'})).HOME)
  assert.match(goLoginCommand(dir,'/bin/opencode'),/auth login opencode-go --standalone$/)
  assert(!goLoginCommand(dir,'/bin/opencode').includes('forbidden'))
  assert.equal(goEnv(dir,process.env).OPENCODE_DB,undefined)
  assert(await goSignedIn(dir))
  assert.deepEqual((await resolveAccountModels(agent,bot.account)).models.map(m=>m.id),['opencode-go/kimi-k3','opencode-go/glm-5.3'])
  const manager = new SessionManager(()=>{})
  const events = []
  const open = () => manager.createSession(bot,e=>events.push(e))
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
  const {worker}=workers.startWorker(bound,{workerName:'default',task:'ask',origin:'ui'})
  const workerApproval = await approvalReady.promise
  assert.equal(workerApproval.ownerOnly,true)
  assert.equal(workers.respondApproval(workerApproval.requestId,'allow_always'),false)
  assert(workers.respondApproval(workerApproval.requestId,'deny'))
  const first=await settled.promise
  assert.equal(first.status,'done',first.errorMessage)
  settled=Promise.withResolvers()
  await workers.sendToWorker(bound,worker.id,'again')
  assert.equal((await settled.promise).status,'done')
  assert.equal(trace().match(/session\/load/g).length,2)
  const instructions = fs.readFileSync(join(dir, 'bots', bot.id, 'AGENTS.md'), 'utf8')
  assert.match(instructions, /manta orchestration worker-start/)
  assert.doesNotMatch(instructions, /\.\/manta /)
  const launcher = join(bots.botCliEnv(bot).PATH.split(':')[0], 'manta')
  for (const role of ['bot', 'worker']) assert.ok(trace().includes(role + ' cli ' + bot.id + ' ' + launcher), trace())
})
