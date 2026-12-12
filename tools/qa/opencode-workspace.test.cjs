// Run on macOS outside any parent sandbox with TMPDIR set to the QA directory.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { spawnSync, execFileSync } = require('node:child_process')
const load = require('jiti').createJiti(__filename,{fsCache:false})
const {goWorkspace} = load('../../src/main/opencode-workspace.ts')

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
