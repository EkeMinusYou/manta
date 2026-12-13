// Generic headless_run (#112) contract, with a stub dedicated
// shell: the fake speaks the CDP pipe, answers the launcher's
// parameterized probe kinds from a scripted map, emits paused
// fetch requests (entry, one asset, one external), and records
// every Input/Emulation/Fetch message. No real browser runs here;
// the gated test at the bottom is the host re-verification path
// (MANTA_TEST_SEATBELT=1) with the real dedicated shell.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { spawnSync } = require('node:child_process')

const repoRoot = join(__dirname, '..', '..')
const sampleRel = 'tools/qa/fixtures/headless-generic/sample.html'
const sampleSource = fs.readFileSync(join(repoRoot, sampleRel), 'utf8')
const sampleSpec = JSON.parse(fs.readFileSync(join(repoRoot, 'tools/qa/fixtures/headless-generic/sample.spec.json'), 'utf8'))

const electronStub = join(fs.mkdtempSync(join(tmpdir(), 'manta-gen-electron-')), 'electron.cjs')
fs.writeFileSync(electronStub, 'module.exports = { app: { getLocale: () => "ja-JP" } }')
const load = require('jiti').createJiti(__filename, { fsCache: false, alias: { electron: electronStub } })
const { goWorkspace } = load('../../src/main/opencode-workspace.ts')
const { toolLauncher } = load('../../src/main/workspace-tools.ts')

// The stub shell. It must never contain a backtick or a ${ sequence:
// it is embedded below as a raw template literal.
const fakeSource = String.raw`#!/opt/homebrew/bin/node
const fs=require('node:fs')
const cfg=JSON.parse(fs.readFileSync(process.env.FAKE_GENERIC_CONFIG,'utf8'))
const recPath=process.env.FAKE_GENERIC_RECORD
const rec=o=>fs.appendFileSync(recPath,JSON.stringify(o)+'\n')
rec({argv:process.argv.slice(2)})
const input=fs.createReadStream(null,{fd:3})
const output=fs.createWriteStream(null,{fd:4})
let buffer=Buffer.alloc(0),reqN=0
const state={filled:null,width:1280,height:800,theme:'light',
  qValue:((cfg.probe||{})['#q']||{}).value||'',qFocus:false,qSelectAll:false,outText:null}
function centerOf(sel){const r=((cfg.probe||{})[sel]||{}).rect;return r?{x:r.x+r.width/2,y:r.y+r.height/2}:null}
function atCenter(msg,sel){const c=centerOf(sel);return !!c&&!!msg.params&&msg.params.x===c.x&&msg.params.y===c.y}
function png(w,h){const b=Buffer.alloc(60000);b.set([137,80,78,71,13,10,26,10],0);b.writeUInt32BE(w,16);b.writeUInt32BE(h,20);return b}
function send(obj){output.write(Buffer.from(JSON.stringify(obj)+'\0'))}
function respond(msg,result){send({id:msg.id,result:result===undefined?{}:result})}
function pause(sessionId,url){send({method:'Fetch.requestPaused',sessionId:sessionId,params:{requestId:'r'+(reqN++),request:{url:url}}})}
function probeAnswer(p){
  const entry=((cfg.probe||{})[p.selector])||{}
  if(p.kind==='rectRaw'){state.rawN=(state.rawN||0)+1;if(cfg.settleRectFail&&state.rawN>2)return{found:false}}
  if(p.kind==='rect'||p.kind==='rectRaw')return entry.rect||{found:false}
  if(p.kind==='state')return entry.state||{found:false,visible:false,text:null}
  if(p.kind==='text'){
    if(p.selector==='#out'&&state.outText!==null)return{found:true,text:state.outText}
    return{found:entry.text!==undefined,text:entry.text===undefined?null:entry.text}
  }
  if(p.kind==='pageText')return{text:cfg.pageText||''}
  if(p.kind==='style'){
    const dark=state.theme==='dark'&&entry.styleDark&&entry.styleDark[p.property]!==undefined
    const table=dark?entry.styleDark:(entry.style||{})
    return{found:true,value:table[p.property]===undefined?null:table[p.property]}
  }
  if(p.kind==='value'){
    if(p.selector==='#q')return{found:true,value:state.qValue}
    return{found:true,value:entry.value===undefined?'':entry.value}
  }
  if(p.kind==='count')return{count:entry.count||0}
  if(p.kind==='scroll')return entry.scroll||{found:false}
  if(p.kind==='texts')return{texts:entry.texts||[]}
  return{found:false}
}
input.on('data',chunk=>{
  buffer=Buffer.concat([buffer,chunk])
  let idx
  while((idx=buffer.indexOf(0))>=0){
    const raw=buffer.subarray(0,idx).toString('utf8')
    buffer=buffer.subarray(idx+1)
    if(!raw.trim())continue
    const msg=JSON.parse(raw)
    rec({cdp:msg.method,params:msg.params,sessionId:msg.sessionId||null})
    const ex=(msg.params&&msg.params.expression)||''
    if(msg.method==='Target.createTarget')respond(msg,{targetId:'t1'})
    else if(msg.method==='Target.attachToTarget')respond(msg,{sessionId:'s1'})
    else if(msg.method==='Page.navigate'){
      if(cfg.hangNavigate)continue
      const url=String(msg.params.url||'')
      if(url.includes('fixture.invalid')){
        pause('s1',url)
        pause('s1','https://fixture.invalid/assets/app.js')
        pause('s1','https://fixture.invalid/only-in-entry.js')
        pause('s1','https://fixture.invalid/%2e%2e/secret.txt')
        ;(cfg.extraUrls||[]).forEach(u=>pause('s1',u))
        if(cfg.iframeAttach){
          send({method:'Target.attachedToTarget',params:{sessionId:'s2',targetInfo:{targetId:'t2',type:'iframe',url:'https://evil.example/frame'},waitingForDebugger:false}})
          pause('s2','https://evil.example/frame-script.js')
        }
        if(cfg.external)pause('s1','https://evil.example/track')
      }else if(url.includes('manta.invalid')){
        pause('s1',url)
        pause('s1','https://manta.invalid/assets/app.js')
        pause('s1','https://manta.invalid/../secret')
        pause('s1','https://evil.example/x')
      }
      setTimeout(()=>respond(msg,{frameId:'f1'}),30)
    }
    else if(msg.method==='Runtime.evaluate'){
      if(cfg.hangExpression&&ex.includes(cfg.hangExpression))continue
      if(cfg.selectExplode&&ex.includes('genericSelectAll')){send({id:msg.id,error:{message:'probe boom'}});continue}
      let value=null
      if(ex==='document.readyState')value='complete'
      else if(ex.includes('genericFillState')){
        const m=/\)\((\{[\s\S]*\})\)$/.exec(ex)
        const p=m?JSON.parse(m[1]):{}
        if(p.selector==='#q')value={found:true,kind:'field',eligible:true,visible:true,focused:state.qFocus,disabled:!!cfg.disabledQ,readOnly:!!cfg.readonlyQ,start:state.qSelectAll?0:state.qValue.length,end:state.qValue.length,len:state.qValue.length}
        else value={found:false}
      }
      else if(ex.includes('genericSelectAll')){
        const m=/\)\((\{[\s\S]*\})\)$/.exec(ex)
        const p=m?JSON.parse(m[1]):{}
        if(cfg.selectUnsupported)value={found:true,kind:'unsupported'}
        else if(p.selector==='#q'){state.qSelectAll=true;value={found:true,kind:'field',start:0,end:state.qValue.length,len:state.qValue.length}}
        else value={found:true,kind:'unsupported'}
      }
      else if(ex.includes('headlessProbe')){
        const m=/\)\((\{[\s\S]*\})\)$/.exec(ex)
        const p=m?JSON.parse(m[1]):{}
        value=probeAnswer(p)
      }
      else if(ex.includes('el.value=')){
        const m=/el\.value=((?:"(?:\\.|[^"\\])*"))/.exec(ex)
        state.filled=m?JSON.parse(m[1]):null
        value=state.filled
      }
      else if(ex.includes('getBoundingClientRect'))value={x:160,y:60}
      else if(ex.includes('data-usage-bar'))value={bars:1,widthPercent:'85%',fillClass:'x',fillColor:'rgb(1, 2, 3)',text:'85%'}
      else if(ex.includes('getElementById("box")'))value='clicked:'+state.filled
      else{
        const hit=(cfg.evaluate||[]).find(e=>ex.includes(e.match))
        value=hit?hit.value:null
      }
      respond(msg,{result:{type:value&&typeof value==='object'?'object':typeof value,value:value}})
    }
    else if(msg.method==='Emulation.setDeviceMetricsOverride'){state.width=msg.params.width;state.height=msg.params.height;respond(msg)}
    else if(msg.method==='Emulation.setEmulatedMedia'){
      const f=(msg.params.features||[])[0]
      if(f&&f.value)state.theme=f.value
      respond(msg)
    }
    else if(msg.method==='Input.dispatchMouseEvent'){
      const p=msg.params||{}
      if(p.type==='mousePressed'&&atCenter(msg,'#q')){state.qFocus=true;state.qSelectAll=false}
      else if(p.type==='mousePressed'&&atCenter(msg,'#go')){state.outText='out:'+state.qValue}
      respond(msg)
    }
    else if(msg.method==='Input.dispatchKeyEvent'){
      const p=msg.params||{}
      if(state.qFocus&&p.type==='keyDown'){
        if(p.key==='a'&&p.modifiers===4)state.qSelectAll=true
        else if(p.key==='Home'&&(p.modifiers&8))state.qSelectAll=true
        else if(p.key==='Backspace'&&!cfg.readonlyQ){state.qValue=state.qSelectAll?'':state.qValue.slice(0,-1);state.qSelectAll=false}
      }
      respond(msg)
    }
    else if(msg.method==='Input.insertText'){
      const t=String((msg.params||{}).text||'')
      if(state.qFocus&&!cfg.readonlyQ){state.qValue=state.qSelectAll?t:state.qValue+t;state.qSelectAll=false}
      respond(msg)
    }
    else if(msg.method==='Page.captureScreenshot')respond(msg,{data:png(state.width,state.height).toString('base64')})
    else if(msg.method==='Browser.close'){respond(msg);setTimeout(()=>process.exit(0),20)}
    else respond(msg)
  }
})
`

