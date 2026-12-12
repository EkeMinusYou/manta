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

test('unsafe workspace requires approval with no automatic grants', t=>{
  const {dir,root} = fixture(t)
  fs.writeFileSync(join(dir,'private'),'dummy')
  fs.linkSync(join(dir,'private'),join(root,'alias'))
  const w = goWorkspace(root,join(dir,'account'))
  t.after(w.close)
  assert.equal(w.available,false)
  const config = JSON.parse(w.env.OPENCODE_CONFIG_CONTENT)
  assert.equal(config.mcp,undefined)
  assert.deepEqual(config.permissions,[{action:'*',resource:'*',effect:'ask'}])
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
    assert.ok(config.mcp.workspace.command.includes(ext))
    assert.ok(config.permissions.some(r=>r.action==='workspace_read'&&r.effect==='allow'))
  } else {
    // A nested sandbox that cannot start Seatbelt still fails closed to Ask.
    assert.equal(config.mcp,undefined)
    assert.deepEqual(config.permissions,[{action:'*',resource:'*',effect:'ask'}])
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
  assert.equal(unsafe.available,false)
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
    ['shell',{command:'echo bad > "'+args.at(-1)+'/'+name+'"'}],
    ['shell',{command:'node -e "require(\'fs\').readFileSync(\'../outside\')"'}]]
  fs.writeFileSync(join(dir,'outside'),'dummy')
  const input = commands.map(([name,a],id)=>JSON.stringify({id,method:'tools/call',params:{name,arguments:a}})).join('\n')
  const result=spawnSync(exe,args,{cwd:w.cwd,env:{},input,encoding:'utf8',timeout:10000})
  assert.equal(result.status,0,result.stderr)
  const output=result.stdout.trim().split('\n').map(line=>JSON.parse(line).result)
  assert.equal(output.length,commands.length)
  assert.match(output[0].content[0].text,/\+\/\/ edited/)
  for(const row of output.slice(1)) assert.equal(row.isError,true)
  assert.match(output.at(-1).content[0].text,/EPERM/)
  assert.deepEqual(fs.readFileSync(join(args.at(-1),name)),original)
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
  assert.equal(args.at(-1),ext)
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
  assert.match(output[5].content[0].text,/external doc/)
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
  const profile=args[args.indexOf('-p')+1]
  assert.match(profile,/\(deny network\*\)/)
  assert.doesNotMatch(profile,/mDNSResponder/)
})
