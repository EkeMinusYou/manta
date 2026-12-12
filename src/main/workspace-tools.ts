import { dependencyPath, seatbeltProfile } from './seatbelt-profile'

// Only the fixed launcher runs outside Seatbelt. The workspace reader and
// user shell are siblings: sandbox-exec cannot install a second profile from
// inside the first one. Never give the shell the reader's root grants.
export interface ToolPolicy {
  roots: { path: string; dev: number; ino: number }[]
  base: string
  temp: string
  reader: string[]
  records: string[]
  /** Host-verified dedicated headless shell for the fixed headless_check
   * tool only. It never reaches the shell profile or shell environment. */
  browser?: { shell: string; pwcore: string }
}

export function toolLauncher(policy: ToolPolicy): string {
  return 'const policy=' + JSON.stringify(policy) +
    '\nconst worker=' + JSON.stringify(worker) +
    '\nconst shellProfile=' + JSON.stringify(seatbeltProfile()) + '\n' + launcher
}

const launcher = String.raw`
const fs=require('node:fs'), path=require('node:path'), cp=require('node:child_process')
const fields = {
  read:['path'], list:['path'], glob:['pattern','path'], grep:['pattern','path'],
  write:['path','content'], edit:['path','oldString','newString'], shell:['command'], diff:[], headless_check:['text'], headless_usage_check:['percent']
}
const tools = Object.entries(fields).map(([name,keys])=>({
  name, description: name==='shell' ? 'Run offline inside a checked copy. Use relative paths. External folders are available via read/list/grep/glob only.' :
    name==='diff' ? 'Compare tracked source with the verified Git index snapshot.' :
    name==='headless_check' ? 'Render a fixed local test page in the dedicated sandboxed headless shell: fill, click and screenshot it. No scripts, URLs, network or host files; the only input is optional text.' :
    name==='headless_usage_check' ? 'Render the built app with fixed mock usage data in the dedicated sandboxed headless shell and report the actual usage bar. No real accounts, network or host files beyond checked built renderer assets; the only input is an optional percent.' : name+' in the workspace',
  inputSchema:{type:'object',additionalProperties:false,properties:Object.fromEntries(keys.map(k=>[k,{type:'string'}])),
    required:keys.filter(k=>!(name==='headless_check'&&k==='text')&&!(name==='headless_usage_check'&&k==='percent')&&(k!=='path'||['read','edit','write'].includes(name)))}
}))
// Fixed-operation dedicated verification. No caller script, selector,
// URL or path is accepted: pages are constants or the checked built
// renderer, requests outside that are aborted, the profile is a fresh
// directory under the job temp dir, and Chromium's own sandbox is
// mandatory (never retry without it).
function usageCheckMock(percent) {
  var bot={id:'b1',name:'Studio',folder:'Studio',agent:'codex',account:'demo',loginStatus:{loggedIn:true},identity:null,avatar:null,purpose:'check',latestLine:null,paused:false,firstRun:false,createdAt:new Date(0).toISOString(),workers:[],tools:[],boundProject:null,boundProjectRef:null,disabledSkills:[],skillProjects:[],notifications:{},permissionMode:'ask',model:null,effort:null}
  var account={provider:'codex',name:'demo',displayName:'DEMO',loginStatus:{loggedIn:true},referencingBots:[]}
  var usage={provider:'codex',account:'demo',readAt:new Date().toISOString(),source:'live',windows:[{label:'5時間',usedPercent:percent,resetsAt:new Date(Date.now()+3600000).toISOString(),status:null,scoped:false}],plan:'demo',resetCredits:null,resetCreditExpiresAt:null,creditBalance:null,spendBalance:null,error:null}
  var data={listBots:[bot],listAccounts:[account],getLanguage:{language:'ja',locale:'ja-JP'},getUsagePercentageDisplay:'used',getHostAppearance:{theme:'dark',appFontFamily:'',reduceVisualEffects:true},getPanelWidth:220,getSidebarWidth:220,getChatPermission:'ask',getBotsEnabled:true,getPermissionRules:[],getBotMemory:null,getMemoryUpkeep:null,getLookAround:null,getAgentAvailability:{available:true},getBotAvatarData:null,getComposerCatalog:{models:[],efforts:[],modelChoice:null,commands:[],skills:[]},getHistory:[],getModelCatalog:{models:[],source:'live',efforts:[]},getOrchestrationSettings:{maxWorkerDepth:4},listDispatches:[],listWorkers:[],listItems:{items:[],corruptCount:0}}
  window.manta=new Proxy({},{get:function(_,k){
    if(typeof k==='string'&&k.indexOf('on')===0)return function(){return function(){}}
    return function(){ if(k==='getAccountUsage')return Promise.resolve(usage); if(k in data)return Promise.resolve(data[k]); if(typeof k==='string'&&k.indexOf('list')===0)return Promise.resolve([]); return new Promise(function(){}) }
  }})
}
function usageExtract() {
  var bar=document.querySelector('[data-usage-bar]')
  if(!bar)return null
  var fill=bar.firstElementChild
  var strip=document.querySelector('.usage-strip')
  return {bars:document.querySelectorAll('[data-usage-bar]').length,widthPercent:fill?fill.style.width:null,fillClass:fill?fill.className:null,fillColor:fill?getComputedStyle(fill).backgroundColor:null,text:strip?strip.innerText:''}
}
function rendererAsset(rel) {
  if(!/^(index\.html|assets\/[A-Za-z0-9._-]+)$/.test(rel))return null
  var root=policy.roots[0].path
  var base=fs.realpathSync(path.join(root,'out','renderer'))
  var file=path.join(base,rel)
  var st=fs.lstatSync(file,{throwIfNoEntry:false})
  if(!st||!st.isFile()||st.isSymbolicLink()||st.nlink!==1||st.size>8*1024*1024)return null
  var real=fs.realpathSync.native(file)
  if(!real.startsWith(base+'/')&&real!==base)return null
  return real
}
async function launchDedicated(tmp) {
  if(!policy.browser)throw Error('dedicated headless shell unavailable')
  const {chromium}=require(policy.browser.pwcore)
  const profile=fs.mkdtempSync(path.join(tmp,'profile-'))
  const context=await chromium.launchPersistentContext(profile,{executablePath:policy.browser.shell,headless:true,chromiumSandbox:true,args:['--disable-background-networking','--disable-sync','--disable-extensions','--disable-gpu']})
  const page=context.pages()[0]||await context.newPage()
  return {context,page,profile}
}
async function headlessCheck(text,tmp) {
  if(!policy.browser)throw Error('dedicated headless shell unavailable')
  if(text!==undefined&&(text.length>64||/[\x00-\x1f\x7f]/.test(text)))throw Error('Invalid headless text')
  const html='<!doctype html>\n<meta charset="utf-8">\n<title>headless-check</title>\n<style>body{margin:0;font:20px system-ui;background:#fff;color:#111}#box{width:320px;height:120px;background:rgb(200,30,30)}input,button{font-size:20px}</style>\n<div id="box">before</div>\n<input id="text" placeholder="type here">\n<button id="go" type="button">paint</button>\n<script>document.getElementById("go").addEventListener("click",()=>{var b=document.getElementById("box");b.textContent="clicked:"+document.getElementById("text").value;b.style.background="rgb(30,160,60)"})</script>\n'
  const {context,page,profile}=await launchDedicated(tmp)
  try {
    await page.route('**/*',route=>route.abort())
    await page.setViewportSize({width:800,height:480})
    await page.setContent(html)
    await page.locator('#text').fill(text||'rendered')
    await page.locator('#go').click()
    const state=await page.locator('#box').innerText()
    const shot=path.join(profile,'render.png')
    await page.screenshot({path:shot,animations:'disabled'})
    const png=fs.readFileSync(shot)
    if(png.length<24||![137,80,78,71,13,10,26,10].every((v,i)=>png[i]===v))throw Error('headless screenshot is not a PNG')
    return JSON.stringify({state,width:png.readUInt32BE(16),height:png.readUInt32BE(20),bytes:png.length,png:png.toString('base64')})
  } finally { await context.close().catch(()=>{}) }
}
async function headlessUsageCheck(percentText,tmp) {
  if(!policy.browser)throw Error('dedicated headless shell unavailable')
  if(percentText!==undefined&&!/^\d{1,3}$/.test(percentText))throw Error('Invalid usage percent')
  const percent=percentText===undefined?85:Number(percentText)
  if(percent>100)throw Error('Invalid usage percent')
  const {context,page,profile}=await launchDedicated(tmp)
  try {
    await page.route('**/*',async(route)=>{
      var url
      try { url=new URL(route.request().url()) } catch { return route.abort() }
      if(url.hostname!=='manta.invalid')return route.abort()
      var rel=url.pathname.replace(/^\//,'')
      var file=rendererAsset(rel)
      if(!file)return route.abort()
      var type=rel.endsWith('.html')?'text/html':rel.endsWith('.js')?'text/javascript':rel.endsWith('.css')?'text/css':rel.endsWith('.svg')?'image/svg+xml':rel.endsWith('.png')?'image/png':rel.endsWith('.woff2')?'font/woff2':'application/octet-stream'
      return route.fulfill({path:file,contentType:type})
    })
    await page.setViewportSize({width:1280,height:800})
    await page.addInitScript(usageCheckMock,percent)
    await page.goto('https://manta.invalid/index.html')
    await page.waitForSelector('[data-usage-bar]',{timeout:15000})
    const usage=await page.evaluate(usageExtract)
    if(!usage||usage.bars<1)throw Error('usage bar did not render')
    const shot=path.join(profile,'render.png')
    await page.screenshot({path:shot,animations:'disabled'})
    const png=fs.readFileSync(shot)
    if(png.length<24||![137,80,78,71,13,10,26,10].every((v,i)=>png[i]===v))throw Error('headless screenshot is not a PNG')
    return JSON.stringify({percent,usage,width:png.readUInt32BE(16),height:png.readUInt32BE(20),bytes:png.length,png:png.toString('base64')})
  } finally { await context.close().catch(()=>{}) }
}
async function call(name,a) {
  const tool=tools.find(t=>t.name===name)
  if(!tool || !a || Object.keys(a).some(k=>!fields[name].includes(k)||typeof a[k]!=='string'||a[k].includes('\0')) ||
    tool.inputSchema.required.some(k=>typeof a[k]!=='string')) throw Error('Invalid workspace request')
  const job=fs.mkdtempSync(path.join(policy.temp,'operation-'))
  const view=path.join(job,'tree'), tmp=path.join(job,'tmp')
  const options={env:{...process.env,HOME:tmp,TMPDIR:tmp},timeout:120000,maxBuffer:1024*1024,encoding:'utf8'}
  function checked(action) {
    const input=JSON.stringify({policy,job,action,a})
    const r=cp.spawnSync('/usr/bin/sandbox-exec',[...policy.reader.map(x=>x==='TEMP='+policy.temp?'TEMP='+job:x),'/opt/homebrew/bin/node','-e',worker],{...options,input})
    if(r.status!==0)throw Error('Workspace validation process failed')
    const result=JSON.parse(r.stdout)
    if(result.error) throw Error(result.error)
    return result.text
  }
  try {
    fs.mkdirSync(tmp)
    if(name==='headless_check')return await headlessCheck(a.text,tmp)
    if(name==='headless_usage_check')return await headlessUsageCheck(a.percent,tmp)
    if(name!=='shell')return checked(name)
    checked('stage')
    const r=cp.spawnSync('/usr/bin/sandbox-exec',['-D','ROOT='+view,'-D','TEMP='+tmp,'-D','BASE='+tmp,
      '-p',shellProfile,'/bin/sh','-c',a.command],{...options,cwd:view,stdio:['ignore','pipe','pipe']})
    if(r.error||r.signal)throw Error('Workspace shell interrupted')
    checked('publish')
    const text=(r.stdout||'')+(r.stderr||'')
    if(r.status!==0)throw Error('Exit '+r.status+' '+text)
    return text
  } finally { fs.rmSync(job,{recursive:true,force:true}) }
}
let queue=Promise.resolve()
require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
  queue=queue.then(async()=>{
    let id,result
    try {
      const frame=JSON.parse(line)
      id=frame.id
      if(id==null)return
      const {method,params}=frame
      if(method==='initialize') result={protocolVersion:params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:'workspace',version:'2'}}
      else if(method==='tools/list') result={tools}
      else if(method==='ping') result={}
      else if(method==='tools/call') result={content:[{type:'text',text:(await call(params.name,params.arguments||{})).slice(0,64000)||'OK'}]}
      else throw Error('Unsupported workspace method')
    } catch(e) { result={isError:true,content:[{type:'text',text:String(e).slice(0,64000)}]} }
    console.log(JSON.stringify({id,jsonrpc:'2.0',result}))
  }).catch(()=>{})
})
`