function baseProbe() {
  const rect = (x, y, width, height) => ({ found: true, x, y, width, height, top: y, bottom: y + height, left: x, right: x + width, visible: true })
  return {
    '#feed': {
      rect: rect(16, 120, 400, 160),
      state: { found: true, visible: true, text: 'Item 1 Item 2 Item 3 Item 4' },
      text: 'Item 1\nItem 2\nItem 3\nItem 4',
      scroll: { found: true, scrollTop: 32, scrollHeight: 192, clientHeight: 160, scrollLeft: 0, clientWidth: 400, scrollWidth: 400 }
    },
    // Seeded value mirrors sample.html's #q value attribute: fill
    // must replace it exactly, so an append-only fill fails the
    // spec's value/text equals assertions in this stub too.
    '#q': { rect: rect(16, 340, 200, 24), value: 'seeded-112' },
    '#go': { rect: rect(224, 340, 70, 24) },
    '#append': { rect: rect(16, 80, 80, 24) },
    '#show-toast': { rect: rect(16, 300, 140, 24) },
    '#toast': {
      rect: rect(164, 300, 90, 36),
      state: { found: true, visible: true, text: 'Saved' },
      style: { 'background-color': 'rgb(30, 160, 60)' },
      styleDark: { 'background-color': 'rgb(12, 90, 40)' }
    },
    '#out': { text: 'out:alpha-112', state: { found: true, visible: true, text: 'out:alpha-112' } },
    '#item-a': { rect: rect(16, 200, 300, 38) },
    '#item-b': { rect: rect(16, 246, 300, 38) },
    '#item-c': { rect: rect(16, 292, 300, 38) },
    '#list li': { texts: ['B', 'C', 'A'], count: 3 },
    '#hitem-a': { rect: rect(16, 380, 300, 38) },
    '#hitem-b': { rect: rect(16, 426, 300, 38) },
    '#hitem-c': { rect: rect(16, 472, 300, 38) },
    '#hlist li': { texts: ['B', 'C', 'A'], count: 3 }
  }
}

