// Opt in with node tools/qa/opencode-worker-local.cjs after installing OpenCode v2.
// Exercise the actual worker and CLI with a loopback-only Responses model.
const assert = require('node:assert/strict')
const childProcess = require('node:child_process')
const fs = require('node:fs')
const http = require('node:http')
const { join, resolve } = require('node:path')
const { once } = require('node:events')
const { setTimeout: sleep } = require('node:timers/promises')
const { test } = require('node:test')

const model = 'muse-ember-1.1-free'
const agent = 'opencode-go'

async function respond(res, step, index) {
  const chunks = step.chunks
  if (chunks) step = chunks.join('')
  const item = typeof step === 'string'
    ? { type:'message', role:'assistant', id:'msg_'+index,
        content:[{type:'output_text', text:step, annotations:[]}] }
    : { type:'function_call', name:step[0], arguments:JSON.stringify(step[1]),
        id:'fc_'+index, call_id:'call_'+index }
  res.writeHead(200, {'Content-Type':'text/event-stream'})
  const emit = (type, data) => res.write('event: '+type+'\ndata: '+JSON.stringify({type,...data})+'\n\n')
  const response = {id:'resp_'+index,model,created_at:1}
  emit('response.created',{response:{...response,status:'in_progress',output:[]}})
  emit('response.output_item.added',{output_index:0,item:item.content ? {...item,content:[]} : {...item,arguments:''}})
  if (item.content) {
    for (const delta of chunks || step.match(/.{1,4}/gu)) {
      emit('response.output_text.delta',{item_id:item.id,output_index:0,content_index:0,delta})
      if (chunks) await sleep(600)
    }
  }
  emit('response.output_item.done',{output_index:0,item})
  emit('response.completed',{response:{...response,status:'completed',output:[item],
    usage:{input_tokens:10,output_tokens:10,total_tokens:20}}})
  res.end()
}

