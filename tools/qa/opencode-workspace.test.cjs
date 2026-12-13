// Run on macOS outside any parent sandbox with TMPDIR set to the QA directory.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { spawnSync, execFileSync, spawn } = require('node:child_process')
// Alias electron like the other QA drivers: the package's binary may
// be absent in a fresh worktree, and i18n only needs app.getLocale().
const electronStub = join(fs.mkdtempSync(join(tmpdir(),'manta-go-electron-')),'electron.cjs')
fs.writeFileSync(electronStub,'module.exports = { app: { getLocale: () => "ja-JP" } }')
const load = require('jiti').createJiti(__filename,{fsCache:false,alias:{electron:electronStub}})
const {goWorkspace, resolveDedicatedBrowser} = load('../../src/main/opencode-workspace.ts')
const {seatbeltProfile, dependencyPath, workspacePathGuards} = load('../../src/main/seatbelt-profile.ts')
const {toolLauncher} = load('../../src/main/workspace-tools.ts')

function fixture(t) {
  const dir = fs.mkdtempSync(join(fs.realpathSync(tmpdir()),'go-tool-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const root = join(dir,'folder')
  fs.mkdirSync(root)
  return {dir,root}
}

// One long-lived MCP launcher process: sequential calls share the
// session (and its shell-mode decision), unlike invoke() batches.
function spawnLauncher(w) {
  const [exe,...args]=JSON.parse(w.env.OPENCODE_CONFIG_CONTENT).mcp.workspace.command
  const child=spawn(exe,args,{cwd:w.cwd,env:{}})
  let buf='',id=0
  const waiters=[]
  child.stdout.on('data',d=>{
    buf+=d
    let i
    while((i=buf.indexOf('\n'))>=0){ const line=buf.slice(0,i); buf=buf.slice(i+1); waiters.shift()?.(JSON.parse(line).result) }
  })
  return {
    call:(name,a)=>new Promise(res=>{ waiters.push(res); child.stdin.write(JSON.stringify({id:id++,method:'tools/call',params:{name,arguments:a}})+'\n') }),
    close:()=>child.kill()
  }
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
  // §104 addendum: a hardlinked alias makes the tree unverifiable
  // for direct execution, so the shell runs in the checked copy and
  // refuses it exactly like the read/write tools.
  for(const r of invoke(w,[['read',{path:'alias'}],['shell',{command:'cat alias'}],['write',{path:'alias',content:'bad'}]]))assert.equal(r.isError,true)
  assert.equal(fs.readFileSync(join(dir,'private'),'utf8'),'dummy')
})

test('post-verification hardlinks switch to the checked copy; ordinary-name secret-like content is the agent\'s call',
 {skip:process.env.MANTA_TEST_SEATBELT!=='1',timeout:60000}, async t=>{
  const {dir,root}=fixture(t)
  fs.writeFileSync(join(root,'note.txt'),'hello\n')
  const outside=join(dir,'outside.txt')
  fs.writeFileSync(outside,'outside-secret\n')
  const w=goWorkspace(root,join(dir,'account'),undefined,new Map())
  t.after(w.close)
  assert.equal(w.available,true,w.reason)
  const s=spawnLauncher(w)
  t.after(s.close)
  // First shell: the clean tree verifies and runs directly.
  let r=await s.call('shell',{command:'cat note.txt'})
  assert.ok(!r.isError,r.content[0].text)
  assert.match(r.content[0].text,/hello/)
  // The host then plants, outside any tool call: a hardlink to an
  // external file, an ordinary-name file holding dummy secret-like
  // content, and an in-place replacement of the file already read.
  const dummy='ghp_'+'X'.repeat(29)
  fs.linkSync(outside,join(root,'alias'))
  fs.writeFileSync(join(root,'leak.txt'),dummy+'\n')
  fs.writeFileSync(join(root,'note.txt'),'ghp_'+'Y'.repeat(29)+'\n')
  // The hardlink makes the tree unverifiable for direct execution,
  // so later commands switch to the checked copy and still refuse
  // the alias link itself.
  r=await s.call('shell',{command:'cat alias'})
  assert.equal(r.isError,true,r.content[0].text)
  assert.doesNotMatch(r.content[0].text,/outside-secret/)
  // But contents are no longer judged: the dummy secret-like files
  // under ordinary names stay readable in the copy, exactly as the
  // agent's judgement decides. (Dummy fixture text only.)
  for(const command of ['cat leak.txt','cat note.txt']){
    r=await s.call('shell',{command})
    assert.ok(!r.isError,command+': '+r.content[0].text)
    assert.match(r.content[0].text,/ghp_/)
  }
  // The trusted read tool refuses the link but not the contents.
  r=await s.call('read',{path:'alias'})
  assert.equal(r.isError,true)
  // A shell write to the alias name is created in the copy view,
  // but publishing it back is refused because the root entry still
  // exists as the hardlink (O_EXCL create): the outside file is
  // never reached through the link the copy stage refused to stage.
  r=await s.call('shell',{command:'echo pwned > alias'})
  assert.equal(r.isError,true,r.content[0].text)
  assert.equal(fs.readFileSync(outside,'utf8'),'outside-secret\n')
  assert.equal(fs.lstatSync(join(root,'alias')).ino,fs.lstatSync(outside).ino)
  r=await s.call('read',{path:'leak.txt'})
  assert.ok(!r.isError,r.content[0].text)
  assert.match(r.content[0].text,/ghp_/)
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

test('external roots under both grants, or nested across grants, fail closed at launch', t=>{
  const {dir,root}=fixture(t)
  const baseline=goWorkspace(root,join(dir,'account'),undefined,new Map())
  t.after(baseline.close)
  // Only a host that can start a workspace proves the launch-time
  // rejection reason; elsewhere the same fail-closed shape holds
  // for environment reasons and the host run covers the detail.
  if(!baseline.available)return
  const ext=join(dir,'ext'); fs.mkdirSync(ext)
  const sub=join(ext,'sub'); fs.mkdirSync(sub)
  for(const [ro,w] of [[[ext],[ext]],[[ext],[sub]],[[sub],[ext]]]){
    const rejected=goWorkspace(root,join(dir,'account'),undefined,new Map(),ro,w)
    t.after(rejected.close)
    assert.equal(rejected.available,false,JSON.stringify([ro,w]))
    assert.match(rejected.reason,/external/)
    assert.equal(JSON.parse(rejected.env.OPENCODE_CONFIG_CONTENT).mcp,undefined)
  }
})

test('writable external worker operations: write/edit/stage/publish per tree, read-only refusal', t=>{
  const {dir,root}=fixture(t)
  const extw=join(dir,'extw'), extro=join(dir,'extro')
  fs.mkdirSync(extw); fs.mkdirSync(extro)
  fs.writeFileSync(join(extw,'doc.md'),'external writable doc\n')
  fs.writeFileSync(join(extro,'doc.md'),'external readonly doc\n')
  fs.writeFileSync(join(root,'note.txt'),'workspace note\n')
  const statOf=p=>{const s=fs.lstatSync(p);return{path:p,dev:s.dev,ino:s.ino}}
  const temp=join(dir,'scratch'); fs.mkdirSync(temp)
  const policy={roots:[statOf(root),statOf(extro),{...statOf(extw),writable:true}],
    base:join(dir,'index'),temp,reader:[],records:[]}
  const launcherText=toolLauncher(policy)
  const workerSource=JSON.parse(launcherText.slice(
    launcherText.indexOf('\nconst worker=')+1+13,
    launcherText.indexOf('\nconst shellProfile=')))
  const runWorker=input=>{
    const r=spawnSync('/opt/homebrew/bin/node',['-e',workerSource],
      {input:JSON.stringify({policy,job:temp,...input}),encoding:'utf8',timeout:30000})
    assert.equal(r.status,0,r.stderr)
    return JSON.parse(r.stdout)
  }
  // Dedicated tools against the writable tree behave like the root.
  assert.match(runWorker({action:'read',a:{path:join(extw,'doc.md')}}).text,/external writable doc/)
  assert.equal(runWorker({action:'write',a:{path:join(extw,'new.md'),content:'written externally\n'}}).text,'Written')
  assert.equal(fs.readFileSync(join(extw,'new.md'),'utf8'),'written externally\n')
  assert.equal(runWorker({action:'edit',a:{path:join(extw,'doc.md'),oldString:'writable',newString:'edited'}}).text,'Edited')
  assert.match(fs.readFileSync(join(extw,'doc.md'),'utf8'),/external edited doc/)
  // The read-only tree reads but refuses writes, exactly as before.
  assert.match(runWorker({action:'read',a:{path:join(extro,'doc.md')}}).text,/external readonly doc/)
  assert.match(runWorker({action:'write',a:{path:join(extro,'evil.md'),content:'bad'}}).error,/Read-only external directory/)
  assert.equal(fs.existsSync(join(extro,'evil.md')),false)
  // Per-tree verify/stage/publish: the writable tree verifies clean,
  // stages into its own checked copy, and publishes edits/deletions
  // back, leaving the read-only tree untouched and unstaged.
  const viewDir=join(temp,'extw0'), manifestFile=join(temp,'manifest-extw0'), verifyFile=join(temp,'verify-manifest-extw0')
  assert.equal(runWorker({action:'verify',a:{},homeDir:extw,verifyFile}).text,'direct')
  assert.equal(runWorker({action:'verify',a:{},homeDir:root,verifyFile:join(temp,'verify-manifest')}).text,'direct')
  runWorker({action:'stage',a:{},homeDir:extw,viewDir,manifestFile})
  assert.equal(fs.readFileSync(join(viewDir,'doc.md'),'utf8'),'external edited doc\n')
  fs.writeFileSync(join(viewDir,'doc.md'),'copy edited\n')
  fs.unlinkSync(join(viewDir,'new.md'))
  runWorker({action:'publish',a:{},homeDir:extw,viewDir,manifestFile})
  assert.equal(fs.readFileSync(join(extw,'doc.md'),'utf8'),'copy edited\n')
  assert.equal(fs.existsSync(join(extw,'new.md')),false)
  assert.equal(fs.readFileSync(join(extro,'doc.md'),'utf8'),'external readonly doc\n')
  // A symlink escape in the writable tree flips its next verify to
  // the checked copy (host-only sub-check where links are denied).
  try{
    fs.symlinkSync(join(dir,'outside'),join(extw,'link'))
    assert.equal(runWorker({action:'verify',a:{},homeDir:extw,verifyFile}).text,'copy')
  }catch(e){
    if(e.code!=='EPERM'&&e.code!=='EACCES')throw e
  }
})

test('writable external directories share workspace read/edit/shell permissions; git pull stays blocked everywhere',
 {skip:process.env.MANTA_TEST_SEATBELT!=='1'}, t=>{
  const {dir,root}=fixture(t)
  const extw=join(dir,'extw'), extro=join(dir,'extro')
  fs.mkdirSync(extw); fs.mkdirSync(extro)
  fs.writeFileSync(join(extw,'doc.md'),'external writable doc\n')
  fs.writeFileSync(join(extro,'doc.md'),'external readonly doc\n')
  fs.writeFileSync(join(root,'.git'),'gitdir: fixture\n')
  fs.writeFileSync(join(extw,'.git'),'gitdir: fixture\n')
  fs.writeFileSync(join(root,'note.txt'),'workspace note\n')
  const w=goWorkspace(root,join(dir,'account'),undefined,new Map(),[extro],[extw])
  t.after(w.close)
  assert.equal(w.available,true,w.reason)
  const out=invoke(w,[
    ['read',{path:join(extw,'doc.md')}],
    ['write',{path:join(extw,'new.md'),content:'written externally\n'}],
    ['edit',{path:join(extw,'doc.md'),oldString:'writable',newString:'edited'}],
    ['write',{path:join(extro,'evil.md'),content:'bad'}],
    ['shell',{command:'cat "'+join(extw,'doc.md')+'"'}],
    ['shell',{command:'echo shell-made > "'+join(extw,'shell.md')+'"'}],
    ['read',{path:join(extw,'.git')}],
    ['read',{path:join(root,'.git')}],
    ['shell',{command:'git pull'}],
    ['shell',{command:'node -e "require(\'net\').connect(1,\'127.0.0.1\')"'}]
  ])
  assert.match(out[0].content[0].text,/external writable doc/)
  assert.ok(!out[1].isError,out[1].content[0].text)
  assert.equal(fs.readFileSync(join(extw,'new.md'),'utf8'),'written externally\n')
  assert.ok(!out[2].isError,out[2].content[0].text)
  assert.match(fs.readFileSync(join(extw,'doc.md'),'utf8'),/external edited doc/)
  assert.equal(out[3].isError,true,'read-only external folder refuses writes')
  assert.equal(fs.existsSync(join(extro,'evil.md')),false)
  assert.match(out[4].content[0].text,/external edited doc/,'shell reads the writable external folder directly')
  assert.ok(!out[5].isError,out[5].content[0].text)
  assert.equal(fs.readFileSync(join(extw,'shell.md'),'utf8'),'shell-made\n')
  assert.equal(out[6].isError,true,'.git is protected in the external folder too')
  assert.equal(out[7].isError,true,'.git is protected in the workspace too')
  assert.equal(out[8].isError,true,'git pull is blocked by the same .git/network restrictions as the workspace')
  assert.equal(out[9].isError,true,'network is denied')
  // A symlink makes the writable tree unverifiable for direct shell
  // execution: shell then runs against its checked copy and the
  // result is published back, while the dedicated tools keep
  // working on the real tree with per-file checks.
  const outside=join(dir,'outside.txt'); fs.writeFileSync(outside,'outside\n')
  try{ fs.symlinkSync(outside,join(extw,'link')) }catch(e){
    if(e.code==='EPERM'||e.code==='EACCES')return t.skip('symlink creation denied by the parent sandbox')
    throw e
  }
  const w2=goWorkspace(root,join(dir,'account'),undefined,new Map(),[extro],[extw])
  t.after(w2.close)
  assert.equal(w2.available,true,w2.reason)
  const launcherPath=JSON.parse(w2.env.OPENCODE_CONFIG_CONTENT).mcp.workspace.command.at(-1)
  const policy=JSON.parse(fs.readFileSync(launcherPath,'utf8').match(/^const policy=(.*)\nconst worker=/s)[1])
  const copyExt=join(policy.temp,'extw0')
  const out2=invoke(w2,[
    ['read',{path:join(extw,'link')}],
    ['read',{path:join(extw,'doc.md')}],
    ['shell',{command:'cat "'+join(copyExt,'doc.md')+'"'}],
    ['shell',{command:'echo copy-made > "'+join(copyExt,'copy.md')+'"'}],
    ['shell',{command:'cat note.txt'}],
    ['shell',{command:'git pull'}]
  ])
  assert.equal(out2[0].isError,true,'symlink escape refused by the read tool')
  assert.match(out2[1].content[0].text,/external edited doc/)
  assert.match(out2[2].content[0].text,/external edited doc/,'shell reads the checked copy of the external folder')
  assert.ok(!out2[3].isError,out2[3].content[0].text)
  assert.equal(fs.readFileSync(join(extw,'copy.md'),'utf8'),'copy-made\n','copy writes publish back to the real folder')
  assert.match(out2[4].content[0].text,/workspace note/)
  assert.equal(out2[5].isError,true,'git pull stays blocked in copy mode too')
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
  // Dummy secret-like content under an ordinary name (plain.txt) is
  // no longer refused by the read tools or the shell in the root:
  // contents are the agent's judgement. What stays blocked is
  // everything outside the granted roots, links, and name-protected
  // paths (.env) — including shell access to the external root.
  const blocked=[['read',{path:outside}],['read',{path:join(ext,'link')}],
    ['read',{path:join(root,'.env')}],
    ['shell',{command:'cat "'+join(ext,'link')+'"'}],
    ['shell',{command:'cat "'+join(ext,'plain.txt')+'"'}],
    ['shell',{command:'cat "'+join(ext,'.env')+'"'}],
    ['shell',{command:'ln "'+join(ext,'note.md')+'" copy'}]]
  const agentJudged=[['read',{path:join(root,'plain.txt')}],
    ['read',{path:join(ext,'plain.txt')}],
    ['shell',{command:'cat plain.txt'}]]
  const requests=[...reads,...agentJudged,...blocked].map(([name,a],id)=>JSON.stringify({jsonrpc:'2.0',id,
    method:'tools/call',params:{name,arguments:a}}))
  const result=spawnSync(exe,args,{cwd:w.cwd,env:{},input:requests.join('\n')+'\n',encoding:'utf8',timeout:15000})
  assert.equal(result.status,0,result.stderr)
  const messages=result.stdout.trim().split('\n').map(line=>JSON.parse(line))
  assert.equal(messages.filter(m=>m.method==='session/request_permission').length,0)
  assert.equal(messages.length,requests.length)
  for (const [id,{result:r}] of messages.entries()) {
    if (id>=reads.length+agentJudged.length) { assert.equal(r.isError,true,'protected request '+id); continue }
    if (id>=reads.length) { assert.ok(!r.isError,'agent-judged request '+id+': '+r.content[0].text); assert.match(r.content[0].text,/ghp_/); continue }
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
  // The exact allowlisted dependency code above stays readable.
  // Dummy secret-like content in the root index.mjs is no longer
  // refused (contents are the agent's judgement), while the
  // name-protected password.json, the external copy of the
  // allowlisted path, and the symlink to the external tree stay
  // refused. The symlink also makes direct execution unsafe, so
  // the shell uses the checked copy, which never stages it.
  const rest=output.slice(3)
  assert.equal(rest[0].isError,true,'external allowlisted path read')
  assert.equal(rest[1].isError,true,'external allowlisted path shell')
  assert.match(rest[2].content[0].text,/ghp_/,'root index.mjs read is agent-judged')
  assert.match(rest[3].content[0].text,/ghp_/,'root index.mjs shell is agent-judged')
  for(const [i,row] of rest.slice(4).entries())assert.equal(row.isError,true,'blocked request '+(i+4))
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
    const [first,second,...rest]=invoke(w,[
      ...[root,ext].map(path=>['read',{path:join(path,'safe {1}.txt')}]),
      ...[root,ext].flatMap(path=>['password-{0}.txt','ordinary {1}.txt'].map(file=>['read',{path:join(path,file)}]))
    ])
    for(const row of [first,second])assert.equal(row.content[0].text,'readable')
    // Name-protected password-{0}.txt stays refused in both roots;
    // ordinary {1}.txt holds only dummy secret-like text, which is
    // now the agent's judgement, so it reads back in both roots.
    const [pwRoot,ordRoot,pwExt,ordExt]=rest
    for(const row of [pwRoot,pwExt])assert.equal(row.isError,true)
    for(const row of [ordRoot,ordExt])assert.match(row.content[0].text,/ghp_/)
  }
})

test('post-launch replacements, symlinks and protected names stay outside the shell; ordinary-name content is agent-judged',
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
  const dummy='ghp_'+'X'.repeat(32)
  for(const path of [root,ext]){
    fs.writeFileSync(join(path,'change'),dummy)
    fs.symlinkSync(join(path,'visible'),join(path,'link'))
    fs.linkSync(join(path,'visible'),join(path,'alias'))
    fs.writeFileSync(join(path,'.git'),'dummy')
    fs.writeFileSync(join(path,'key.PEM'),'dummy')
  }
  // Links and name-protected paths stay refused by the read tools
  // in both roots. The in-place replaced ordinary-name file holds
  // only dummy secret-like text and now reads back: contents are
  // the agent's judgement, not a host refusal.
  const reads=invoke(w,[root,ext].flatMap(path=>['alias','link','.git','key.PEM','change'].map(file=>['read',{path:join(path,file)}])))
  for(const [i,row] of reads.entries()){
    if(i%5===4){ assert.ok(!row.isError,row.content[0].text); assert.match(row.content[0].text,/ghp_/) }
    else assert.equal(row.isError,true,row.content[0].text)
  }
  // Hardlinks, a symlink and an upper-case protected extension make
  // direct execution unsafe, so the shell runs in the checked copy:
  // links and name-protected paths stay refused there without
  // widening any grant, while the ordinary-name file is staged and
  // its dummy contents are the agent's to read or overwrite.
  const shells=invoke(w,['cat alias','cat link','cat key.PEM','cat .git','cat "'+join(ext,'visible')+'"',
    'ln -s ../outside link2','ln visible alias2','cat change','echo bad > change']
    .map(command=>['shell',{command}]))
  for(const [i,row] of shells.entries()){
    if(i<7)assert.equal(row.isError,true,'shell '+i+': '+row.content[0].text)
  }
  assert.match(shells[7].content[0].text,/ghp_/)
  assert.ok(!shells[8].isError,shells[8].content[0].text)
  assert.equal(fs.readFileSync(join(root,'change'),'utf8'),'bad\n')
  assert.equal(fs.readFileSync(join(ext,'change'),'utf8'),dummy)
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

test('shipped dependency exceptions cover the pnpm virtual-store layout',()=>{
  // pnpm places the same shipped files under
  // node_modules/.pnpm/<id>/node_modules/<pkg>/...; the exact-path
  // exceptions (and only those) must follow them there.
  const id='@radix-ui+react-password-toggle-field@1.1.0_@types+react@19.3.1'
  for(const path of [
    'node_modules/@radix-ui/react-password-toggle-field/dist/index.js',
    `node_modules/.pnpm/${id}/node_modules/@radix-ui/react-password-toggle-field/dist/index.js`,
    'node_modules/.pnpm/js-tokens@4.0.0/node_modules/js-tokens/index.js',
    'node_modules/.pnpm/app-builder-lib@26.15.3/node_modules/app-builder-lib/certs/root_certs.keychain'
  ])assert.ok(dependencyPath.test(path),path)
  for(const path of [
    'node_modules/.pnpm/@radix-ui+react-password-toggle-field@1.1.0/node_modules/@radix-ui/react-password-toggle-field/dist/password.json',
    'node_modules/.pnpm/@radix-ui+react-password-toggle-field@1.1.0/node_modules/@radix-ui/react-password-toggle-field/src/other.ts',
    'other/node_modules/.pnpm/js-tokens@4.0.0/node_modules/js-tokens/index.js'
  ])assert.equal(dependencyPath.test(path),false,path)
  for(const profile of [seatbeltProfile(),seatbeltProfile({staging:true})])
    assert.ok(profile.includes('/node_modules/([.]pnpm/[^/]+/node_modules/)?'))
})

test('generated profile exempts only legitimate pnpm store parents',()=>{
  // Executed against the SBPL text seatbeltProfile() actually
  // emits (no files or links created): every require-not regex
  // fragment is extracted from the generated profile and matched
  // against canonical paths under a stand-in ROOT. The deny rule
  // matches any path segment, so the store-id directory, its
  // node_modules child, and the scope directory must be exempted
  // for shipped packages — and for nothing else.
  const exemptPaths=[
    'node_modules/.pnpm/js-tokens@4.0.0',
    'node_modules/.pnpm/js-tokens@4.0.0/node_modules',
    'node_modules/.pnpm/js-tokens@4.0.0/node_modules/js-tokens/index.js',
    'node_modules/.pnpm/micromark-util-subtokenize@2.1.0',
    'node_modules/.pnpm/micromark-util-subtokenize@2.1.0/node_modules',
    'node_modules/.pnpm/@radix-ui+react-password-toggle-field@0.2.1',
    'node_modules/.pnpm/@radix-ui+react-password-toggle-field@0.2.1/node_modules',
    'node_modules/.pnpm/@radix-ui+react-password-toggle-field@0.2.1/node_modules/@radix-ui',
    'node_modules/.pnpm/@radix-ui+react-password-toggle-field@0.2.1/node_modules/@radix-ui/react-password-toggle-field/dist/index.js'
  ]
  const deniedPaths=[
    'node_modules/.pnpm/my-token-pkg@1.0.0',
    'node_modules/.pnpm/my-token-pkg@1.0.0/node_modules',
    'node_modules/.pnpm/my-token-pkg@1.0.0/node_modules/my-token-pkg/index.js',
    'node_modules/.pnpm/js-tokens@4.0.0/node_modules/other-pkg',
    'node_modules/.pnpm/js-tokens@4.0.0/evil.js',
    'node_modules/.pnpm/js-tokens@4.0.0/node_modules/js-tokens/secret-token.txt',
    'node_modules/.pnpm/js-tokens-evil@1.0.0',
    'node_modules/.pnpm/@radix-ui+react-password-toggle-field@0.2.1/node_modules/@evil',
    'other/.pnpm/js-tokens@4.0.0'
  ]
  for(const profile of [seatbeltProfile(),seatbeltProfile({staging:true})]){
    const fragments=[...profile.matchAll(/"\/node_modules\/([^"]+)\$"/g)].map(m=>m[1])
    assert.ok(fragments.length>10,'exception fragments extracted: '+fragments.length)
    const matchers=fragments.map(f=>new RegExp('^/wt/node_modules/'+f+'$'))
    const exempt=p=>matchers.some(re=>re.test('/wt/'+p))
    for(const p of exemptPaths)assert.ok(exempt(p),p)
    for(const p of deniedPaths)assert.equal(exempt(p),false,p)
  }
  // Setup-only file staging: a staged file inside a normal
  // package directory (stage suffix on the file only) is exempt
  // in the Setup profile, as is a staged package directory;
  // unshipped packages, arbitrary files, and the flat layout are
  // not. The Workspace profiles carry no stage exception at all.
  const setupProfile=seatbeltProfile({allowNetwork:true,allowSymlinkCreate:true,cacheWrite:true})
  const setupFragments=[...setupProfile.matchAll(/"\/node_modules\/([^"]+)\$"/g)].map(m=>m[1])
  const setupExempt=p=>setupFragments.some(f=>new RegExp('^/wt/node_modules/'+f+'$').test('/wt/'+p))
  for(const p of [
    'node_modules/.pnpm/js-tokens@4.0.0/node_modules/js-tokens/index.js_pacquet-stage_123_457_790',
    'node_modules/.pnpm/js-tokens@4.0.0/node_modules/js-tokens_pacquet-stage_123_456_789/index.js'
  ])assert.ok(setupExempt(p),p)
  for(const p of [
    'node_modules/.pnpm/other-pkg@1.0.0/node_modules/other-pkg/index.js_pacquet-stage_1_2_3',
    'node_modules/.pnpm/js-tokens@4.0.0/node_modules/js-tokens/secret-token.txt',
    'node_modules/js-tokens/index.js_pacquet-stage_123_457_790'
  ])assert.equal(setupExempt(p),false,p)
  for(const profile of [seatbeltProfile(),seatbeltProfile({staging:true})])
    assert.doesNotMatch(profile,/_pacquet-stage_/)
})

test('shipped pnpm store parents are traversable end to end (real dependency names)',t=>{
  const {dir,root}=fixture(t)
  // Real layouts from pnpm-lock.yaml: the store-id directory
  // matches no shipped pattern itself (and its encoded name trips
  // the token/password name rules), yet the shipped files below
  // it must stay reachable through every parent — in the trusted
  // worker's hidden() walk (read + stage) and in the Setup
  // content scan (workspacePathGuards) alike. Plain directories
  // only: no links are created, so this runs without Seatbelt.
  const shipped=[
    ['js-tokens@4.0.0','js-tokens/index.js'],
    ['micromark-util-subtokenize@2.1.0','micromark-util-subtokenize/index.js'],
    ['@radix-ui+react-password-toggle-field@0.2.1','@radix-ui/react-password-toggle-field/dist/index.js']
  ]
  const unshipped=['my-token-pkg@1.0.0','my-token-pkg/index.js']
  const leafOf=([id,pkg])=>join('node_modules','.pnpm',id,'node_modules',pkg)
  try{
    for(const entry of [...shipped,unshipped]){
      const leaf=leafOf(entry)
      fs.mkdirSync(join(root,leaf,'..'),{recursive:true})
      fs.writeFileSync(join(root,leaf),'fixture-code\n')
    }
  }catch(e){
    if(e.code==='EPERM'||e.code==='EACCES')return t.skip('fixture mkdir denied by the parent sandbox')
    throw e
  }
  const statOf=p=>{const s=fs.lstatSync(p);return{path:p,dev:s.dev,ino:s.ino}}
  const temp=join(dir,'scratch'); fs.mkdirSync(temp)
  const policy={roots:[statOf(root)],base:join(dir,'index'),temp,reader:[],records:[]}
  const launcherText=toolLauncher(policy)
  const workerSource=JSON.parse(launcherText.slice(
    launcherText.indexOf('\nconst worker=')+1+13,
    launcherText.indexOf('\nconst shellProfile=')))
  const runWorker=input=>{
    const r=spawnSync('/opt/homebrew/bin/node',['-e',workerSource],
      {input:JSON.stringify({policy,job:temp,...input}),encoding:'utf8',timeout:30000})
    assert.equal(r.status,0,r.stderr)
    return JSON.parse(r.stdout)
  }
  // Every parent is traversable: the worker reads each shipped
  // leaf straight through its store-id directory.
  for(const entry of shipped)
    assert.match(runWorker({action:'read',a:{path:join(root,leafOf(entry))}}).text,/fixture-code/,entry[0])
  // ...and staging keeps them, parents included.
  const viewDir=join(temp,'tree'), manifestFile=join(temp,'manifest')
  runWorker({action:'stage',a:{},homeDir:root,viewDir,manifestFile})
  for(const entry of shipped)
    assert.equal(fs.readFileSync(join(viewDir,leafOf(entry)),'utf8'),'fixture-code\n',entry[0])
  // An unshipped token-named package gets no store-id exemption:
  // its leaf stays protected in the worker and out of the copy.
  assert.ok(runWorker({action:'read',a:{path:join(root,leafOf(unshipped))}}).error)
  assert.equal(fs.existsSync(join(viewDir,leafOf(unshipped))),false)
  // The Setup scan agrees on the shipped side: no deny guards on
  // the shipped store parents or leaves. The unshipped lowercase
  // token package gets no literal guard either — checkTree only
  // adds literal denies for mixed-case aliases and api-key names,
  // and the SBPL name deny itself covers this path (pinned by the
  // generated-profile regression test below).
  const guards=workspacePathGuards([root]).guards.join('\n')
  for(const [id] of shipped){
    const idPath=join(root,'node_modules','.pnpm',id)
    assert.ok(!guards.includes(idPath),id)
  }
  assert.ok(!guards.includes(join(root,'node_modules','.pnpm',unshipped[0])))
})

test('Seatbelt allows scoped pnpm peer links but denies unrelated paths',
 {skip:process.env.MANTA_TEST_SEATBELT!=='1'}, t=>{
  const {dir,root}=fixture(t)
  const modules=join(root,'node_modules/.pnpm/@radix-ui+react-password-toggle-field@0.2.1/node_modules')
  const script=`
    set -e
    mkdir -p "$1/@radix-ui"
    ln -s ../../react@19/node_modules/react "$1/react"
    ln -s ../../../primitive@1/node_modules/@radix-ui/primitive "$1/@radix-ui/primitive"
    if touch "$1/other"; then exit 1; fi
    if touch "$1/@radix-ui/secret"; then exit 1; fi
    exit 0
  `
  const result=spawnSync('/usr/bin/sandbox-exec',[
    '-D','ROOT='+root,'-D','BASE='+dir,'-D','TEMP='+dir,
    '-p',seatbeltProfile({allowSymlinkCreate:true}),'/bin/sh','-c',script,'sh',modules
  ],{encoding:'utf8'})
  assert.equal(result.status,0,result.stderr)
  assert.ok(fs.lstatSync(join(modules,'react')).isSymbolicLink())
})

test('pnpm virtual-store layout verifies direct, resolves in the shell, and stages into the checked copy',
 {skip:process.env.MANTA_TEST_SEATBELT!=='1'}, t=>{
  const {dir,root}=fixture(t)
  // A minimal project-local pnpm layout: real package files under
  // node_modules/.pnpm/<id>/node_modules/<pkg>/, package links at
  // the top level and between packages, and a .bin entry.
  const store=join(root,'node_modules','.pnpm')
  const demoJoin=join(store,'demopkg@1.0.0','node_modules','demopkg')
  const depJoin=join(store,'dep@2.0.0','node_modules','dep')
  fs.mkdirSync(demoJoin,{recursive:true}); fs.mkdirSync(depJoin,{recursive:true})
  fs.mkdirSync(join(root,'node_modules','.bin'),{recursive:true})
  fs.writeFileSync(join(depJoin,'index.js'),"module.exports='dep-value'\n")
  fs.writeFileSync(join(demoJoin,'index.js'),"module.exports=require('dep')\n")
  fs.writeFileSync(join(root,'main.js'),"console.log(require('./node_modules/demopkg/index.js'))\n")
  try{
    fs.symlinkSync(join('..','..','dep@2.0.0','node_modules','dep'),join(store,'demopkg@1.0.0','node_modules','dep'))
    fs.symlinkSync(join('.pnpm','demopkg@1.0.0','node_modules','demopkg'),join(root,'node_modules','demopkg'))
    fs.symlinkSync(join('.pnpm','dep@2.0.0','node_modules','dep'),join(root,'node_modules','dep'))
    fs.symlinkSync(join('..','demopkg','index.js'),join(root,'node_modules','.bin','demopkg'))
  }catch(e){
    if(e.code==='EPERM'||e.code==='EACCES')return t.skip('symlink creation denied by the parent sandbox')
    throw e
  }
  // The trusted verify walk accepts pnpm package links as layout:
  // the tree verifies direct, while a top-level link retargeted
  // inside the root but outside .pnpm flips it to the checked copy.
  const statOf=p=>{const s=fs.lstatSync(p);return{path:p,dev:s.dev,ino:s.ino}}
  const temp=join(dir,'scratch'); fs.mkdirSync(temp)
  const policy={roots:[statOf(root)],base:join(dir,'index'),temp,reader:[],records:[]}
  const launcherText=toolLauncher(policy)
  const workerSource=JSON.parse(launcherText.slice(
    launcherText.indexOf('\nconst worker=')+1+13,
    launcherText.indexOf('\nconst shellProfile=')))
  const runWorker=input=>{
    const r=spawnSync('/opt/homebrew/bin/node',['-e',workerSource],
      {input:JSON.stringify({policy,job:temp,...input}),encoding:'utf8',timeout:30000})
    assert.equal(r.status,0,r.stderr)
    return JSON.parse(r.stdout)
  }
  const verifyFile=join(temp,'verify-manifest')
  assert.equal(runWorker({action:'verify',a:{},homeDir:root,verifyFile}).text,'direct')
  // Staging reconstructs the links whose targets were copied, so
  // the checked copy resolves packages exactly like the real tree.
  const viewDir=join(temp,'tree'), manifestFile=join(temp,'manifest')
  runWorker({action:'stage',a:{},homeDir:root,viewDir,manifestFile})
  assert.ok(fs.lstatSync(join(viewDir,'node_modules','demopkg')).isSymbolicLink())
  const resolved=spawnSync('/opt/homebrew/bin/node',['main.js'],{cwd:viewDir,encoding:'utf8',timeout:30000})
  assert.equal(resolved.status,0,resolved.stderr)
  assert.match(resolved.stdout,/dep-value/)
  // The .bin entry points through the reconstructed package link
  // (../demopkg/index.js) and resolves in the copy exactly like
  // the real tree: node follows the chain into the store copy and
  // resolves the inter-package link there.
  assert.ok(fs.lstatSync(join(viewDir,'node_modules','.bin','demopkg')).isSymbolicLink())
  const viaBin=spawnSync('/opt/homebrew/bin/node',['-e',"console.log(require('./node_modules/.bin/demopkg'))"],{cwd:viewDir,encoding:'utf8',timeout:30000})
  assert.equal(viaBin.status,0,viaBin.stderr)
  assert.match(viaBin.stdout,/dep-value/)
  // A package link escaping the virtual store is no longer layout.
  fs.unlinkSync(join(root,'node_modules','demopkg'))
  fs.symlinkSync(join('..','main.js'),join(root,'node_modules','demopkg'))
  assert.equal(runWorker({action:'verify',a:{},homeDir:root,verifyFile}).text,'copy')
  fs.unlinkSync(join(root,'node_modules','demopkg'))
  fs.symlinkSync(join('.pnpm','demopkg@1.0.0','node_modules','demopkg'),join(root,'node_modules','demopkg'))
  // Staging reconstructs install links only (the same shape the
  // verify walk accepts): an arbitrary relative link to a staged
  // file, an absolute link, and a package-shaped link leaving
  // the virtual store all stay out of the checked copy, while
  // the genuine package and .bin links still stage.
  fs.symlinkSync('main.js',join(root,'alias-note'))
  fs.symlinkSync(join('..','main.js'),join(root,'node_modules','evilpkg'))
  fs.symlinkSync(join(root,'main.js'),join(root,'abslink'))
  const view2=join(temp,'tree2'), manifest2=join(temp,'manifest2')
  runWorker({action:'stage',a:{},homeDir:root,viewDir:view2,manifestFile:manifest2})
  for(const name of ['alias-note','abslink'])assert.equal(fs.existsSync(join(view2,name)),false,name)
  assert.equal(fs.existsSync(join(view2,'node_modules','evilpkg')),false)
  assert.ok(fs.lstatSync(join(view2,'node_modules','demopkg')).isSymbolicLink())
  assert.ok(fs.lstatSync(join(view2,'node_modules','.bin','demopkg')).isSymbolicLink())
  // Shell execution reads through the links (the negative links
  // above put the tree in the checked copy) and Node resolves
  // the inter-package link inside the virtual store.
  const w=goWorkspace(root,join(dir,'account'),undefined,new Map())
  t.after(w.close)
  assert.equal(w.available,true,w.reason)
  const [cat,run]=invoke(w,[['shell',{command:'cat node_modules/demopkg/index.js'}],['shell',{command:'node main.js'}]])
  assert.match(cat.content[0].text,/require\('dep'\)/)
  assert.ok(!run.isError,run.content[0].text)
  assert.match(run.content[0].text,/dep-value/)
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
  // The Setup variant (cacheWrite-gated staging exceptions and
  // staged-data deny) must parse as SBPL too.
  const setupProfile = seatbeltProfile({allowNetwork:true,allowSymlinkCreate:true,cacheWrite:true})
  const sr = spawnSync('/usr/bin/sandbox-exec',[...params,'-D','CACHE='+dir,'-p',setupProfile,'/bin/true'],{encoding:'utf8',timeout:10000})
  assert.doesNotMatch(String(sr.stderr),/syntax error/)
})

test('dedicated headless_check tool runs fixed operations only, with no shell browser grants', t=>{
  const {dir,root} = fixture(t)
  const temp = join(dir,'scratch'); fs.mkdirSync(temp)
  const base = join(dir,'index'); fs.mkdirSync(base)
  const fakeShell = join(dir,'chrome-headless-shell')
  const record = fakeShell + '.record.jsonl'
  const fakeSource = String.raw`#!/opt/homebrew/bin/node
const fs=require('node:fs')
const rec=o=>fs.appendFileSync(process.argv[1]+'.record.jsonl',JSON.stringify(o)+'\n')
rec({argv:process.argv.slice(2)})
const input=fs.createReadStream(null,{fd:3})
const output=fs.createWriteStream(null,{fd:4})
let buffer=Buffer.alloc(0)
const state={filled:null,width:1280,height:800}
function png(w,h){const b=Buffer.alloc(60000);b.set([137,80,78,71,13,10,26,10],0);b.writeUInt32BE(w,16);b.writeUInt32BE(h,20);return b}
function send(obj){output.write(Buffer.from(JSON.stringify(obj)+'\0'))}
function respond(msg,result){send({id:msg.id,result:result===undefined?{}:result})}
function pause(sessionId,url,i){send({method:'Fetch.requestPaused',sessionId,params:{requestId:'r'+i,request:{url}}})}
input.on('data',chunk=>{
  buffer=Buffer.concat([buffer,chunk])
  let idx
  while((idx=buffer.indexOf(0))>=0){
    const raw=buffer.subarray(0,idx).toString('utf8')
    buffer=buffer.subarray(idx+1)
    if(!raw.trim())continue
    const msg=JSON.parse(raw)
    rec({cdp:msg.method,params:msg.params,sessionId:msg.sessionId||null})
    const ex=msg.params&&msg.params.expression||''
    if(msg.method==='Target.createTarget')respond(msg,{targetId:'t1'})
    else if(msg.method==='Target.attachToTarget')respond(msg,{sessionId:'s1'})
    else if(msg.method==='Page.navigate'){
      const urls=['https://manta.invalid/index.html','https://manta.invalid/assets/app.js','https://manta.invalid/../secret','https://evil.example/x']
      if(String(msg.params.url).includes('manta.invalid')){
        // Emit the paused requests, then answer the navigation a
        // beat later (a real browser's load waits for the responses).
        urls.forEach((u,i)=>pause('s1',u,i))
        setTimeout(()=>respond(msg,{frameId:'f1'}),50)
      }else respond(msg,{frameId:'f1'})
    }
    else if(msg.method==='Runtime.evaluate'){
      let value=null
      if(ex.includes('el.value=')){
        const m=/el\.value=((?:"(?:\\.|[^"\\])*"))/.exec(ex)
        state.filled=m?JSON.parse(m[1]):null
        value=state.filled
      }
      else if(ex.includes('getBoundingClientRect'))value={x:160,y:60}
      else if(ex.includes('data-usage-bar'))value={bars:1,widthPercent:'85%',fillClass:'x',fillColor:'rgb(1, 2, 3)',text:'85%'}
      else if(ex.includes('getElementById("box")'))value='clicked:'+state.filled
      else if(ex.includes('readyState'))value='complete'
      respond(msg,{result:{type:value&&typeof value==='object'?'object':typeof value,value}})
    }
    else if(msg.method==='Emulation.setDeviceMetricsOverride'){state.width=msg.params.width;state.height=msg.params.height;respond(msg)}
    else if(msg.method==='Page.captureScreenshot')respond(msg,{data:png(state.width,state.height).toString('base64')})
    else if(msg.method==='Browser.close'){respond(msg);setTimeout(()=>process.exit(0),20)}
    else respond(msg)
  }
})
`
  fs.writeFileSync(fakeShell,fakeSource,{mode:0o755})
  const readRecords=()=>fs.existsSync(record)?fs.readFileSync(record,'utf8').trim().split('\n').filter(Boolean).map(l=>JSON.parse(l)):[]
  const rootStat = fs.lstatSync(root)
  const policy = {roots:[{path:root,dev:rootStat.dev,ino:rootStat.ino}],base,temp,reader:[],records:[],browser:{shell:fakeShell}}
  const launcherText = toolLauncher(policy)
  // The ordinary shell keeps the plain profile: no browser -D params,
  // no browser env injected into shell children.
  assert.ok(launcherText.includes(JSON.stringify(seatbeltProfile())))
  assert.doesNotMatch(launcherText,/BROWSER=|HEADLESS_SHELL:policy\.browser|policy\.browser\.pwcore/)
  assert.ok(launcherText.includes('install-headless-shell.cjs'),'recovery guidance is compiled into the launcher')
  // §104 addendum: direct execution only after the trusted verify
  // walk; anything else uses the checked copy (stage/publish), and
  // no grant is widened either way.
  assert.ok(launcherText.includes('const directProfile = shellProfile +'))
  assert.ok(launcherText.includes("shellModes.set(h,verdict==='direct'?'direct':'copy')"))
  assert.match(launcherText,/checked\('stage',policy\.temp,/)
  assert.match(launcherText,/checked\('publish',policy\.temp,/)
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
  assert.equal(data.png, undefined, 'image is a separate content part, not text JSON')
  const checkImg = ok.content.find(p=>p.type==='image')
  assert.ok(checkImg && checkImg.mimeType==='image/png')
  const png = Buffer.from(checkImg.data,'base64')
  assert.equal(png.length,60000, 'image larger than the old 64000-char text slice still arrives intact')
  assert.deepEqual([...png.subarray(0,8)],[137,80,78,71,13,10,26,10])
  assert.equal(png.readUInt32BE(16),800); assert.equal(png.readUInt32BE(20),480)
  const records = readRecords()
  const launched = records.find(r=>r.argv)
  assert.ok(launched,'fake shell was spawned')
  assert.ok(launched.argv.includes('--remote-debugging-pipe'),'DevTools pipe transport')
  assert.ok(!launched.argv.includes('--no-sandbox'),'Chromium sandbox stays on')
  const profileArg = launched.argv.find(a=>a.startsWith('--user-data-dir='))
  assert.ok(profileArg && profileArg.startsWith('--user-data-dir='+temp+'/operation-'),'dedicated profile under job temp: '+(profileArg||''))
  const cdp = records.filter(r=>r.cdp)
  assert.ok(cdp.some(r=>r.cdp==='Emulation.setDeviceMetricsOverride'&&r.params.width===800&&r.params.height===480))
  const nav = cdp.find(r=>r.cdp==='Page.navigate')
  assert.ok(nav); assert.ok(decodeURIComponent(nav.params.url).includes('id="text"'))
  assert.ok(!decodeURIComponent(nav.params.url).includes('hi-83'),'caller text is never interpolated into the page')
  assert.ok(cdp.some(r=>r.cdp==='Fetch.enable'),'all requests intercepted')
  const fill = cdp.find(r=>r.cdp==='Runtime.evaluate'&&String(r.params.expression).includes('el.value='))
  assert.ok(fill && fill.params.expression.includes('"hi-83"'),'fill carries the caller text as a value only')
  assert.ok(cdp.some(r=>r.cdp==='Input.dispatchMouseEvent'&&r.params.type==='mousePressed'&&r.params.x===160&&r.params.y===60))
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
  assert.equal(usageData.width,1280); assert.equal(usageData.height,800)
  assert.equal(usageData.png, undefined)
  const usageImg = usageOk.content.find(p=>p.type==='image')
  assert.ok(usageImg && usageImg.mimeType==='image/png')
  const usagePng = Buffer.from(usageImg.data,'base64')
  assert.equal(usagePng.length,60000)
  assert.deepEqual([...usagePng.subarray(0,8)],[137,80,78,71,13,10,26,10])
  assert.equal(usagePng.readUInt32BE(16),1280); assert.equal(usagePng.readUInt32BE(20),800)
  const all = readRecords()
  const init = all.filter(r=>r.cdp==='Page.addScriptToEvaluateOnNewDocument')
  assert.ok(init.length && init.at(-1).params.source.includes('usageCheckMock') && init.at(-1).params.source.includes('(85)'))
  assert.ok(init.at(-1).params.source.includes("manta.usage.popoverMode"),'mock seeds verbose density so the real bar renders (compact has no bar)')
  assert.ok(all.some(r=>r.cdp==='Page.navigate'&&r.params.url==='https://manta.invalid/index.html'))
  assert.ok(all.some(r=>r.cdp==='Runtime.evaluate'&&String(r.params.expression).includes('[data-usage-bar]')))
  const fulfilled = all.filter(r=>r.cdp==='Fetch.fulfillRequest').map(r=>r.params.requestId).sort()
  const failedReq = all.filter(r=>r.cdp==='Fetch.failRequest').map(r=>r.params.requestId).sort()
  assert.deepEqual(fulfilled,['r0','r1'])
  assert.deepEqual(failedReq,['r2','r3'])
  const badPercent = runTool({percent:'101'},policy,'headless_usage_check')
  assert.equal(badPercent.isError,true)
  // A workspace root without a built renderer fails fast with the
  // real reason instead of an aborted navigation (host PR5 finding).
  const emptyRoot = join(dir,'empty-root'); fs.mkdirSync(emptyRoot)
  const noRenderer = runTool({percent:'85'},{roots:[{path:emptyRoot,dev:rootStat.dev,ino:rootStat.ino}],base,temp,reader:[],records:[],browser:{shell:fakeShell}},'headless_usage_check')
  assert.equal(noRenderer.isError,true)
  assert.match(noRenderer.content[0].text,/built renderer not found/)
  // Invalid text and a missing browser both fail closed, with no launch.
  const before = readRecords().length
  const bad = runTool({text:'a\nb'})
  assert.equal(bad.isError,true)
  const none = runTool({text:'x'},{roots:policy.roots,base,temp,reader:[],records:[]})
  assert.equal(none.isError,true)
  assert.match(none.content[0].text,/unavailable/)
  assert.match(none.content[0].text,/install-headless-shell\.cjs/)
  assert.equal(readRecords().length,before,'no shell was spawned for rejected calls')
})

test('dedicated headless_check renders the fixed page on a host with a verified shell',
 {skip:process.env.MANTA_TEST_SEATBELT!=='1'}, t=>{
  const {root,dir} = fixture(t)
  const w = goWorkspace(root,join(dir,'account'),undefined,new Map())
  t.after(w.close)
  assert.equal(w.available,true,w.reason)
  const [r] = invoke(w,[['headless_check',{text:'rendered-83'}]])
  if (r.isError) {
    // Only a missing dedicated shell may skip; any other failure
    // (navigation, rendering, protocol) fails the test.
    if (/dedicated headless shell unavailable/.test(r.content[0].text)) return t.skip('dedicated headless shell not installed on this host: pnpm run qa:install-headless-shell')
    throw new Error(r.content[0].text)
  }
  const data = JSON.parse(r.content[0].text)
  assert.equal(data.state,'clicked:rendered-83')
  assert.equal(data.width,800); assert.equal(data.height,480)
  const img = r.content.find(p=>p.type==='image')
  assert.ok(img && img.mimeType==='image/png', 'screenshot arrives as an image content part')
  const png = Buffer.from(img.data,'base64')
  assert.deepEqual([...png.subarray(0,8)],[137,80,78,71,13,10,26,10])
  assert.equal(png.readUInt32BE(16),800); assert.equal(png.readUInt32BE(20),480)
})

test('dedicated browser resolution trusts only owned install and Playwright cache shells', t=>{
  const {dir,root} = fixture(t)
  const home = join(dir,'home')
  const manhome = join(dir,'.manta')
  fs.mkdirSync(manhome,{recursive:true})
  const manhomeReal = fs.realpathSync(manhome)
  const rootReal = fs.realpathSync(root)
  const suffix = process.arch === 'x64' ? 'mac-x64' : 'mac-arm64'
  const exec = p => { fs.mkdirSync(join(p,'..'),{recursive:true}); fs.writeFileSync(p,'fake'); fs.chmodSync(p,0o755); return p }
  const cacheShell = rev => join(home,'Library/Caches/ms-playwright','chromium_headless_shell-'+rev,'chrome-headless-shell-'+suffix,'chrome-headless-shell')
  const ownedShell = join(manhome,'tools/chrome-headless-shell',suffix,'158.0.8127.88/chrome-headless-shell')
  exec(cacheShell(1255))
  exec(ownedShell)
  // The Manta-owned install wins over the Playwright cache.
  let found = resolveDedicatedBrowser(rootReal,null,manhomeReal,home)
  assert.ok(found,'owned install resolves')
  assert.equal(found.shell, fs.realpathSync(ownedShell))
  assert.equal(found.pwcore, undefined,'no playwright-core is consulted any more (#98)')
  // Without it, the highest cache revision wins; no revision pairing
  // with a playwright-core copy is required.
  fs.rmSync(ownedShell)
  exec(cacheShell(9999))
  found = resolveDedicatedBrowser(rootReal,null,manhomeReal,home)
  assert.ok(found)
  assert.equal(found.shell, fs.realpathSync(cacheShell(9999)))
  // Environment variables are ignored entirely.
  const envShell = join(dir,'chrome-headless-shell'); fs.writeFileSync(envShell,'fake')
  process.env.HEADLESS_SHELL = envShell
  t.after(()=>delete process.env.HEADLESS_SHELL)
  fs.rmSync(join(home,'Library/Caches/ms-playwright'),{recursive:true,force:true})
  assert.equal(resolveDedicatedBrowser(rootReal,null,manhomeReal,home),undefined)
  // A non-executable cache file is not a shell.
  exec(cacheShell(1255)); fs.chmodSync(cacheShell(1255),0o644)
  assert.equal(resolveDedicatedBrowser(rootReal,null,manhomeReal,home),undefined)
  // A symlinked owned binary escaping the owned root is not trusted;
  // resolution falls through to the cache instead.
  fs.chmodSync(cacheShell(1255),0o755)
  const outside = join(dir,'outside-shell'); fs.writeFileSync(outside,'fake'); fs.chmodSync(outside,0o755)
  fs.mkdirSync(join(ownedShell,'..'),{recursive:true})
  try {
    fs.symlinkSync(outside, ownedShell)
    found = resolveDedicatedBrowser(rootReal,null,manhomeReal,home)
    assert.ok(found)
    assert.equal(found.shell, fs.realpathSync(cacheShell(1255)))
  } catch (e) {
    // A parent Seatbelt (no symlink-create grant) cannot stage this
    // fixture here; the host run exercises it.
    if (e.code !== 'EPERM' && e.code !== 'EACCES') throw e
  }
  // A worker root covering the owned tree rejects the owned shell.
  fs.rmSync(ownedShell,{force:true})
  exec(ownedShell)
  fs.rmSync(cacheShell(1255),{recursive:true,force:true})
  fs.rmSync(cacheShell(9999),{recursive:true,force:true})
  assert.equal(resolveDedicatedBrowser(manhomeReal,null,manhomeReal,home),undefined)
})

test('dedicated headless_usage_check renders the actual usage bar on a host with a verified shell',
 {skip:process.env.MANTA_TEST_SEATBELT!=='1'}, t=>{
  const {root,dir} = fixture(t)
  // The tool serves the checked built renderer from the workspace
  // root's out/renderer (Orca's fixture server needs no build because
  // Vite serves its sources; Manta's fixed tool serves no dev server).
  // Stage this checkout's build into the fixture root, exactly as a
  // built worker tree would contain it.
  const repoRenderer = join(__dirname,'..','..','out','renderer')
  if (!fs.existsSync(join(repoRenderer,'index.html'))) throw new Error('built renderer not found at '+repoRenderer+': run pnpm run build first')
  fs.mkdirSync(join(root,'out'),{recursive:true})
  fs.cpSync(repoRenderer, join(root,'out','renderer'), {recursive:true})
  const w = goWorkspace(root,join(dir,'account'),undefined,new Map())
  t.after(w.close)
  assert.equal(w.available,true,w.reason)
  const [r] = invoke(w,[['headless_usage_check',{percent:'85'}]])
  if (r.isError) {
    // Only a missing dedicated shell may skip; any other failure
    // (navigation, rendering, protocol) fails the test.
    if (/dedicated headless shell unavailable/.test(r.content[0].text)) return t.skip('dedicated headless shell not installed on this host: pnpm run qa:install-headless-shell')
    throw new Error(r.content[0].text)
  }
  const data = JSON.parse(r.content[0].text)
  assert.equal(data.percent,85)
  assert.ok(data.usage.bars>=1)
  assert.equal(data.usage.widthPercent,'85%')
  const img = r.content.find(p=>p.type==='image')
  assert.ok(img && img.mimeType==='image/png', 'screenshot arrives as an image content part')
  const png = Buffer.from(img.data,'base64')
  assert.deepEqual([...png.subarray(0,8)],[137,80,78,71,13,10,26,10])
  assert.equal(png.readUInt32BE(16),1280); assert.equal(png.readUInt32BE(20),800)
})