function setup(t, cfgOverrides = {}) {
  const dir = fs.mkdtempSync(join(fs.realpathSync(tmpdir()), 'headless-generic-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const root = join(dir, 'folder')
  const temp = join(dir, 'scratch')
  const base = join(dir, 'index')
  fs.mkdirSync(join(root, 'tools/qa/fixtures/headless-generic'), { recursive: true })
  fs.writeFileSync(join(root, sampleRel), sampleSource)
  fs.mkdirSync(join(root, 'assets'))
  fs.writeFileSync(join(root, 'assets/app.js'), 'fixture asset\n')
  // Only reachable through the entry-folder fallback: built apps
  // reference assets by absolute path from the output folder.
  fs.writeFileSync(join(root, 'tools/qa/fixtures/headless-generic/only-in-entry.js'), 'entry asset\n')
  fs.writeFileSync(join(root, 'notes.txt'), 'notes\n')
  // The Seatbelt profile refuses creating .env-named files inside a
  // parent sandbox; the serving guard rejects the name before any
  // filesystem read either way, so a missing fixture file is fine.
  try { fs.writeFileSync(join(root, '.env'), 'dummy\n') } catch (e) {
    if (e.code !== 'EPERM' && e.code !== 'EACCES') throw e
  }
  fs.writeFileSync(join(root, 'mock-init.js'), 'window.__mockInit = true\n')
  fs.mkdirSync(temp)
  fs.mkdirSync(base)
  const fakeShell = join(dir, 'chrome-headless-shell')
  fs.writeFileSync(fakeShell, fakeSource, { mode: 0o755 })
  const cfg = {
    probe: baseProbe(),
    pageText: 'Generic headless sample Item 4 Saved out:alpha-112',
    evaluate: [{ match: 'document.title', value: 'headless-generic sample' }],
    external: true,
    ...cfgOverrides
  }
  const cfgPath = join(dir, 'fake-config.json')
  fs.writeFileSync(cfgPath, JSON.stringify(cfg))
  const recordPath = join(dir, 'fake-record.jsonl')
  const rootStat = fs.lstatSync(root)
  const policy = {
    roots: [{ path: root, dev: rootStat.dev, ino: rootStat.ino }],
    base, temp, reader: [], records: [], browser: { shell: fakeShell }
  }
  const launcherPath = join(dir, 'tools.cjs')
  fs.writeFileSync(launcherPath, toolLauncher(policy))
  const records = () => fs.existsSync(recordPath)
    ? fs.readFileSync(recordPath, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l))
    : []
  const runTool = (args, name = 'headless_run', pol = policy) => {
    let exe = launcherPath
    if (pol !== policy) {
      exe = join(dir, 'tools-alt-' + Math.random().toString(36).slice(2) + '.cjs')
      fs.writeFileSync(exe, toolLauncher(pol))
    }
    const input = JSON.stringify({ id: 0, method: 'tools/call', params: { name, arguments: args } }) + '\n'
    const r = spawnSync(process.execPath, [exe], {
      input, encoding: 'utf8', timeout: 30000, cwd: dir,
      env: { ...process.env, FAKE_GENERIC_CONFIG: cfgPath, FAKE_GENERIC_RECORD: recordPath }
    })
    assert.equal(r.status, 0, r.stderr)
    return JSON.parse(r.stdout.trim().split('\n')[0]).result
  }
  return { dir, root, temp, base, fakeShell, cfgPath, recordPath, policy, launcherPath, records, runTool }
}

test('tools/list publishes headless_run with page+steps required and the fixed tools unchanged', t => {
  const s = setup(t)
  const input = JSON.stringify({ id: 9, method: 'tools/list', params: {} }) + '\n'
  const r = spawnSync(process.execPath, [s.launcherPath], { input, encoding: 'utf8', timeout: 20000, cwd: s.dir })
  assert.equal(r.status, 0, r.stderr)
  const tools = JSON.parse(r.stdout.trim()).result.tools
  const run = tools.find(x => x.name === 'headless_run')
  assert.ok(run, 'headless_run listed')
  assert.deepEqual(run.inputSchema.required, ['page', 'steps'])
  assert.deepEqual(Object.keys(run.inputSchema.properties).sort(),
    ['init', 'page', 'steps', 'theme', 'timeoutMs', 'viewport'])
  assert.match(run.description, /drag/)
  assert.match(run.description, /assert/)
  const check = tools.find(x => x.name === 'headless_check')
  assert.deepEqual(check.inputSchema.required, [])
  assert.deepEqual(Object.keys(check.inputSchema.properties), ['text'])
  const usage = tools.find(x => x.name === 'headless_usage_check')
  assert.deepEqual(usage.inputSchema.required, [])
  assert.deepEqual(Object.keys(usage.inputSchema.properties), ['percent'])
})

test('tools/list keeps pull_request_create conditional alongside headless_run (#112 merge into main)', t => {
  const s = setup(t)
  const listWith = pol => {
    const exe = join(s.dir, 'tools-pr-' + Math.random().toString(36).slice(2) + '.cjs')
    fs.writeFileSync(exe, toolLauncher(pol))
    const input = JSON.stringify({ id: 9, method: 'tools/list', params: {} }) + '\n'
    const r = spawnSync(process.execPath, [exe], { input, encoding: 'utf8', timeout: 20000, cwd: s.dir })
    assert.equal(r.status, 0, r.stderr)
    return JSON.parse(r.stdout.trim()).result.tools
  }
  // Without a PR endpoint in policy: pull_request_create stays
  // unpublished (the #105 conditional), headless_run stays published.
  const withoutPr = listWith(s.policy)
  assert.ok(!withoutPr.some(x => x.name === 'pull_request_create'), 'no endpoint, no pull tool')
  assert.ok(withoutPr.some(x => x.name === 'headless_run'), 'headless_run listed without endpoint')
  // With an endpoint: both are published, and neither schema moved.
  const withPr = listWith({ ...s.policy, pr: { socketPath: join(s.dir, 'pr.sock'), token: 't' } })
  const pull = withPr.find(x => x.name === 'pull_request_create')
  assert.ok(pull, 'pull_request_create listed with endpoint')
  assert.deepEqual(pull.inputSchema.required, [])
  assert.equal(pull.inputSchema.properties.title.type, 'string')
  assert.equal(pull.inputSchema.properties.body.type, 'string')
  assert.equal(pull.inputSchema.properties.draft.type, 'boolean')
  assert.equal(pull.inputSchema.properties.files.type, 'array')
  const run = withPr.find(x => x.name === 'headless_run')
  assert.ok(run, 'headless_run still listed with endpoint')
  assert.deepEqual(run.inputSchema.required, ['page', 'steps'])
})

test('headless_run executes the generic sample spec: fill replaces seeded value, resize-aware scroll, theme, computed style, bottom follow, pointer drag', { timeout: 60000 }, t => {
  const s = setup(t)
  const result = s.runTool({
    page: sampleSpec.page,
    steps: JSON.stringify(sampleSpec.steps),
    viewport: sampleSpec.viewport,
    theme: sampleSpec.theme,
    timeoutMs: sampleSpec.timeoutMs
  })
  assert.ok(!result.isError, JSON.stringify(result.content[0].text).slice(0, 600))
  const payload = JSON.parse(result.content[0].text)
  assert.equal(payload.ok, true)
  assert.equal(payload.failure, null)
  assert.equal(payload.steps.length, sampleSpec.steps.length)
  assert.ok(payload.steps.every(x => x.status === 'ok'), JSON.stringify(payload.steps))
  assert.equal(payload.page, sampleRel)
  assert.equal(payload.screenshot.width, 1280)
  assert.equal(payload.screenshot.height, 800)
  assert.equal(payload.diagnostics.fulfilled, 3, 'entry page, root asset and entry-folder asset fulfilled from checked files')
  assert.ok(payload.diagnostics.abortedExternal >= 1, 'external request aborted')
  assert.ok(payload.diagnostics.missingAsset >= 1, 'URL-encoded traversal request aborted as missing')
  const evaluateStep = payload.steps.find(x => x.action === 'evaluate')
  assert.equal(evaluateStep.value, 'headless-generic sample')
  // Fill replacement: #q starts as seeded-112 in the fixture, so
  // the equals assertions inside the spec only pass on complete
  // replacement -- an append would leave seeded-112alpha-112.
  const valueStep = payload.steps.find(x => x.action === 'assert' && x.actual === 'alpha-112')
  assert.equal(valueStep.actual, 'alpha-112', 'fill fully replaced the seeded value')
  const img = result.content.find(p => p.type === 'image')
  assert.ok(img && img.mimeType === 'image/png')
  const png = Buffer.from(img.data, 'base64')
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10])
  assert.equal(png.readUInt32BE(16), 1280)
  assert.equal(png.readUInt32BE(20), 800)
  const records = s.records()
  const launched = records.find(r => r.argv)
  assert.ok(launched, 'stub shell spawned')
  assert.ok(launched.argv.includes('--remote-debugging-pipe'))
  assert.ok(!launched.argv.includes('--no-sandbox'), 'Chromium sandbox stays on')
  assert.ok(launched.argv.some(a => a.startsWith('--proxy-server=')), 'discard proxy for unintercepted transports')
  assert.ok(launched.argv.some(a => a.startsWith('--host-resolver-rules=MAP * ~NOTFOUND')), 'no DNS resolution')
  assert.ok(launched.argv.includes('--force-webrtc-ip-handling-policy=disable_non_proxied_udp'), 'WebRTC cannot bypass the proxy/DNS isolation over direct UDP')
  const cdp = records.filter(r => r.cdp)
  const inputs = cdp.filter(r => r.cdp === 'Input.dispatchMouseEvent' || r.cdp === 'Input.insertText' || r.cdp === 'Input.dispatchKeyEvent')
  assert.ok(inputs.some(r => r.cdp === 'Input.insertText' && r.params.text === 'alpha-112'), 'trusted text input after fill')
  const pressed = inputs.filter(r => r.params && r.params.type === 'mousePressed')
  assert.ok(pressed.length >= 5, 'fill focus + 3 clicks + drag press, got ' + pressed.length)
  const dragMoves = inputs.filter(r => r.params && r.params.type === 'mouseMoved' && r.params.button === 'left')
  assert.ok(dragMoves.length >= 5, 'drag interpolates real pointer moves while pressed')
  // Endpoint centers are the settled pair captures: pointer list
  // ends at #item-c center (166,311), HTML5 list at #hitem-c (166,491).
  assert.ok(dragMoves.some(r => r.params.x === 166 && r.params.y === 311), 'pointer drag lands on the settled target center')
  assert.ok(dragMoves.some(r => r.params.x === 166 && r.params.y === 491), 'HTML5 drag lands on the settled target center')
  assert.ok(cdp.some(r => r.cdp === 'Runtime.evaluate' && String(r.params.expression || '').includes("behavior:'instant'")),
    'rect probes scroll instantly, never through CSS smooth scrolling')
  assert.ok(dragMoves.every(r => r.params.buttons === 1), 'drag moves carry the pressed-button bitmask (HTML5 drag initiation)')
  const releases = inputs.filter(r => r.params && r.params.type === 'mouseReleased')
  assert.ok(releases.length >= 5)
  assert.ok(inputs.some(r => r.params && r.params.type === 'mouseWheel' && r.params.deltaY === 600), 'real wheel scroll')
  // Selectorless scroll after resize to 900x600 must target the
  // current viewport center (450,300), not the stale initial
  // 1280x800 center (640,400).
  const resizedScroll = payload.steps.find(x => x.action === 'scroll' && x.deltaY === 120)
  assert.equal(resizedScroll.x, 450)
  assert.equal(resizedScroll.y, 300)
  assert.ok(inputs.some(r => r.params && r.params.type === 'mouseWheel' && r.params.deltaY === 120 && r.params.x === 450 && r.params.y === 300),
    'selectorless wheel after resize uses the current viewport center')
  assert.ok(!inputs.some(r => r.params && r.params.type === 'mouseWheel' && r.params.deltaY === 120 && r.params.x === 640),
    'no wheel at the stale pre-resize center')
  assert.ok(inputs.some(r => r.cdp === 'Input.dispatchKeyEvent' && r.params.key === 'Backspace'), 'fill deletes the select-all replacement')
  assert.ok(cdp.some(r => r.cdp === 'Emulation.setEmulatedMedia' && r.params.features[0].value === 'dark'), 'theme switch step')
  // Fill no longer relies on Cmd/Ctrl+A or line-by-line clearing
  // (both verified unreliable in the real dedicated shell): it
  // selects all via the parameterized selection probe, deletes
  // the selection with one Backspace, inserts trusted text and
  // probes the result. The stub records that sequence; the
  // gated real-shell tests verify the browser effects.
  assert.ok(inputs.some(r => r.params && r.params.type === 'keyDown'), 'fill sends key events')
  assert.ok(cdp.some(r => r.cdp === 'Runtime.evaluate' && String(r.params.expression || '').includes('genericSelectAll')), 'fill selects all content first')
  assert.ok(cdp.some(r => r.cdp === 'Runtime.evaluate' && String(r.params.expression || '').includes('genericFillState')), 'fill checks eligibility/focus state around the edit')
  assert.ok(!cdp.some(r => r.cdp === 'Input.dispatchKeyEvent' && r.params.key === 'Home'), 'fill selection path needs no line-clearing keys')
  assert.ok(!cdp.some(r => r.cdp === 'Input.dispatchKeyEvent' && r.params.key === 'a' && r.params.modifiers === 4), 'fill does not rely on Cmd+A')
  assert.ok(!cdp.some(r => r.cdp === 'Input.dispatchKeyEvent' && r.params.type === 'char'), 'press/fill never send a separate char event (CDP would double the keypress pathway)')
  // Drag settle: interpolation ends at the target centre, then the
  // release is settled with repeated held moves at the (ceiled)
  // centre, so dragover/dragend coordinates are the centre itself.
  const atCentre = (x, y) => dragMoves.filter(r => r.params.x === x && r.params.y === y).length
  assert.ok(atCentre(166, 311) >= 2, 'pointer drag settles at the target centre before release')
  assert.ok(atCentre(166, 491) >= 2, 'HTML5 drag settles at the target centre before release')
  assert.ok(inputs.some(r => r.params && r.params.type === 'mouseReleased' && r.params.x === 166 && r.params.y === 491), 'HTML5 drag releases at the settled centre')
  const fulfilled = cdp.filter(r => r.cdp === 'Fetch.fulfillRequest').map(r => r.params.requestId)
  const failedReq = cdp.filter(r => r.cdp === 'Fetch.failRequest').map(r => r.params.requestId)
  assert.equal(fulfilled.length, 3)
  assert.ok(failedReq.length >= 1, 'external request failed closed')
})