// All filesystem operations against the registered roots take place here.
// No shell, checkout code, rc files or project tools run under this profile.
const worker = String.raw`
const fs=require('node:fs'), path=require('node:path'), cp=require('node:child_process')
const {policy,job,action,a}=JSON.parse(fs.readFileSync(0,'utf8'))
const {roots,records,base}=policy, root=roots[0].path
const view=path.join(job,'tree'), manifest=path.join(job,'manifest')
const dependency=new RegExp(${JSON.stringify(dependencyPath.source)})
const flags=0x20000000|fs.constants.O_NONBLOCK // Darwin O_NOFOLLOW_ANY, including ancestors
const identity=s=>[s.dev,s.ino,s.size,s.ctimeMs,s.mtimeMs,s.mode].join(':')
const area=p=>p===root?'workspace':'external directory'
function fail(reason){throw Object.assign(Error(reason),{safe:true})}
function pin(home) {
  const expected=roots.find(r=>r.path===home)
  const stat=fs.lstatSync(home,{throwIfNoEntry:false})
  if(!stat?.isDirectory()||stat.dev!==expected.dev||stat.ino!==expected.ino||fs.realpathSync.native(home)!==home)
    fail(area(home)+': root replaced')
  return expected
}
function hidden(home,rel) {
  if(home===root && records.includes(rel.split('/')[0]))return true
  let parent=''
  for(const part of rel.split('/')){
    parent=parent?parent+'/'+part:part
    if(home===root&&(dependency.test(parent)||/^src\/main\/(keychain|agy-keychain(-message)?)\.ts$/.test(parent)))continue
    if(/^\.(env|git|ssh|aws|gnupg|config|docker|npmrc|netrc|pypirc|opencode|claude|codex|kube|azure|manta|local)/i.test(part)||
      /(secret|credential|password|passwd|token|api[-_]?key|private[-_]?key|service[-_]?account|kubeconfig|keychain|oauth|\.env|\.(pem|p12|pfx|key|jks|kdbx|keystore|keytab|der|crt|cer|mobileprovision|sqlite3?|db|tfstate|tfvars)$)/i.test(part)||
      /^(id_(rsa|ecdsa|ed25519|dsa)|auth\.json|bot\.json|session\.json|conversation\.jsonl)/i.test(part))return true
  }
  return rel==='node_modules/app-builder-lib/certs/root_certs.keychain'
}
function secret(bytes,rel){
  // latin1 preserves byte boundaries in native modules without decoding
  // hundreds of MB of binary data as UTF-8. Always inspect key material.
  if((dependency.test(rel)||rel==='src/main/keychain.ts')&&
    (bytes.length>1048576||(!rel.endsWith('.png')&&bytes.includes(0))))return true
  const text=bytes.toString('latin1')
  if(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----|(?:gh[pousr]_|github_pat_|xox[baprs]-)[\w-]{16,}/i.test(text)||
    /(?:AKIA|ASIA)[A-Z0-9]{16}/.test(text))return true
  // Also check the formerly unscanned binaries and dependencies. Match
  // identifiers at token boundaries there (e.g. CSS mask- and task-list).
  const bundled=/^out\/renderer\/assets\/(emacs-lisp|wolfram|wasm)-[\w-]+[.]js$/.test(rel)
  if(bundled||(rel.split('/').includes('node_modules')&&!dependency.test(rel))||bytes.includes(0)||bytes.length>1048576)
    return /(?:^|[^\w-])(?:sk-[\w-]{16,}|(?:AKIA|ASIA)[A-Z0-9]{16})/i.test(text)
  const plain=rel==='package-lock.json'?text.replace(/^ *"integrity": "sha512-[A-Za-z0-9+/]{86}==",?$/gm,''):text
  return /(?:AKIA|ASIA)[A-Z0-9]{16}|sk-[\w-]{16,}/i.test(plain)
}
function open(home,rel,mode,fn) {
  if(hidden(home,rel))fail(area(home)+': protected path')
  const file=path.join(home,rel)
  const fd=fs.openSync(file,flags|mode,0o600)
  try {
    const stat=fs.fstatSync(fd)
    if(!stat.isFile()||stat.nlink!==1||stat.dev!==pin(home).dev||identity(stat)!==identity(fs.lstatSync(file)))
      fail(area(home)+': link or replacement')
    const bytes=fs.readFileSync(fd)
    if(identity(fs.fstatSync(fd))!==identity(stat)||identity(fs.lstatSync(file))!==identity(stat))
      fail(area(home)+': file replaced')
    if(secret(bytes,rel))fail(area(home)+': protected content')
    return fn(bytes,stat,fd)
  } finally {fs.closeSync(fd)}
}
function info(home,rel) {
  const expected=pin(home)
  if(hidden(home,rel))fail(area(home)+': protected path')
  const file=path.join(home,rel)
  const s=fs.lstatSync(file)
  if(s.dev!==expected.dev||(!s.isDirectory()&&(!s.isFile()||s.nlink!==1))||fs.realpathSync.native(file)!==file)
    fail(area(home)+': link or special file')
  return s
}
function entries(home,rel) {
  const dir=path.join(home,rel)
  const before=info(home,rel)
  const names=fs.readdirSync(dir)
  if(identity(before)!==identity(info(home,rel)))fail(area(home)+': directory replaced')
  return names
}
function store(rel,bytes,expected,mode=0o644) {
  if(hidden(root,rel)||secret(bytes,rel))fail('workspace: protected output')
  if(/^src\/main\/(keychain|agy-keychain(-message)?)\.ts$/.test(rel))fail('workspace: read-only source')
  if(!expected){
    pin(root)
    let parent=''
    for(const part of rel.split('/').slice(0,-1)){
      parent=path.join(parent,part)
      const dir=path.join(root,parent)
      if(!fs.lstatSync(dir,{throwIfNoEntry:false}))fs.mkdirSync(dir)
      if(!info(root,parent).isDirectory())fail('workspace: invalid parent')
    }
  }
  open(root,rel,fs.constants.O_RDWR|(expected?0:fs.constants.O_CREAT|fs.constants.O_EXCL),(old,st,fd)=>{
    if(expected&&identity(st)!==expected)fail('workspace: concurrent modification')
    fs.ftruncateSync(fd,0)
    for(let i=0;i<bytes.length;)i+=fs.writeSync(fd,bytes,i,bytes.length-i,i)
    if(!expected)fs.fchmodSync(fd,mode&0o755)
  })
}
function run(command,args,cwd,ok=[0]) {
  const r=cp.spawnSync(command,args,{cwd,timeout:90000,maxBuffer:1024*1024,encoding:'utf8'})
  if(!ok.includes(r.status))fail('Git comparison failed')
  return r.stdout
}
// Materialize only inspected bytes. Never copy an inode by link or follow a
// checkout symlink. npm's relative .bin entries are reconstructed inside the
// copy only if the target was itself checked and copied.
function snapshot(home) {
  const files=new Map(),bins=[]
  fs.mkdirSync(view)
  function visit(rel){
    if(hidden(home,rel))return
    const file=path.join(home,rel),dest=path.join(view,rel)
    try {
      const st=fs.lstatSync(file)
      if(st.isSymbolicLink()){
        if(/(^|\/)node_modules\/\.bin\/[^/]+$/.test(rel)){
          const target=fs.readlinkSync(file)
          if(!path.isAbsolute(target))bins.push([rel,target])
        }
        return
      }
      if(st.isDirectory()){
        for(const child of entries(home,rel)){
          visit(path.join(rel,child))
        }
      }else if(st.isFile()&&st.nlink===1){
        open(home,rel,fs.constants.O_RDONLY,(bytes,current)=>{
          fs.mkdirSync(path.dirname(dest),{recursive:true})
          fs.writeFileSync(dest,bytes,{flag:'wx',mode:current.mode&0o755})
          files.set(rel,[identity(current),identity(fs.lstatSync(dest))])
        })
      }
    }catch(e){
      if(e.safe&&e.message.endsWith('protected content'))return
      if(e.code==='EPERM'||e.code==='EACCES')return
      throw e
    }
  }
  visit('')
  pin(home)
  for(const [rel,target] of bins){
    const to=path.join(path.dirname(rel),target)
    if(!files.has(to))continue
    const dest=path.join(view,rel)
    fs.mkdirSync(path.dirname(dest),{recursive:true})
    fs.symlinkSync(path.relative(path.dirname(dest),path.join(view,to)),dest)
  }
  fs.writeFileSync(manifest,JSON.stringify([...files]),{flag:'wx'})
}
function publish(){
  const files=new Map(JSON.parse(fs.readFileSync(manifest)))
  function visit(rel){
    const file=path.join(view,rel)
    const st=fs.lstatSync(file)
    if(st.isDirectory()){
      for(const child of fs.readdirSync(file))visit(path.join(rel,child))
      return
    }
    if(st.isSymbolicLink()){
      if(files.has(rel))fail('Workspace shell: replacement link')
      return
    }
    const prior=files.get(rel)
    files.delete(rel)
    if(prior&&prior[1]===identity(st))return
    if(!st.isFile()||st.nlink!==1)fail('Workspace shell: unsafe output')
    const fd=fs.openSync(file,flags)
    try {
      if(identity(st)!==identity(fs.fstatSync(fd)))fail('Workspace shell: output replaced')
      store(rel,fs.readFileSync(fd),prior?.[0],st.mode)
    }finally{fs.closeSync(fd)}
  }
  visit('')
  for(const [rel,[original]] of files){
    if(/^src\/main\/(keychain|agy-keychain(-message)?)\.ts$/.test(rel))fail('workspace: read-only source')
    if(identity(info(root,rel))!==original)fail('workspace: concurrent deletion')
    fs.unlinkSync(path.join(root,rel))
  }
}
// rg enumerates names only. It never opens a live candidate for a content
// search. Feed the same checked bytes to stdin in bounded batches, then
// translate rg's line numbers back to files.
function search(home,rel){
  const glob=action==='glob', file=path.join(home,rel)
  const args=['--no-config','--files','--no-ignore','-0','-g','!node_modules']
  if(glob)args.push('-g',a.pattern)
  const listing=cp.spawnSync('/opt/homebrew/bin/rg',[...args,'--',file],
    {cwd:job,timeout:30000,maxBuffer:32*1024*1024,encoding:'utf8'})
  // rg reports 2 when a mixed tree includes OS-denied directories. Only
  // use complete records, and never treat an invalid glob or overflow as a match.
  if(![0,1].includes(listing.status)&&!(listing.status===2&&!listing.error&&listing.stdout?.endsWith('\0')))
    fail(area(home)+': enumeration failed')
  let text='',batch=[],lines=0,total=0
  function flush(){
    if(!batch.length)return
    const result=cp.spawnSync('/opt/homebrew/bin/rg',['--no-config','--color','never','-n','-M','4096','-m','128','-e',a.pattern],
      {input:Buffer.concat(batch.map(x=>x.bytes)),cwd:job,encoding:'utf8',timeout:30000,maxBuffer:1024*1024})
    if(![0,1].includes(result.status))fail(area(home)+': invalid or excessive search')
    let i=0
    for(const line of result.stdout.split('\n')){
      if(!line)continue
      const n=Number(line.split(':',1)[0])
      while(i+1<batch.length&&n>batch[i+1].offset)i++
      const item=batch[i]
      text+=item.name+':'+(n-item.offset)+line.slice(line.indexOf(':'))+'\n'
    }
    batch=[];lines=0;total=0
  }
  for(const name of listing.stdout.split('\0')){
    if(!name||!name.startsWith(home+'/'))continue
    const local=path.relative(home,name)
    if(hidden(home,local))continue
    try{
      open(home,local,0,bytes=>{
        if(glob){text+=name+'\n';return}
        if(bytes.includes(0)||!bytes.length)return
        if(bytes.at(-1)!==10)bytes=Buffer.concat([bytes,Buffer.from('\n')])
        batch.push({name,bytes,offset:lines})
        for(let i=bytes.indexOf(10);i>=0;i=bytes.indexOf(10,i+1))lines++
        total+=bytes.length
      })
    }catch(e){
      if(e.safe||['EPERM','EACCES','ENOENT','ELOOP'].includes(e.code))continue
      throw e
    }
    if(total>=4194304)flush()
    if(text.length>=64000)break
  }
  flush()
  pin(home)
  return text
}
function tool(){
  if(action==='stage')return snapshot(root)
  if(action==='publish')return publish()
  const file=path.resolve(root,a.path||'.')
  const home=roots.find(r=>file===r.path||file.startsWith(r.path+'/'))?.path
  if(!home)fail('Outside workspace')
  if(home!==root&&!['read','list','glob','grep'].includes(action))fail('Read-only external directory')
  const rel=path.relative(home,file)
  if(hidden(home,rel))fail(area(home)+': protected path')
  pin(home)
  if(action==='write'||action==='edit'){
    const current=fs.lstatSync(file,{throwIfNoEntry:false})
    let text=a.content
    if(action==='edit'){
      const old=open(root,rel,0,b=>b.toString())
      if(!a.oldString||old.split(a.oldString).length!==2)fail('Expected one match')
      text=old.replace(a.oldString,()=>a.newString)
    }
    store(rel,Buffer.from(text),current&&identity(current))
    return action==='edit'?'Edited':'Written'
  }
  if(action==='diff'){
    let result=''
    const names=fs.readdirSync(base,{recursive:true})
    if(!names.length)fail('No verified Git index snapshot')
    for(const name of names){
      const from=path.join(base,name)
      if(hidden(root,name)||!fs.statSync(from).isFile())continue
      const old=fs.readFileSync(from)
      if(secret(old,name))continue
      const current=fs.lstatSync(path.join(root,name),{throwIfNoEntry:false})
      const to=path.join(job,'current')
      if(current){
        const bytes=open(root,name,0,b=>b)
        if(bytes.equals(old))continue
        fs.writeFileSync(to,bytes)
      }else fs.writeFileSync(to,'')
      result+=run('/usr/bin/diff',['-u','-L','a/'+name,'-L','b/'+name,from,to],job,[0,1])
      if(result.length>64000)break
    }
    return result
  }
  const s=info(home,rel)
  if(action==='read'&&!s.isDirectory())return open(home,rel,0,b=>b.toString())
  if(action==='list'||action==='read'){
    return entries(home,rel).filter(name=>{
      try{ info(home,path.join(rel,name));return true }catch{return false}
    }).join('\n')
  }
  return search(home,rel)
}
try{process.stdout.write(JSON.stringify({text:(tool()||'').slice(0,64000)}))}
catch(e){
  const reason=e.safe?e.message:({ENOENT:'missing path',ELOOP:'link refused',EPERM:'access denied',EACCES:'access denied',
    EEXIST:'existing or changed path',ENOSPC:'scratch space exhausted'})[e.code]||'validation failed'
  process.stdout.write(JSON.stringify({error:action+': '+reason}))
}
`
