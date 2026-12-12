// Run on macOS outside any parent sandbox with TMPDIR set to the QA directory.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { spawnSync, execFileSync } = require('node:child_process')
// Alias electron like the other QA drivers: the package's binary may
// be absent in a fresh worktree, and i18n only needs app.getLocale().
const electronStub = join(fs.mkdtempSync(join(tmpdir(),'manta-go-electron-')),'electron.cjs')
fs.writeFileSync(electronStub,'module.exports = { app: { getLocale: () => "ja-JP" } }')
const load = require('jiti').createJiti(__filename,{fsCache:false,alias:{electron:electronStub}})
const {goWorkspace, resolveDedicatedBrowser} = load('../../src/main/opencode-workspace.ts')
const {seatbeltProfile} = load('../../src/main/seatbelt-profile.ts')
const {toolLauncher} = load('../../src/main/workspace-tools.ts')

function fixture(t) {
  const dir = fs.mkdtempSync(join(fs.realpathSync(tmpdir()),'go-tool-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const root = join(dir,'folder')
  fs.mkdirSync(root)
  return {dir,root}
}

function invoke(w,calls) {
  const [exe,...args]=JSON.parse(w.env.OPENCODE_CONFIG_CONTENT).mcp.workspace.command
  const input=calls.map(([name,a],id)=>JSON.stringify({id,method:'tools/call',params:{name,arguments:a}})).join('\n')
  const result=spawnSync(exe,args,{cwd:w.cwd,env:{},input,encoding:'utf8',timeout:30000})
  assert.equal(result.status,0,result.stderr)
  return result.stdout.trim().split('\n').map(line=>JSON.parse(line).result)
}

test('unsafe files are refused on access without downgrading the workspace',t=>{
  const {dir,root}=fixture(t)
  fs.writeFileSync(join(dir,'private'),'dummy')
  fs.linkSync(join(dir,'private'),join(root,'alias'))
  const w=goWorkspace(root,join(dir,'account'))
  t.after(w.close)
  const config=JSON.parse(w.env.OPENCODE_CONFIG_CONTENT)
  assert.equal(config.permissions[0].effect,'deny')
  if(process.env.MANTA_TEST_SEATBELT!=='1')return
  assert.ok(w.available,w.reason)
  for(const r of invoke(w,[['read',{path:'alias'}],['shell',{command:'cat alias'}],['write',{path:'alias',content:'bad'}]]))assert.equal(r.isError,true)
  assert.equal(fs.readFileSync(join(dir,'private'),'utf8'),'dummy')
})

test('external read-only directories validate fail-closed', t=>{
  const {dir,root} = fixture(t)
  const ext = join(dir,'ext')
  fs.mkdirSync(ext)
  fs.writeFileSync(join(ext,'doc.md'),'doc\n')
  const w = goWorkspace(root,join(dir,'account'),undefined,new Map(),[ext])
  t.after(w.close)
  const config = JSON.parse(w.env.OPENCODE_CONFIG_CONTENT)
  if (w.available) {
    assert.ok(config.mcp.workspace.command.length<16)
    assert.ok(config.permissions.some(r=>r.action==='workspace_read'&&r.effect==='allow'))
  } else {
    // A nested sandbox that cannot start Seatbelt still fails closed.
    assert.equal(config.mcp,undefined)
    assert.deepEqual(config.permissions,[{action:'*',resource:'*',effect:'deny'}])
  }
  for (const bad of ['/', join(dir,'missing')]) {
    const rejected = goWorkspace(root,join(dir,'account'),undefined,new Map(),[bad])
    t.after(rejected.close)
    assert.equal(rejected.available,false,bad)
    assert.equal(JSON.parse(rejected.env.OPENCODE_CONFIG_CONTENT).mcp,undefined)
  }
  fs.linkSync(join(ext,'doc.md'),join(ext,'alias.md'))
  const unsafe = goWorkspace(root,join(dir,'account'),undefined,new Map(),[ext])
  t.after(unsafe.close)
  if(w.available)assert.ok(invoke(unsafe,[['read',{path:join(ext,'alias.md')}]])[0].isError)
})

test('Seatbelt protects host state and the read-only Git comparison', {skip:process.env.MANTA_TEST_SEATBELT!=='1'}, t=>{
  const {dir,root} = fixture(t)
  const name = 'src/main/permission-modes.ts'
  const original = execFileSync('/usr/bin/git',['show',':'+name],{env:{PATH:'/usr/bin:/bin',HOME:dir,GIT_OPTIONAL_LOCKS:'0'}})
  fs.mkdirSync(join(root,'src/main'),{recursive:true})
  fs.writeFileSync(join(root,name),Buffer.concat([original,Buffer.from('// edited\n')]))
  fs.writeFileSync(join(root,'bot.json'),'dummy')
  fs.mkdirSync(join(root,'gates'))
  const w = goWorkspace(root,join(dir,'account'),'workspace',new Map([[name,original]]))
  t.after(w.close)
  assert.equal(w.available,true)
  const [exe,...args]=JSON.parse(w.env.OPENCODE_CONFIG_CONTENT).mcp.workspace.command
  const commands = [['diff',{}],['unknown',{}],['shell',{command:'echo bad > gates/gate.json'}],['shell',{command:'cat bot.json'}],
    ['shell',{command:'echo bad > "'+join(w.cwd,'../index')+'/'+name+'"'}],
    ['shell',{command:'node -e "require(\'fs\').readFileSync(\'../outside\')"'}]]
  fs.writeFileSync(join(dir,'outside'),'dummy')
  const input = commands.map(([name,a],id)=>JSON.stringify({id,method:'tools/call',params:{name,arguments:a}})).join('\n')
  const result=spawnSync(exe,args,{cwd:w.cwd,env:{},input,encoding:'utf8',timeout:10000})
  assert.equal(result.status,0,result.stderr)
  const output=result.stdout.trim().split('\n').map(line=>JSON.parse(line).result)
  assert.equal(output.length,commands.length)
  assert.match(output[0].content[0].text,/\+\/\/ edited/)
  for(const row of output.slice(1)) assert.equal(row.isError,true)
  assert.match(output.at(-1).content[0].text,/EPERM|ENOENT/)
  assert.deepEqual(fs.readFileSync(join(w.cwd,'../index',name)),original)
})

test('external directories are read-only through the MCP server and shell', {skip:process.env.MANTA_TEST_SEATBELT!=='1'}, t=>{
  const {dir,root} = fixture(t)
  const ext = join(dir,'ext')
  fs.mkdirSync(ext)
  fs.writeFileSync(join(ext,'doc.md'),'external doc\n')
  fs.writeFileSync(join(ext,'.env'),'TOKEN=dummy\n')
  const w = goWorkspace(root,join(dir,'account'),undefined,new Map(),[ext])
  t.after(w.close)
  assert.equal(w.available,true)
  const [exe,...args]=JSON.parse(w.env.OPENCODE_CONFIG_CONTENT).mcp.workspace.command
  const commands = [
    ['read',{path:join(ext,'doc.md')}],
    ['write',{path:join(ext,'evil.md'),content:'bad'}],
    ['edit',{path:join(ext,'doc.md'),oldString:'external',newString:'changed'}],
    ['read',{path:join(ext,'.env')}],
    ['shell',{command:'echo bad > "'+join(ext,'evil.md')+'"'}],
    ['shell',{command:'cat "'+join(ext,'doc.md')+'"'}]
  ]
  const input = commands.map(([name,a],id)=>JSON.stringify({id,method:'tools/call',params:{name,arguments:a}})).join('\n')
  const result=spawnSync(exe,args,{cwd:w.cwd,env:{},input,encoding:'utf8',timeout:10000})
  assert.equal(result.status,0,result.stderr)
  const output=result.stdout.trim().split('\n').map(line=>JSON.parse(line).result)
  assert.match(output[0].content[0].text,/external doc/)
  for(const row of output.slice(1,5)) assert.equal(row.isError,true)
  assert.equal(fs.existsSync(join(ext,'evil.md')),false)
  assert.match(fs.readFileSync(join(ext,'doc.md'),'utf8'),/external doc/)
  assert.equal(output[5].isError,true)
})

test('Workspace isolated read/list/glob/grep have zero permission requests, external grants cannot escape',
 {skip:process.env.MANTA_TEST_SEATBELT!=='1'}, t=>{
  const {dir,root} = fixture(t)
  const ext = join(dir,'docs')
  fs.mkdirSync(ext)
  const marker = 'ordinary-fixture-text'
  for (const folder of [root, ext]) {
    fs.writeFileSync(join(folder,'note.md'),marker)
    fs.writeFileSync(join(folder,'plain.txt'),'ghp_'+'X'.repeat(29))
    fs.writeFileSync(join(folder,'.env'),'fixture-only')
  }
  const outside = join(dir,'outside')
  fs.writeFileSync(outside,'outside text')
  fs.symlinkSync(outside,join(ext,'link'))
  const w = goWorkspace(root,join(dir,'account'),undefined,new Map(),[ext])
  t.after(w.close)
  assert.equal(w.available,true,w.reason)
  const config=JSON.parse(w.env.OPENCODE_CONFIG_CONTENT)
  const [exe,...args]=config.mcp.workspace.command
  assert.deepEqual(config.permissions[0],{action:'*',resource:'*',effect:'deny'})
  const reads=[root,ext].flatMap(path=>[
    ['read',{path:join(path,'note.md')}],['list',{path}],
    ['glob',{pattern:'*.md',path}],['grep',{pattern:marker,path}]
  ])
  const blocked=[['read',{path:outside}],['read',{path:join(ext,'link')}],
    ['read',{path:join(ext,'plain.txt')}],['read',{path:join(root,'.env')}],
    ['shell',{command:'cat "'+join(ext,'link')+'"'}],
    ['shell',{command:'cat "'+join(ext,'plain.txt')+'"'}],
    ['shell',{command:'cat "'+join(ext,'.env')+'"'}],
    ['shell',{command:'ln "'+join(ext,'note.md')+'" copy'}]]
  const requests=[...reads,...blocked].map(([name,a],id)=>JSON.stringify({jsonrpc:'2.0',id,
    method:'tools/call',params:{name,arguments:a}}))
  const result=spawnSync(exe,args,{cwd:w.cwd,env:{},input:requests.join('\n')+'\n',encoding:'utf8',timeout:15000})
  assert.equal(result.status,0,result.stderr)
  const messages=result.stdout.trim().split('\n').map(line=>JSON.parse(line))
  assert.equal(messages.filter(m=>m.method==='session/request_permission').length,0)
  assert.equal(messages.length,requests.length)
  for (const [id,{result:r}] of messages.entries()) {
    if (id>=reads.length) { assert.equal(r.isError,true,'protected request '+id); continue }
    const [name]=reads[id]
    assert.deepEqual(config.permissions.filter(p=>p.action==='workspace_'+name),
      [{action:'workspace_'+name,resource:'*',effect:'allow'}])
    assert.ok(!r.isError,r.content[0].text)
    assert.ok(r.content[0].text.includes(['list','glob'].includes(name)?'note.md':marker),name)
  }
})

test('isolation startup distinguishes failed Git verification and external root aliases',t=>{
  const {dir,root}=fixture(t)
  const link=join(dir,'alias')
  fs.symlinkSync(root,link)
  for(const [baseline,dirs,reason] of [[null,[],/Git/],[new Map(),[link],/external/]]){
    const w=goWorkspace(root,null,undefined,baseline,dirs)
    t.after(w.close)
    assert.equal(w.available,false)
    assert.match(w.reason,reason)
    assert.equal(JSON.parse(w.env.OPENCODE_CONFIG_CONTENT).mcp,undefined)
  }
})

test('Workspace permits dependency code only at exact root paths and stays offline',
 {skip:process.env.MANTA_TEST_SEATBELT!=='1'},t=>{
  const {dir,root}=fixture(t)
  const ext=join(dir,'docs')
  const pkg='node_modules/@radix-ui/react-password-toggle-field/dist'
  for(const base of [root,ext]){
    fs.mkdirSync(join(base,pkg),{recursive:true})
    fs.writeFileSync(join(base,pkg,'index.js'),'fixture-code')
    fs.writeFileSync(join(base,pkg,'index.mjs'),'ghp_'+'X'.repeat(29))
    fs.writeFileSync(join(base,pkg,'password.json'),'dummy')
  }
  fs.symlinkSync(join(ext,pkg,'index.js'),join(root,pkg,'index.d.ts'))
  const w=goWorkspace(root,join(dir,'account'),undefined,new Map(),[ext])
  t.after(w.close)
  assert.equal(w.available,true,w.reason)
  const [exe,...args]=JSON.parse(w.env.OPENCODE_CONFIG_CONTENT).mcp.workspace.command
  const allowed=join(pkg,'index.js')
  const requests=[
    ['read',{path:allowed}],
    ['shell',{command:'cat '+allowed}],
    ['shell',{command:'npm --version'}],
    ...[join(ext,allowed),join(pkg,'index.mjs'),join(pkg,'password.json'),join(pkg,'index.d.ts')].flatMap(path=>[
      ['read',{path}],['shell',{command:'cat "'+path+'"'}]
    ])
  ]
  const input=requests.map(([name,a],id)=>JSON.stringify({id,method:'tools/call',params:{name,arguments:a}})).join('\n')
  const result=spawnSync(exe,args,{cwd:w.cwd,env:{},input,encoding:'utf8',timeout:15000})
  assert.equal(result.status,0,result.stderr)
  const output=result.stdout.trim().split('\n').map(line=>JSON.parse(line).result)
  assert.equal(output.length,requests.length)
  for(const row of output.slice(0,2))assert.match(row.content[0].text,/fixture-code/)
  assert.match(output[2].content[0].text,/\d+\.\d+\.\d+/)
  for(const [id,row] of output.slice(3).entries())assert.equal(row.isError,true,'blocked request '+id)
  const [network]=invoke(w,[['shell',{command:'node -e "require(\'net\').connect(1,\'127.0.0.1\')"'}]])
  assert.equal(network.isError,true)
  assert.match(network.content[0].text,/EPERM|Operation not permitted/)
})

test('128, 129 and 4096 protected entries do not change launch grants, even with braces',
 {skip:process.env.MANTA_TEST_SEATBELT!=='1'},t=>{
  const {dir}=fixture(t)
  const root=join(dir,'work {qa} (α)')
  const ext=join(dir,'ext {file:literal} "β"')
  for(const path of [root,ext]){
    fs.mkdirSync(path)
    fs.writeFileSync(join(path,'safe {1}.txt'),'readable')
    fs.writeFileSync(join(path,'ordinary {1}.txt'),'ghp_'+'D'.repeat(29))
  }
  let n=0, length
  for(const count of [128,129,4096]){
    while(n<count)for(const path of [root,ext]){
      fs.writeFileSync(join(path,'password-{'+n+'}.txt'),'dummy')
      if(path===ext)n++
    }
    const w=goWorkspace(root,null,undefined,new Map(),[ext])
    t.after(w.close)
    assert.ok(w.available,w.reason)
    const bytes=w.env.OPENCODE_CONFIG_CONTENT.length
    length??=bytes
    assert.equal(bytes,length)
    const [first,second,...bad]=invoke(w,[
      ...[root,ext].map(path=>['read',{path:join(path,'safe {1}.txt')}]),
      ...[root,ext].flatMap(path=>['password-{0}.txt','ordinary {1}.txt'].map(file=>['read',{path:join(path,file)}]))
    ])
    for(const row of [first,second])assert.equal(row.content[0].text,'readable')
    for(const row of bad)assert.equal(row.isError,true)
  }
})

test('post-launch replacements, secret data, symlinks and Git metadata stay outside the shell',
 {skip:process.env.MANTA_TEST_SEATBELT!=='1'},t=>{
  const {root,dir}=fixture(t),ext=join(dir,'ext')
  fs.mkdirSync(ext)
  for(const path of [root,ext]){
    fs.writeFileSync(join(path,'visible'),'hello')
    fs.writeFileSync(join(path,'change'),'initial')
  }
  const w=goWorkspace(root,null,undefined,new Map(),[ext])
  t.after(w.close)
  assert.ok(w.available,w.reason)
  for(const path of [root,ext]){
    fs.writeFileSync(join(path,'change'),'ghp_'+'X'.repeat(32))
    fs.symlinkSync(join(path,'visible'),join(path,'link'))
    fs.linkSync(join(path,'visible'),join(path,'alias'))
    fs.writeFileSync(join(path,'.git'),'dummy')
  }
  const blocked=[root,ext].flatMap(path=>['alias','link','change','.git'].map(file=>['read',{path:join(path,file)}]))
  blocked.push(...['cat alias','cat link','cat change','cat .git','cat "'+join(ext,'visible')+'"',
    'echo bad > change','echo bad > alias','ln -s ../outside link2'].map(command=>['shell',{command}]))
  for(const row of invoke(w,blocked)){
    assert.equal(row.isError,true,row.content[0].text)
    assert.doesNotMatch(row.content[0].text,/ghp_/)
  }
  assert.equal(fs.readFileSync(join(root,'visible'),'utf8'),'hello')
  for(const path of [root,ext]){
    fs.renameSync(path,path+'.previous')
    fs.mkdirSync(path)
    fs.writeFileSync(join(path,'visible'),'substituted')
    const row=invoke(w,[['read',{path:join(path,'visible')}]])[0]
    assert.equal(row.isError,true)
    assert.match(row.content[0].text,/root replaced/)
  }
})

test('normal Workspace shell profile has no headless browser grants',t=>{
  const {dir} = fixture(t)
  // Dedicated browser verification is the fixed headless_check tool
  // (chromiumSandbox:true), never the ordinary shell. That profile,
  // staging or plain, must not gain browser/cache/font/socket/Mach
  // allowances that a general shell command could use.
  for (const profile of [seatbeltProfile(), seatbeltProfile({staging:true})]) {
    assert.doesNotMatch(profile,/BROWSER|PWCORE|\/Library\/Fonts|mach-register/)
    assert.doesNotMatch(profile,/network-(outbound|inbound) \(subpath/)
    assert.doesNotMatch(profile,/remote ip/)
    assert.match(profile,/\(deny network\*\)/)
    assert.match(profile,/\(deny file-read\* file-write\* file-map-executable/)
  }
  // The profile must parse. Inside a parent sandbox sandbox-exec cannot
  // apply a second profile (EPERM at apply); a syntax error is a failure.
  const profile = seatbeltProfile({staging:true})
  const params = ['ROOT','TEMP','BASE'].flatMap(name=>['-D',name+'='+dir])
  const r = spawnSync('/usr/bin/sandbox-exec',[...params,'-p',profile,'/bin/true'],{encoding:'utf8',timeout:10000})
  assert.doesNotMatch(String(r.stderr),/syntax error/)
})

test('dedicated headless_check tool runs fixed operations only, with no shell browser grants', t=>{
  const {dir,root} = fixture(t)
  const temp = join(dir,'scratch'); fs.mkdirSync(temp)
  const base = join(dir,'index'); fs.mkdirSync(base)
  const record = join(dir,'calls.ndjson')
  const pwcore = join(dir,'pwcore'); fs.mkdirSync(pwcore)
  fs.writeFileSync(join(pwcore,'package.json'),JSON.stringify({main:'index.cjs'}))
  fs.writeFileSync(join(pwcore,'index.cjs'),`
const fs=require('node:fs')
const rec=o=>fs.appendFileSync(${JSON.stringify(record)},JSON.stringify(o)+'\\n')
function png(){const b=Buffer.alloc(32);b.set([137,80,78,71,13,10,26,10],0);b.writeUInt32BE(800,16);b.writeUInt32BE(480,20);return b}
module.exports={chromium:{
  launchPersistentContext: async(profile,opts)=>{
    rec(['persistent',profile,opts])
    let filled='', handler=null
    const page={
      route: async(pattern,h)=>{handler=h;rec(['route',pattern])},
      setViewportSize: async(v)=>rec(['viewport',v]),
      setContent: async(html)=>rec(['setContent',html]),
      addInitScript: async(fn,arg)=>rec(['initScript',fn.name,arg]),
      goto: async(url)=>{rec(['goto',url]); if(handler){ for(const u of ['https://manta.invalid/index.html','https://manta.invalid/assets/app.js','https://manta.invalid/../secret','https://evil.example/x']){ const d={url:u,action:null,path:null}; const route={request:()=>({url:()=>u}),abort:async()=>{d.action='abort'},fulfill:async(o)=>{d.action='fulfill';d.path=o.path||null}}; await handler(route); rec(['routeDecision',d]) } }},
      waitForSelector: async(sel,opts)=>rec(['waitForSelector',sel,opts]),
      evaluate: async(fn)=>{rec(['evaluate',fn.name,String(fn).includes('[data-usage-bar]')]);return {bars:1,widthPercent:'85%',fillClass:'x',fillColor:'rgb(1, 2, 3)',text:'85%'}},
      locator: s=>({
        fill: async(v)=>{filled=v;rec(['fill',s,v])},
        click: async()=>rec(['click',s]),
        innerText: async()=> 'clicked:'+filled
      }),
      screenshot: async(o)=>{rec(['screenshot',o.path]);fs.writeFileSync(o.path,png())}
    }
    return {pages:()=>[page],close:async()=>rec(['close'])}
  },
  launch: async()=>{throw new Error('must not use non-persistent launch')}
}}
`)
  const fakeShell = join(dir,'chrome-headless-shell'); fs.writeFileSync(fakeShell,'fake')
  const rootStat = fs.lstatSync(root)
  const policy = {roots:[{path:root,dev:rootStat.dev,ino:rootStat.ino}],base,temp,reader:[],records:[],browser:{shell:fakeShell,pwcore}}
  const launcherText = toolLauncher(policy)
  // The ordinary shell keeps the plain profile: no browser -D params,
  // no browser env injected into shell children.
  assert.ok(launcherText.includes(JSON.stringify(seatbeltProfile())))
  assert.doesNotMatch(launcherText,/BROWSER=|HEADLESS_SHELL:policy\.browser/)
  const launcherPath = join(dir,'tools.cjs')
  fs.writeFileSync(launcherPath,launcherText)
  const runTool = (args,pol=policy,toolName='headless_check')=>{
    if(pol!==policy){const alt=join(dir,'tools-alt.cjs');fs.writeFileSync(alt,toolLauncher(pol));var exe=alt}else var exe=launcherPath
    const input=JSON.stringify({id:0,method:'tools/call',params:{name:toolName,arguments:args}})+'\n'
    const r=spawnSync('/opt/homebrew/bin/node',[exe],{input,encoding:'utf8',timeout:20000,cwd:dir})
    assert.equal(r.status,0,r.stderr)
    return JSON.parse(r.stdout.trim().split('\n')[0]).result
  }
  const listInput=JSON.stringify({id:9,method:'tools/list',params:{}})+'\n'
  const listRun=spawnSync('/opt/homebrew/bin/node',[launcherPath],{input:listInput,encoding:'utf8',timeout:20000,cwd:dir})
  const listed=JSON.parse(listRun.stdout.trim()).result.tools.find(x=>x.name==='headless_check')
  assert.ok(listed); assert.deepEqual(listed.inputSchema.required,[])
  assert.deepEqual(Object.keys(listed.inputSchema.properties),['text'])
  const ok = runTool({text:'hi-83'})
  assert.ok(!ok.isError, ok.content[0].text)
  const data = JSON.parse(ok.content[0].text)
  assert.equal(data.state,'clicked:hi-83')
  assert.equal(data.width,800); assert.equal(data.height,480)
  const png = Buffer.from(data.png,'base64')
  assert.deepEqual([...png.subarray(0,8)],[137,80,78,71,13,10,26,10])
  const calls = fs.readFileSync(record,'utf8').trim().split('\n').map(l=>JSON.parse(l))
  const persistent = calls.find(c=>c[0]==='persistent')
  assert.ok(persistent, 'persistent launch recorded')
  assert.ok(persistent[1].startsWith(temp+'/operation-'), 'dedicated profile under job temp: '+persistent[1])
  assert.equal(persistent[2].chromiumSandbox,true)
  assert.equal(persistent[2].executablePath,fakeShell)
  assert.ok(!persistent[2].args.includes('--no-sandbox'))
  const html = calls.find(c=>c[0]==='setContent')[1]
  assert.match(html,/id="text"/); assert.match(html,/id="go"/)
  assert.ok(!html.includes('hi-83'), 'caller text is never interpolated into the page')
  assert.deepEqual(calls.find(c=>c[0]==='route'),['route','**/*'])
  assert.deepEqual(calls.find(c=>c[0]==='fill'),['fill','#text','hi-83'])
  assert.deepEqual(calls.find(c=>c[0]==='click'),['click','#go'])
  // Fixed usage-bar scenario over checked built renderer assets.
  fs.mkdirSync(join(root,'out/renderer/assets'),{recursive:true})
  fs.writeFileSync(join(root,'out/renderer/index.html'),'fake-index')
  fs.writeFileSync(join(root,'out/renderer/assets/app.js'),'fake-js')
  const usageOk = runTool({percent:'85'},policy,'headless_usage_check')
  assert.ok(!usageOk.isError, usageOk.content[0].text)
  const usageData = JSON.parse(usageOk.content[0].text)
  assert.equal(usageData.percent,85)
  assert.equal(usageData.usage.widthPercent,'85%')
  assert.equal(usageData.usage.bars,1)
  assert.deepEqual([...Buffer.from(usageData.png,'base64').subarray(0,8)],[137,80,78,71,13,10,26,10])
  const ucalls = fs.readFileSync(record,'utf8').trim().split('\n').map(l=>JSON.parse(l))
  assert.deepEqual(ucalls.find(c=>c[0]==='initScript'),['initScript','usageCheckMock',85])
  assert.ok(ucalls.some(c=>c[0]==='goto'&&c[1]==='https://manta.invalid/index.html'))
  assert.ok(ucalls.some(c=>c[0]==='waitForSelector'&&c[1]==='[data-usage-bar]'))
  assert.ok(ucalls.some(c=>c[0]==='evaluate'&&c[1]==='usageExtract'&&c[2]===true))
  const decisions = ucalls.filter(c=>c[0]==='routeDecision').map(c=>c[1])
  assert.equal(decisions.find(d=>d.url.endsWith('/index.html')).action,'fulfill')
  assert.equal(decisions.find(d=>d.url.endsWith('/assets/app.js')).action,'fulfill')
  assert.equal(decisions.find(d=>d.url.includes('..')).action,'abort')
  assert.equal(decisions.find(d=>d.url.includes('evil.example')).action,'abort')
  const badPercent = runTool({percent:'101'},policy,'headless_usage_check')
  assert.equal(badPercent.isError,true)
  // Invalid text and a missing browser both fail closed, with no launch.
  const before = fs.readFileSync(record,'utf8').trim().split('\n').filter(Boolean).length
  const bad = runTool({text:'a\nb'})
  assert.equal(bad.isError,true)
  const none = runTool({text:'x'},{roots:policy.roots,base,temp,reader:[],records:[]})
  assert.equal(none.isError,true)
  assert.match(none.content[0].text,/unavailable/)
  const after = fs.readFileSync(record,'utf8').trim().split('\n').filter(Boolean)
  assert.equal(after.length,before)
})

test('dedicated headless_check renders the fixed page on a host with a verified shell',
 {skip:process.env.MANTA_TEST_SEATBELT!=='1'}, t=>{
  const {root,dir} = fixture(t)
  const w = goWorkspace(root,join(dir,'account'),undefined,new Map())
  t.after(w.close)
  assert.equal(w.available,true,w.reason)
  const [r] = invoke(w,[['headless_check',{text:'rendered-83'}]])
  if (r.isError) {
    // No verified dedicated shell on this host: fail closed, no fallback.
    assert.match(r.content[0].text,/unavailable|headless/i)
    return
  }
  const data = JSON.parse(r.content[0].text)
  assert.equal(data.state,'clicked:rendered-83')
  assert.equal(data.width,800); assert.equal(data.height,480)
  assert.deepEqual([...Buffer.from(data.png,'base64').subarray(0,8)],[137,80,78,71,13,10,26,10])
})

test('dedicated browser resolution trusts only cache shell and store/app playwright-core', t=>{
  const {dir,root} = fixture(t)
  const saved = {HEADLESS_SHELL:process.env.HEADLESS_SHELL, PLAYWRIGHT_CORE:process.env.PLAYWRIGHT_CORE}
  t.after(()=>{ for(const [k,v] of Object.entries(saved)) v===undefined?delete process.env[k]:process.env[k]=v })
  const home = join(dir,'home')
  const cache = join(home,'Library/Caches/ms-playwright')
  const shellDir = join(cache,'chromium_headless_shell-1255/chrome-headless-shell-mac-arm64')
  fs.mkdirSync(shellDir,{recursive:true})
  fs.writeFileSync(join(shellDir,'chrome-headless-shell'),'fake')
  const rootReal = fs.realpathSync(root)
  const manhome = join(dir,'.manta')
  const makePwcore = (base,name='playwright-core',rev='1255')=>{
    fs.mkdirSync(base,{recursive:true})
    fs.writeFileSync(join(base,'package.json'),JSON.stringify({name}))
    fs.writeFileSync(join(base,'browsers.json'),JSON.stringify({browsers:[{name:'chromium-headless-shell',revision:rev}]}))
    return base
  }
  const storePw = makePwcore(join(home,'Library/pnpm/store/v1/playwright-core'))
  fs.mkdirSync(join(cache,'.links'))
  fs.writeFileSync(join(cache,'.links','link1'),storePw)
  const found = resolveDedicatedBrowser(rootReal,null,manhome,home)
  assert.ok(found, 'store playwright-core resolves')
  assert.equal(found.shell, fs.realpathSync(join(shellDir,'chrome-headless-shell')))
  assert.ok(found.pwcore===fs.realpathSync(storePw) || found.pwcore.endsWith('/node_modules/playwright-core'),
    'trusted pwcore (store or app-relative): '+found.pwcore)
  // A checkout-local package (worker-editable shape) is never trusted.
  const checkoutPw = makePwcore(join(home,'src/checkout/node_modules/playwright-core'))
  fs.writeFileSync(join(cache,'.links','link1'),checkoutPw)
  const fromCheckout = resolveDedicatedBrowser(rootReal,null,manhome,home)
  assert.ok(!fromCheckout || fromCheckout.pwcore!==fs.realpathSync(checkoutPw))
  // Environment variables are ignored entirely: even with env pointing
  // at real files, removing the cache shell yields no browser.
  const envShell = join(dir,'chrome-headless-shell'); fs.writeFileSync(envShell,'fake')
  process.env.HEADLESS_SHELL = envShell
  process.env.PLAYWRIGHT_CORE = storePw
  fs.rmSync(shellDir,{recursive:true,force:true})
  assert.equal(resolveDedicatedBrowser(rootReal,null,manhome,home),undefined)
  // Wrong package name in a trusted store location is rejected.
  fs.mkdirSync(shellDir,{recursive:true}); fs.writeFileSync(join(shellDir,'chrome-headless-shell'),'fake')
  const wrongPw = makePwcore(join(home,'Library/pnpm/store/v1/wrong'),'not-playwright-core')
  fs.writeFileSync(join(cache,'.links','link1'),wrongPw)
  const fromWrong = resolveDedicatedBrowser(rootReal,null,manhome,home)
  assert.ok(!fromWrong || fromWrong.pwcore!==fs.realpathSync(wrongPw))
})

test('dedicated headless_usage_check renders the actual usage bar on a host with a verified shell',
 {skip:process.env.MANTA_TEST_SEATBELT!=='1'}, t=>{
  const {root,dir} = fixture(t)
  const w = goWorkspace(root,join(dir,'account'),undefined,new Map())
  t.after(w.close)
  assert.equal(w.available,true,w.reason)
  const [r] = invoke(w,[['headless_usage_check',{percent:'85'}]])
  if (r.isError) {
    assert.match(r.content[0].text,/unavailable|headless/i)
    return
  }
  const data = JSON.parse(r.content[0].text)
  assert.equal(data.percent,85)
  assert.ok(data.usage.bars>=1)
  assert.equal(data.usage.widthPercent,'85%')
  assert.deepEqual([...Buffer.from(data.png,'base64').subarray(0,8)],[137,80,78,71,13,10,26,10])
})