test('fill replaces the seeded value and type only appends (stub sequence)', t => {
  const s = setup(t)
  const result = s.runTool({
    page: sampleRel,
    steps: JSON.stringify([
      { action: 'fill', selector: '#q', text: 'ab' },
      { action: 'assert', kind: 'value', selector: '#q', equals: 'ab' },
      { action: 'type', selector: '#q', text: 'c' },
      { action: 'assert', kind: 'value', selector: '#q', equals: 'abc' },
      { action: 'fill', selector: '#q', text: '' },
      { action: 'assert', kind: 'value', selector: '#q', equals: '' },
      { action: 'screenshot' }
    ])
  })
  assert.ok(!result.isError, result.content[0].text)
  const payload = JSON.parse(result.content[0].text)
  assert.equal(payload.ok, true)
  assert.ok(payload.steps.every(x => x.status === 'ok'))
  const cdp = s.records().filter(r => r.cdp)
  const homes = cdp.filter(r => r.cdp === 'Input.dispatchKeyEvent' && r.params.key === 'Home' && r.params.type === 'keyDown')
  assert.equal(homes.length, 0, 'fill uses select-all, not line clearing; type sends no selection keys')
  const selects = cdp.filter(r => r.cdp === 'Runtime.evaluate' && String(r.params.expression || '').includes('genericSelectAll'))
  assert.equal(selects.length, 2, 'each fill selects all content first')
})

test('fill falls back to line clearing when the selection API is unsupported (stub)', t => {
  const s = setup(t, { selectUnsupported: true })
  const result = s.runTool({
    page: sampleRel,
    steps: JSON.stringify([
      { action: 'fill', selector: '#q', text: 'fb-value' },
      { action: 'assert', kind: 'value', selector: '#q', equals: 'fb-value' },
      { action: 'screenshot' }
    ])
  })
  assert.ok(!result.isError, result.content[0].text)
  const payload = JSON.parse(result.content[0].text)
  assert.equal(payload.ok, true)
  const cdp = s.records().filter(r => r.cdp)
  const homeDowns = cdp.filter(r => r.cdp === 'Input.dispatchKeyEvent' && r.params.key === 'Home' && r.params.type === 'keyDown')
  assert.equal(homeDowns.length, 1, 'fallback is a single Shift+Home pass (no line loop for single-line fields)')
  assert.ok((homeDowns[0].params.modifiers & 8), 'fallback clears with Shift+Home')
})

test('fill fails the step instead of reporting success when the value cannot change (stub readonly)', t => {
  const s = setup(t, { readonlyQ: true })
  const result = s.runTool({
    page: sampleRel,
    steps: JSON.stringify([
      { action: 'fill', selector: '#q', text: 'changed' },
      { action: 'screenshot' }
    ])
  })
  assert.equal(result.isError, true)
  const payload = JSON.parse(result.content[0].text)
  assert.equal(payload.ok, false)
  assert.equal(payload.failure.action, 'fill')
  assert.match(payload.failure.error, /fill failed/)
  assert.equal(payload.steps[0].status, 'failed')
  const keys = s.records().filter(r => r.cdp)
  assert.ok(!keys.some(r => r.cdp === 'Input.dispatchMouseEvent'), 'readonly preflight sends no click')
  assert.ok(!keys.some(r => r.cdp === 'Input.dispatchKeyEvent'), 'readonly preflight sends no keys')
  assert.ok(!keys.some(r => r.cdp === 'Input.insertText'), 'readonly preflight sends no text')
})

test('fill rejects a disabled target before any click or key (stub)', t => {
  const s = setup(t, { disabledQ: true })
  const result = s.runTool({
    page: sampleRel,
    steps: JSON.stringify([
      { action: 'fill', selector: '#q', text: 'changed' },
      { action: 'screenshot' }
    ])
  })
  assert.equal(result.isError, true)
  const payload = JSON.parse(result.content[0].text)
  assert.equal(payload.failure.action, 'fill')
  assert.match(payload.failure.error, /not editable/)
  const keys = s.records().filter(r => r.cdp)
  assert.ok(!keys.some(r => r.cdp === 'Input.dispatchMouseEvent'), 'disabled preflight sends no click (a click could land on another field or toggle a control)')
  assert.ok(!keys.some(r => r.cdp === 'Input.dispatchKeyEvent'), 'disabled preflight sends no keys to the previously focused field')
  assert.ok(!keys.some(r => r.cdp === 'Input.insertText'), 'disabled preflight sends no text')
})

test('fill fails closed when the selection probe errors, sending no keys (stub)', t => {
  const s = setup(t, { selectExplode: true })
  const result = s.runTool({
    page: sampleRel,
    steps: JSON.stringify([
      { action: 'fill', selector: '#q', text: 'changed' },
      { action: 'screenshot' }
    ])
  })
  assert.equal(result.isError, true)
  const payload = JSON.parse(result.content[0].text)
  assert.equal(payload.failure.action, 'fill')
  assert.match(payload.failure.error, /selection probe failed/)
  const keys = s.records().filter(r => r.cdp)
  assert.ok(!keys.some(r => r.cdp === 'Input.dispatchKeyEvent' && r.params.key === 'Backspace'), 'probe failure sends no Backspace')
  assert.ok(!keys.some(r => r.cdp === 'Input.insertText'), 'probe failure sends no text (no append into the focused field)')
})

test('fill probe functions classify targets and select without touching other fields (executed probes)', t => {
  const s = setup(t)
  const launcherText = fs.readFileSync(s.launcherPath, 'utf8')
  const extract = name => {
    const start = launcherText.indexOf('function ' + name + '(p){')
    assert.ok(start >= 0, name + ' present in launcher')
    const end = launcherText.indexOf('\n}\n', start)
    assert.ok(end > start, name + ' extractable')
    return launcherText.slice(start, end + 2)
  }
  const fillState = new Function(extract('genericFillState') + ';return genericFillState')()
  const selectAll = new Function(extract('genericSelectAll') + ';return genericSelectAll')()
  const saved = { document: globalThis.document, window: globalThis.window, getComputedStyle: globalThis.getComputedStyle }
  const rect = () => ({ x: 0, y: 0, width: 100, height: 20, top: 0, bottom: 20, left: 0, right: 100 })
  const field = props => Object.assign({
    isContentEditable: false, tagName: 'INPUT', type: 'text', value: 'abc',
    selectionStart: 0, selectionEnd: 3, disabled: false, readOnly: false,
    getBoundingClientRect: rect,
    focus() { this._focused = true },
    setSelectionRange(a, b) { this.selectionStart = a; this.selectionEnd = b }
  }, props)
  try {
    globalThis.getComputedStyle = () => ({ display: 'block', visibility: 'visible' })
    globalThis.window = {
      getSelection: () => ({ removeAllRanges() {}, addRange(r) { this.range = r } })
    }
    globalThis.document = {
      activeElement: null,
      createRange: () => ({ selectNodeContents(el) { this.el = el } })
    }
    const run = el => {
      globalThis.document.querySelector = () => el
      globalThis.document.activeElement = el && el._focused ? el : null
      return fillState({ selector: '#t' })
    }
    assert.deepEqual((({ found, kind, eligible, disabled, readOnly }) => ({ found, kind, eligible, disabled, readOnly }))(run(field())),
      { found: true, kind: 'field', eligible: true, disabled: false, readOnly: false })
    assert.equal(run(field({ disabled: true })).disabled, true)
    assert.equal(run(field({ readOnly: true })).readOnly, true)
    assert.equal(run(field({ type: 'checkbox' })).eligible, false)
    assert.equal(run(field({ tagName: 'BUTTON', type: 'submit', value: '' })).eligible, false)
    assert.equal(run(field({ type: 'number', selectionStart: null, selectionEnd: null })).eligible, true, 'number stays eligible for the fallback pass')
    assert.equal(run(field({ tagName: 'TEXTAREA', type: undefined })).kind, 'field')
    assert.equal(run({ isContentEditable: true, tagName: 'DIV', getBoundingClientRect: rect, focus() {} }).kind, 'contenteditable')
    assert.equal(run(null).found, false)
    // Selection executes on the target only; another field object
    // that a stray keypress could have edited stays untouched.
    const other = field({ value: 'other-value' })
    const target = field({ value: 'abcdef', selectionStart: 6, selectionEnd: 6 })
    globalThis.document.querySelector = () => target
    const sel = selectAll({ selector: '#t' })
    assert.deepEqual([sel.kind, sel.start, sel.end, sel.len], ['field', 0, 6, 6])
    assert.equal(target._focused, true)
    assert.equal(other.value, 'other-value')
    assert.equal(other._focused, undefined)
    const numSel = selectAll({ selector: '#t' })
    globalThis.document.querySelector = () => field({ type: 'number', selectionStart: null, selectionEnd: null })
    assert.equal(selectAll({ selector: '#t' }).kind, 'unsupported')
    assert.equal(numSel.kind, 'field')
  } finally {
    globalThis.document = saved.document
    globalThis.window = saved.window
    globalThis.getComputedStyle = saved.getComputedStyle
  }
})

