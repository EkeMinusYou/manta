// Run after npm run build. Only the dedicated Playwright Chromium headless shell is allowed.
// Set PLAYWRIGHT_CORE and HEADLESS_SHELL for installations outside the macOS Playwright cache.
const fs = require('node:fs')
const { join, resolve, basename } = require('node:path')
const { homedir, tmpdir } = require('node:os')
const assert = require('node:assert/strict')
const cache = join(homedir(), 'Library/Caches/ms-playwright')
const shell = process.env.HEADLESS_SHELL || join(cache, 'chromium_headless_shell-1255/chrome-headless-shell-mac-arm64/chrome-headless-shell')
assert.equal(basename(fs.realpathSync(shell)), 'chrome-headless-shell')
const core = process.env.PLAYWRIGHT_CORE || fs.readdirSync(join(cache,'.links')).map(name =>
  fs.readFileSync(join(cache,'.links',name),'utf8').trim()
).find(path => fs.existsSync(join(path,'browsers.json')) && require(join(path,'browsers.json')).browsers.some(
  b => b.name === 'chromium-headless-shell' && shell.includes('shell-'+b.revision)))
const {chromium} = require(core || 'playwright-core')
const out = resolve(process.argv[2] || 'out/screen-check')
fs.mkdirSync(out, {recursive:true})
const fake = fs.mkdtempSync(join(tmpdir(),'manta-screens-'))
process.env.MANTA_HOME = process.env.HOME = fake
const load = require('jiti').createJiti(__filename, {fsCache:false})
const {SessionManager} = load('../../src/main/sessions.ts')
const {loadHomeHistory, appendJournal} = load('../../src/main/journal.ts')
const name = 'Studio'
const bot = {id:'b1',name,folder:name,agent:'codex',account:'demo',loginStatus:{loggedIn:true},identity:null,
  avatar:null, purpose:'検証用の会話', latestLine:null, paused:false, firstRun:false, createdAt:new Date().toISOString(),
  workers:[],tools:[],boundProject:null,disabledSkills:[],skillProjects:[],notifications:{},permissionMode:'ask',model:null,effort:null}
fs.mkdirSync(join(fake,'bots',name),{recursive:true})
const title='配色の確認'
const items = [title,'操作の確認','最終レビュー'].map((label,i)=>({
  uid:'item-'+i,number:i+1,title:label,version:1,group:'working',status:'working',description:'見出しと本文のコントラストを確認してください。\n\n変更点はコメントで共有します。',
  links:[],createdAt:Date.now(),lastActivityAt:Date.now(),snoozedUntil:null,assignee:{kind:'owner'}
}))
const stamp = n => new Date(Date.now()-600000+n*30000).toISOString()
const tasks = ['一覧の表示を点検','一覧の表示を点検','別件の検証','画面の調整'].map((task,i)=>({
  id:'d'+i,workerId:i<2?'first':'w'+i,workerName:'default',projectName:'Sample',projectPath:'/demo',agent:'codex',
  account:'demo',task,placement:'current',createdAt:stamp(2*i),finishedAt:i<3?stamp(2*i+1):null,
  status:['failed','done','failed','running'][i],errorMessage:'検証用エラー '+i,result:i===1?'再検証完了':null
}))
for(const task of tasks.slice(0,3))appendJournal(name,{role:'worker',dispatchId:task.id,text:task.task,at:task.createdAt})
appendJournal(name,{role:'assistant',text:'表示を確認します。',at:stamp(7)})
const events=[],sent=[],calls=[]
const manager=new SessionManager((_,e)=>events.push(e))
const state=manager.stateFor(bot)
const session=manager.createSession(bot,()=>{})
manager.sessions.set(name,session)
Object.assign(session,{turnActive:true,turnSettled:false,turnId:'active',threadId:'thread',
  peer:{call:async(method,params)=>{assert.equal(method,'turn/steer');sent.push(params.input[0].text);await new Promise(r=>setTimeout(r,170))}},
  send:text=>sent.push(text),stop:()=>assert.fail('unexpected stop'),interruptTurn:()=>assert.fail('unexpected interrupt')})