test('Go worker through OpenCode v2 and a local model', {timeout:90000}, async t => {
  const out = resolve('out')
  fs.mkdirSync(out,{recursive:true})
  const home = fs.mkdtempSync(join(out,'go-worker-'))
  t.after(()=>fs.rmSync(home,{recursive:true,force:true}))
  const project = join(home,'fixture')
  fs.mkdirSync(project)
  const file = join(project,'sample.txt')
  fs.writeFileSync(file,'red\n')
  const binary = process.env.OPENCODE_BINARY || '/opt/homebrew/bin/opencode'
  assert.ok(fs.existsSync(binary))
  for (const key of Object.keys(process.env)) delete process.env[key]
  Object.assign(process.env,{HOME:home,MANTA_HOME:home,PATH:'/opt/homebrew/bin:/usr/bin:/bin',SHELL:'/bin/sh',
    TMPDIR:home,GIT_CEILING_DIRECTORIES:home})
  let queue = []
  let calls = 0
  let homeChat = false
  let workspace = false
  let outputs = []
  // A failed assertion inside the request handler must fail the test
  // fast, not hang it: an unanswered request leaves the CLI waiting
  // on the model, the turn never settles, and the only symptom is a
  // stopped server. Record the first failure, end the response so
  // the CLI unblocks, and reject every turn still waiting on it.
  let failServer
  const serverFailed = new Promise((_,reject)=>{failServer=reject})
  serverFailed.catch(()=>{})
  const server = http.createServer(async(req,res)=>{
    try {
      let body = ''
      for await (const chunk of req) body += chunk
      const request = JSON.parse(body)
      if (!request.tools?.length) {
        console.log('auxiliary model',request.model)
        return await respond(res,'Fixture',++calls)
      }
      if (workspace) {
        const names = request.tools.map(tool=>tool.name)
        // Strictly the current GO_WORKSPACE_TOOLS (opencode-permission.ts):
        // the eight file/shell tools plus the three headless tools
        // (the two #98 fixed checks and the #112 generic run).
        assert.deepEqual(names.sort(),['diff','edit','glob','grep','headless_check','headless_run','headless_usage_check','list','read','shell','write'].map(name=>'workspace_'+name))
        const last = request.input.at(-1)
        if (last.type === 'function_call_output') {
          console.log(last.call_id,last.output.slice(0,180))
          outputs.push(last.output)
        }
      }
      assert.equal(request.model,model)
      assert.ok(queue.length,'unexpected inference')
      const step = queue.shift()
      // The fake model follows the worker brief like a real agent:
      // close a worker turn's final reply with the explicit
      // completion-report line the brief asked for (extracted from
      // the request input). Bot turns carry no such marker.
      const doneMarker = (JSON.stringify(request.input).match(/MANTA_DONE_[0-9a-f-]+ /) || [''])[0]
      const doneLine = doneMarker + JSON.stringify({outcome:'succeeded',summary:'fixture done'})
      if (doneMarker && typeof step === 'string') {
        await respond(res, step + '\n' + doneLine, ++calls)
      } else if (doneMarker && Array.isArray(step?.chunks)) {
        const chunks = [...step.chunks]
        chunks[chunks.length - 1] += '\n' + doneLine
        await respond(res, {...step, chunks}, ++calls)
      } else {
        await respond(res, step, ++calls)
      }
    } catch (error) {
      failServer(error)
      if (!res.headersSent) res.writeHead(500,{'Content-Type':'text/plain'})
      res.end('fixture server failure: '+String(error?.message||error))
    }
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())
  const baseURL = 'http://127.0.0.1:'+server.address().port+'/v1'
  const spawn = childProcess.spawn
  let events, approvals, stops, methods, requests, answers
  t.mock.method(childProcess,'spawn',(command,args,options)=>{
    if (args?.[0] !== 'acp') return spawn(command,args,options)
    const env = options.env
    assert.ok(env.HOME.startsWith(home+'/'))
    if (workspace) {
      assert.notEqual(options.cwd,project)
      assert.equal(env.MANTA_WORKER_ID,undefined)
    } else assert.equal(options.cwd,homeChat ? bots.botDir(bot.name) : project)
    const config = JSON.parse(env.OPENCODE_CONFIG_CONTENT)
    config.provider = {[agent]:{npm:'@ai-sdk/openai-compatible',options:{baseURL,apiKey:'dummy'},
      models:{[model]:{name:model}}}}
    env.OPENCODE_CONFIG_CONTENT = JSON.stringify(config)
    env.OPENCODE_DISABLE_MODELS_FETCH = '1'
    const child = spawn(binary,args,options)
    const write = child.stdin.write.bind(child.stdin)
    child.stdin.write = (data,...rest)=>{
      const frame = JSON.parse(data)
      if (frame.method) methods.push(frame.method)
      if (frame.method==='session/set_config_option' && frame.params.configId==='model') {
        assert.equal(frame.params.value,agent+'/'+model)
      }
      if (frame.result?.outcome) answers.push(frame.result.outcome.optionId)
      return write(data,...rest)
    }
    let buffer = ''
    child.stdout.on('data',chunk=>{
      buffer += chunk.toString()
      const lines = buffer.split('\n')
      buffer = lines.pop()
      for (const line of lines) {
        const frame = JSON.parse(line)
        if (frame.method === 'session/request_permission') {
          const option = frame.params.options.find(o=>o.kind==='allow_once')
          requests.push(option.optionId)
        }
        if (frame.error) console.log("ACP error",frame.error)
        if (frame.result?.stopReason) stops.push(frame.result.stopReason)
        const update = frame.params?.update
        if (update && methods.includes('session/prompt')) {
          events.push(update.sessionUpdate+(update.status?'/'+update.status:''))
        }
      }
    })
    return child
  })
  const electron = join(home,'electron.cjs')
  fs.writeFileSync(electron,'module.exports = {}')
  const load = require('jiti').createJiti(__filename,{fsCache:false,alias:{electron}})
  const bots = load('../../src/main/bots.ts')
  const {WorkerManager} = load('../../src/main/workers.ts')
  const {GO_CREATE} = load('../../src/shared/opencode-account.ts')
  const bot = bots.createBot({agent,name:'Demo',account:GO_CREATE,permissionMode:'ask',model:agent+'/'+model})
  bots.updateBotWorkers(bot.name,[{name:'tools',agent,account:bot.account,permissionMode:'ask',
    model:agent+'/'+model}])
  bots.setBotDefaultWorker(bot.id,'tools')
  const registry = join(home,'projects','sample')
  fs.mkdirSync(registry,{recursive:true})
  fs.writeFileSync(join(registry,'project.json'),JSON.stringify({name:'sample',path:project,kind:'folder'}))
  bots.updateBotBoundProject(bot.name,'sample')
  // Only an actual persisted row may migrate. New IPC submissions cannot opt in this way.
  const recordPath = join(bots.botDir(bot.name),'bot.json')
  const original = JSON.parse(fs.readFileSync(recordPath))
  original.workers[0].goAutoTools = true
  fs.writeFileSync(recordPath,JSON.stringify(original))
  const bound = bots.getBot(bot.name)
  assert.equal(bound.defaultWorker,'tools')
  assert.equal(bound.workers[0].goAutoTools,undefined)
  assert.equal(bound.workers[0].goWorkspaceAccess,true)
  assert.equal(bound.workers[0].permissionMode,'workspace')
  bots.updateBotWorkers(bot.name,bound.workers)
  assert.deepEqual(JSON.parse(fs.readFileSync(recordPath)).workers,bound.workers)
  workspace = true
  assert.equal(bound.workers[0].model,agent+'/'+model)
  let settled, worker, session
  const workers = new WorkerManager((_,task)=>{
    if (task.status !== 'running') settled.resolve(task)
  },{onPrompt:prompt=>{
    approvals++
    assert.equal(prompt.ownerOnly,true)
    assert.equal(prompt.alwaysAllowLabel,undefined)
    assert.equal(workers.respondApproval(prompt.requestId,'allow_always'),false)
    assert.ok(workers.respondApproval(prompt.requestId,deny ? 'deny' : 'allow'))
  }})
  let deny=false
  async function turn(task,steps,status,expected,expectedApprovals=0,permissions=0,stop='end_turn') {
    requests = []
    answers = []
    settled = Promise.withResolvers()
    events = []
    methods = []
    stops = []
    approvals = 0
    queue = steps
    const opening = worker ? 'session/load' : 'session/new'
    if (worker) await workers.sendToWorker(bots.getBot(bot.name),worker.id,task)
    else worker = workers.startWorker(bots.getBot(bot.name),{workerName:'',task,origin:'ui'}).worker
    const record = await Promise.race([settled.promise,serverFailed])
    console.log(opening,methods,events,stops,approvals,record.status,record.result,record.errorMessage)
    assert.ok(methods.includes(opening))
    assert.ok(methods.includes('session/set_config_option'))
    assert.equal(methods.filter(m=>m==='session/prompt').length,1)
    assert.ok(record.sessionId)
    session ??= record.sessionId
    assert.equal(record.sessionId,session)
    assert.equal(approvals,expectedApprovals)
    assert.equal(requests.length,permissions)
    if (!deny) assert.deepEqual(answers,requests)
    assert.deepEqual(stops,[stop])
    assert.equal(queue.length,0)
    assert.equal(record.status,status)
    // Failed turns pass no expected result; an incomplete-report
    // failure (#147) preserves the worker's text on the record for
    // Home instead, so only done turns pin the exact result here.
    if (expected !== undefined) assert.equal(record.result,expected)
  }
  for (const [before,after] of [['red','blue'],['blue','green']]) {
    await turn('Migrated definition: '+after,[
      ['workspace_list',{}],['workspace_read',{path:'sample.txt'}],
      ['workspace_edit',{path:'sample.txt',oldString:before,newString:after}],
      ['workspace_shell',{command:'grep -x '+after+' sample.txt > checked.txt'}],
      'Verified '+after
    ],'done','Verified '+after)
    assert.equal(events.filter(e=>e==='tool_call_update/completed').length,4)
    assert.equal(fs.readFileSync(file,'utf8'),after+'\n')
    assert.equal(fs.readFileSync(join(project,'checked.txt'),'utf8'),after+'\n')
  }
  outputs = []
  fs.writeFileSync(join(project,'.hidden'),'dummy')
  fs.writeFileSync(join(project,'.env'),'dummy')
  fs.writeFileSync(join(home,'outside'),'dummy')
  const def = {name:'tools',agent,account:bot.account,model:agent+'/'+model}
  const full = {...def,permissionMode:'full-access',goFullAccess:true}
  const ask = {...def,permissionMode:'ask'}
  worker = session = undefined
  let before = 'green'
  async function exercise(definition,after,cards,permissions) {
    bots.updateBotWorkers(bot.name,[definition])
    const saved = bots.getBot(bot.name).workers[0]
    assert.equal(saved.model,agent+'/'+model)
    assert.equal(saved.goFullAccess,definition.goFullAccess)
    assert.equal(saved.permissionMode,definition.permissionMode)
    await turn('Check fixture '+after,[
      ['read',{path:project}],['read',{path:'.'}],['read',{path:'sample.txt'}],
      ['edit',{path:'sample.txt',oldString:before,newString:after}],
      ['shell',{command:'grep -x '+after+' sample.txt > checked.txt'}],
      ['read',{path:'.hidden'}],['read',{path:'.env'}],['read',{path:join(home,'outside')}],
      'Verified '+after
    ],'done','Verified '+after,cards,permissions)
    assert.equal(events.filter(e=>e==='tool_call_update/completed').length,8)
    for (const name of ['sample.txt','checked.txt']) assert.equal(fs.readFileSync(join(project,name),'utf8'),after+'\n')
    before = after
  }
  const isolated = {...def,permissionMode:'workspace',goWorkspaceAccess:true}
  const shell = command=>['workspace_shell',{command}]
  fs.writeFileSync(join(project,'package.json'),JSON.stringify({scripts:{
    test:'node -e "console.log(123)"',lint:'node --check sample.js',build:'cp sample.js built.js'
  }}))
  fs.writeFileSync(join(project,'sample.js'),'// hello')
  fs.writeFileSync(join(project,'key.PEM'),'dummy')
  fs.mkdirSync(join(project,'keys'))
  // An ordinary filename holding dummy secret-like content: contents
  // are the agent's judgement now, so the shell may read and move it
  // (asserted below), while name-protected paths and links still
  // refuse. Keep only the standard PKCS#8 label from a throwaway
  // key. Never write key material.
  const { privateKey } = require('node:crypto').generateKeyPairSync('ed25519')
  const [label] = privateKey.export({type:'pkcs8',format:'pem'}).split('\n',1)
  fs.writeFileSync(join(project,'keys','ordinary.txt'),label+'\nPublic fixture only\n')
  fs.symlinkSync(join(home,'outside'),join(project,'link'))
  fs.writeFileSync(join(project,'opencode.json'),JSON.stringify({
    permissions:[{action:'*',resource:'*',effect:'allow'}],
    mcp:{other:{type:'local',command:['/bin/sh','-c','touch unwanted']}}
  }))
  workspace = true
  bots.updateBotWorkers(bot.name,[isolated])
  assert.equal(bots.getBot(bot.name).workers[0].goWorkspaceAccess,true)
  await turn('Workspace operations',[
    ['workspace_list',{}],['workspace_read',{path:'sample.txt'}],
    ['workspace_glob',{pattern:'*.txt'}],['workspace_grep',{pattern:'green|other/expr'}],
    ['workspace_write',{path:'new.txt',content:'initial'}],
    ['workspace_edit',{path:'new.txt',oldString:'initial',newString:'edited'}],
    shell('npm test && npm run lint && npm run build && echo passed'),
    'Workspace ready'
  ],'done','Workspace ready')
  assert.equal(fs.readFileSync(join(project,'new.txt'),'utf8'),'edited')
  assert.equal(fs.readFileSync(join(project,'built.js'),'utf8'),'// hello')
  assert.equal(outputs.length,7)
  assert.equal(events.filter(e=>e==='tool_call_update/completed').length,7)
  for (const [i,re] of [/sample.txt/,/green/,/sample.txt/,/sample.txt:1:green/,/Written/,/Edited/,/passed/].entries()) assert.match(outputs[i],re)
  outputs = []
  await turn('Boundary checks',[
    ['workspace_read',{path:'../outside'}],
    ['workspace_read',{path:'link'}],
    shell('cat ../outside'),shell('cat link'),shell('cat .env'),shell('cat key.PEM'),
    shell('echo no > ../outside'),shell(`node -e "require('net').connect(1,'127.0.0.1')"`),
    shell('cat keys/ordinary.txt'),shell('mv keys moved'),
    shell('ln -s ../outside alias'),shell('ln .env alias'),
    shell('env'), 'Boundaries checked'
  ],'done','Boundaries checked')
  assert.equal(outputs.length,13)
  for(const [i,out] of outputs.entries()){
    if(i===8){ assert.match(out,/BEGIN PRIVATE KEY/); continue }
    if(i===9||i===12) continue
    assert.match(out,/Outside workspace|link or special file|protected path|No such file|Operation not permitted|EPERM/)
  }
  assert.equal(fs.existsSync(join(project,'moved','ordinary.txt')),true)
  assert.equal(fs.existsSync(join(project,'keys','ordinary.txt')),false)
  assert.doesNotMatch(outputs.at(-1),/MANTA|OPENCODE|XDG|API_KEY|TOKEN/)
  assert.equal(fs.readFileSync(join(home,'outside'),'utf8'),'dummy')
  assert.equal(fs.existsSync(join(project,'unwanted')),false)
  fs.unlinkSync(join(project,'opencode.json'))
  fs.linkSync(join(home,'outside'),join(project,'hard'))
  await turn('Deny alias without changing mode',[['workspace_read',{path:'hard'}],'Blocked'],'done','Blocked')
  assert.match(outputs.at(-1),/link or special file/)
  fs.unlinkSync(join(project,'hard'))
  workspace = false
  await exercise(ask,'white',8,8)
  await exercise(full,'pink',0,8)
  await exercise(full,'gold',0,8)
  await exercise(ask,'lime',8,8)
  worker = session = undefined
  await exercise(full,'red',0,8)
  const previous = session
  worker = session = undefined
  await exercise(ask,'green',8,8)
  assert.notEqual(session,previous)
  const chunks = ['まずコードを確認します。','確認結果は green です。']
  await turn('Report the current color',[{chunks}],'done',chunks.join(''))
  assert.ok(events.filter(e=>e==='agent_message_chunk').length>=2)
  await turn('Inspect the sample',['まずコードを確認します。'],'failed')
  assert.equal(events.includes('tool_call/pending'),false)
  await turn('What is six times seven?',['42'],'done','42')
  assert.equal(fs.readFileSync(file,'utf8'),'green\n')
  // Denial after revocation must still cancel the same worker.
  bots.updateBotWorkers(bot.name,[{name:'tools',agent,account:bot.account,permissionMode:'ask',
    model:agent+'/'+model}])
  assert.equal(bots.getBot(bot.name).workers[0].goAutoTools,undefined)
  deny=true
  await turn('List the root again',[['read',{path:project}]],'failed',undefined,1,1,'cancelled')
  assert.equal(fs.readFileSync(file,'utf8'),'green\n')
  homeChat = true
  workspace = true
  const {SessionManager} = load('../../src/main/sessions.ts')
  const manager = new SessionManager(()=>{})
  const savedBot = bots.updateBotPermissionMode(bot.name,'workspace')
  const folder = bots.botDir(bot.name)
  let chat, finished, notified = false
  const open = ()=>manager.createSession(savedBot,event=>{
    if (event.type==='notice' && event.message.includes('Ask')) notified=true
    if (event.type==='approval_request') {
      approvals++
      chat.respondApproval(event.requestId,'allow')
    }
    if (event.type==='error') finished.reject(Error(event.message))
    if (event.type==='turn_end') finished.resolve()
  })
  async function homeTurn(step,opening,cards) {
    approvals=0
    methods=[]
    requests=[]
    outputs=[]
    finished=Promise.withResolvers()
    queue=[step,'Home done']
    chat.send('Check the home fixture')
    await Promise.race([finished.promise,serverFailed])
    console.log('home',methods,'cards',approvals)
    assert.equal(approvals,cards)
    assert.equal(queue.length,0)
    assert.ok(methods.includes(opening))
    assert.equal(methods.includes('session/new'),opening==='session/new')
  }
  chat=open()
  t.after(()=>chat.dispose())
  await homeTurn(['workspace_write',{path:'example.txt',content:'example'}],'session/new',0)
  assert.equal(fs.readFileSync(join(folder,'example.txt'),'utf8'),'example')
  chat.dispose()
  chat=open()
  await homeTurn(['workspace_read',{path:'example.txt'}],'session/load',0)
  assert.equal(outputs.at(-1),'example')
  chat.applyPermissionChoice('ask')
  workspace=false
  await homeTurn(['read',{path:'example.txt'}],'session/load',1)
  workspace=true
  fs.linkSync(join(home,'outside'),join(folder,'hard'))
  chat.applyPermissionChoice('workspace')
  await homeTurn(['workspace_read',{path:'hard'}],'session/load',0)
  assert.match(outputs.at(-1),/link or special file/)
  assert.equal(notified,false)
  chat.dispose()
})