test('drag settle keeps the ceiled centre when the settle rectRaw probe fails (stub)', t => {
  const probe = { ...baseProbe() }
  probe['#hitem-c'] = { rect: { found: true, x: 15.875, y: 471.875, width: 300, height: 38, top: 471.875, bottom: 509.875, left: 15.875, right: 315.875, visible: true } }
  const s = setup(t, { probe, settleRectFail: true })
  const result = s.runTool({
    page: sampleRel,
    steps: JSON.stringify([
      { action: 'drag', from: '#hitem-a', to: '#hitem-c' },
      { action: 'assert', kind: 'order', selector: '#hlist li', texts: ['B', 'C', 'A'] },
      { action: 'screenshot' }
    ])
  })
  assert.ok(!result.isError, result.content[0].text)
  const inputs = s.records().filter(r => r.cdp === 'Input.dispatchMouseEvent')
  const releases = inputs.filter(r => r.params.type === 'mouseReleased')
  assert.ok(releases.some(r => r.params.x === 166 && r.params.y === 491), 'release is at the ceiled pair centre (166,491), not the fractional (165.875,490.875)')
  assert.ok(!releases.some(r => r.params.x === 165.875 || r.params.y === 490.875), 'no release at the unceiled fractional centre')
  const settleMoves = inputs.filter(r => r.params.type === 'mouseMoved' && r.params.button === 'left' && r.params.x === 166 && r.params.y === 491)
  assert.ok(settleMoves.length >= 2, 'settle moves happen at the ceiled centre before release')
})

test('press sends keydown with text and never a separate char event (stub CDP sequence)', t => {
  const s = setup(t)
  const result = s.runTool({
    page: sampleRel,
    steps: JSON.stringify([
      { action: 'press', key: 'Enter' },
      { action: 'press', key: 'a' },
      { action: 'press', key: ' ' },
      { action: 'press', key: 'a', modifiers: ['control'] },
      { action: 'press', key: 'Backspace' },
      { action: 'screenshot' }
    ])
  })
  assert.ok(!result.isError, result.content[0].text)
  const keys = s.records().filter(r => r.cdp === 'Input.dispatchKeyEvent')
  assert.ok(!keys.some(r => r.params.type === 'char'), 'no explicit char events (they double the keypress pathway)')
  const downs = keys.filter(r => r.params.type === 'keyDown')
  const ups = keys.filter(r => r.params.type === 'keyUp')
  assert.equal(downs.length, 5)
  assert.equal(ups.length, 5)
  const byKey = k => downs.filter(r => r.params.key === k)
  assert.equal(byKey('Enter').length, 1)
  assert.equal(byKey('Enter')[0].params.text, '\r', 'Enter keydown carries its text so Chromium generates exactly one keypress')
  assert.equal(byKey('a').filter(r => !r.params.modifiers).length, 1)
  assert.equal(byKey('a').find(r => !r.params.modifiers).params.text, 'a')
  assert.equal(byKey(' ').length, 1)
  assert.equal(byKey(' ')[0].params.text, ' ')
  const ctrlA = byKey('a').find(r => r.params.modifiers === 2)
  assert.ok(ctrlA, 'control chord is sent as keydown with modifiers')
  assert.equal(byKey('Backspace')[0].params.text, undefined, 'non-text keys carry no text')
})

test('headless_run accepts an absolute page path under the workspace root', t => {
  const s = setup(t)
  const result = s.runTool({ page: join(s.root, sampleRel), steps: '[{"action":"screenshot"}]' })
  assert.ok(!result.isError, result.content[0].text)
  assert.equal(JSON.parse(result.content[0].text).ok, true)
})

test('an assertion failure returns structured isError with the failure point screenshot', t => {
  const s = setup(t)
  const result = s.runTool({
    page: sampleRel,
    steps: JSON.stringify([
      { action: 'assert', kind: 'style', selector: '#toast', property: 'background-color', equals: 'rgb(200, 60, 60)' }
    ])
  })
  assert.equal(result.isError, true)
  const payload = JSON.parse(result.content[0].text)
  assert.equal(payload.ok, false)
  assert.equal(payload.failure.step, 0)
  assert.equal(payload.failure.action, 'assert')
  assert.match(payload.failure.error, /assertion failed/)
  assert.equal(payload.steps[0].status, 'failed')
  assert.equal(payload.steps[0].detail.actual, 'rgb(30, 160, 60)')
  assert.ok(result.content.some(p => p.type === 'image'), 'failure point still screenshotted')
})

test('serving and spec guards fail before any browser is spawned', t => {
  const s = setup(t)
  const goodSteps = '[{"action":"screenshot"}]'
  const cases = [
    { page: '../outside.html', steps: goodSteps },
    { page: '/etc/passwd', steps: goodSteps },
    { page: '/tmp/outside.html', steps: goodSteps },
    { page: '.env', steps: goodSteps },
    { page: 'tools/qa/fixtures/headless-generic/missing.html', steps: goodSteps },
    { page: 'notes.txt', steps: goodSteps },
    { page: sampleRel, steps: 'not json' },
    { page: sampleRel, steps: '[{"action":"nope"}]' },
    { page: sampleRel, steps: JSON.stringify(Array.from({ length: 101 }, () => ({ action: 'wait', ms: 1 }))) },
    { page: sampleRel, steps: goodSteps, viewport: '99999x10' },
    { page: sampleRel, steps: goodSteps, viewport: '1280' },
    { page: sampleRel, steps: goodSteps, theme: 'sepia' },
    { page: sampleRel, steps: goodSteps, timeoutMs: '10' },
    { page: sampleRel, steps: goodSteps, init: '../evil.js' },
    { page: sampleRel, steps: goodSteps, init: sampleRel },
    { page: sampleRel, steps: '[{"action":"assert","kind":"bogus","selector":"#x"}]' },
    { page: sampleRel, steps: '[{"action":"fill","selector":"#q"}]' },
    { page: sampleRel, steps: '[{"action":"click","selector":"#x","bogus":1}]' },
    { page: sampleRel, steps: '[{"action":"goto","page":"../outside.html"}]' }
  ]
  const before = s.records().length
  for (const args of cases) {
    const result = s.runTool(args)
    assert.equal(result.isError, true, JSON.stringify(args).slice(0, 120) + ' -> ' + result.content[0].text.slice(0, 160))
  }
  assert.equal(s.records().length, before, 'no shell spawned for any rejected call')
})

test('init script from the page root is injected before navigation and stays page-scoped', t => {
  const s = setup(t)
  const result = s.runTool({ page: sampleRel, steps: '[{"action":"screenshot"}]', init: 'mock-init.js' })
  assert.ok(!result.isError, result.content[0].text)
  const init = s.records().filter(r => r.cdp === 'Page.addScriptToEvaluateOnNewDocument')
  assert.equal(init.length, 1)
  assert.match(init[0].params.source, /__mockInit/)
})