const report='[Manta: worker "default" done] Read: ./manta orchestration worker-read --worker w1 --task t1'
function mocks({bot,tasks,items,width}){
  const handlers={}
  window.emit = event=>handlers.onSessionEvent({botName:bot.name,event})
  const surface={items,corruptCount:0}
  window.calls=[]
  const data={listBots:[bot],listAccounts:[],listDispatches:tasks,listItems:surface,getBotsEnabled:true,
    getPanelWidth:width,getSidebarWidth:220,getLanguage:{language:'ja',locale:'ja'},getChatPermission:'ask',
    getHostAppearance:{theme:'dark',appFontFamily:'',reduceVisualEffects:true},getPermissionRules:[],getBotMemory:null,getMemoryUpkeep:null,getLookAround:null,
    getAgentAvailability:{available:true},getBotAvatarData:null,
    pickAttachments:[{name:'デザイン案.png',path:'/demo/design.png',mimeType:'image/png'}]}
  const api={
    dispatchProgress:async(_,id)=>tasks.find(t=>t.id===id),
    showItem:async(_,id)=>({item:items.find(i=>i.uid===id),events:[]}),
    getHistory:()=>window.backend('history',[]),
    sendMessage:(_,text,atts,queue)=>window.backend('send',[text,queue]),
    sendAllQueued:(_,ids)=>window.backend('all',ids),
    editQueued:(_,id,text)=>window.backend('edit',[id,text])
  }
  window.manta=new Proxy({}, {get(_,key){
    if(key.startsWith('on'))return fn=>{handlers[key]=fn;return()=>delete handlers[key]}
    return (...args)=>{
      window.calls.push([key,...args])
      if(key in api)return api[key](...args)
      if(key in data)return Promise.resolve(data[key])
      if(key.startsWith('list'))return Promise.resolve([])
      if(['linkItem','commentItem','setItem','markItemSeen','snoozeItem','reassignItem'].includes(key)){
        if(key==='linkItem')items.find(i=>i.uid===args[1]).links.push({kind:'url',ref:args[2]})
        return Promise.resolve(structuredClone(surface))
      }
      return new Promise(()=>{})
    }
  }})
}
async function run(){
 const browser=await chromium.launch({executablePath:shell,headless:true,args:['--disable-background-networking','--disable-sync','--disable-extensions']})
 const errors=[]
 let page
 const check=async(label,fn)=>{
   try {await fn(); console.log('PASS',label)}catch(e){
     console.error('FAIL',label,e.stack?.slice(0,1000))
     errors.push(label)
     await shot('failed-'+label)
     console.log((await page.locator('body').innerText()).slice(-450))
   }
 }
 const shot=async label=>{
   await page.mouse.move(1,1)
   await page.waitForTimeout(180)
   await page.screenshot({path:join(out,label+'.png'),animations:'disabled'})
 }
 const flush=async()=>{for(const e of events.splice(0)) await page.evaluate(event=>window.emit(event),e)}
 async function open(width,height){
   if(page)await page.close()
   page=await browser.newPage({viewport:{width:1280,height},colorScheme:'dark',locale:'ja-JP'})
   page.setDefaultTimeout(2800)
   page.on('pageerror',e=>{errors.push(e.message);console.log(e.stack?.slice(0,600))})
   await page.route('**/*',route=>{
     const u=new URL(route.request().url())
     const file=resolve('out/renderer', '.'+u.pathname)
     if(u.host!=='manta.invalid'||!file.startsWith(resolve('out/renderer')+'/'))return route.abort()
     return route.fulfill({path:file})
   })
   await page.exposeFunction('backend',async(action,args)=>{
     if(action==='history')return loadHomeHistory(name)
     calls.push([action,args])
     if(action==='send'){
       if(args[1])manager.send(bot,args[0])
       else await manager.sendWhileWorkerRuns(bot,args[0])
     }
     if(action==='edit')manager.editQueued(bot,...args)
     if(action==='all'){
       const result=manager.sendAllQueued(bot,args)
       await flush()
       await result
     }
     await flush()
   })
   await page.addInitScript(mocks,{bot,tasks,items,width})
   await page.goto('https://manta.invalid/index.html')
   await page.locator('.composer textarea').first().waitFor()
   await page.waitForTimeout(320)
 }
 try{
   await open(350,800)
   await shot('01-home')

   await tests({open,shot,check,flush,getPage:()=>page})
 }finally{

   await browser.close()
 }
 assert.deepEqual(errors,[])
}
async function tests({open,shot,check,flush,getPage}){
 const page=getPage()
 await check('warning',async()=>{
   const bad=page.locator('[data-dispatch-id=d0]')
   assert.match(await bad.innerText(),/後続の依頼は成功/)
   assert.equal(await bad.locator('.bg-destructive').count(),0)
   assert.equal(await page.locator('[data-dispatch-id=d2] .bg-destructive').count(),1)
   await bad.locator('[data-dispatch-toggle]').click()
   await bad.getByText('検証用エラー 0',{exact:false}).first().waitFor()
   await shot('02-recovered')
   await bad.locator('[data-dispatch-toggle]').click()
 })
 const notices='[data-delivery-notice=worker]'
 state.busy=true
 for(let i=1;i<=2;i++)manager.send(bot,i===1?report:'second internal report',{worker:{id:'w'+i,name:'default',taskId:'t'+i}})
 state.busy=false
 manager.dispatchNext(name)
 await flush()
 await check('notification',async()=>{
   const notice=page.locator(notices)
   await notice.waitFor()
   assert.equal(await notice.count(),1)
   assert.equal(await page.getByText(report,{exact:false}).count(),0)
   await shot('03-folded')
   await notice.locator('button').click()
   assert.match(await notice.innerText(),/second internal report/)
   await shot('04-expanded')
   await notice.locator('button').click()
 })
 const field=page.locator('.composer textarea').first()
 await check('composer',async()=>{
   const min=await field.evaluate(el=>el.clientHeight)
   await field.fill('長文の折り返しを確認します。'.repeat(180))
   const [height,total]=await field.evaluate(el=>[el.clientHeight,el.scrollHeight])
   assert(height>min && total>height)
   await shot('05-grow')
   await field.fill('手入力🙂')
   await field.press('Control+b')
   assert.equal(await field.inputValue(),'手入力')
   await field.selectText()
   await field.press('Control+b')
   assert.equal(await field.inputValue(),'**手入力**')
   await field.fill('')
   assert.equal(await field.evaluate(el=>el.clientHeight),min)
   await field.fill('変換中')
   await field.evaluate(el=>{
     el.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}))
     for(const key of ['b','Enter'])el.dispatchEvent(new KeyboardEvent('keydown',{key,ctrlKey:key==='b',isComposing:true,bubbles:true}))
     el.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}))
   })
   assert.equal(await field.inputValue(),'変換中')
   assert.equal(calls.length,0)
   console.log({min,height,total})
 })
 await check('manual',async()=>{
   await field.fill('手入力の確認です。')
   await field.press('Enter')
   await page.locator('.message-steered').first().waitFor()
   assert.equal(sent.at(-1),'手入力の確認です。')
   await field.fill('添付の順番を保ってください')
   await page.locator('.composer button[title="送信"]').click()
   await page.waitForFunction(()=>document.querySelectorAll('.message-steered').length===2)
   assert.equal(sent.at(-1),'添付の順番を保ってください')
   await shot('06-owner')
 })
 await check('batch',async()=>{
   for(const text of ['一つ目','二つ目']){
     await field.fill(text)
     await field.press('Meta+Enter')
     if(text==='一つ目')manager.send(bot,'非表示の通知',{worker:{id:'w3',name:'default',taskId:'t3'}})
   }
   await page.waitForFunction(()=>document.querySelectorAll('.queued-row').length===2)
   const all=page.getByText('すべてまとめて送信',{exact:true})
   await page.locator('.queued-edit-button').first().click()
   assert(await all.isDisabled())
   await page.locator('.queued-edit').fill('修正した一つ目')
   await page.locator('.queued-bar').getByText('保存',{exact:true}).click()
   await page.locator('.queued-edit').waitFor({state:'detached'})
   await shot('07-queue')
   await all.click()
   await page.locator('.queued-bar').waitFor({state:'detached'})
   assert.equal(sent.at(-1),'修正した一つ目\n\n二つ目')
   assert.deepEqual(state.queue.map(i=>i.text),['非表示の通知'])
   assert.equal(calls.filter(c=>c[0]==='all').length,1)
   await shot('08-combined')
 })
 await check('reload',async()=>{
   await page.reload()
   await page.locator(notices).waitFor()
   assert.equal(await page.locator(notices).count(),1)
   assert.equal(await page.locator('.message-steered').count(),3)
   await shot('09-reload')
   await page.locator(notices+' button').press('Enter')
   assert.match(await page.locator(notices).innerText(),/second internal report/)
   await page.locator(notices+' button').press('Enter')
   await page.locator(notices).getByText(report,{exact:false}).waitFor({state:'hidden'})
 })
 for(const [label,width,height] of [['normal',560,850],['narrow',240,720],['short',350,480]]){
   await check(label,async()=>{
     await open(width,height)
     const p=getPage()
     await p.getByText(title,{exact:true}).first().click()
     const pane=p.locator('[data-item-pane]')
     const comment=pane.getByLabel('コメント',{exact:true})
     await comment.waitFor()
     assert(await pane.locator('h2').evaluate(el=>{
       const r=el.getBoundingClientRect()
       return el.contains(document.elementFromPoint(r.left+16,r.top+7))
     }))
     assert(await pane.locator('[data-item-step=previous]').isDisabled())
     await comment.fill('変更案を確認しました。')
     await shot('item-'+label)
     await comment.press('Shift+Enter')
     assert((await comment.inputValue()).includes('\n'))
     await pane.locator('[data-item-step=next]').click()
     await pane.locator('[data-item-detail="2"]').waitFor()
     await pane.locator('[data-item-step=next]').press('Enter')
     await pane.locator('[data-item-detail="3"]').waitFor()
     assert(await pane.locator('[data-item-step=next]').isDisabled())
     assert(await pane.evaluate(el=>el===document.activeElement))
     await p.keyboard.press('Meta+Alt+ArrowUp')
     await pane.locator('[data-item-detail="2"]').waitFor()
     await p.keyboard.press('Meta+Alt+ArrowUp')
     await pane.locator('[data-item-detail="1"]').waitFor()
     assert.match(await comment.inputValue(),/確認しました/)
     await pane.getByLabel('リンク（URL や PR）').click()
     if(label==='normal')await shot('item-link')
     await p.getByRole('dialog').locator('input').fill('https://example.invalid/'+ 'details'.repeat(18))
     await p.keyboard.press('Enter')
     await p.getByRole('dialog').waitFor({state:'hidden'})
     await pane.getByLabel('ファイルを添付').click()
     await pane.getByText('デザイン案.png').waitFor()
     await comment.fill('日本語の長いコメントです。'.repeat(60))
     await shot('item-'+label+'-long')
     const geometry=await pane.evaluate(el=>[el.clientWidth,el.scrollWidth,el.querySelector('[data-item-detail]').clientHeight,el.querySelector('[data-item-stepper]').getBoundingClientRect().bottom])
     console.log(label,geometry)
     assert(geometry[0]===geometry[1] && geometry[2]>24 && geometry[3]<height)
     await pane.locator('button[aria-label^="状態"]').click()
     if(label==='normal')await shot('item-status')
     await p.getByRole('menuitem',{name:'待ちにする（理由つき）'}).click()
     await p.getByRole('dialog').locator('input').waitFor()
     await p.keyboard.press('Escape')
     await p.getByRole('dialog').waitFor({state:'hidden'})
     await comment.fill('')
     await pane.getByLabel('送信',{exact:true}).click()
     const call=await p.evaluate(()=>window.calls.find(c=>c[0]==='commentItem'))
     assert.equal(call[4][0].name,'デザイン案.png')
     await comment.fill('確認済みです')
     await comment.press('Enter')
     assert.equal((await p.evaluate(()=>window.calls.filter(c=>c[0]==='commentItem').at(-1)))[3],'確認済みです')
     await pane.getByRole('button',{name:'ホーム'}).click()
     await pane.waitFor({state:'hidden'})
     await p.getByText(title,{exact:true}).first().hover()
     await p.locator('[data-item-action=cancel]').first().click()
     await p.getByRole('dialog').locator('textarea').waitFor()
   })
 }
}
run().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>fs.rmSync(fake,{recursive:true,force:true}))
