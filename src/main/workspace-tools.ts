import { dependencyPath, externalWritableGuards, seatbeltProfile } from './seatbelt-profile'

// Only the fixed launcher runs outside Seatbelt. The workspace reader and
// user shell are siblings: sandbox-exec cannot install a second profile from
// inside the first one. Never give the shell the reader's root grants.
export interface ToolPolicy {
  /**
   * Pinned roots: roots[0] is the workspace tree itself. External
   * roots follow; `writable: true` marks the owner's explicitly
   * registered writable external folders (issue #99), which the
   * trusted worker and the shell treat exactly like roots[0].
   * Unmarked external roots stay read-only (the #70 registrations,
   * never silently promoted).
   */
  roots: { path: string; dev: number; ino: number; writable?: boolean }[]
  base: string
  temp: string
  reader: string[]
  records: string[]
  /** Host-verified dedicated headless shell for the fixed headless
   * tools only. It never reaches the shell profile or shell
   * environment. The launcher spawns it directly and drives CDP over
   * --remote-debugging-pipe (#98); no playwright-core is loaded. */
  browser?: { shell: string }
  /** Per-task pull-request endpoint (#105): a Unix socket in the host
   * (main process) plus its one-task token. The launcher (trusted
   * host code running outside Seatbelt) forwards the fixed request
   * shape there; git/gh and every credential stay in the host. The
   * tool is listed only when this is present. */
  pr?: { socketPath: string; token: string }
}

// The shell profile's secret regexes carry exact shipped-path
// exceptions for dependency files (see seatbelt-profile.ts). Do not
// add case-variant denies in a separate statement: on the host they
// matched the allowlisted lowercase path
// `react-password-toggle-field/...` and refused legitimate
// dependency code (§104 addendum). Whether a tree may run the shell
// directly at all is decided by the trusted worker's verification
// walk (see `verify` below), never by widening this profile.
export function toolLauncher(policy: ToolPolicy): string {
  const writableParams = policy.roots
    .slice(1)
    .filter((root) => root.writable)
    .map((_root, index) => 'WEXT' + index)
  return 'const policy=' + JSON.stringify(policy) +
    '\nconst worker=' + JSON.stringify(worker) +
    '\nconst shellProfile=' + JSON.stringify(
      seatbeltProfile({ readGuards: externalWritableGuards(writableParams) })
    ) + '\n' + launcher
}