test('overall timeout returns structured failure, closes the browser and removes the profile', { timeout: 30000 }, t => {
  const s = setup(t, { hangExpression: 'hangForever' })
  const started = Date.now()
  const result = s.runTool({
    page: sampleRel,
    steps: '[{"action":"evaluate","expression":"hangForever()"}]',
    timeoutMs: '1500'
  })
  const elapsed = Date.now() - started
  assert.ok(elapsed < 15000, 'bounded by the overall timeout, took ' + elapsed + 'ms')
  assert.equal(result.isError, true)
  const payload = JSON.parse(result.content[0].text)
  assert.equal(payload.ok, false)
  assert.match(payload.failure.error, /timed out/)
  const records = s.records()
  assert.ok(records.some(r => r.cdp === 'Browser.close'), 'browser close attempted on timeout')
  const launched = records.find(r => r.argv)
  const profileArg = launched.argv.find(a => a.startsWith('--user-data-dir='))
  assert.ok(profileArg)
  assert.equal(fs.existsSync(profileArg.slice('--user-data-dir='.length)), false, 'temp profile removed with the job')
})

test('missing dedicated shell keeps the recovery guidance and spawns nothing', t => {
  const s = setup(t)
  const noBrowser = { ...s.policy }
  delete noBrowser.browser
  const before = s.records().length
  const result = s.runTool({ page: sampleRel, steps: '[{"action":"screenshot"}]' }, 'headless_run', noBrowser)
  assert.equal(result.isError, true)
  assert.match(result.content[0].text, /install-headless-shell\.cjs/)
  assert.equal(s.records().length, before)
})

test('fixed headless_check still works through the same launcher', t => {
  const s = setup(t)
  const result = s.runTool({ text: 'hi-112' }, 'headless_check')
  assert.ok(!result.isError, result.content[0].text)
  const data = JSON.parse(result.content[0].text)
  assert.equal(data.state, 'clicked:hi-112')
  assert.ok(result.content.some(p => p.type === 'image'))
})

test('overall timeout also bounds setup/navigation and still closes the browser', { timeout: 30000 }, t => {
  const s = setup(t, { hangNavigate: true })
  const started = Date.now()
  const result = s.runTool({
    page: sampleRel,
    steps: '[{"action":"screenshot"}]',
    timeoutMs: '1500'
  })
  const elapsed = Date.now() - started
  assert.ok(elapsed < 15000, 'navigation timeout bounded the whole run, took ' + elapsed + 'ms')
  assert.equal(result.isError, true)
  const payload = JSON.parse(result.content[0].text)
  assert.equal(payload.ok, false)
  assert.equal(payload.failure.step, -1, 'setup-phase failure is reported, not a plain error')
  assert.match(payload.failure.error, /timed out/)
  assert.equal(payload.screenshot, null, 'no screenshot is promised past the budget')
  assert.ok(!result.content.some(p => p.type === 'image'))
  assert.ok(s.records().some(r => r.cdp === 'Browser.close'), 'browser close attempted after setup timeout')
})

test('attached subframe sessions get Fetch interception on their own session', t => {
  const s = setup(t, { iframeAttach: true })
  const result = s.runTool({ page: sampleRel, steps: '[{"action":"screenshot"}]' })
  assert.ok(!result.isError, result.content[0].text)
  const payload = JSON.parse(result.content[0].text)
  assert.ok(payload.diagnostics.abortedExternal >= 2, 'main-page and subframe external requests aborted: ' + JSON.stringify(payload.diagnostics))
  const records = s.records()
  assert.ok(records.some(r => r.cdp === 'Target.setAutoAttach'), 'auto-attach requested for new targets')
  assert.ok(records.some(r => r.cdp === 'Fetch.enable' && r.sessionId === 's2'), 'Fetch enabled on the attached subframe session')
  assert.ok(records.some(r => r.cdp === 'Fetch.failRequest' && r.sessionId === 's2'), 'subframe request answered on its own session')
})

test('a symlink asset escaping the root is aborted, never served', t => {
  const s = setup(t)
  const outside = join(s.dir, 'outside-target.txt')
  fs.writeFileSync(outside, 'outside-content-never-served\n')
  try {
    fs.symlinkSync(outside, join(s.root, 'evil-link.js'))
  } catch (e) {
    if (e.code === 'EPERM' || e.code === 'EACCES') return t.skip('symlink creation denied by the parent sandbox; host re-verification covers this')
    throw e
  }
  const cfg = JSON.parse(fs.readFileSync(s.cfgPath, 'utf8'))
  cfg.extraUrls = ['https://fixture.invalid/evil-link.js']
  fs.writeFileSync(s.cfgPath, JSON.stringify(cfg))
  const result = s.runTool({ page: sampleRel, steps: '[{"action":"screenshot"}]' })
  assert.ok(!result.isError, result.content[0].text)
  assert.doesNotMatch(result.content[0].text, /outside-content-never-served/)
  const payload = JSON.parse(result.content[0].text)
  assert.ok(payload.diagnostics.missingAsset >= 1, 'symlink asset counted as missing/aborted')
  assert.equal(payload.diagnostics.fulfilled, 3, 'only the checked entry and assets were fulfilled')
})

test('headless_run renders the generic sample with the real dedicated shell',
  { skip: process.env.MANTA_TEST_SEATBELT !== '1', timeout: 120000 }, t => {
    const dir = fs.mkdtempSync(join(fs.realpathSync(tmpdir()), 'headless-generic-real-'))
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
    const root = join(dir, 'folder')
    fs.mkdirSync(join(root, 'tools/qa/fixtures/headless-generic'), { recursive: true })
    fs.writeFileSync(join(root, sampleRel), sampleSource)
    const w = goWorkspace(root, join(dir, 'account'), undefined, new Map())
    t.after(w.close)
    assert.equal(w.available, true, w.reason)
    const [exe, ...args] = JSON.parse(w.env.OPENCODE_CONFIG_CONTENT).mcp.workspace.command
    const input = JSON.stringify({
      id: 0, method: 'tools/call',
      params: {
        name: 'headless_run',
        arguments: {
          page: sampleSpec.page,
          steps: JSON.stringify(sampleSpec.steps),
          viewport: sampleSpec.viewport,
          theme: sampleSpec.theme,
          timeoutMs: sampleSpec.timeoutMs
        }
      }
    }) + '\n'
    const r = spawnSync(exe, args, { cwd: w.cwd, env: {}, input, encoding: 'utf8', timeout: 90000 })
    assert.equal(r.status, 0, r.stderr)
    const result = JSON.parse(r.stdout.trim().split('\n')[0]).result
    if (result.isError) {
      if (/dedicated headless shell unavailable/.test(result.content[0].text)) {
        return t.skip('dedicated headless shell not installed on this host: pnpm run qa:install-headless-shell')
      }
      throw new Error(result.content[0].text)
    }
    const payload = JSON.parse(result.content[0].text)
    assert.equal(payload.ok, true, JSON.stringify(payload.steps))
    assert.ok(payload.steps.every(x => x.status === 'ok'))
    const img = result.content.find(p => p.type === 'image')
    assert.ok(img && img.mimeType === 'image/png')
    const png = Buffer.from(img.data, 'base64')
    assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10])
    // Real-render judgment in one batch: the PNG must be the
    // sample spec's viewport, and the reported screenshot size
    // must be that same real image -- not a stub-sized buffer.
    const [vw, vh] = sampleSpec.viewport.split('x').map(Number)
    assert.equal(png.readUInt32BE(16), vw)
    assert.equal(png.readUInt32BE(20), vh)
    assert.deepEqual(payload.screenshot,
      { width: vw, height: vh, bytes: png.length })
  })

