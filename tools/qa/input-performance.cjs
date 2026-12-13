// Run after pnpm run build. The optional argument points to a second local renderer build.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { resolve } = require('node:path')
const launch = require('./headless-shell.cjs')
const root = resolve(process.argv[2] || 'out/renderer')
const probes = ['App', 'MarkdownMessage', 'MessageActions', 'ComposerBackdrop', 'ComposerBackdropLine', 'groupTurnRows']

function fixture(size) {
  // Count durable draft writes: before the coalescing fix every
  // keystroke synchronously rewrote the whole drafts record.
  window.__draftWrites = 0
  const setItem = Storage.prototype.setItem
  Storage.prototype.setItem = function(key, value) {
    if (key === 'manta.composer.drafts') window.__draftWrites++
    return setItem.call(this, key, value)
  }
  const now = new Date().toISOString()
  const bot = {id:'test',name:'Studio',folder:'Studio',agent:'codex',account:'demo',
    loginStatus:{loggedIn:true},paused:false,firstRun:false,createdAt:now,
    workers:[],tools:[],disabledSkills:[],skillProjects:[],notifications:{},permissionMode:'ask'}
  const task = {id:'task',workerId:'one',workerName:'default',projectName:'Test',projectPath:'/demo',
    account:'demo',agent:'codex',status:'running',task:'確認',createdAt:now}
  const handlers = {}
  const history = Array.from({length:size}, (_,i)=>({
    role:i%2?'assistant':'user',at:now,text:'メッセージ '+i+' **内容** と `value` を確認します。\n\n次の項目に進みます。'
  }))
  const data = {listBots:[bot],listAccounts:[],listDispatches:[task],listWorkers:[
    {...task,id:'one',lastTask:task,updatedAt:now,chat:{kind:'home'}}
  ],getHistory:history,listItems:{items:[],corruptCount:0},getBotsEnabled:true,
  getPanelWidth:350,getSidebarWidth:220,getLanguage:{language:'ja',locale:'ja'},getChatPermission:'ask',
  getHostAppearance:{theme:'dark',appFontFamily:'',reduceVisualEffects:true},getPermissionRules:[],
  getBotMemory:null,getMemoryUpkeep:null,getLookAround:null,getBotAvatarData:null,getAgentAvailability:{available:true},getOrchestrationSettings:{maxWorkerDepth:6},dispatchProgress:task}
  window.manta = new Proxy({}, { get(_,key) {
    if(key.startsWith('on')) return fn=>{ handlers[key]=fn;return ()=>delete handlers[key] }
    return async()=>key in data ? data[key] : key.startsWith('list')?[]:new Promise(()=>{})
  }})
  window.tick = i=>{
    handlers.onSessionEvent({botName:bot.name,event:{type:'text',text:'更新'+i}})
    handlers.onWorkerEvent({botName:bot.name,dispatch:{...task,task:'確認 '+i}})
  }
  window.renders = Object.create(null)
}

async function measure({long,live,ime,count,probes}) {
  const el = document.querySelector('.composer textarea')
  const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set
  const pause = ms=>new Promise(r=>setTimeout(r,ms))
  // A task posted inside rAF runs after the rendering opportunity. This is
  // a frame proxy, not a hardware display timestamp.
  const frame = ()=>new Promise(r=>requestAnimationFrame(()=>setTimeout(r,0)))
  const insert = text=>{
    set.call(el,text)
    el.setSelectionRange(text.length,text.length)
    el.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:text.at(-1),isComposing:ime}))
  }
  el.focus()
  const base = long ? 'これは **長い下書き** です。入力と描画を検証します。\n'.repeat(360) : '入力'
  insert(base)
  if(live) window.tick(-1)
  await pause(250)
  await frame()
  const samples=[],sync=[]
  window.renders=Object.fromEntries(probes.map(key=>[key,0]))
  window.__draftWrites=0
  let text=base
  for(let i=0;i<count;i++){
    if(live) window.tick(i)
    if(ime && i%4===0) el.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}))
    const start=performance.now()
    text += 'あいうえ'[i%4]
    // Mirror Chromium's real IME order (#92 follow-up, host-verified):
    // compositionupdate fires BEFORE the DOM text is replaced, and
    // the post-edit `input` arrives with isComposing set — the
    // renderer's live-composition snapshot reads the DOM in that
    // input, so dispatching the update after the edit (the old
    // reproduction) left the backdrop painting the pre-edit text
    // and failed with "stale backdrop" on main and candidate alike.
    if(ime)el.dispatchEvent(new CompositionEvent('compositionupdate',{bubbles:true,data:text.slice(-(i%4+1))}))
    // Insert one character through Chromium's editor. Replacing the whole
    // textarea on every key would measure setting 10,800 characters.
    if(!document.execCommand('insertText',false,text.at(-1)))throw Error('insert failed')
    if(ime){
      el.dispatchEvent(new InputEvent('input',{bubbles:true,isComposing:true,inputType:'insertCompositionText',data:text.slice(-(i%4+1))}))
      el.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,key:'Enter',isComposing:true,keyCode:229}))
      if(i%4===3)el.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'あいうえ'}))
    }
    sync.push(performance.now()-start)
    await frame()
    samples.push(performance.now()-start)
    if(el.value!==text || el.selectionStart!==text.length || el.selectionEnd!==text.length)throw Error('lost text or caret')
    if(!document.querySelector('.composer-backdrop').textContent.endsWith(text.slice(-4).split('\n').at(-1)))throw Error('stale backdrop')
  }
  const renders={...window.renders}
  const draftWrites=window.__draftWrites
  // Persistence is coalesced (250ms), so poll for the durable
  // record instead of assuming the old per-keystroke write.
  let persisted=false
  for(let waited=0;waited<3000&&!persisted;waited+=50){
    persisted=Object.values(JSON.parse(localStorage.getItem('manta.composer.drafts')||'{}')).includes(text)
    if(!persisted)await pause(50)
  }
  if(!persisted)throw Error('draft missing')
  function percentile(values,p){return +[...values].sort((a,b)=>a-b)[Math.ceil(values.length*p)-1].toFixed(1)}
  return {chars:base.length,count,p50:percentile(samples,.5),p95:percentile(samples,.95),
    syncP50:percentile(sync,.5),syncP95:percentile(sync,.95),renders,draftWrites}
}