const launcher = String.raw`
const fs=require('node:fs'), path=require('node:path'), cp=require('node:child_process'), net=require('node:net')
// The shell runs directly in the dedicated tree. Bot-folder records
// (accounts, other workers' state, gates, ...) stay outside it even
// when the tree is the bot folder itself.
const directProfile = shellProfile + policy.records.map(name=>{
  if(!/^[A-Za-z0-9._-]+$/.test(name))throw Error('Invalid workspace policy')
  return '\n(deny file-read* file-write* file-map-executable (subpath (string-append (param "ROOT") "/'+name+'")))'
}).join('')
const fields = {
  read:['path'], list:['path'], glob:['pattern','path'], grep:['pattern','path'],
  write:['path','content'], edit:['path','oldString','newString'], shell:['command'], diff:[], headless_check:['text'], headless_usage_check:['percent'],
  pull_request_create:['title','body','draft','files']
}
const writableExts=policy.roots.slice(1).filter(r=>r.writable).map(r=>r.path)
const readonlyExts=policy.roots.slice(1).filter(r=>!r.writable).length
const shellDescription='Run offline under Seatbelt in the dedicated workspace tree (no network, no links, no Git metadata). Trees that cannot be verified free of hardlinks and non-.bin symlinks run in an incremental checked copy instead. Use relative paths for the workspace tree.'+
  (writableExts.length?' Writable external folders registered for this project have the same shell access as the workspace tree: use their real absolute paths ('+writableExts.join(', ')+'). If a real external path is denied, that folder could not be verified for direct execution; its checked copy is at '+writableExts.map((p,i)=>path.join(policy.temp,'extw'+i)+' (copy of '+p+')').join(', ')+' — use that absolute path instead and changes are published back to the real folder.':'')+
  (readonlyExts?' Read-only external folders are available via read/list/grep/glob only, never shell.':'')+
  ' Git metadata and network are denied in the workspace and external folders alike, so git pull/fetch cannot run in any of them.'
const tools = Object.entries(fields).map(([name,keys])=>({
  name, description: name==='shell' ? shellDescription :
    name==='diff' ? 'Compare tracked source with the verified Git index snapshot.' :
    name==='headless_check' ? 'Render a fixed local test page in the dedicated sandboxed headless shell: fill, click and screenshot it. No scripts, URLs, network or host files; the only input is optional text.' :
    name==='headless_usage_check' ? 'Render the built app with fixed mock usage data in the dedicated sandboxed headless shell and report the actual usage bar. No real accounts, network or host files beyond checked built renderer assets; the only input is an optional percent.' :
    name==='pull_request_create' ? 'Create a GitHub pull request for this task dedicated branch. The host verifies the repository, branch and eligible changes, commits if needed, pushes the dedicated branch (never main, never force) and creates the PR with gh; credentials stay on the host and no repository, branch or base can be supplied. Optional title, body, draft and exact files. Returns structured JSON with the PR URL or a coded failure.' :
    (name==='write'||name==='edit') ? name+' in the workspace'+(writableExts.length?' and in registered writable external folders':'')+(readonlyExts?' (read-only external folders refuse writes)':'') : name+' in the workspace',
  inputSchema:{type:'object',additionalProperties:false,properties:Object.fromEntries(keys.map(k=>[k,{type:'string'}])),
    required:keys.filter(k=>!(name==='headless_check'&&k==='text')&&!(name==='headless_usage_check'&&k==='percent')&&name!=='pull_request_create'&&(k!=='path'||['read','edit','write'].includes(name)))}
})).filter(t=>t.name!=='pull_request_create'||!!policy.pr)
// pull_request_create is the one tool whose inputs are not all strings.
for(const t of tools)if(t.name==='pull_request_create'){
  t.inputSchema.properties={title:{type:'string'},body:{type:'string'},draft:{type:'boolean'},files:{type:'array',items:{type:'string'}}}
  t.inputSchema.required=[]
}
// Fixed-operation dedicated verification. No caller script, selector,
// URL or path is accepted: pages are constants or the checked built
// renderer, requests outside that are aborted, the profile is a fresh
// directory under the job temp dir, and Chromium's own sandbox is
// mandatory (never retry without it).
function usageCheckMock(percent) {
  // The strip's default density is compact, which renders NO bar at
  // all (batch AZ: only verbose mounts UsageBar). Seed the app's own
  // persisted preference -- the same key the QA drivers seed -- so
  // the real bar renders. This is preference seeding, not a fake bar.
  try{window.localStorage.setItem('manta.usage.popoverMode','verbose')}catch{}
  var bot={id:'b1',name:'Studio',folder:'Studio',agent:'codex',account:'demo',loginStatus:{loggedIn:true},identity:null,avatar:null,purpose:'check',latestLine:null,paused:false,firstRun:false,createdAt:new Date(0).toISOString(),workers:[],tools:[],boundProject:null,boundProjectRef:null,disabledSkills:[],skillProjects:[],notifications:{},permissionMode:'ask',model:null,effort:null}
  var account={provider:'codex',name:'demo',displayName:'DEMO',loginStatus:{loggedIn:true},referencingBots:[]}
  var usage={provider:'codex',account:'demo',readAt:new Date().toISOString(),source:'live',windows:[{label:'5時間',usedPercent:percent,resetsAt:new Date(Date.now()+3600000).toISOString(),status:null,scoped:false}],plan:'demo',resetCredits:null,resetCreditExpiresAt:null,creditBalance:null,spendBalance:null,error:null}
  var data={listBots:[bot],listAccounts:[account],getLanguage:{language:'ja',locale:'ja-JP'},getUsagePercentageDisplay:'used',getHostAppearance:{theme:'dark',appFontFamily:'',reduceVisualEffects:true},getPanelWidth:220,getSidebarWidth:220,getChatPermission:'ask',getBotsEnabled:true,getPermissionRules:[],getBotMemory:null,getMemoryUpkeep:null,getLookAround:null,getAgentAvailability:{available:true},getBotAvatarData:null,getComposerCatalog:{models:[],efforts:[],modelChoice:null,commands:[],skills:[]},getHistory:[],getModelCatalog:{models:[],source:'live',efforts:[]},getOrchestrationSettings:{maxWorkerDepth:4},listDispatches:[],listWorkers:[],listItems:{items:[],corruptCount:0}}
  window.manta=new Proxy({},{get:function(_,k){
    if(k==='version')return '0.0.1'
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
// The shell is spawned directly (prior art: T3 Code's
// ServerBrowser spawns its owned chrome-headless-shell and attaches
// over the DevTools protocol; Orca's fixture server uses
// playwright-core). Manta's fixed tools use the pipe transport
// (--remote-debugging-pipe: commands to fd 3, responses and events
// from fd 4, NUL-delimited JSON) so no loopback socket or
// playwright-core copy is involved. Chromium's own sandbox stays on:
// --no-sandbox is never passed, and a shell that cannot establish it
// fails the launch instead of falling back.
const HEADLESS_RECOVERY='dedicated headless shell unavailable: no verified Chrome Headless Shell was found on the host (Manta-owned tools/chrome-headless-shell install or the Playwright ms-playwright cache). Recovery, on the host terminal outside Workspace: run node tools/qa/install-headless-shell.cjs from the Manta checkout, then retry. Google Chrome is never used.'
function delay(ms){return new Promise(r=>setTimeout(r,ms))}
// Race timers must not keep the long-lived MCP launcher process alive
// after the operation they bounded has already settled.
function delayQuiet(ms){return new Promise(r=>{const t=setTimeout(r,ms);if(t.unref)t.unref()})}
function withTimeout(promise,ms,message){
  return Promise.race([promise,new Promise((_,reject)=>{const t=setTimeout(()=>reject(Error(message)),ms);if(t.unref)t.unref()})])
}
function cdpPipe(child){
  const pending=new Map(),handlers=new Map()
  let nextId=1,buffer=Buffer.alloc(0)
  const failAll=err=>{for(const p of pending.values())p.reject(err);pending.clear()}
  child.on('error',failAll)
  child.on('exit',()=>failAll(Error('headless shell exited')))
  child.stdio[4].on('data',chunk=>{
    buffer=Buffer.concat([buffer,chunk])
    let idx
    while((idx=buffer.indexOf(0))>=0){
      const raw=buffer.subarray(0,idx).toString('utf8')
      buffer=buffer.subarray(idx+1)
      if(!raw.trim())continue
      let msg
      try{msg=JSON.parse(raw)}catch{continue}
      if(msg.id!==undefined&&pending.has(msg.id)){
        const p=pending.get(msg.id);pending.delete(msg.id)
        if(msg.error)p.reject(Error('CDP '+p.method+' failed: '+((msg.error&&msg.error.message)||'error')))
        else p.resolve(msg.result)
      }else if(msg.method&&handlers.has(msg.method)){
        try{handlers.get(msg.method)(msg.params||{},msg.sessionId)}catch{}
      }
    }
  })
  return {
    on(method,handler){handlers.set(method,handler)},
    send(method,params,sessionId){
      return new Promise((resolve,reject)=>{
        const id=nextId++
        pending.set(id,{resolve,reject,method})
        const frame={id,method,params:params||{}}
        if(sessionId)frame.sessionId=sessionId
        try{child.stdio[3].write(Buffer.from(JSON.stringify(frame)+'\0'))}
        catch(e){pending.delete(id);reject(e)}
      })
    },
    close(){try{child.stdio[3].end()}catch{};try{child.stdio[4].destroy()}catch{}}
  }
}
async function cdpEvaluate(cdp,sessionId,expression){
  const res=await cdp.send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true},sessionId)
  if(!res||!res.result||res.exceptionDetails)throw Error('page evaluation failed')
  return res.result.value
}
// Safe diagnostics for host verification: stage names and counts
// only -- never page text, exception messages, or file contents.
function diagSummary(diag){
  if(!diag)return ''
  return ' [stage='+diag.stage+' fulfilled='+diag.fulfilled+' abortedExternal='+diag.abortedExternal+' missingAsset='+diag.missingAsset+' handlerErrors='+diag.handlerErrors+' evaluateFailures='+diag.evaluateFailures+' consoleErrors='+diag.consoleErrors+' jsExceptions='+JSON.stringify(diag.jsExceptions)+']'
}
function newDiag(){
  return {stage:'launch',fulfilled:0,abortedExternal:0,missingAsset:0,handlerErrors:0,evaluateFailures:0,consoleErrors:0,jsExceptions:{}}
}
async function waitForValue(cdp,sessionId,expression,timeoutMs,test,label,diag){
  const deadline=Date.now()+timeoutMs
  for(;;){
    let value
    try{value=await cdpEvaluate(cdp,sessionId,expression)}catch{value=undefined;if(diag)diag.evaluateFailures++}
    if(test(value))return value
    if(Date.now()>deadline)throw Error('timed out waiting for '+(label||'page')+diagSummary(diag))
    await delay(100)
  }
}
async function cdpNavigate(cdp,sessionId,url,diag){
  const res=await cdp.send('Page.navigate',{url},sessionId)
  if(res&&res.errorText)throw Error('navigation failed: '+res.errorText+diagSummary(diag))
  await waitForValue(cdp,sessionId,'document.readyState',15000,v=>v==='complete'||v==='interactive','navigation-ready',diag)
}
async function cdpScreenshot(cdp,sessionId){
  const res=await cdp.send('Page.captureScreenshot',{format:'png'},sessionId)
  if(!res||!res.data)throw Error('headless screenshot missing')
  const png=Buffer.from(res.data,'base64')
  if(png.length<24||![137,80,78,71,13,10,26,10].every((v,i)=>png[i]===v))throw Error('headless screenshot is not a PNG')
  return png
}
async function launchDedicated(tmp){
  if(!policy.browser||!policy.browser.shell)throw Error(HEADLESS_RECOVERY)
  const profile=fs.mkdtempSync(path.join(tmp,'profile-'))
  const child=cp.spawn(policy.browser.shell,[
    '--user-data-dir='+profile,
    '--remote-debugging-pipe',
    '--no-first-run','--no-default-browser-check',
    '--disable-background-networking','--disable-sync','--disable-extensions','--disable-gpu',
    '--window-size=1280,800','about:blank'
  ],{stdio:['ignore','pipe','pipe','pipe','pipe'],env:{...process.env,HOME:tmp,TMPDIR:tmp}})
  // Drain shell logs so a chatty browser never blocks on a full pipe.
  child.stdout.on('data',()=>{})
  child.stderr.on('data',()=>{})
  const cdp=cdpPipe(child)
  const close=async()=>{
    const exited=new Promise(r=>child.once('exit',r))
    try{await withTimeout(cdp.send('Browser.close',{}),3000,'close timeout')}catch{}
    cdp.close()
    if(child.exitCode===null&&!child.killed){
      child.kill('SIGTERM')
      await Promise.race([exited,delayQuiet(3000)])
      if(child.exitCode===null)child.kill('SIGKILL')
    }
  }
  try{
    const target=await withTimeout(cdp.send('Target.createTarget',{url:'about:blank'}),20000,'headless shell did not respond over the DevTools pipe')
    const attached=await withTimeout(cdp.send('Target.attachToTarget',{targetId:target.targetId,flatten:true}),10000,'headless shell attach failed')
    const sessionId=attached.sessionId
    await withTimeout(cdp.send('Page.enable',{},sessionId),10000,'headless shell Page.enable failed')
    await withTimeout(cdp.send('Runtime.enable',{},sessionId),10000,'headless shell Runtime.enable failed')
    return {cdp,child,sessionId,profile,close}
  }catch(e){
    await close().catch(()=>{})
    throw e
  }
}
async function headlessCheck(text,tmp){
  if(!policy.browser)throw Error(HEADLESS_RECOVERY)
  if(text!==undefined&&(text.length>64||/[\x00-\x1f\x7f]/.test(text)))throw Error('Invalid headless text')
  const html='<!doctype html>\n<meta charset="utf-8">\n<title>headless-check</title>\n<style>body{margin:0;font:20px system-ui;background:#fff;color:#111}#box{width:320px;height:120px;background:rgb(200,30,30)}input,button{font-size:20px}</style>\n<div id="box">before</div>\n<input id="text" placeholder="type here">\n<button id="go" type="button">paint</button>\n<script>document.getElementById("go").addEventListener("click",()=>{var b=document.getElementById("box");b.textContent="clicked:"+document.getElementById("text").value;b.style.background="rgb(30,160,60)"})</script>\n'
  const shell=await launchDedicated(tmp)
  const {cdp,sessionId}=shell
  try{
    cdp.on('Fetch.requestPaused',params=>{
      cdp.send('Fetch.failRequest',{requestId:params.requestId,errorReason:'Aborted'},sessionId).catch(()=>{})
    })
    await cdp.send('Emulation.setDeviceMetricsOverride',{width:800,height:480,deviceScaleFactor:1,mobile:false},sessionId)
    await cdpNavigate(cdp,sessionId,'data:text/html;charset=utf-8,'+encodeURIComponent(html))
    await cdp.send('Fetch.enable',{patterns:[{urlPattern:'*',requestStage:'Request'}]},sessionId)
    await cdpEvaluate(cdp,sessionId,'(function(){var el=document.getElementById("text");el.focus();el.value='+JSON.stringify(text||'rendered')+';el.dispatchEvent(new Event("input",{bubbles:true}));return el.value})()')
    const rect=await cdpEvaluate(cdp,sessionId,'(function(){var r=document.getElementById("go").getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2}})()')
    const x=rect&&rect.x,y=rect&&rect.y
    if(typeof x!=='number'||typeof y!=='number')throw Error('click target not found')
    await cdp.send('Input.dispatchMouseEvent',{type:'mouseMoved',x,y},sessionId)
    await cdp.send('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',clickCount:1},sessionId)
    await cdp.send('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',clickCount:1},sessionId)
    const state=await cdpEvaluate(cdp,sessionId,'document.getElementById("box").textContent')
    const png=await cdpScreenshot(cdp,sessionId)
    return {text:JSON.stringify({state,width:png.readUInt32BE(16),height:png.readUInt32BE(20),bytes:png.length}),image:png.toString('base64')}
  }finally{await shell.close().catch(()=>{})}
}
async function headlessUsageCheck(percentText,tmp){
  if(!policy.browser)throw Error(HEADLESS_RECOVERY)
  if(percentText!==undefined&&!/^\d{1,3}$/.test(percentText))throw Error('Invalid usage percent')
  const percent=percentText===undefined?85:Number(percentText)
  if(percent>100)throw Error('Invalid usage percent')
  // Fail fast with the real reason when the built renderer is absent:
  // without this check the intercepted first request is aborted and
  // Chromium reports only net::ERR_ABORTED for the navigation.
  var hasRenderer=false
  try{hasRenderer=!!rendererAsset('index.html')}catch{hasRenderer=false}
  if(!hasRenderer)throw Error('built renderer not found under the workspace out/renderer: run pnpm run build first')
  const shell=await launchDedicated(tmp)
  const {cdp,sessionId}=shell
  const diag=newDiag()
  try{
    cdp.on('Runtime.exceptionThrown',params=>{
      const details=params.exceptionDetails||{}
      const cls=(details.exception&&details.exception.className)||'error'
      const kind=String(cls).replace(/[^A-Za-z0-9_.$-]/g,'_').slice(0,40)||'error'
      diag.jsExceptions[kind]=(diag.jsExceptions[kind]||0)+1
    })
    cdp.on('Runtime.consoleAPICalled',params=>{
      if(params.type==='error')diag.consoleErrors++
    })
    cdp.on('Fetch.requestPaused',async(params)=>{
      const fail=external=>cdp.send('Fetch.failRequest',{requestId:params.requestId,errorReason:'Aborted'},sessionId).catch(()=>{}).then(()=>{if(external)diag.abortedExternal++;else diag.missingAsset++})
      try{
        const url=new URL(params.request&&params.request.url)
        if(url.hostname!=='manta.invalid')return fail(true)
        const rel=url.pathname.replace(/^\//,'')
        const file=rendererAsset(rel)
        if(!file)return fail(false)
        const type=rel.endsWith('.html')?'text/html':rel.endsWith('.js')?'text/javascript':rel.endsWith('.css')?'text/css':rel.endsWith('.svg')?'image/svg+xml':rel.endsWith('.png')?'image/png':rel.endsWith('.woff2')?'font/woff2':'application/octet-stream'
        await cdp.send('Fetch.fulfillRequest',{requestId:params.requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:type}],body:fs.readFileSync(file).toString('base64')},sessionId)
        diag.fulfilled++
      }catch{diag.handlerErrors++;cdp.send('Fetch.failRequest',{requestId:params.requestId,errorReason:'Aborted'},sessionId).catch(()=>{})}
    })
    await cdp.send('Emulation.setDeviceMetricsOverride',{width:1280,height:800,deviceScaleFactor:1,mobile:false},sessionId)
    await cdp.send('Fetch.enable',{patterns:[{urlPattern:'*',requestStage:'Request'}]},sessionId)
    await cdp.send('Page.addScriptToEvaluateOnNewDocument',{source:'('+usageCheckMock.toString()+')('+percent+');'},sessionId)
    diag.stage='navigation'
    await cdpNavigate(cdp,sessionId,'https://manta.invalid/index.html',diag)
    diag.stage='usage-bar'
    const usage=await waitForValue(cdp,sessionId,'('+usageExtract.toString()+')()',15000,v=>!!v&&v.bars>=1,'usage-bar',diag)
    const png=await cdpScreenshot(cdp,sessionId)
    return {text:JSON.stringify({percent,usage,width:png.readUInt32BE(16),height:png.readUInt32BE(20),bytes:png.length}),image:png.toString('base64')}
  }finally{await shell.close().catch(()=>{})}
}
// Shell mode is decided once per launcher process (calls are
// serialized by the queue below) by the trusted worker's verify
// walk, per tree: the workspace root and each registered writable
// external folder independently. 'direct' only when that tree is
// provably free of hardlinks, non-.bin symlinks
// and unverifiable paths; otherwise 'copy', the persistent checked
// copy synced incrementally. A failed verification always lands
// that tree on 'copy'. Read-only external folders never reach the
// shell at all.
let shellModes=null
// pull_request_create (#105) never runs git/gh here: this trusted
// launcher only forwards the fixed {title,body,draft,files} shape to
// the host endpoint in policy.pr (path + one-task token, no
// credentials) and returns the host's structured JSON verbatim. The
// host verifies the task, repository, dedicated branch and change
// set, asks the owner when the brief did not explicitly request a
// PR, commits/pushes/creates there, and answers with the PR URL or
// a coded failure. The wait can park on that approval, so it is
// bounded only by the task itself (socket close) and a long cap.
async function prCall(a) {
  if(!policy.pr)return JSON.stringify({ok:false,code:'permission_denied',stage:'availability',message:'pull_request_create is not available for this workspace'})
  return new Promise((resolve,reject)=>{
    let settled=false
    const sock=net.createConnection(policy.pr.socketPath)
    const timer=setTimeout(()=>{if(!settled){settled=true;sock.destroy();reject(Error('pull request request timed out'))}},30*60*1000)
    if(timer.unref)timer.unref()
    let buffer=''
    const done=value=>{if(settled)return;settled=true;clearTimeout(timer);resolve(value)}
    sock.setEncoding('utf8')
    // Line protocol: the endpoint token as a bare first line, then
    // one JSON request line ({input}).
    sock.on('connect',()=>sock.write(policy.pr.token+'\n'+JSON.stringify({input:a})+'\n'))
    sock.on('data',chunk=>{
      buffer+=chunk
      const index=buffer.indexOf('\n')
      if(index>=0){done(buffer.slice(0,index).trim()||'{}');sock.end()}
    })
    sock.on('error',error=>{if(!settled){settled=true;clearTimeout(timer);reject(error)}})
    sock.on('close',()=>{if(buffer.trim())done(buffer.trim())})
  })
}
async function call(name,a) {
  const tool=tools.find(t=>t.name===name)
  if(name==='pull_request_create'&&tool){
    // The one non-string input shape: validated here for transport
    // sanity; the host re-validates everything (pull-request.ts).
    const bad=!a||typeof a!=='object'||Array.isArray(a)||Object.keys(a).some(k=>!fields[name].includes(k))||
      (a.title!==undefined&&(typeof a.title!=='string'||a.title.includes('\0')||a.title.length>512))||
      (a.body!==undefined&&(typeof a.body!=='string'||a.body.includes('\0')||a.body.length>40000))||
      (a.draft!==undefined&&typeof a.draft!=='boolean')||
      (a.files!==undefined&&(!Array.isArray(a.files)||a.files.length>64||a.files.some(f=>typeof f!=='string'||f.includes('\0')||f.length>512)))
    if(bad)throw Error('Invalid workspace request')
  } else if(!tool || !a || Object.keys(a).some(k=>!fields[name].includes(k)||typeof a[k]!=='string'||a[k].includes('\0')) ||
    tool.inputSchema.required.some(k=>typeof a[k]!=='string')) throw Error('Invalid workspace request')
  const job=fs.mkdtempSync(path.join(policy.temp,'operation-'))
  const tmp=path.join(job,'tmp')
  const options={env:{...process.env,HOME:tmp,TMPDIR:tmp},timeout:120000,maxBuffer:1024*1024,encoding:'utf8'}
  function checked(action,workJob,extra) {
    const input=JSON.stringify({policy,job:workJob||job,action,a,...(extra||{})})
    const r=cp.spawnSync('/usr/bin/sandbox-exec',[...policy.reader.map(x=>x==='TEMP='+policy.temp?'TEMP='+(workJob||job):x),'/opt/homebrew/bin/node','-e',worker],{...options,input})
    if(r.status!==0)throw Error('Workspace validation process failed')
    const result=JSON.parse(r.stdout)
    if(result.error) throw Error(result.error)
    return result.text
  }
  try {
    fs.mkdirSync(tmp)
    if(name==='headless_check')return await headlessCheck(a.text,tmp)
    if(name==='headless_usage_check')return await headlessUsageCheck(a.percent,tmp)
    if(name==='pull_request_create'){
      try{return await prCall(a)}
      catch{return JSON.stringify({ok:false,code:'pr_create_failed',stage:'endpoint',message:'The pull request endpoint is unavailable; continue without creating a pull request'})}
    }
    if(name!=='shell')return checked(name)
    const root=policy.roots[0].path, view=path.join(policy.temp,'tree')
    const writableRoots=policy.roots.slice(1).filter(r=>r.writable).map(r=>r.path)
    const homes=[root,...writableRoots]
    const homeView=h=>h===root?view:path.join(policy.temp,'extw'+writableRoots.indexOf(h))
    const homeManifest=h=>path.join(policy.temp,h===root?'manifest':'manifest-extw'+writableRoots.indexOf(h))
    const homeVerify=h=>path.join(policy.temp,h===root?'verify-manifest':'verify-manifest-extw'+writableRoots.indexOf(h))
    if(shellModes===null){
      shellModes=new Map()
      for(const h of homes){
        let verdict=''
        try { verdict=checked('verify',policy.temp,{homeDir:h,verifyFile:homeVerify(h)}) } catch {}
        shellModes.set(h,verdict==='direct'?'direct':'copy')
      }
    }
    for(const h of homes){
      if(shellModes.get(h)!=='direct')continue
      // The tree may have changed under this session (host setup,
      // another tool, the owner). Re-verify incrementally before
      // every direct command: unchanged files cost only a stat
      // against the verify manifest, changed/new files get the
      // full link+readability checks, and any violation switches that
      // tree to its checked copy for good.
      let verdict=''
      try { verdict=checked('recheck',policy.temp,{homeDir:h,verifyFile:homeVerify(h)}) } catch {}
      if(verdict!=='direct')shellModes.set(h,'copy')
    }
    for(const h of homes)if(shellModes.get(h)==='copy')checked('stage',policy.temp,{homeDir:h,viewDir:homeView(h),manifestFile:homeManifest(h)})
    const mainCopy=shellModes.get(root)==='copy'
    const shellParams=['-D','ROOT='+(mainCopy?view:root),'-D','TEMP='+tmp,'-D','BASE='+tmp]
    writableRoots.forEach((h,i)=>shellParams.push('-D','WEXT'+i+'='+(shellModes.get(h)==='copy'?homeView(h):h)))
    const r=cp.spawnSync('/usr/bin/sandbox-exec',[...shellParams,
      '-p',mainCopy?shellProfile:directProfile,'/bin/sh','-c',a.command],{...options,cwd:mainCopy?view:root,stdio:['ignore','pipe','pipe']})
    if(r.error||r.signal)throw Error('Workspace shell interrupted')
    for(const h of homes)if(shellModes.get(h)==='copy')checked('publish',policy.temp,{homeDir:h,viewDir:homeView(h),manifestFile:homeManifest(h)})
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
      else if(method==='tools/call'){
        const out=await call(params.name,params.arguments||{})
        // Headless results carry the screenshot as a separate MCP
        // image part: embedding its base64 in the text JSON and then
        // slicing at 64000 cut the JSON mid-string on real
        // screenshots. The text part alone is always valid JSON.
        if(out&&typeof out==='object'&&typeof out.image==='string')result={content:[{type:'text',text:out.text.slice(0,64000)},{type:'image',data:out.image,mimeType:'image/png'}]}
        else result={content:[{type:'text',text:String(out).slice(0,64000)||'OK'}]}
      }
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
const {policy,job,action,a,homeDir,viewDir,manifestFile,verifyFile}=JSON.parse(fs.readFileSync(0,'utf8'))
const {roots,records,base}=policy, root=roots[0].path
// One action runs per worker process, so the stage/publish/verify
// targets arrive as input fields (the launcher passes them per
// tree); the defaults are the workspace root's own paths.
const view=viewDir||path.join(job,'tree'), manifest=manifestFile||path.join(job,'manifest'), vmanifest=verifyFile||path.join(job,'verify-manifest'), home0=homeDir||root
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
const hiddenCache=new Map()
function hidden(home,rel) {
  // Pure function of (home, rel) for a single worker invocation, so
  // memoizing the component walk cannot change any verdict; it only
  // avoids re-testing every ancestor of every node_modules path.
  const key=home+'\0'+rel,hit=hiddenCache.get(key)
  if(hit!==undefined)return hit
  const result=hiddenPath(home,rel)
  hiddenCache.set(key,result)
  return result
}
function hiddenPath(home,rel) {
  if(home===root && records.includes(rel.split('/')[0]))return true
  const parts=rel.split('/')
  // A pnpm store id segment encodes the package name judged at
  // the real segments below it. Exempt the id segment only when
  // the path below it is shipped: either some prefix of rel is an
  // exact shipped-dependency path, or rel passes through a store
  // id whose decoded package path (…/<id>/node_modules/<pkg>) is
  // shipped. The second form lets traversals reach shipped files
  // through their id directory (which matches no pattern itself);
  // ids whose package is not shipped gain no exemption, so
  // arbitrary store subtrees stay protected through the id alone.
  const shipped=home===root&&parts.some((_,i)=>dependency.test(parts.slice(0,i+1).join('/')))
  const pnpmAt=parts.indexOf('.pnpm')
  let leadsToShipped=false
  if(home===root&&pnpmAt>0&&parts[pnpmAt-1]==='node_modules'&&parts[pnpmAt+1]){
    const id=parts[pnpmAt+1]
    const at=id.indexOf('@',id.startsWith('@')?1:0)
    const pkg=(at>0?id.slice(0,at):id).replace('+','/')
    leadsToShipped=dependency.test(parts.slice(0,pnpmAt+2).join('/')+'/node_modules/'+pkg)
  }
  let parent=''
  for(const part of parts){
    parent=parent?parent+'/'+part:part
    if(home===root&&(dependency.test(parent)||/^src\/main\/(keychain|agy-keychain(-message)?)\.ts$/.test(parent)))continue
    if((shipped||leadsToShipped)&&/(^|\/)node_modules\/\.pnpm\/[^/]+$/.test(parent))continue
    if(/^\.(env|git|ssh|aws|gnupg|config|docker|npmrc|netrc|pypirc|opencode|claude|codex|kube|azure|manta|local)/i.test(part)||
      /(secret|credential|password|passwd|token|api[-_]?key|private[-_]?key|service[-_]?account|kubeconfig|keychain|oauth|\.env|\.(pem|p12|pfx|key|jks|kdbx|keystore|keytab|der|crt|cer|mobileprovision|sqlite3?|db|tfstate|tfvars)$)/i.test(part)||
      /^(id_(rsa|ecdsa|ed25519|dsa)|auth\.json|bot\.json|session\.json|conversation\.jsonl)/i.test(part))return true
  }
  return /^node_modules\/(\.pnpm\/[^/]+\/node_modules\/)?app-builder-lib\/certs\/root_certs\.keychain$/.test(rel)
}
// File contents are never judged here: whether an ordinary-name
// file may be read, written or executed is the agent's judgement.
// The only content-adjacent guards in Workspace access are the
// name-based protected paths (hidden() above and the Seatbelt
// profile's name denies); content-shape scans remain only outside
// Workspace access, guarding publication, setup and imports
// (see docs/OPENCODE-GO.md).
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
    return fn(bytes,stat,fd)
  } finally {fs.closeSync(fd)}
}
// Link/readability probe for the verify walks: proves the file is a
// regular, singly-linked, readable file whose identity did not
// change while it was opened. Contents are deliberately not read:
// verify/recheck judge links and paths only, never file content.
function probe(home,rel) {
  const file=path.join(home,rel)
  const before=fs.lstatSync(file)
  const fd=fs.openSync(file,flags|fs.constants.O_RDONLY,0o600)
  try {
    const stat=fs.fstatSync(fd)
    if(!stat.isFile()||stat.nlink!==1||stat.dev!==pin(home).dev||identity(stat)!==identity(before)||identity(fs.lstatSync(file))!==identity(stat))
      fail(area(home)+': link or replacement')
    return stat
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
// Walk listing for the stage/verify traversals: same replacement
// check around readdir, but without re-pinning and re-realpathing
// every directory. Descent is component-by-component from the
// pinned root (symlinked dirs are never recursed), and every file
// copied still goes through open()'s NOFOLLOW_ANY, device and
// identity checks while every file verified goes through probe();
// the root is pinned again at the end of the walk. Single-path
// tools keep using entries()/info().
function walkEntries(home,rel) {
  const dir=path.join(home,rel)
  const before=fs.lstatSync(dir)
  const names=fs.readdirSync(dir)
  if(identity(before)!==identity(fs.lstatSync(dir)))fail(area(home)+': directory replaced')
  return names
}
function store(home,rel,bytes,expected,mode=0o644) {
  if(hidden(home,rel))fail(area(home)+': protected output')
  if(home===root&&/^src\/main\/(keychain|agy-keychain(-message)?)\.ts$/.test(rel))fail('workspace: read-only source')
  if(!expected){
    pin(home)
    let parent=''
    for(const part of rel.split('/').slice(0,-1)){
      parent=path.join(parent,part)
      const dir=path.join(home,parent)
      if(!fs.lstatSync(dir,{throwIfNoEntry:false}))fs.mkdirSync(dir)
      if(!info(home,parent).isDirectory())fail(area(home)+': invalid parent')
    }
  }
  open(home,rel,fs.constants.O_RDWR|(expected?0:fs.constants.O_CREAT|fs.constants.O_EXCL),(old,st,fd)=>{
    if(expected&&identity(st)!==expected)fail(area(home)+': concurrent modification')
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
// Direct execution is allowed only when this walk proves the tree
// free of everything Seatbelt name rules cannot see: hardlinks
// (nlink>1), symlinks other than node_modules/.bin entries and
// pnpm virtual-store package links that resolve inside the root
// (package links only into a node_modules/.pnpm subtree), and any
// path that cannot be verified.
// File contents are never inspected here or in recheck() — an
// ordinary-name file's contents are the agent's judgement to read
// or write, bounded by the name-based protected paths (hidden())
// that apply in both shell modes. Hidden paths are tolerable
// only when the shell profile refuses them by name; the mirror
// below is deliberately case-sensitive, so a name the profile
// might not refuse (e.g. an upper-case extension) forces copy
// mode instead of assuming profile case handling. Any doubt is
// 'copy': the persistent checked copy below.
function nameDenied(rel){
  if(records.includes(rel.split('/')[0]))return true
  if(rel.split('/').includes('.git'))return true
  const padded='/'+rel
  return /\.(env|git|ssh|aws|gnupg|config|docker|npmrc|netrc|pypirc|opencode|manta-opencode|claude|codex|kube|azure)/.test(padded)||
    /[^/]*(secret|credential|password|token|private[-_]?key|\.env|\.pem|\.p12|\.pfx|\.key|\.jks|\.kdbx)/.test(rel)||
    /(id_(rsa|ecdsa|ed25519|dsa)|auth\.json|bot\.json|session\.json|conversation\.jsonl)/.test(rel)||
    /(api[-_]?key|service[-_]?account|keychain|kubeconfig|passwd|oauth)/.test(rel)||
    /\.local\//.test(padded)||
    /\.manta\/[^/]+\/accounts\//.test(padded)||
    /[^/]*\.(keystore|keytab|der|crt|cer|mobileprovision|sqlite3?|db|tfstate|tfvars)(\/|$)/.test(rel)||
    /^node_modules\/(\.pnpm\/[^/]+\/node_modules\/)?app-builder-lib\/certs\/root_certs\.keychain$/.test(rel)
}
// The only symlinks an installer may add to a tree: .bin entries
// and pnpm virtual-store package links. Shared by the verify walk
// and the checked-copy staging below so the two can never drift:
// a link outside this shape is neither trusted for direct
// execution nor reconstructed in the copy. Package links must
// additionally resolve into a node_modules/.pnpm subtree of the
// same tree; .bin entries keep the simpler rule (relative target
// resolving inside the tree, enforced by the verify caller).
function installLink(home,rel,target){
  if(path.isAbsolute(target))return false
  if(/(^|\/)node_modules\/\.bin\/[^/]+$/.test(rel))return true
  if(!/(^|\/)node_modules\/(\.pnpm\/[^/]+\/node_modules\/[^/]+(\/[^/]+)?|@[^/]+\/[^/]+|[^/]+)$/.test(rel))return false
  const inside=path.relative(home,path.resolve(path.dirname(path.join(home,rel)),target))
  return inside!==''&&inside!=='..'&&!inside.startsWith('../')&&/(^|\/)node_modules\/\.pnpm\//.test(inside)
}
// One verify walk for one tree (the workspace root or a writable
// external folder, #99). prior is the recheck fast path: entries
// whose identity is unchanged since verification cost one lstat;
// changed/new files get the full hardlink and readability checks.
function walkVerify(home,prior){
  let unsafe=false
  const files=new Map(),links=new Map()
  function visit(rel){
    if(unsafe)return
    if(rel&&hidden(home,rel)){
      if(!nameDenied(rel))unsafe=true
      return
    }
    const file=path.join(home,rel)
    let st
    try{ st=fs.lstatSync(file) }catch{ unsafe=true; return }
    if(st.isSymbolicLink()){
      const target=fs.readlinkSync(file)
      if(prior){
        const prev=prior.links.get(rel)
        if(prev&&prev[0]===identity(st)&&prev[1]===target){ links.set(rel,prev); return }
      }
      if(!installLink(home,rel,target)){ unsafe=true; return }
      const resolved=path.resolve(path.dirname(path.join(home,rel)),target)
      if(resolved!==home&&!resolved.startsWith(home+'/')){ unsafe=true; return }
      links.set(rel,[identity(st),target])
      return
    }
    if(st.isDirectory()){
      let names
      try{ names=walkEntries(home,rel) }catch{ unsafe=true; return }
      for(const child of names)visit(path.join(rel,child))
      return
    }
    if(!st.isFile()||st.nlink!==1){ unsafe=true; return }
    if(prior&&prior.files.get(rel)===identity(st)){ files.set(rel,identity(st)); return }
    try{ files.set(rel,identity(probe(home,rel))) }catch{ unsafe=true }
  }
  try{
    pin(home)
    visit('')
    pin(home)
  }catch{ unsafe=true }
  if(unsafe)return null
  return {files,links}
}
function verify(){
  const walked=walkVerify(home0,null)
  if(!walked)return 'copy'
  writeAtomic(vmanifest,JSON.stringify({files:[...walked.files],links:[...walked.links]}))
  return 'direct'
}
// Incremental re-verification before each direct command. The
// verify manifest holds the identity of every file/link that was
// clean at verification time. Unchanged entries cost one lstat
// each; changed or new files get the hardlink and readability
// checks again (never a content read), and anything unverifiable
// (including a missing or malformed manifest) returns 'copy' so
// the launcher switches this session to the checked copy
// permanently.
function recheck(){
  let prior
  try{
    prior=JSON.parse(fs.readFileSync(vmanifest,'utf8'))
    if(!Array.isArray(prior.files)||!Array.isArray(prior.links))return 'copy'
  }catch{ return 'copy' }
  const priorFiles=new Map(prior.files.filter(e=>Array.isArray(e)&&typeof e[0]==='string'&&typeof e[1]==='string'))
  const priorLinks=new Map(prior.links.filter(e=>Array.isArray(e)&&typeof e[0]==='string'&&Array.isArray(e[1])&&e[1].length===2))
  const walked=walkVerify(home0,{files:priorFiles,links:priorLinks})
  if(!walked)return 'copy'
  writeAtomic(vmanifest,JSON.stringify({files:[...walked.files],links:[...walked.links]}))
  return 'direct'
}
function loadManifest(){
  try{
    const parsed=JSON.parse(fs.readFileSync(manifest,'utf8'))
    if(!Array.isArray(parsed))return new Map()
    return new Map(parsed.filter(e=>Array.isArray(e)&&typeof e[0]==='string'&&
      Array.isArray(e[1])&&e[1].length===2&&typeof e[1][0]==='string'&&typeof e[1][1]==='string'))
  }catch{ return new Map() }
}
function writeAtomic(pathStr,text){
  const tmp=pathStr+'.tmp'
  fs.writeFileSync(tmp,text)
  fs.renameSync(tmp,pathStr)
}
function writeManifest(files){
  writeAtomic(manifest,JSON.stringify([...files]))
}
function viewParent(rel){
  let cur=view
  for(const part of rel?rel.split('/'):[]){
    cur=path.join(cur,part)
    const st=fs.lstatSync(cur,{throwIfNoEntry:false})
    if(!st){ fs.mkdirSync(cur); continue }
    if(st.isDirectory()&&!st.isSymbolicLink())continue
    fs.rmSync(cur,{recursive:true,force:true})
    fs.mkdirSync(cur)
  }
}
function writeViewFile(rel,bytes,mode){
  const dest=path.join(view,rel)
  const dir=path.dirname(rel)
  viewParent(dir==='.'?'':dir)
  const st=fs.lstatSync(dest,{throwIfNoEntry:false})
  if(st){
    if(st.isDirectory()&&!st.isSymbolicLink())fs.rmSync(dest,{recursive:true,force:true})
    else fs.unlinkSync(dest)
  }
  fs.writeFileSync(dest,bytes,{flag:'wx',mode:mode&0o755})
  return identity(fs.lstatSync(dest))
}
// Materialize only bytes read through open()'s no-follow identity
// checks into the persistent copy. Never copy an inode by link or
// follow a checkout symlink. Unchanged files (source and copy
// identities both match the manifest) are not re-read or
// rewritten; changed, new and view-damaged files are rechecked
// through open() and copied, and copy entries whose source
// vanished or became protected are pruned. File contents are
// copied as they are — judging them is the agent's work, bounded
// by the name-based protected paths skipped above. Only install
// links (see installLink: .bin entries and pnpm package links)
// are reconstructed inside the copy, and only when their target
// was itself checked and copied (a staged file, or a directory
// holding staged files); every other symlink stays dropped.
function snapshot(home) {
  const prior=loadManifest(),files=new Map(),links=[]
  if(!fs.lstatSync(view,{throwIfNoEntry:false}))fs.mkdirSync(view,{recursive:true})
  function visit(rel){
    if(hidden(home,rel))return
    const file=path.join(home,rel),dest=path.join(view,rel)
    try {
      const st=fs.lstatSync(file)
      if(st.isSymbolicLink()){
        const target=fs.readlinkSync(file)
        if(installLink(home,rel,target))links.push([rel,target])
        return
      }
      if(st.isDirectory()){
        for(const child of walkEntries(home,rel)){
          visit(path.join(rel,child))
        }
      }else if(st.isFile()&&st.nlink===1){
        const prev=prior.get(rel)
        if(prev&&prev[0]===identity(st)){
          const dst=fs.lstatSync(dest,{throwIfNoEntry:false})
          if(dst&&dst.isFile()&&!dst.isSymbolicLink()&&dst.nlink===1&&prev[1]===identity(dst)){
            files.set(rel,prev)
            return
          }
        }
        open(home,rel,fs.constants.O_RDONLY,(bytes,current)=>{
          files.set(rel,[identity(current),writeViewFile(rel,bytes,current.mode)])
        })
      }
    }catch(e){
      if(e.code==='EPERM'||e.code==='EACCES')return
      throw e
    }
  }
  visit('')
  pin(home)
  const copied=new Set(files.keys())
  for(const staged of files.keys())for(let d=path.dirname(staged);d&&d!=='.';d=path.dirname(d))copied.add(d)
  const desired=new Map(),aliases=new Map()
  for(const [rel,target] of links){
    if(/(^|\/)node_modules\/\.bin\/[^/]+$/.test(rel))continue
    const to=path.join(path.dirname(rel),target)
    if(!copied.has(to))continue
    aliases.set(rel,to)
    desired.set(rel,path.relative(path.dirname(path.join(view,rel)),path.join(view,to)))
  }
  for(const [rel,target] of links){
    if(!/(^|\/)node_modules\/\.bin\/[^/]+$/.test(rel))continue
    const to=path.join(path.dirname(rel),target)
    // A .bin entry may point through a reconstructed package link
    // (../<pkg>/bin/<cli> where <pkg> is itself a pnpm link into
    // the store); resolve that one alias hop against the staged
    // files, never through a link that was not reconstructed.
    let effective=to
    for(const [linkRel,linkTo] of aliases){
      if(to===linkRel||to.startsWith(linkRel+'/')){ effective=linkTo+to.slice(linkRel.length); break }
    }
    if(!copied.has(effective))continue
    desired.set(rel,path.relative(path.dirname(path.join(view,rel)),path.join(view,to)))
  }
  const keepDirs=new Set()
  for(const rel of [...files.keys(),...desired.keys()]){
    for(let d=path.dirname(rel);d&&d!=='.';d=path.dirname(d))keepDirs.add(d)
  }
  function prune(rel){
    const file=path.join(view,rel)
    const st=fs.lstatSync(file,{throwIfNoEntry:false})
    if(!st)return
    if(st.isDirectory()&&!st.isSymbolicLink()){
      for(const child of fs.readdirSync(file))prune(path.join(rel,child))
      if(rel&&!keepDirs.has(rel)){ try{ fs.rmdirSync(file) }catch{} }
      return
    }
    if(!files.has(rel)&&!desired.has(rel))fs.unlinkSync(file)
  }
  prune('')
  for(const [rel,target] of desired){
    const dest=path.join(view,rel)
    const dir=path.dirname(rel)
    viewParent(dir==='.'?'':dir)
    const st=fs.lstatSync(dest,{throwIfNoEntry:false})
    if(st&&st.isSymbolicLink()&&fs.readlinkSync(dest)===target)continue
    if(st){
      if(st.isDirectory()&&!st.isSymbolicLink())fs.rmSync(dest,{recursive:true,force:true})
      else fs.unlinkSync(dest)
    }
    fs.symlinkSync(target,dest)
  }
  writeManifest(files)
}
function publish(home){
  const files=loadManifest(),next=new Map(),visited=new Set()
  function visit(rel){
    const file=path.join(view,rel)
    const st=fs.lstatSync(file)
    if(st.isDirectory()){
      for(const child of fs.readdirSync(file))visit(path.join(rel,child))
      return
    }
    if(st.isSymbolicLink()){
      if(files.has(rel))fail(area(home)+' shell: replacement link')
      return
    }
    const prior=files.get(rel)
    if(prior){
      visited.add(rel)
      if(prior[1]===identity(st)){ next.set(rel,prior); return }
    }
    if(!st.isFile()||st.nlink!==1)fail(area(home)+' shell: unsafe output')
    const fd=fs.openSync(file,flags)
    try {
      if(identity(st)!==identity(fs.fstatSync(fd)))fail(area(home)+' shell: output replaced')
      store(home,rel,fs.readFileSync(fd),prior?.[0],st.mode)
    }finally{fs.closeSync(fd)}
    next.set(rel,[identity(fs.lstatSync(path.join(home,rel))),identity(st)])
  }
  visit('')
  for(const [rel,[original]] of files){
    if(visited.has(rel))continue
    if(home===root&&/^src\/main\/(keychain|agy-keychain(-message)?)\.ts$/.test(rel))fail('workspace: read-only source')
    if(identity(info(home,rel))!==original)fail(area(home)+': concurrent deletion')
    fs.unlinkSync(path.join(home,rel))
  }
  writeManifest(next)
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
  if(action==='verify')return verify()
  if(action==='recheck')return recheck()
  if(action==='stage')return snapshot(home0)
  if(action==='publish')return publish(home0)
  const file=path.resolve(root,a.path||'.')
  // Longest matching root wins: with nested roots of one grant the
  // most specific folder's pin applies, and a writable root can
  // never shadow a nested read-only one (launch rejects that mix).
  const matched=roots.filter(r=>file===r.path||file.startsWith(r.path+'/')).sort((x,y)=>y.path.length-x.path.length)[0]
  const home=matched?.path
  if(!home)fail('Outside workspace')
  const writableHome=home===root||roots.find(r=>r.path===home)?.writable===true
  if(!writableHome&&!['read','list','glob','grep'].includes(action))fail('Read-only external directory')
  const rel=path.relative(home,file)
  if(hidden(home,rel))fail(area(home)+': protected path')
  pin(home)
  if(action==='write'||action==='edit'){
    const current=fs.lstatSync(file,{throwIfNoEntry:false})
    let text=a.content
    if(action==='edit'){
      const old=open(home,rel,0,b=>b.toString())
      if(!a.oldString||old.split(a.oldString).length!==2)fail('Expected one match')
      text=old.replace(a.oldString,()=>a.newString)
    }
    store(home,rel,Buffer.from(text),current&&identity(current))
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