// Regression for the two real-shell failures found after restart:
// fill left "seeded-11alpha-112" (Cmd/Ctrl+A over CDP did not
// select in the dedicated shell) and the HTML5 drag to a centre
// landed before the target (fractional centre 536.875 truncates
// to DragEvent y=536, above the 536.875 midpoint). This gated
// test drives the real page JS: input/textarea/controlled/
// contenteditable replacement, empty fill, Japanese and multiline
// text, type-appends, and both drag flavours to their centres.
// With the old launcher the fill asserts fail ("seeded-11..."),
// so this captures the failure instead of the stub's scripted
// probe answers.
test('headless_run fill replaces values and drags land on centres with the real dedicated shell',
  { skip: process.env.MANTA_TEST_SEATBELT !== '1', timeout: 120000 }, t => {
    const fillDragHtml = [
      '<!doctype html><meta charset="utf-8"><title>fill-drag probe</title>',
      '<style>body{font:16px system-ui}li{border:1px solid #888;padding:8px;margin:4px 0;user-select:none;touch-action:none}#h li{cursor:grab}</style>',
      '<label>i <input id="i" value="seeded-i"></label><br>',
      '<label>ta <textarea id="ta" rows="4" cols="30">line1',
      'line2',
      'line3</textarea></label><br>',
      '<label>ctl <input id="ctl" value="old-ctl"></label> <span id="ctl-out">init</span><br>',
      '<div id="ce" contenteditable="true">ce-one ce-two</div>',
      '<textarea id="big" rows="12" cols="30">L1',
      'L2', 'L3', 'L4', 'L5', 'L6', 'L7', 'L8', 'L9', 'L10', 'L11',
      'L12</textarea><br>',
      '<textarea id="wrap" rows="6" cols="20">' + 'a'.repeat(116),
      'second-line</textarea><br>',
      '<input id="long" value="' + 'x'.repeat(260) + '"><br>',
      '<input id="ro" readonly value="keep-ro"><br>',
      '<input id="dis" disabled value="keep-dis"><br>',
      '<input id="cb" type="checkbox"><br>',
      '<button id="btn" type="button">btn</button><br>',
      '<input id="num" type="number" value="42"><br>',
      '<textarea id="el" rows="3">',
      '', '', 'abc', '',
      '</textarea><br>',
      '<ul id="p"><li id="pa">A</li><li id="pb">B</li><li id="pc">C</li></ul>',
      '<ul id="h"><li id="ha" draggable="true">A</li><li id="hb" draggable="true">B</li><li id="hc" draggable="true">C</li></ul>',
      '<script>',
      "document.getElementById('ctl').addEventListener('input',function(){document.getElementById('ctl-out').textContent='in:'+this.value});",
      "document.querySelectorAll('#p li').forEach(function(li){li.addEventListener('pointerdown',function(e){li.classList.add('dragging');try{li.setPointerCapture(e.pointerId)}catch(x){}});li.addEventListener('pointerup',function(e){li.classList.remove('dragging');var u=document.elementFromPoint(e.clientX,e.clientY);var tg=u&&u.closest?u.closest('#p li'):null;if(tg&&tg!==li){var r=tg.getBoundingClientRect();if(e.clientY>=r.top+r.height/2)tg.after(li);else tg.before(li)}})});",
      "var hd=null;document.querySelectorAll('#h li').forEach(function(li){li.addEventListener('dragstart',function(e){hd=li;if(e.dataTransfer){e.dataTransfer.effectAllowed='move';try{e.dataTransfer.setData('text/plain',li.textContent)}catch(x){}}});li.addEventListener('dragend',function(){hd=null});li.addEventListener('dragover',function(e){e.preventDefault()});li.addEventListener('drop',function(e){e.preventDefault();if(!hd||hd===li)return;var r=li.getBoundingClientRect();if(e.clientY>=r.top+r.height/2)li.after(hd);else li.before(hd)})});",
      '</script>'
    ].join('\n')
    const dir = fs.mkdtempSync(join(fs.realpathSync(tmpdir()), 'headless-filldrag-real-'))
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
    const root = join(dir, 'folder')
    fs.mkdirSync(root, { recursive: true })
    fs.writeFileSync(join(root, 'fill-drag.html'), fillDragHtml)
    const w = goWorkspace(root, join(dir, 'account'), undefined, new Map())
    t.after(w.close)
    assert.equal(w.available, true, w.reason)
    const [exe, ...args] = JSON.parse(w.env.OPENCODE_CONFIG_CONTENT).mcp.workspace.command
    const steps = [
      { action: 'fill', selector: '#i', text: 'alpha-i' },
      { action: 'assert', kind: 'value', selector: '#i', equals: 'alpha-i' },
      { action: 'fill', selector: '#i', text: '' },
      { action: 'assert', kind: 'value', selector: '#i', equals: '' },
      { action: 'fill', selector: '#i', text: 'ab' },
      { action: 'press', key: 'End' },
      { action: 'type', text: 'c' },
      { action: 'assert', kind: 'value', selector: '#i', equals: 'abc' },
      { action: 'fill', selector: '#ta', text: '日本語\n2行目' },
      { action: 'assert', kind: 'value', selector: '#ta', equals: '日本語\n2行目' },
      { action: 'fill', selector: '#ctl', text: 'new-ctl-日本' },
      { action: 'assert', kind: 'value', selector: '#ctl', equals: 'new-ctl-日本' },
      { action: 'assert', kind: 'text', selector: '#ctl-out', equals: 'in:new-ctl-日本' },
      { action: 'fill', selector: '#ce', text: 'ce-new' },
      { action: 'assert', kind: 'text', selector: '#ce', equals: 'ce-new' },
      { action: 'fill', selector: '#big', text: 'NEWSEL' },
      { action: 'assert', kind: 'value', selector: '#big', equals: 'NEWSEL' },
      { action: 'fill', selector: '#wrap', text: 'WRAPNEW' },
      { action: 'assert', kind: 'value', selector: '#wrap', equals: 'WRAPNEW' },
      { action: 'fill', selector: '#long', text: 'NEW' },
      { action: 'assert', kind: 'value', selector: '#long', equals: 'NEW' },
      { action: 'fill', selector: '#el', text: 'X' },
      { action: 'assert', kind: 'value', selector: '#el', equals: 'X' },
      { action: 'fill', selector: '#num', text: '7' },
      { action: 'assert', kind: 'value', selector: '#num', equals: '7' },
      { action: 'drag', from: '#pa', to: '#pc' },
      { action: 'assert', kind: 'order', selector: '#p li', texts: ['B', 'C', 'A'] },
      { action: 'drag', from: '#ha', to: '#hc' },
      { action: 'assert', kind: 'order', selector: '#h li', texts: ['B', 'C', 'A'] },
      { action: 'screenshot' }
    ]
    const input = JSON.stringify({
      id: 0, method: 'tools/call',
      params: {
        name: 'headless_run',
        arguments: {
          page: 'fill-drag.html',
          steps: JSON.stringify(steps),
          viewport: '1280x800',
          theme: 'light',
          timeoutMs: '60000'
        }
      }
    }) + '\n'
    const r = spawnSync(exe, args, { cwd: w.cwd, env: {}, input, encoding: 'utf8', timeout: 90000 })
    assert.equal(r.status, 0, r.stderr)
    const result = JSON.parse(r.stdout.trim().split('\n')[0]).result
    if (result.isError) {
      if (/dedicated headless shell unavailable/.test(result.content[0].text)) {
        return t.skip('dedicated headless shell not installed on this host: pnpm run qa:install-headless-shell')
      }
      throw new Error(result.content[0].text)
    }
    const payload = JSON.parse(result.content[0].text)
    assert.equal(payload.ok, true, JSON.stringify(payload.steps))
    assert.ok(payload.steps.every(x => x.status === 'ok'))
    const img = result.content.find(p => p.type === 'image')
    assert.ok(img && img.mimeType === 'image/png')
    const png = Buffer.from(img.data, 'base64')
    assert.equal(png.readUInt32BE(16), 1280)
    assert.equal(png.readUInt32BE(20), 800)
    assert.deepEqual(payload.screenshot,
      { width: 1280, height: 800, bytes: png.length })
    // Readonly fields must fail the fill step, not report a
    // false success with the old value still in place.
    const input2 = JSON.stringify({
      id: 0, method: 'tools/call',
      params: {
        name: 'headless_run',
        arguments: {
          page: 'fill-drag.html',
          steps: JSON.stringify([
            { action: 'fill', selector: '#ro', text: 'changed' },
            { action: 'screenshot' }
          ]),
          viewport: '1280x800',
          theme: 'light',
          timeoutMs: '30000'
        }
      }
    }) + '\n'
    const r2 = spawnSync(exe, args, { cwd: w.cwd, env: {}, input: input2, encoding: 'utf8', timeout: 90000 })
    assert.equal(r2.status, 0, r2.stderr)
    const result2 = JSON.parse(r2.stdout.trim().split('\n')[0]).result
    assert.equal(result2.isError, true, result2.content[0].text)
    const payload2 = JSON.parse(result2.content[0].text)
    assert.equal(payload2.ok, false)
    assert.equal(payload2.failure.action, 'fill')
    assert.match(payload2.failure.error, /not editable/)
    // Disabled (even with text equal to its current value),
    // non-text controls and missing targets must fail at
    // preflight, before any click/key can reach another field
    // or toggle/activate the target.
    for (const [sel, text, why] of [
      ['#dis', 'keep-dis', /not editable/],
      ['#cb', 'on', /not editable/],
      ['#btn', 'btn', /not editable/],
      ['#nope', 'x', /target not found/]
    ]) {
      const input3 = JSON.stringify({
        id: 0, method: 'tools/call',
        params: {
          name: 'headless_run',
          arguments: {
            page: 'fill-drag.html',
            steps: JSON.stringify([
              { action: 'fill', selector: sel, text },
              { action: 'screenshot' }
            ]),
            viewport: '1280x800',
            theme: 'light',
            timeoutMs: '30000'
          }
        }
      }) + '\n'
      const r3 = spawnSync(exe, args, { cwd: w.cwd, env: {}, input: input3, encoding: 'utf8', timeout: 90000 })
      assert.equal(r3.status, 0, r3.stderr)
      const result3 = JSON.parse(r3.stdout.trim().split('\n')[0]).result
      assert.equal(result3.isError, true, sel + ': ' + result3.content[0].text)
      const payload3 = JSON.parse(result3.content[0].text)
      assert.equal(payload3.ok, false)
      assert.equal(payload3.failure.action, 'fill')
      assert.match(payload3.failure.error, why)
    }
  })