async function checkEditing(page) {
  const field = page.locator('.composer textarea').first()
  const caret = () => field.evaluate(el => [el.selectionStart, el.selectionEnd])
  await field.fill('前後')
  await field.press('ArrowLeft')
  assert.deepEqual(await caret(), [1, 1])
  const client = await page.context().newCDPSession(page)
  await client.send('Input.imeSetComposition', {text:'かな', selectionStart:2, selectionEnd:2})
  await page.evaluate(() => window.tick(800))
  await client.send('Input.imeSetComposition', {text:'仮名', selectionStart:2, selectionEnd:2})
  await client.send('Input.insertText', {text:'仮名'})
  assert.equal(await field.inputValue(), '前仮名後')
  assert.deepEqual(await caret(), [3, 3])
  await field.evaluate(el => {
    for (const key of 'abdefhknoptvy') {
      if (!el.dispatchEvent(new KeyboardEvent('keydown', {key, ctrlKey:true, bubbles:true, cancelable:true}))) {
        throw Error('Emacs editing key intercepted: '+key)
      }
    }
  })
  assert.equal(await field.inputValue(), '前仮名後')
  await field.fill('```\n**同じ行**')
  const strong = page.locator('.composer-backdrop .font-semibold')
  assert.equal(await strong.count(),0)
  await field.fill('通常\n**同じ行**')
  await strong.waitFor()
  const payload = '長い下書きです。'.repeat(1200)
  await field.fill(payload)
  const suffix = 'abcdefghijklmnopqrstuvwx'
  await field.pressSequentially(suffix)
  assert.equal(await field.inputValue(),payload+suffix)
  assert.deepEqual(await caret(),[payload.length+suffix.length,payload.length+suffix.length])
  await page.waitForFunction(value=>Object.values(JSON.parse(localStorage.getItem('manta.composer.drafts')||'{}')).includes(value),payload+suffix)
  await page.reload()
  await field.waitFor()
  assert.equal(await field.inputValue(),payload+suffix)
  await client.detach()
}

async function run(){
  const browser=await launch()
  try {
    for(const [name,size,flags] of [['short',8,{}],['history',240,{}],['live',240,{live:true}],
      ['long',8,{long:true}],['ime',240,{ime:true,long:true,live:true}]]){
      const page=await browser.newPage({viewport:{width:1280,height:800},locale:'ja-JP'})
      const errors=[]
      page.on('pageerror',e=>errors.push(e.message) && console.error(e.stack?.slice(0,380)))
      await page.addInitScript(fixture,size)
      await page.route('**/*',route=>{
        const u=new URL(route.request().url())
        const file=resolve(root,'.'+u.pathname)
        if(u.host!=='manta.invalid'||!file.startsWith(root+'/'))return route.abort()
        if(/\/index-[^/]+\.js$/.test(file)){
          let body=fs.readFileSync(file,'utf8')
          for(const key of probes){
            const re=new RegExp('function '+key+'[(][^)]*[)] [{]')
            assert(re.test(body),key)
            body=body.replace(re, '$& window.renders.'+key+'++;')
          }
          return route.fulfill({body,contentType:'application/javascript'})
        }
        return route.fulfill({path:file})
      })
      await page.goto('https://manta.invalid/index.html')
      await page.waitForFunction(n=>document.querySelectorAll('.markdown').length>=n,size,{timeout:7000}).catch(async error=>{
        console.error((await page.locator('body').innerText()).slice(-300))
        throw error
      })
      const stats=await page.evaluate(measure,{...flags,count:24,probes})
      console.log(JSON.stringify({name,size,...stats}))
      if(!process.argv[2]){
        // #127: typing must not re-run the app shell at all (the
        // measured window starts from a non-empty draft, so even
        // the empty→non-empty presence transition is excluded);
        // live stream/tick updates may re-run it, bounded by the
        // number of injected live events in this harness.
        assert(stats.renders.App <= (flags.live?48:0), 'app shell re-ran on keystrokes: '+stats.renders.App)
        assert(stats.renders.MarkdownMessage <= (flags.live?24:0), 'unchanged history rendered')
        assert(stats.renders.MessageActions <= (flags.live?26:0), 'unchanged actions rendered')
        assert(stats.renders.groupTurnRows <= (flags.live?24:0), 'unchanged history regrouped on keystrokes')
        assert(stats.draftWrites <= Math.max(2,Math.floor(stats.count/4)), 'draft writes not coalesced: '+stats.draftWrites)
        if(flags.long) assert(stats.renders.ComposerBackdropLine < 100, 'unchanged lines rendered')
      }
      if(name==='ime')await checkEditing(page)
      assert.deepEqual(errors,[])
      await page.close()
    }
  } finally {await browser.close()}
}
run().catch(error=>{console.error(error);process.exitCode=1})
