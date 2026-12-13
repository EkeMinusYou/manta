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
      let value=null
      if(ex==='document.readyState')value='complete'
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
        else if(p.key==='Backspace'){state.qValue=state.qSelectAll?'':state.qValue.slice(0,-1);state.qSelectAll=false}
      }
      respond(msg)
    }
    else if(msg.method==='Input.insertText'){
      const t=String((msg.params||{}).text||'')
      if(state.qFocus){state.qValue=state.qSelectAll?t:state.qValue+t;state.qSelectAll=false}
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
  assert.ok(cdp.some(r => r.cdp === 'Input.dispatchKeyEvent' && r.params.key === 'a' && r.params.modifiers === 4), 'fill selects all with the keyboard')
  const fulfilled = cdp.filter(r => r.cdp === 'Fetch.fulfillRequest').map(r => r.params.requestId)
  const failedReq = cdp.filter(r => r.cdp === 'Fetch.failRequest').map(r => r.params.requestId)
  assert.equal(fulfilled.length, 3)
  assert.ok(failedReq.length >= 1, 'external request failed closed')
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