// Regression for press double-dispatch (#112 follow-up): the old
// launcher sent keyDown with text AND a separate char event, so
// Chromium produced two keypress pathways per press -- a plain
// button clicked twice per Enter (pointer 1 -> Enter -> 3
// total), 'a' inserted twice, Enter making two line breaks /
// two form submits, Space keypress firing twice, and the extra
// char firing even when keydown was preventDefaulted. This
// gated test records keydown/keypress/beforeinput/input/click/
// submit/keyup order and counts on a synthetic page with the
// real dedicated shell; with the old sequence every snap below
// differs. The stub test above pins the CDP sequence itself.
test('headless_run press fires each key exactly once with the real dedicated shell',
  { skip: process.env.MANTA_TEST_SEATBELT !== '1', timeout: 120000 }, t => {
    const pressHtml = `<!doctype html><meta charset="utf-8"><title>press probe</title>
<button id="btn" type="button">btn</button> <span id="btn-n">0</span><br>
<button id="btn2" type="button">btn2-pd</button> <span id="btn2-n">0</span><br>
<input id="inp" value=""><br>
<textarea id="ta" rows="3" cols="30">ab</textarea><br>
<textarea id="ta2" rows="3" cols="30">xy</textarea><br>
<form id="form"><input id="fin" value="f"><span id="sub-n">0</span></form>
<div id="log">init</div>
<script>
window.__ev=[];window.__n={btn:0,btn2:0,sub:0};
function rec(e){window.__ev.push(e.type+':'+(e.target.id||e.target.tagName)+':'+(e.key||e.data||e.inputType||''))}
document.addEventListener('keydown',rec,true);
document.addEventListener('keypress',rec,true);
document.addEventListener('beforeinput',rec,true);
document.addEventListener('input',rec,true);
document.addEventListener('keyup',rec,true);
document.addEventListener('click',function(e){rec(e);if(e.target.id==='btn'){window.__n.btn++;document.getElementById('btn-n').textContent=window.__n.btn}if(e.target.id==='btn2'){window.__n.btn2++;document.getElementById('btn2-n').textContent=window.__n.btn2}},true);
document.getElementById('btn2').addEventListener('keydown',function(e){if(e.key==='Enter')e.preventDefault()});
document.getElementById('ta2').addEventListener('keydown',function(e){if(e.key==='Enter')e.preventDefault()});
document.getElementById('form').addEventListener('submit',function(e){e.preventDefault();window.__n.sub++;document.getElementById('sub-n').textContent=window.__n.sub;rec(e)});
function snap(){document.getElementById('log').textContent=JSON.stringify({ev:window.__ev,n:window.__n,inp:document.getElementById('inp').value,ta:document.getElementById('ta').value,ta2:document.getElementById('ta2').value})}
</script>`
    const dir = fs.mkdtempSync(join(fs.realpathSync(tmpdir()), 'headless-press-real-'))
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
    const root = join(dir, 'folder')
    fs.mkdirSync(root, { recursive: true })
    fs.writeFileSync(join(root, 'press.html'), pressHtml)
    const w = goWorkspace(root, join(dir, 'account'), undefined, new Map())
    t.after(w.close)
    assert.equal(w.available, true, w.reason)
    const [exe, ...args] = JSON.parse(w.env.OPENCODE_CONFIG_CONTENT).mcp.workspace.command
    const clear = "window.__ev.length=0; 'cleared'"
    const snap = "(snap(), document.getElementById('log').textContent)"
    const atEnd = id => "(function(){var e=document.getElementById('" + id + "');e.focus();e.setSelectionRange(e.value.length,e.value.length);window.__ev.length=0;return 'end'})()"
    const steps = [
      { action: 'click', selector: '#btn' },
      { action: 'evaluate', expression: clear },
      { action: 'press', key: 'Enter' },
      { action: 'evaluate', expression: snap },
      { action: 'click', selector: '#inp' },
      { action: 'evaluate', expression: clear },
      { action: 'press', key: 'a' },
      { action: 'evaluate', expression: snap },
      { action: 'click', selector: '#btn' },
      { action: 'evaluate', expression: clear },
      { action: 'press', key: ' ' },
      { action: 'evaluate', expression: snap },
      { action: 'click', selector: '#fin' },
      { action: 'evaluate', expression: clear },
      { action: 'press', key: 'Enter' },
      { action: 'evaluate', expression: snap },
      { action: 'click', selector: '#btn2' },
      { action: 'evaluate', expression: clear },
      { action: 'press', key: 'Enter' },
      { action: 'evaluate', expression: snap },
      { action: 'click', selector: '#ta2' },
      { action: 'evaluate', expression: atEnd('ta2') },
      { action: 'press', key: 'Enter' },
      { action: 'evaluate', expression: snap },
      { action: 'click', selector: '#ta' },
      { action: 'evaluate', expression: atEnd('ta') },
      { action: 'press', key: 'Enter' },
      { action: 'evaluate', expression: snap },
      { action: 'click', selector: '#inp' },
      { action: 'evaluate', expression: clear },
      { action: 'press', key: 'a', modifiers: ['control'] },
      { action: 'evaluate', expression: snap },
      { action: 'screenshot' }
    ]
    const input = JSON.stringify({
      id: 0, method: 'tools/call',
      params: {
        name: 'headless_run',
        arguments: {
          page: 'press.html',
          steps: JSON.stringify(steps),
          viewport: '1280x800',
          theme: 'light',
          timeoutMs: '60000'
        }
      }
    }) + '\n'
    const r = spawnSync(exe, args, { cwd: w.cwd, env: {}, input, encoding: 'utf8', timeout: 90000 })
    assert.equal(r.status, 0, r.stderr)
    const result = JSON.parse(r.stdout.trim().split('\n')[0]).result
    if (result.isError) {
      if (/dedicated headless shell unavailable/.test(result.content[0].text)) {
        return t.skip('dedicated headless shell not installed on this host: pnpm run qa:install-headless-shell')
      }
      throw new Error(result.content[0].text)
    }
    const payload = JSON.parse(result.content[0].text)
    assert.equal(payload.ok, true, JSON.stringify(payload.steps))
    assert.ok(payload.steps.every(x => x.status === 'ok'))
    const snaps = payload.steps
      .filter(x => x.action === 'evaluate' && typeof x.value === 'string' && x.value.startsWith('{'))
      .map(x => JSON.parse(x.value))
    const base = { inp: '', ta: 'ab', ta2: 'xy' }
    assert.deepEqual(snaps, [
      { ev: ['keydown:btn:Enter', 'keypress:btn:Enter', 'click:btn:', 'keyup:btn:Enter'], n: { btn: 2, btn2: 0, sub: 0 }, ...base },
      { ev: ['keydown:inp:a', 'keypress:inp:a', 'beforeinput:inp:a', 'input:inp:a', 'keyup:inp:a'], n: { btn: 2, btn2: 0, sub: 0 }, ...base, inp: 'a' },
      { ev: ['keydown:btn: ', 'keypress:btn: ', 'keyup:btn: ', 'click:btn:'], n: { btn: 4, btn2: 0, sub: 0 }, ...base, inp: 'a' },
      { ev: ['keydown:fin:Enter', 'keypress:fin:Enter', 'beforeinput:fin:insertLineBreak', 'submit:form:', 'keyup:fin:Enter'], n: { btn: 4, btn2: 0, sub: 1 }, ...base, inp: 'a' },
      { ev: ['keydown:btn2:Enter', 'keyup:btn2:Enter'], n: { btn: 4, btn2: 1, sub: 1 }, ...base, inp: 'a' },
      { ev: ['keydown:ta2:Enter', 'keyup:ta2:Enter'], n: { btn: 4, btn2: 1, sub: 1 }, ...base, inp: 'a' },
      { ev: ['keydown:ta:Enter', 'keypress:ta:Enter', 'beforeinput:ta:insertLineBreak', 'input:ta:insertLineBreak', 'keyup:ta:Enter'], n: { btn: 4, btn2: 1, sub: 1 }, ...base, inp: 'a', ta: 'ab\n' },
      { ev: ['keydown:inp:a', 'keyup:inp:a'], n: { btn: 4, btn2: 1, sub: 1 }, ...base, inp: 'a', ta: 'ab\n' }
    ])
  })
