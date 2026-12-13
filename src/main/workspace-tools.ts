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
  /** Host-verified dedicated headless shell for the dedicated
   * headless tools only (fixed checks and headless_run, #112). It
   * never reaches the shell profile or shell environment. The
   * launcher spawns it directly and drives CDP over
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
  pull_request_create:['title','body','draft','files'], headless_run:['page','steps','viewport','theme','init','timeoutMs']
}
const optionalFields = {headless_check:['text'],headless_usage_check:['percent'],headless_run:['viewport','theme','init','timeoutMs']}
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
    name==='headless_run' ? 'Run a worker-specified local page in the dedicated sandboxed headless shell (#112): page is a workspace-relative .html file or directory (checked files only, served from the workspace or a registered writable external root), steps is a JSON array string of declarative steps: {"action":"goto","page":"sub/index.html"},{"action":"waitFor","selector":"#done"|"kind":"scrollBottom","timeoutMs":5000},{"action":"click","selector":"#go"},{"action":"fill","selector":"input","text":"hi"} (real pointer focus, select-all, trusted text input),{"action":"type","text":"..."},{"action":"press","key":"Enter","modifiers":["meta"]},{"action":"hover","selector":"#x"},{"action":"scroll","selector":"#feed","deltaY":600} (real mouse wheel),{"action":"drag","from":"#a","to":"#b"} / {"action":"dragBy","selector":"#a","dx":0,"dy":80} (real pointer press, interpolated moves, release),{"action":"setTheme","theme":"dark"|"light"},{"action":"resize","width":900,"height":600},{"action":"evaluate","expression":"document.title"} (page-context only),{"action":"wait","ms":400},{"action":"screenshot"},{"action":"assert","kind":"text|value|style|count|exists|rect|scrollBottom|order|pageText","selector":"#x","property":"background-color","equals":"...","contains":"...","texts":["B","A"],"tolerance":4,"near":2}. Optional viewport "1280x800", theme light|dark, init = a checked .js file under the page root injected before page scripts (test mocks), timeoutMs overall (default 30000). Returns structured JSON {ok,page,viewport,theme,steps:[{step,action,status,...}],failure,diagnostics,screenshot} plus a PNG image part; assertion or step failures return isError with the same structure and a screenshot of the failure point. Fresh profile, Chromium sandbox on, every request outside the served workspace files is aborted (plus a discard proxy and unresolvable DNS), no host script ever runs, overall and per-step timeouts are enforced and the browser is always closed. The fixed headless_check/headless_usage_check tools keep their original meaning.' :
    (name==='write'||name==='edit') ? name+' in the workspace'+(writableExts.length?' and in registered writable external folders':'')+(readonlyExts?' (read-only external folders refuse writes)':'') : name+' in the workspace',
  inputSchema:{type:'object',additionalProperties:false,properties:Object.fromEntries(keys.map(k=>[k,{type:'string'}])),
    required:keys.filter(k=>!(optionalFields[name]||[]).includes(k)&&name!=='pull_request_create'&&(k!=='path'||['read','edit','write'].includes(name)))}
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
async function launchDedicated(tmp,extraArgs){
  if(!policy.browser||!policy.browser.shell)throw Error(HEADLESS_RECOVERY)
  const profile=fs.mkdtempSync(path.join(tmp,'profile-'))
  const child=cp.spawn(policy.browser.shell,[
    '--user-data-dir='+profile,
    '--remote-debugging-pipe',
    '--no-first-run','--no-default-browser-check',
    '--disable-background-networking','--disable-sync','--disable-extensions','--disable-gpu',
    ...(extraArgs||[]),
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
      if(child.exitCode===null){
        child.kill('SIGKILL')
        // Bounded wait for the kill to land: cleanup must not
        // report success (or remove the job temp dir) while the
        // browser process is still exiting.
        await Promise.race([exited,delayQuiet(2000)])
      }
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
// Generic worker-specified browser run (#112): the worker names a
// checked local page under an allowed root and a declarative step
// list; this trusted launcher interprets the steps over the CDP
// pipe. Prior art: T3 Code packages/contracts/src/previewAutomation.ts
// (click/type/press/scroll/evaluate/waitFor/resize/setColorScheme/
// hover/drag operations, bounded timeouts) and Orca's
// config/scripts/component-fixtures/ fixtures MCP server (image
// content parts, theme selection). Manta's differences are the
// invariants: no playwright-core and no worker code ever runs on
// the host, no URL is accepted (only checked files under the roots
// are served on a virtual origin), Chromium's sandbox stays on in
// a fresh profile, and external requests are aborted at the Fetch
// layer with a discard proxy and unresolvable DNS behind them.
const GENERIC_ORIGIN='fixture.invalid'
const GENERIC_TYPES={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.gif':'image/gif','.webp':'image/webp','.ico':'image/x-icon','.woff':'font/woff','.woff2':'font/woff2','.wasm':'application/wasm','.txt':'text/plain','.md':'text/plain','.map':'application/json'}
const GENERIC_ACTIONS={goto:['page'],waitFor:['selector','text','kind','timeoutMs','tolerance'],wait:['ms'],click:['selector','timeoutMs'],fill:['selector','text','timeoutMs'],type:['selector','text','timeoutMs'],press:['key','modifiers'],hover:['selector','timeoutMs'],scroll:['selector','deltaX','deltaY','intoView','timeoutMs'],drag:['from','to','timeoutMs'],dragBy:['selector','dx','dy','timeoutMs'],setTheme:['theme'],resize:['width','height'],evaluate:['expression'],screenshot:[],assert:['kind','selector','property','equals','contains','texts','tolerance','near']}
const GENERIC_KEYS={Enter:['Enter','Enter',13,'\r'],Tab:['Tab','Tab',9,'\t'],Escape:['Escape','Escape',27,''],Backspace:['Backspace','Backspace',8,''],Delete:['Delete','Delete',46,''],ArrowDown:['ArrowDown','ArrowDown',40,''],ArrowUp:['ArrowUp','ArrowUp',38,''],ArrowLeft:['ArrowLeft','ArrowLeft',37,''],ArrowRight:['ArrowRight','ArrowRight',39,''],Home:['Home','Home',36,''],End:['End','End',35,''],PageDown:['PageDown','PageDown',34,''],PageUp:['PageUp','PageUp',33,''],' ':[' ','Space',32,' ']}
function genericStepError(i,msg){return Error('Invalid headless_run: step '+i+' '+msg)}
function genericStr(v,max){return typeof v==='string'&&v.length<=max&&!/\0/.test(v)?v:null}
function genericNum(v,min,max){return typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max?v:null}
function genericKebab(prop){return prop.replace(/[A-Z]/g,c=>'-'+c.toLowerCase())}
function genericTrunc(v){return typeof v==='string'?v.slice(0,300):v}
function genericJson(v){try{var t=JSON.stringify(v);if(t===undefined)return null;return t.length>500?t.slice(0,500):JSON.parse(t)}catch{return null}}
// Media-style bounded race: the losing work settles into a handled
// branch instead of rejecting unobserved after the browser closes.
async function raceStep(promise,ms){
  var settled=promise.then(v=>({v:v}),e=>({e:e}))
  var r=await Promise.race([settled,delayQuiet(ms).then(()=>({timeout:true}))])
  if(r.timeout)throw Error('headless_run timed out')
  if(r.e)throw r.e
  return r.v
}
// Name protection mirrors the trusted worker's hidden() rules and
// the Seatbelt profile's name denies (case-insensitive), so a page
// or asset the worker tools would refuse is never served either.
function genericProtected(rel,isRoot){
  if(isRoot&&policy.records.includes(rel.split('/')[0]))return true
  return rel.split('/').some(part=>/^\.(env|git|ssh|aws|gnupg|config|docker|npmrc|netrc|pypirc|opencode|claude|codex|kube|azure|manta|local)/i.test(part)||/(secret|credential|password|passwd|token|api[-_]?key|private[-_]?key|service[-_]?account|kubeconfig|keychain|oauth|\.env|\.(pem|p12|pfx|key|jks|kdbx|keystore|keytab|der|crt|cer|mobileprovision|sqlite3?|db|tfstate|tfvars)$)/i.test(part)||/^(id_(rsa|ecdsa|ed25519|dsa)|auth\.json|bot\.json|session\.json|conversation\.jsonl)/i.test(part))
}
function genericBases(){
  var list=[{path:policy.roots[0].path,isRoot:true}]
  policy.roots.slice(1).filter(r=>r.writable).forEach(r=>list.push({path:r.path,isRoot:false}))
  return list
}
function genericLocate(input){
  if(typeof input!=='string'||!input||input.length>512||/[\x00-\x1f\x7f]/.test(input))return null
  var bases=genericBases(),base=null,rel=null
  if(path.isAbsolute(input)){
    for(var i=0;i<bases.length;i++){var b=bases[i];if(input===b.path||input.startsWith(b.path+'/')){base=b;rel=input.slice(b.path.length).replace(/^\//,'');break}}
    if(!base)return null
  }else{base=bases[0];rel=input.replace(/^\.\//,'')}
  var parts=rel.split('/').filter(p=>p&&p!=='.')
  if(parts.includes('..'))return null
  return {base:base,rel:parts.join('/')}
}
function genericIdentity(st){return [st.dev,st.ino,st.size,st.mtimeMs].join(':')}
// Every check is made from the fixed authorized root (base), never
// from a derived sub-root: components are walked one by one from
// the root, symlinks/hardlinks are refused, '..' segments (raw or
// URL-decoded) never reach the filesystem, and the real path must
// stay under the root's real path. The returned identity lets the
// reader prove the bytes it read still belong to the checked file.
function genericChecked(base,rel){
  if(rel==='')rel='index.html'
  if(rel.split('/').includes('..'))return null
  if(genericProtected(rel,base.isRoot))return null
  var rootReal
  try{rootReal=fs.realpathSync(base.path)}catch{return null}
  var parts=rel.split('/'),cur=rootReal
  for(var i=0;i<parts.length;i++){
    cur=path.join(cur,parts[i])
    var st
    try{st=fs.lstatSync(cur)}catch{return null}
    if(st.isSymbolicLink())return null
    if(i<parts.length-1&&!st.isDirectory())return null
    if(i<parts.length-1)continue
    if(st.isDirectory()){
      var idxRel=rel+'/index.html'
      if(genericProtected(idxRel,base.isRoot))return null
      var idx=path.join(cur,'index.html'),ist
      try{ist=fs.lstatSync(idx)}catch{return null}
      if(!ist.isFile()||ist.isSymbolicLink()||ist.nlink!==1||ist.size>8*1024*1024)return null
      var ireal
      try{ireal=fs.realpathSync.native(idx)}catch{return null}
      if(!ireal.startsWith(rootReal+'/'))return null
      return {file:ireal,rel:idxRel,size:ist.size,id:genericIdentity(ist)}
    }
    if(!st.isFile()||st.nlink!==1||st.size>8*1024*1024)return null
    var real
    try{real=fs.realpathSync.native(cur)}catch{return null}
    if(!real.startsWith(rootReal+'/'))return null
    return {file:real,rel:rel,size:st.size,id:genericIdentity(st)}
  }
  return null
}
// Read-through check: open with O_NOFOLLOW, prove the opened file
// has the checked identity, read from that fd, then re-run the
// whole root-relative check and require the same identity again.
// A link swap or replacement between check and read therefore
// fails closed instead of serving bytes from outside the root.
function genericReadChecked(base,rel){
  var checked=genericChecked(base,rel)
  if(!checked)return null
  var fd
  try{fd=fs.openSync(checked.file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0))}catch{return null}
  try{
    if(genericIdentity(fs.fstatSync(fd))!==checked.id)return null
    var bytes=fs.readFileSync(fd)
    if(genericIdentity(fs.fstatSync(fd))!==checked.id)return null
    var again=genericChecked(base,rel)
    if(!again||again.id!==checked.id||again.file!==checked.file)return null
    return {bytes:bytes,rel:checked.rel,size:bytes.length,id:checked.id}
  }catch{return null}finally{try{fs.closeSync(fd)}catch{}}
}
function genericExt(rel){var i=rel.lastIndexOf('.');return i>=0?rel.slice(i).toLowerCase():''}
function genericUrlPath(rel){return rel.split('/').map(encodeURIComponent).join('/')}
function genericValidateStep(s,i,base){
  if(!s||typeof s!=='object'||Array.isArray(s))throw genericStepError(i,'must be an object')
  var keys=GENERIC_ACTIONS[s.action]
  if(!keys)throw genericStepError(i,'unknown action')
  for(var k in s){if(k!=='action'&&!keys.includes(k))throw genericStepError(i,'unknown field '+k)}
  function str(f,max,required){var v=s[f];if(v===undefined){if(required)throw genericStepError(i,f+' is required');return}if(genericStr(v,max)===null)throw genericStepError(i,f+' is invalid')}
  function num(f,min,max,required){var v=s[f];if(v===undefined){if(required)throw genericStepError(i,f+' is required');return}if(genericNum(v,min,max)===null)throw genericStepError(i,f+' is invalid')}
  function tm(){if(s.timeoutMs!==undefined&&genericNum(s.timeoutMs,100,15000)===null)throw genericStepError(i,'timeoutMs is invalid')}
  if(s.action==='goto'){
    str('page',512,true)
    var loc=genericLocate(s.page)
    if(!loc||loc.base.path!==base.path)throw genericStepError(i,'page is outside the page root')
    var f=genericChecked(loc.base,loc.rel)
    if(!f||genericExt(f.rel)!=='.html')throw genericStepError(i,'page is not servable')
  }else if(s.action==='waitFor'){
    tm();str('selector',500,false);str('text',1000,false)
    if(s.kind!==undefined&&['selector','text','scrollBottom'].indexOf(s.kind)<0)throw genericStepError(i,'kind is invalid')
    if(s.kind==='scrollBottom'){str('selector',500,true);if(s.tolerance!==undefined&&genericNum(s.tolerance,0,1000)===null)throw genericStepError(i,'tolerance is invalid')}
    else if(!s.selector&&!s.text)throw genericStepError(i,'selector or text is required')
  }else if(s.action==='wait'){num('ms',0,10000,true)
  }else if(s.action==='click'){str('selector',500,true);tm()
  }else if(s.action==='fill'){str('selector',500,true);str('text',2000,true);tm()
  }else if(s.action==='type'){str('selector',500,false);str('text',2000,true);tm()
  }else if(s.action==='press'){
    str('key',32,true)
    if(s.modifiers!==undefined&&(!Array.isArray(s.modifiers)||s.modifiers.length>4||s.modifiers.some(m=>['alt','control','meta','shift','Alt','Control','Meta','Shift'].indexOf(m)<0)))throw genericStepError(i,'modifiers are invalid')
  }else if(s.action==='hover'){str('selector',500,true);tm()
  }else if(s.action==='scroll'){
    str('selector',500,false);num('deltaX',-10000,10000,false);num('deltaY',-10000,10000,false);tm()
    if(s.intoView!==undefined&&typeof s.intoView!=='boolean')throw genericStepError(i,'intoView is invalid')
    if(s.selector===undefined&&s.deltaX===undefined&&s.deltaY===undefined)throw genericStepError(i,'deltaX, deltaY or selector is required')
  }else if(s.action==='drag'){str('from',500,true);str('to',500,true);tm()
  }else if(s.action==='dragBy'){str('selector',500,true);num('dx',-4000,4000,true);num('dy',-4000,4000,true);tm()
  }else if(s.action==='setTheme'){if(s.theme!=='light'&&s.theme!=='dark')throw genericStepError(i,'theme is invalid')
  }else if(s.action==='resize'){num('width',200,4000,true);num('height',200,4000,true)
  }else if(s.action==='evaluate'){str('expression',4000,true)
  }else if(s.action==='screenshot'){
  }else if(s.action==='assert'){
    if(['text','value','style','count','exists','rect','scrollBottom','order','pageText'].indexOf(s.kind)<0)throw genericStepError(i,'kind is invalid')
    if(s.kind!=='pageText')str('selector',500,true)
    if(s.kind==='style')str('property',64,true)
    if(s.kind==='text'||s.kind==='pageText'){
      if(s.equals!==undefined)str('equals',2000,false)
      if(s.contains!==undefined&&genericStr(s.contains,2000)===null)throw genericStepError(i,'contains is invalid')
      if(s.equals===undefined&&s.contains===undefined)throw genericStepError(i,'equals or contains is required')
    }
    if(s.kind==='value')str('equals',2000,true)
    if(s.kind==='count'&&(typeof s.equals!=='number'||!Number.isInteger(s.equals)||s.equals<0||s.equals>10000))throw genericStepError(i,'equals is invalid')
    if(s.kind==='rect'){
      str('property',32,true)
      if(['x','y','top','bottom','left','right','width','height'].indexOf(s.property)<0)throw genericStepError(i,'property is invalid')
      num('equals',-10000,10000,true)
      if(s.near!==undefined&&genericNum(s.near,0,1000)===null)throw genericStepError(i,'near is invalid')
    }
    if(s.kind==='order'&&(!Array.isArray(s.texts)||s.texts.length>50||s.texts.some(t=>typeof t!=='string'||t.length>300)))throw genericStepError(i,'texts is invalid')
    if(s.kind==='scrollBottom'&&s.tolerance!==undefined&&genericNum(s.tolerance,0,1000)===null)throw genericStepError(i,'tolerance is invalid')
  }
}
function genericParse(a){
  var located=genericLocate(a.page)
  if(!located)throw Error('Invalid headless_run page: outside the workspace roots or malformed')
  var entry=genericChecked(located.base,located.rel)
  if(!entry)throw Error('headless_run page not found or not servable under the workspace: '+(located.rel||'index.html'))
  if(genericExt(entry.rel)!=='.html')throw Error('Invalid headless_run page: an .html file or a directory containing index.html is required')
  var steps
  try{steps=JSON.parse(a.steps)}catch{throw Error('Invalid headless_run steps: not JSON')}
  if(!Array.isArray(steps)||!steps.length||steps.length>100)throw Error('Invalid headless_run steps: an array of 1..100 steps is required')
  var viewport={width:1280,height:800}
  if(a.viewport!==undefined){
    var m=/^(\d{2,4})x(\d{2,4})$/.exec(a.viewport)
    if(!m)throw Error('Invalid headless_run viewport')
    viewport={width:Number(m[1]),height:Number(m[2])}
    if(viewport.width<200||viewport.height<200||viewport.width>4000||viewport.height>4000)throw Error('Invalid headless_run viewport')
  }
  var theme=null
  if(a.theme!==undefined){if(a.theme!=='light'&&a.theme!=='dark')throw Error('Invalid headless_run theme');theme=a.theme}
  var timeoutMs=30000
  if(a.timeoutMs!==undefined){
    if(!/^\d+$/.test(a.timeoutMs))throw Error('Invalid headless_run timeoutMs')
    timeoutMs=Number(a.timeoutMs)
    if(timeoutMs<1000||timeoutMs>60000)throw Error('Invalid headless_run timeoutMs')
  }
  var initSource=null
  if(a.init!==undefined){
    var iloc=genericLocate(a.init)
    if(!iloc||iloc.base.path!==located.base.path)throw Error('Invalid headless_run init: outside the page root')
    var ifile=genericChecked(iloc.base,iloc.rel)
    if(!ifile||ifile.size>262144||(genericExt(ifile.rel)!=='.js'&&genericExt(ifile.rel)!=='.mjs'))throw Error('Invalid headless_run init: a checked .js file under the page root is required')
    var iread=genericReadChecked(iloc.base,iloc.rel)
    if(!iread||iread.bytes.length>262144)throw Error('Invalid headless_run init: a checked .js file under the page root is required')
    initSource=iread.bytes.toString('utf8')
  }
  steps.forEach((s,i)=>genericValidateStep(s,i,located.base))
  var entryDir=entry.rel.includes('/')?entry.rel.slice(0,entry.rel.lastIndexOf('/')):''
  return {base:located.base,entry:entry,entryDir:entryDir,steps:steps,viewport:viewport,theme:theme,timeoutMs:timeoutMs,initSource:initSource}
}
// Single page-side probe shape, always parameterized as JSON: the
// selector and expectations travel as values, never as interpolated
// code. Kinds mirror what the step drivers and assertions consume.
function headlessProbe(p){
  function vis(el){if(!el)return false;var r=el.getBoundingClientRect();var s=getComputedStyle(el);return r.width>0&&r.height>0&&s.display!=='none'&&s.visibility!=='hidden'}
  function rectOf(el){var r=el.getBoundingClientRect();return{x:r.left,y:r.top,width:r.width,height:r.height,top:r.top,bottom:r.bottom,left:r.left,right:r.right}}
  try{
    if(p.kind==='state'){var el=document.querySelector(p.selector);return{found:!!el,visible:vis(el),text:el?(el.innerText||el.textContent||'').slice(0,1000):null}}
    if(p.kind==='rect'||p.kind==='rectRaw'){var e2=document.querySelector(p.selector);if(!e2)return{found:false};if(p.kind==='rect')e2.scrollIntoView({block:'nearest',behavior:'instant'});var rr=rectOf(e2);rr.found=true;rr.visible=vis(e2);return rr}
    if(p.kind==='text'){var e3=document.querySelector(p.selector);return{found:!!e3,text:e3?(e3.innerText||e3.textContent||'').slice(0,2000):null}}
    if(p.kind==='pageText'){return{text:(document.body?document.body.innerText:'').slice(0,4000)}}
    if(p.kind==='style'){var e4=document.querySelector(p.selector);return{found:!!e4,value:e4?getComputedStyle(e4).getPropertyValue(p.property):null}}
    if(p.kind==='value'){var e5=document.querySelector(p.selector);return{found:!!e5,value:e5?('value' in e5?String(e5.value):(e5.innerText||'')):null}}
    if(p.kind==='count'){return{count:document.querySelectorAll(p.selector).length}}
    if(p.kind==='scroll'){var e6=document.querySelector(p.selector);if(!e6)return{found:false};return{found:true,scrollTop:e6.scrollTop,scrollLeft:e6.scrollLeft,scrollHeight:e6.scrollHeight,scrollWidth:e6.scrollWidth,clientHeight:e6.clientHeight,clientWidth:e6.clientWidth}}
    if(p.kind==='texts'){return{texts:Array.prototype.map.call(document.querySelectorAll(p.selector),function(e){return(e.innerText||e.textContent||'').trim().slice(0,200)})}}
  }catch(e){return{found:false,error:true}}
  return{found:false}
}
async function genericProbe(cdp,sessionId,p){
  return cdpEvaluate(cdp,sessionId,'('+headlessProbe.toString()+')('+JSON.stringify(p)+')')
}
// Select everything in the target field/contenteditable so a
// following trusted Backspace + insertText replaces it in one
// step. Parameterized like the probes (selector travels as a
// JSON value, no interpolated worker code) and page-context
// only: it moves the selection, never assigns a value, so real
// input events still come from the trusted keyboard/input path.
function genericSelectAll(p){
  try{
    var el=document.querySelector(p.selector)
    if(!el)return{found:false}
    if(el.isContentEditable){
      el.focus()
      var sel=window.getSelection()
      if(!sel)return{found:true,kind:'unsupported'}
      var r=document.createRange()
      r.selectNodeContents(el)
      sel.removeAllRanges()
      sel.addRange(r)
      return{found:true,kind:'contenteditable'}
    }
    if('value' in el){
      if(el.selectionStart===null||typeof el.setSelectionRange!=='function')return{found:true,kind:'unsupported'}
      try{
        el.focus()
        el.setSelectionRange(0,String(el.value||'').length)
        return{found:true,kind:'field',start:el.selectionStart,end:el.selectionEnd,len:String(el.value||'').length}
      }catch(e){return{found:true,kind:'unsupported'}}
    }
    return{found:true,kind:'none'}
  }catch(e){return{found:false}}
}
async function genericSelectAllOf(cdp,sessionId,selector){
  return cdpEvaluate(cdp,sessionId,'('+genericSelectAll.toString()+')('+JSON.stringify({selector:selector})+')')
}
// Fill eligibility/focus state, same parameterized probe shape.
// Eligibility is decided before any click so a fill can never
// toggle a checkbox, activate a button or open a select as a
// side effect, and disabled/readonly fields fail even when the
// requested text happens to equal the current value.
function genericFillState(p){
  try{
    var el=document.querySelector(p.selector)
    if(!el)return{found:false}
    var r=el.getBoundingClientRect();var cs=getComputedStyle(el)
    var visible=r.width>0&&r.height>0&&cs.display!=='none'&&cs.visibility!=='hidden'
    var focused=document.activeElement===el
    if(el.isContentEditable)return{found:true,kind:'contenteditable',eligible:true,visible:visible,focused:focused,disabled:false,readOnly:false}
    if('value' in el){
      var tag=el.tagName,type=String(el.type||'').toLowerCase()
      var textTypes={text:1,search:1,url:1,tel:1,email:1,password:1,number:1}
      var eligible=tag==='TEXTAREA'||(tag==='INPUT'&&!!textTypes[type])
      return{found:true,kind:eligible?'field':'other',eligible:eligible,visible:visible,focused:focused,disabled:!!el.disabled,readOnly:!!el.readOnly,start:el.selectionStart,end:el.selectionEnd,len:String(el.value||'').length}
    }
    return{found:true,kind:'none',eligible:false,visible:visible,focused:focused,disabled:!!el.disabled,readOnly:false}
  }catch(e){return{found:false}}
}
async function genericFillStateOf(cdp,sessionId,selector){
  return cdpEvaluate(cdp,sessionId,'('+genericFillState.toString()+')('+JSON.stringify({selector:selector})+')')
}
async function genericCenter(cdp,sessionId,selector,timeoutMs){
  var deadline=Date.now()+(timeoutMs||5000),last=null
  for(;;){
    try{last=await genericProbe(cdp,sessionId,{kind:'rect',selector:selector})}catch{last=null}
    if(last&&last.found&&last.visible&&last.width>0&&last.height>0)return{x:last.x+last.width/2,y:last.y+last.height/2}
    if(Date.now()>deadline)throw Error('timed out waiting for element: '+selector)
    await delay(80)
  }
}
// Drag endpoints must be one consistent pair: resolving the target
// can scroll the page (each rect probe scrolls its element into
// view), which moves the source captured moments earlier -- on a
// real page the press would land on whatever moved under the stale
// point. Settle both into view, then re-capture both centers with
// scroll-free rect probes back to back and press at those.
async function genericPairCenters(cdp,sessionId,a,b,timeoutMs){
  var ca=null,cb=null
  for(var round=0;round<2;round++){
    ca=await genericCenter(cdp,sessionId,a,timeoutMs)
    cb=await genericCenter(cdp,sessionId,b,timeoutMs)
  }
  try{
    var ra=await genericProbe(cdp,sessionId,{kind:'rectRaw',selector:a})
    var rb=await genericProbe(cdp,sessionId,{kind:'rectRaw',selector:b})
    if(ra&&ra.found&&ra.visible&&rb&&rb.found&&rb.visible){
      ca={x:ra.x+ra.width/2,y:ra.y+ra.height/2}
      cb={x:rb.x+rb.width/2,y:rb.y+rb.height/2}
    }
  }catch{}
  return{from:ca,to:cb}
}
async function genericMouse(cdp,sessionId,p){await cdp.send('Input.dispatchMouseEvent',p,sessionId)}
async function genericClickAt(cdp,sessionId,x,y){
  await genericMouse(cdp,sessionId,{type:'mouseMoved',x:x,y:y})
  await genericMouse(cdp,sessionId,{type:'mousePressed',x:x,y:y,button:'left',clickCount:1})
  await genericMouse(cdp,sessionId,{type:'mouseReleased',x:x,y:y,button:'left',clickCount:1})
}
async function genericDragBetween(cdp,sessionId,from,to,targetSelector){
  await genericMouse(cdp,sessionId,{type:'mouseMoved',x:from.x,y:from.y})
  await genericMouse(cdp,sessionId,{type:'mousePressed',x:from.x,y:from.y,button:'left',clickCount:1})
  for(var i=1;i<=5;i++){
    // buttons:1 in addition to button:'left' -- CDP consumers that
    // track the pressed-button bitmask (including native HTML5
    // drag initiation in Chromium) only see a held press when the
    // bitmask is set on the moves.
    await genericMouse(cdp,sessionId,{type:'mouseMoved',x:from.x+(to.x-from.x)*i/5,y:from.y+(to.y-from.y)*i/5,button:'left',buttons:1})
    await delay(60)
  }
  // Settle on the target before releasing. Re-capture its centre
  // shot-free (the page may have scrolled while settling), then
  // ceil to the integer grid: Chromium DragEvent coordinates are
  // integers, so a fractional centre like 536.875 truncates to
  // 536 and lands just above the target midpoint (536.875),
  // flipping the insertion side of midpoint-comparing drop
  // handlers. Ceil keeps the release within 1px of centre and on
  // the >= side. Repeated held moves at the settle point also let
  // the final dragover dispatch at that centre before release.
  var end={x:to.x,y:to.y};var rt=null
  if(targetSelector){
    // rectRaw is getBoundingClientRect without scrollIntoView:
    // viewport coordinates, the same space CDP mouse events
    // use, re-captured after the drag moves so any scroll or
    // layout drift during the drag is not baked into the drop.
    try{rt=await genericProbe(cdp,sessionId,{kind:'rectRaw',selector:targetSelector})}catch{rt=null}
    if(rt&&rt.found&&rt.visible&&rt.width>0&&rt.height>0)end={x:rt.x+rt.width/2,y:rt.y+rt.height/2}
  }
  // Ceil even when the re-capture failed (end is then the pair
  // centre captured before the press).
  end={x:Math.ceil(end.x),y:Math.ceil(end.y)}
  if(rt&&rt.found){
    if(rt.width>=2)end.x=Math.min(end.x,Math.floor(rt.x+rt.width)-1)
    if(rt.height>=2)end.y=Math.min(end.y,Math.floor(rt.y+rt.height)-1)
  }
  for(var k=0;k<2;k++){
    await genericMouse(cdp,sessionId,{type:'mouseMoved',x:end.x,y:end.y,button:'left',buttons:1})
    await delay(90)
  }
  await genericMouse(cdp,sessionId,{type:'mouseReleased',x:end.x,y:end.y,button:'left',clickCount:1})
}
async function genericPressKey(cdp,sessionId,key,modifiers){
  var mod=0
  ;(modifiers||[]).forEach(m=>{var l=String(m).toLowerCase();if(l==='alt')mod|=1;else if(l==='control')mod|=2;else if(l==='meta')mod|=4;else if(l==='shift')mod|=8})
  var km=GENERIC_KEYS[key]
  var outKey=km?km[0]:key,code=km?km[1]:(key.length===1?'Key'+key.toUpperCase():key),vk=km?km[2]:key.charCodeAt(0),text=km?km[3]:(key.length===1?key:'')
  var dn={type:'keyDown',key:outKey,code:code,modifiers:mod,windowsVirtualKeyCode:vk}
  if(text)dn.text=text
  // No separate char event: CDP keyDown with text already
  // generates the char/keypress pathway in Chromium. Sending
  // both doubled keypress, beforeinput/input, button click and
  // form submit (verified on the dedicated shell), and the
  // extra char also fired despite a keydown preventDefault.
  // keyDown+text alone gives one keydown -> one keypress (when
  // not prevented) -> default action -> keyup; modifier chords
  // suppress the char pathway in the browser as before.
  await cdp.send('Input.dispatchKeyEvent',dn,sessionId)
  await cdp.send('Input.dispatchKeyEvent',{type:'keyUp',key:outKey,code:code,modifiers:mod,windowsVirtualKeyCode:vk},sessionId)
}
async function genericWaitFor(cdp,sessionId,s){
  var timeout=s.timeoutMs||5000,deadline=Date.now()+timeout
  for(;;){
    var st=null
    try{
      if(s.kind==='scrollBottom'){
        var sc=await genericProbe(cdp,sessionId,{kind:'scroll',selector:s.selector})
        st=sc
        if(sc&&sc.found){var gap=sc.scrollHeight-sc.clientHeight-sc.scrollTop;if(gap<=(s.tolerance===undefined?4:s.tolerance))return{gap:Math.round(gap*10)/10}}
      }else if(s.text!==undefined&&!s.selector){
        var pt=await genericProbe(cdp,sessionId,{kind:'pageText'})
        st=pt
        if(pt&&pt.text&&pt.text.indexOf(s.text)>=0)return{}
      }else{
        var q=await genericProbe(cdp,sessionId,{kind:'state',selector:s.selector})
        st=q
        if(q&&q.found&&q.visible&&(!s.text||(q.text||'').indexOf(s.text)>=0))return{}
      }
    }catch{st=null}
    if(Date.now()>deadline)throw Error('timed out waiting for '+(s.kind==='scrollBottom'?'scroll bottom of '+s.selector:(s.selector||'text')))
    await delay(80)
  }
}
async function genericAssert(cdp,sessionId,s){
  function fail(actual,expected){
    var e=Error('assertion failed: '+s.kind)
    e.detail={kind:s.kind,selector:s.selector||null,actual:actual,expected:expected}
    throw e
  }
  if(s.kind==='text'){
    var r=await genericProbe(cdp,sessionId,{kind:'text',selector:s.selector})
    if(!r||!r.found)fail(null,s.equals!==undefined?s.equals:s.contains)
    var t=r.text||''
    if(s.equals!==undefined){if(t!==s.equals)fail(genericTrunc(t),s.equals)}
    else if(t.indexOf(s.contains)<0)fail(genericTrunc(t),s.contains)
    return{actual:genericTrunc(t)}
  }
  if(s.kind==='pageText'){
    var pr=await genericProbe(cdp,sessionId,{kind:'pageText'})
    var pt=pr&&pr.text||''
    if(s.equals!==undefined){if(pt!==s.equals)fail(genericTrunc(pt),genericTrunc(s.equals))}
    else if(pt.indexOf(s.contains)<0)fail(genericTrunc(pt),s.contains)
    return{actual:genericTrunc(pt)}
  }
  if(s.kind==='value'){
    var vr=await genericProbe(cdp,sessionId,{kind:'value',selector:s.selector})
    if(!vr||!vr.found)fail(null,s.equals)
    if(vr.value!==s.equals)fail(genericTrunc(vr.value),s.equals)
    return{actual:genericTrunc(vr.value)}
  }
  if(s.kind==='style'){
    var prop=genericKebab(s.property)
    var sr=await genericProbe(cdp,sessionId,{kind:'style',selector:s.selector,property:prop})
    if(!sr||!sr.found)fail(null,s.equals)
    if(sr.value!==s.equals)fail(genericTrunc(sr.value),s.equals)
    return{actual:genericTrunc(sr.value),property:prop}
  }
  if(s.kind==='count'){
    var cr=await genericProbe(cdp,sessionId,{kind:'count',selector:s.selector})
    if(!cr||cr.count!==s.equals)fail(cr?cr.count:null,s.equals)
    return{actual:cr.count}
  }
  if(s.kind==='exists'){
    var er=await genericProbe(cdp,sessionId,{kind:'state',selector:s.selector})
    if(!er||!er.found)fail(null,'exists')
    return{actual:{found:true,visible:!!er.visible}}
  }
  if(s.kind==='rect'){
    var rr=await genericProbe(cdp,sessionId,{kind:'rectRaw',selector:s.selector})
    if(!rr||!rr.found)fail(null,s.equals)
    var actual=rr[s.property],near=s.near===undefined?2:s.near
    if(typeof actual!=='number'||Math.abs(actual-s.equals)>near)fail(actual,s.equals)
    return{actual:Math.round(actual*10)/10,property:s.property}
  }
  if(s.kind==='scrollBottom'){
    var scr=await genericProbe(cdp,sessionId,{kind:'scroll',selector:s.selector})
    if(!scr||!scr.found)fail(null,'scrollBottom')
    var gap=scr.scrollHeight-scr.clientHeight-scr.scrollTop,tol=s.tolerance===undefined?4:s.tolerance
    if(gap>tol)fail(Math.round(gap*10)/10,'<= '+tol)
    return{actual:Math.round(gap*10)/10}
  }
  if(s.kind==='order'){
    var or=await genericProbe(cdp,sessionId,{kind:'texts',selector:s.selector})
    var texts=or&&or.texts||[]
    if(JSON.stringify(texts)!==JSON.stringify(s.texts))fail(texts.map(genericTrunc),s.texts)
    return{actual:texts}
  }
  throw Error('assertion failed: '+s.kind)
}
async function genericExecStep(cdp,sessionId,s,spec,ctx){
  if(s.action==='goto'){
    var loc=genericLocate(s.page),found=genericChecked(spec.base,loc.rel)
    await cdpNavigate(cdp,sessionId,'https://'+GENERIC_ORIGIN+'/'+genericUrlPath(found.rel))
    return{page:found.rel}
  }
  if(s.action==='waitFor')return genericWaitFor(cdp,sessionId,s)
  if(s.action==='wait'){await delay(s.ms);return{ms:s.ms}}
  if(s.action==='click'){var c=await genericCenter(cdp,sessionId,s.selector,s.timeoutMs);await genericClickAt(cdp,sessionId,c.x,c.y);return{x:Math.round(c.x),y:Math.round(c.y)}}
  if(s.action==='fill'){
    // Eligibility before any click (see genericFillState), then
    // real-pointer focus, select-all via the page selection
    // APIs, one trusted Backspace + insertText replacement, and
    // a final value probe. Cmd/Ctrl+A over CDP does not select
    // in the dedicated shell (verified), and clearing line by
    // line from a centre click misses lines below the caret,
    // wrapped rows and stalls on empty lines (also verified),
    // while sending keys whenever selection fails would edit
    // whichever field happens to hold focus. So: selection
    // probe exceptions and focus loss fail closed with no keys
    // sent; fields without a selection API (type=number etc.,
    // always single-line) get one guarded End/Shift+Home/
    // Backspace pass; and not-cleared targets fail instead of
    // appending. Disabled/readonly fail at preflight even when
    // the requested text equals the current value.
    var fpre=null
    try{fpre=await genericFillStateOf(cdp,sessionId,s.selector)}catch{fpre=null}
    if(!fpre||!fpre.found||!fpre.visible)throw Error('fill failed: target not found: '+s.selector)
    if(!fpre.eligible||fpre.disabled||fpre.readOnly)throw Error('fill failed: target is not editable: '+s.selector)
    var fc=await genericCenter(cdp,sessionId,s.selector,s.timeoutMs)
    await genericClickAt(cdp,sessionId,fc.x,fc.y)
    var fsel=null
    try{fsel=await genericSelectAllOf(cdp,sessionId,s.selector)}catch{fsel=null}
    if(!fsel||!fsel.found)throw Error('fill failed: selection probe failed: '+s.selector)
    var fkind=fsel.kind
    if(fkind==='none')throw Error('fill failed: target is not editable: '+s.selector)
    var fcovered=(fkind==='field'&&fsel.start===0&&fsel.end===fsel.len)||fkind==='contenteditable'
    if(fcovered){
      var fg1=null
      try{fg1=await genericFillStateOf(cdp,sessionId,s.selector)}catch{fg1=null}
      if(!fg1||!fg1.focused||(fkind==='field'&&!(fg1.start===0&&fg1.end===fg1.len)))throw Error('fill failed: target lost focus or selection')
      await genericPressKey(cdp,sessionId,'Backspace',[])
    }else{
      var fg0=null
      try{fg0=await genericFillStateOf(cdp,sessionId,s.selector)}catch{fg0=null}
      if(!fg0||!fg0.focused)throw Error('fill failed: target is not focused')
      await genericPressKey(cdp,sessionId,'End',[])
      await genericPressKey(cdp,sessionId,'Home',['shift'])
      await genericPressKey(cdp,sessionId,'Backspace',[])
    }
    var fcleared=null
    if(fkind==='contenteditable'){
      var fct=await genericProbe(cdp,sessionId,{kind:'text',selector:s.selector})
      fcleared=!!(fct&&fct.found&&String(fct.text||'').trim()==='')
    }else{
      var fcv=await genericProbe(cdp,sessionId,{kind:'value',selector:s.selector})
      fcleared=!!(fcv&&fcv.found&&String(fcv.value||'')==='')
    }
    if(!fcleared)throw Error('fill failed: could not clear target')
    var fg2=null
    try{fg2=await genericFillStateOf(cdp,sessionId,s.selector)}catch{fg2=null}
    if(!fg2||!fg2.focused)throw Error('fill failed: target lost focus')
    if(s.text!=='')await cdp.send('Input.insertText',{text:s.text},sessionId)
    var factual=null
    if(fkind==='contenteditable'){
      var ftr=await genericProbe(cdp,sessionId,{kind:'text',selector:s.selector})
      if(ftr&&ftr.found)factual=ftr.text||''
      if(factual!==null&&s.text===''&&String(factual).trim()==='')factual=''
    }else{
      var fvr=await genericProbe(cdp,sessionId,{kind:'value',selector:s.selector})
      if(fvr&&fvr.found)factual=String(fvr.value||'')
    }
    if(factual!==s.text)throw Error('fill failed: value did not match')
    return{selector:s.selector}
  }
  if(s.action==='type'){
    if(s.selector){var tc=await genericCenter(cdp,sessionId,s.selector,s.timeoutMs);await genericClickAt(cdp,sessionId,tc.x,tc.y)}
    await cdp.send('Input.insertText',{text:s.text},sessionId)
    return{selector:s.selector||null}
  }
  if(s.action==='press'){await genericPressKey(cdp,sessionId,s.key,s.modifiers);return{key:s.key}}
  if(s.action==='hover'){var hc=await genericCenter(cdp,sessionId,s.selector,s.timeoutMs);await genericMouse(cdp,sessionId,{type:'mouseMoved',x:hc.x,y:hc.y});return{x:Math.round(hc.x),y:Math.round(hc.y)}}
  if(s.action==='scroll'){
    // Selectorless wheel targets the current viewport center:
    // ctx.viewport tracks resize steps, unlike spec.viewport
    // (the initial size reported in the payload). A stale center
    // from the initial size can fall outside a resized viewport.
    var vp=ctx.viewport||spec.viewport
    var sx=vp.width/2,sy=vp.height/2
    if(s.selector){var sc2=await genericCenter(cdp,sessionId,s.selector,s.timeoutMs);sx=sc2.x;sy=sc2.y}
    var dx=s.deltaX||0,dy=s.deltaY===undefined?600:s.deltaY
    await genericMouse(cdp,sessionId,{type:'mouseWheel',x:sx,y:sy,deltaX:dx,deltaY:dy})
    return{deltaX:dx,deltaY:dy,x:Math.round(sx),y:Math.round(sy)}
  }
  if(s.action==='drag'){
    var pair=await genericPairCenters(cdp,sessionId,s.from,s.to,s.timeoutMs)
    await genericDragBetween(cdp,sessionId,pair.from,pair.to,s.to)
    return{from:s.from,to:s.to}
  }
  if(s.action==='dragBy'){
    var dc=await genericCenter(cdp,sessionId,s.selector,s.timeoutMs)
    await genericDragBetween(cdp,sessionId,dc,{x:dc.x+s.dx,y:dc.y+s.dy})
    return{selector:s.selector,dx:s.dx,dy:s.dy}
  }
  if(s.action==='setTheme'){
    await cdp.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:s.theme}]},sessionId)
    return{theme:s.theme}
  }
  if(s.action==='resize'){
    await cdp.send('Emulation.setDeviceMetricsOverride',{width:s.width,height:s.height,deviceScaleFactor:1,mobile:false},sessionId)
    ctx.viewport={width:s.width,height:s.height}
    return{width:s.width,height:s.height}
  }
  if(s.action==='evaluate'){var v=await cdpEvaluate(cdp,sessionId,s.expression);return{value:genericJson(v)}}
  if(s.action==='screenshot'){var png=await cdpScreenshot(cdp,sessionId);ctx.png=png;ctx.pngStep=ctx.step;return{width:png.readUInt32BE(16),height:png.readUInt32BE(20),bytes:png.length}}
  if(s.action==='assert')return genericAssert(cdp,sessionId,s)
  throw Error('unknown action')
}
async function headlessRun(a,tmp){
  if(!policy.browser)throw Error(HEADLESS_RECOVERY)
  var spec=genericParse(a)
  // The overall budget starts now and covers setup, navigation,
  // steps and the failure screenshot. Launch keeps its own bounded
  // handshake timeouts in launchDedicated (racing it here could
  // strand a late-starting browser); if launch alone consumed the
  // budget, setup times out immediately below and cleanup runs.
  // Cleanup itself (Browser.close -> SIGTERM -> SIGKILL, bounded in
  // launchDedicated.close) always runs after the budget expires.
  var deadline=Date.now()+spec.timeoutMs
  function remaining(){return deadline-Date.now()}
  var shell=await launchDedicated(tmp,['--proxy-server=http://127.0.0.1:9','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE fixture.invalid','--force-webrtc-ip-handling-policy=disable_non_proxied_udp'])
  var cdp=shell.cdp,sessionId=shell.sessionId
  var diag=newDiag(),results=[],failure=null,ctx={png:null,pngStep:-1,step:-1,viewport:{width:spec.viewport.width,height:spec.viewport.height}},png=null
  var served={count:0,bytes:0}
  try{
    cdp.on('Runtime.exceptionThrown',params=>{
      const details=params.exceptionDetails||{}
      const cls=(details.exception&&details.exception.className)||'error'
      const kind=String(cls).replace(/[^A-Za-z0-9_.$-]/g,'_').slice(0,40)||'error'
      diag.jsExceptions[kind]=(diag.jsExceptions[kind]||0)+1
    })
    cdp.on('Runtime.consoleAPICalled',params=>{if(params.type==='error')diag.consoleErrors++})
    cdp.on('Page.javascriptDialogOpening',(params,eventSessionId)=>{cdp.send('Page.handleJavaScriptDialog',{accept:false},eventSessionId||sessionId).catch(()=>{})})
    // Subframes (OOPIF), new tabs and workers attach as their own
    // flattened sessions and do not inherit this page's Fetch
    // interception. Auto-attach them and enable Fetch per session;
    // paused requests are answered on the session they arrived on.
    // The discard proxy + unresolvable DNS remain behind this for
    // any transport Fetch cannot see (e.g. service workers).
    cdp.on('Target.attachedToTarget',params=>{
      const sid=params.sessionId
      if(!sid||sid===sessionId)return
      cdp.send('Fetch.enable',{patterns:[{urlPattern:'*',requestStage:'Request'}]},sid).catch(()=>{})
    })
    cdp.on('Fetch.requestPaused',async(params,eventSessionId)=>{
      const sid=eventSessionId||sessionId
      const failReq=external=>cdp.send('Fetch.failRequest',{requestId:params.requestId,errorReason:'Aborted'},sid).catch(()=>{}).then(()=>{if(external)diag.abortedExternal++;else diag.missingAsset++})
      try{
        const url=new URL(params.request&&params.request.url)
        if(url.hostname!==GENERIC_ORIGIN)return failReq(true)
        let rel=decodeURIComponent(url.pathname.replace(/^\//,''))
        if(!rel||rel.endsWith('/'))rel+='index.html'
        // Authorized-root-relative reads only. The entry-folder
        // fallback (built apps reference assets by absolute path)
        // is expressed as a longer relative path under the same
        // fixed root -- never as an independently trusted sub-root
        // -- so component, link and identity checks always walk
        // from the root the host pinned.
        let read=genericReadChecked(spec.base,rel)
        if(!read&&spec.entryDir)read=genericReadChecked(spec.base,spec.entryDir+'/'+rel)
        if(!read||!GENERIC_TYPES[genericExt(read.rel)]||served.count>=200||served.bytes+read.bytes.length>32*1024*1024)return failReq(false)
        served.count++;served.bytes+=read.bytes.length
        await cdp.send('Fetch.fulfillRequest',{requestId:params.requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:GENERIC_TYPES[genericExt(read.rel)]}],body:read.bytes.toString('base64')},sid)
        diag.fulfilled++
      }catch{diag.handlerErrors++;cdp.send('Fetch.failRequest',{requestId:params.requestId,errorReason:'Aborted'},sid).catch(()=>{})}
    })
    await raceStep((async()=>{
      await cdp.send('Target.setAutoAttach',{autoAttach:true,waitForDebuggerOnStart:false,flatten:true}).catch(()=>{})
      await cdp.send('Emulation.setDeviceMetricsOverride',{width:spec.viewport.width,height:spec.viewport.height,deviceScaleFactor:1,mobile:false},sessionId)
      if(spec.theme)await cdp.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:spec.theme}]},sessionId)
      await cdp.send('Fetch.enable',{patterns:[{urlPattern:'*',requestStage:'Request'}]},sessionId)
      if(spec.initSource)await cdp.send('Page.addScriptToEvaluateOnNewDocument',{source:spec.initSource},sessionId)
      diag.stage='navigation'
      await cdpNavigate(cdp,sessionId,'https://'+GENERIC_ORIGIN+'/'+genericUrlPath(spec.entry.rel),diag)
    })(),remaining())
    for(var i=0;i<spec.steps.length;i++){
      var s=spec.steps[i],rec={step:i,action:s.action,status:'ok'}
      try{
        var left=remaining()
        if(left<=0)throw Error('headless_run timed out')
        ctx.step=i
        var detail=await raceStep(genericExecStep(cdp,sessionId,s,spec,ctx),left)
        if(detail)Object.assign(rec,detail)
        results.push(rec)
      }catch(e){
        rec.status='failed';rec.error=String((e&&e.message)||e).slice(0,300)
        if(e&&e.detail)rec.detail=e.detail
        results.push(rec)
        failure={step:i,action:s.action,error:rec.error}
        break
      }
    }
  }catch(e){
    if(!failure)failure={step:-1,action:null,error:String((e&&e.message)||e).slice(0,300)}
  }
  png=ctx.png
  // A screenshot step earlier in the run is stale once a later step
  // failed: prefer a fresh capture of the failure point, keeping
  // the earlier one only if the page can no longer be captured.
  // The fresh capture is bounded by the overall budget (minus a
  // small reserve); when the budget is spent, no capture is tried.
  if(!png||(failure&&failure.step>=0&&ctx.pngStep<failure.step)){
    var budget=remaining()-250
    if(budget>0){try{var fresh=await raceStep(cdpScreenshot(cdp,sessionId),Math.min(3000,budget));if(fresh)png=fresh}catch{}}
  }
  await shell.close().catch(()=>{})
  if(!png&&!failure)failure={step:-1,action:null,error:'headless screenshot missing'}
  var payload={ok:!failure&&!!png,page:spec.entry.rel,theme:spec.theme,viewport:spec.viewport,steps:results,failure:failure,diagnostics:{fulfilled:diag.fulfilled,abortedExternal:diag.abortedExternal,missingAsset:diag.missingAsset,handlerErrors:diag.handlerErrors,consoleErrors:diag.consoleErrors,jsExceptions:diag.jsExceptions},screenshot:png?{width:png.readUInt32BE(16),height:png.readUInt32BE(20),bytes:png.length}:null}
  if(!png)return {text:JSON.stringify(payload),isError:true}
  return {text:JSON.stringify(payload),image:png.toString('base64'),isError:!!failure}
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
    if(name==='headless_run')return await headlessRun(a,tmp)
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
        if(out&&typeof out==='object'&&(typeof out.image==='string'||typeof out.text==='string')){
          const parts=[{type:'text',text:String(out.text||'').slice(0,64000)||'OK'}]
          if(typeof out.image==='string')parts.push({type:'image',data:out.image,mimeType:'image/png'})
          result={content:parts,...(out.isError?{isError:true}:{})}
        }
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
