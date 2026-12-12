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
  const server = http.createServer(async(req,res)=>{
    let body = ''
    for await (const chunk of req) body += chunk
    const request = JSON.parse(body)
    if (!request.tools?.length) {
      console.log('auxiliary model',request.model)
      return respond(res,'Fixture',++calls)
    }
    assert.equal(request.model,model)
    assert.ok(queue.length,'unexpected inference')
    await respond(res,queue.shift(),++calls)
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())
  const baseURL = 'http://127.0.0.1:'+server.address().port+'/v1'
  const spawn = childProcess.spawn
  let events, approvals, stops, methods
  t.mock.method(childProcess,'spawn',(command,args,options)=>{
    if (args?.[0] !== 'acp') return spawn(command,args,options)
    const env = options.env
    assert.ok(env.HOME.startsWith(home+'/'))
    assert.equal(options.cwd,project)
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
      return write(data,...rest)
    }
    let buffer = ''
    child.stdout.on('data',chunk=>{
      buffer += chunk.toString()
      const lines = buffer.split('\n')
      buffer = lines.pop()
      for (const line of lines) {
        const frame = JSON.parse(line)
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
    goAutoTools:true,model:agent+'/'+model}])
  bots.setBotDefaultWorker(bot.id,'tools')
  const registry = join(home,'projects','sample')
  fs.mkdirSync(registry,{recursive:true})
  fs.writeFileSync(join(registry,'project.json'),JSON.stringify({name:'sample',path:project,kind:'folder'}))
  bots.updateBotBoundProject(bot.name,'sample')
  let bound = bots.getBot(bot.name)
  assert.equal(bound.defaultWorker,'tools')
  assert.equal(bound.workers[0].goAutoTools,true)
  assert.equal(bound.workers[0].permissionMode,'ask')
  assert.equal(bound.workers[0].model,agent+'/'+model)
  let settled, worker, session
  const workers = new WorkerManager((_,task)=>{
    if (task.status !== 'running') settled.resolve(task)
  },{onPrompt:prompt=>{
    approvals++
    workers.respondApproval(prompt.requestId,'deny')
  }})
  async function turn(task,steps,status,expected,expectedApprovals=0,stop='end_turn') {
    settled = Promise.withResolvers()
    events = []
    methods = []
    stops = []
    approvals = 0
    queue = steps
    const opening = worker ? 'session/load' : 'session/new'
    if (worker) await workers.sendToWorker(bound,worker.id,task)
    else worker = workers.startWorker(bound,{workerName:'',task,origin:'ui'}).worker
    const record = await settled.promise
    console.log(opening,methods,events,stops,approvals,record.status,record.result,record.errorMessage)
    assert.ok(methods.includes(opening))
    assert.equal(methods.filter(m=>m==='session/prompt').length,1)
    assert.ok(record.sessionId)
    session ??= record.sessionId
    assert.equal(record.sessionId,session)
    assert.equal(approvals,expectedApprovals)
    assert.deepEqual(stops,[stop])
    assert.equal(queue.length,0)
    assert.equal(record.status,status)
    assert.equal(record.result,expected)
  }
  for (const [before,after] of [['red','blue'],['blue','green']]) {
    await turn('Read the directory, edit sample.txt to '+after+' and check it.',[
      ['read',{path:project}],
      ['read',{path:'sample.txt'}],
      ['edit',{path:'sample.txt',oldString:before,newString:after}],
      ['shell',{command:'grep -x '+after+' sample.txt > checked.txt'}],
      'Verified '+after
    ],'done','Verified '+after)
    assert.equal(events.filter(e=>e==='tool_call_update/completed').length,4)
    assert.equal(fs.readFileSync(file,'utf8'),after+'\n')
    assert.equal(fs.readFileSync(join(project,'checked.txt'),'utf8'),after+'\n')
  }
  const chunks = ['まずコードを確認します。','確認結果は green です。']
  await turn('Report the current color',[{chunks}],'done',chunks.join(''))
  assert.ok(events.filter(e=>e==='agent_message_chunk').length>=2)
  await turn('Inspect the sample',['まずコードを確認します。'],'failed')
  assert.equal(events.includes('tool_call/pending'),false)
  await turn('What is six times seven?',['42'],'done','42')
  assert.equal(fs.readFileSync(file,'utf8'),'green\n')
  // Revoke automatic tools on the saved definition and resume the same worker.
  bots.updateBotWorkers(bot.name,[{name:'tools',agent,account:bot.account,permissionMode:'ask',
    model:agent+'/'+model}])
  bound = bots.getBot(bot.name)
  assert.equal(bound.workers[0].goAutoTools,undefined)
  await turn('List the root again',[['read',{path:project}]],'failed',undefined,1,'cancelled')
  assert.equal(fs.readFileSync(file,'utf8'),'green\n')
})
