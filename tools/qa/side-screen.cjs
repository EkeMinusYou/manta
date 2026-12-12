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
const {appendJournal} = load('../../src/main/journal.ts')
load('../../src/main/settings.ts').setLanguage('ja')
const name = 'Studio'
const bot = {id:'b1',name,folder:name,agent:'codex',account:'demo',loginStatus:{loggedIn:true},identity:null,
  avatar:null, purpose:'検証用の会話', latestLine:null, paused:false, firstRun:false, createdAt:new Date().toISOString(),
  workers:[],tools:[],boundProject:null,disabledSkills:[],skillProjects:[],notifications:{},permissionMode:'ask',model:null,effort:null}
fs.mkdirSync(join(fake,'bots',name),{recursive:true})
const tasks=[],items=[],events=[],sessions=new Map()
const {loadJournal}=load('../../src/main/journal.ts')
const {listBotChats,renameBotChat}=load('../../src/main/chats.ts')
const manager=new SessionManager((_,e)=>events.push(e))
manager.createSession=(_,emit,scope)=>{
  sessions.set(scope.threadId,emit)
  return {send(){},dispose(){}}
}
const list=()=>listBotChats(name).map(chat=>({...chat,busy:manager.chatBusy(name,chat.id)}))
appendJournal(name,{role:'assistant',text:'ホームだけの記録',at:new Date().toISOString()})
const prior=manager.createSideChat(bot,'既存の相談')
appendJournal(name,{role:'assistant',text:'以前の会話だけの記録',at:new Date().toISOString()},{threadId:prior.id})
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
    ...Object.fromEntries(['listChats','createChat','getThreadHistory','renameChat','sendChatMessage','clearConversation'].map(k=>[k,(_, ...args)=>window.backend(k,args)])),
    getHistory:()=>window.backend('history',[])
  }
  window.manta=new Proxy({}, {get(_,key){
    if(key.startsWith('on'))return fn=>{handlers[key]=fn;return()=>delete handlers[key]}
    return (...args)=>{
      window.calls.push([key,...args])
      if(key in api)return api[key](...args)
      if(key in data)return Promise.resolve(data[key])
      if(key.startsWith('list'))return Promise.resolve([])
      return new Promise(()=>{})
    }
  }})
}
async function run(){
 const browser=await chromium.launch({executablePath:shell,headless:true,args:['--disable-background-networking','--disable-sync','--disable-extensions']})
 const errors=[]
 let page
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
     if(action==='history')return loadJournal(name)
     if(action==='listChats')return list()
     if(action==='createChat')return {chatId:manager.createSideChat(bot,...args).id,chats:list()}
     if(action==='getThreadHistory')return loadJournal(name,{threadId:args[0]})
     if(action==='renameChat'){renameBotChat(name,...args);return list()}
     if(action==='sendChatMessage')manager.sendChat(bot,...args)
     const ok=action==='clearConversation' && manager.clearConversation(bot,...args)
     await flush()
     return ok
   })
   await page.addInitScript(mocks,{bot,tasks,items,width})
   await page.goto('https://manta.invalid/index.html')
   await page.locator('.composer textarea').first().waitFor()
   await page.waitForTimeout(320)
 }
 try{
   await open(350,800)
   await shot('01-home')

   const plus=page.getByRole('button',{name:'新しいタブ',exact:true})
   const menu=page.getByPlaceholder('開いているタブ、履歴、Agent…')
   const see=async text=>page.getByText(text,{exact:true}).first().waitFor()
   const hidden=async text=>page.getByText(text,{exact:true}).first().waitFor({state:'hidden'})
   const click=async text=>page.getByRole('button',{name:text}).first().click()
   await see('ホームだけの記録')
   await plus.click()
   await menu.waitFor()
   await shot('02-menu')
   assert(await menu.evaluate(el=>document.activeElement===el))
   assert(await page.getByRole('button',{name:/新規 Claude Code/}).isDisabled())
   await menu.press('Escape')
   assert.equal(list().length,1)
   await plus.click()
   await menu.fill('既存の相談')
   await menu.press('Enter')
   await see('以前の会話だけの記録')
   await plus.click()
   await click('新規 Codex チャット')
   await hidden('以前の会話だけの記録')
   await hidden('ホームだけの記録')
   await shot('03-empty')
   const selected=page.locator('[role=tab][aria-selected=true]')
   const input=page.locator('textarea:visible').first()
   const launch=async()=>{
     await plus.click()
     await click('新規 Codex チャット')
     await menu.waitFor({state:'hidden'})
     await page.waitForTimeout(160)
   }
   const close=async()=>selected.getByRole('button',{name:'タブを閉じる'}).click()
   await launch()
   await launch()
   assert.equal(list().length,2)
   await close()
   await hidden('サイド会話 2')
   await shot('10-closed-empty')
   await launch()
   await see('サイド会話 2')
   assert.equal(list().length,2)
   await input.fill('送信前の下書き')
   await launch()
   assert.equal(list().length,3)
   assert.equal(await input.inputValue(),'')
   await page.getByRole('button',{name:'ファイルを添付'}).first().click()
   await see('デザイン案.png')
   await launch()
   await hidden('デザイン案.png')
   assert.equal(list().length,4)
   await launch()
   assert.equal(list().length,4)
   await page.getByRole('tab',{name:'サイド会話 3'}).click()
   await see('デザイン案.png')
   await shot('11-attachment')
   await page.getByRole('tab',{name:'サイド会話 2'}).click()
   assert.equal(await input.inputValue(),'送信前の下書き')
   await shot('12-draft')
   await close()
   await see('サイド会話 2')
   await launch()
   assert.equal(list().length,4)
   assert.equal(await input.inputValue(),'')
   console.log('PASS blank reuse, closed tabs, draft and attachment isolation')
   const send=async text=>{
     await input.fill(text)
     await input.press('Enter')
     await page.waitForFunction(t=>window.calls.some(c=>c[0]==='sendChatMessage' && c[3]===t),text)
     await page.waitForTimeout(180)
     const id=await page.evaluate(()=>window.calls.filter(c=>c[0]==='sendChatMessage').at(-1)[2])
     assert(sessions.has(id))
     return sessions.get(id)
   }
   const first=await send('最初の質問')
   first({type:'text',text:'最初の応答'})
   await flush()
   await see('最初の応答')
   const transcript=page.locator('.chat-appearance .scrollbar-sleek.h-full.overflow-y-auto').first()
   first({type:'text',text:'\n\n読み返す段落。'.repeat(40)})
   await flush()
   await page.waitForTimeout(180)
   assert(await transcript.evaluate(e=>e.scrollTop>300 && e.scrollHeight-e.scrollTop-e.clientHeight<4))
   await transcript.evaluate(e=>e.scrollTop=193)
   await page.waitForTimeout(120)
   const tab=await selected.locator('span').first().innerText()
   await plus.click()
   await menu.fill('Codex')
   await menu.press('ArrowDown')
   await page.keyboard.press('Enter')
   await page.waitForFunction(t=>document.querySelector('[role=tab][aria-selected=true] span')?.innerText!==t,tab)
   await hidden('最初の応答')
   assert.equal(await input.inputValue(),'')
   const second=await send('次の質問')
   assert.notEqual(first,second)
   first({type:'text',text:'\n\n最初の応答の続き'})
   second({type:'text',text:'次の応答'})
   for(const emit of [second,first])emit({type:'turn_end'})
   await flush()
   await see('次の応答')
   await hidden('最初の応答の続き')
   await shot('04-second')
   await page.getByRole('tab',{name:tab}).click()
   await see('最初の応答の続き')
   await hidden('次の応答')
   await shot('05-resumed')
   assert.equal(await transcript.evaluate(e=>e.scrollTop),193)
   console.log('PASS side scroll position after background messages')
   await plus.click()
   await click('新規ホームチャット')
   await see('新規ホームチャットを開始しますか？')
   await shot('06-confirm')
   await click('キャンセル')
   await see('最初の応答の続き')
   await page.getByRole('tab',{name:'Home Chat'}).click()
   await see('ホームだけの記録')
   await hidden('最初の応答の続き')
   await page.setViewportSize({width:920,height:620})
   await shot('07-narrow')
   const sendButton = page.getByRole('button',{name:'送信',exact:true})
   assert(await sendButton.evaluate(el=>{
     const r=el.getBoundingClientRect()
     const row=el.closest('div:has(> .dispatch-toggle)').getBoundingClientRect()
     return r.left>=row.left && r.right<=row.right && r.bottom<=innerHeight
   }), 'Home send button must fit inside the narrow composer')
   assert(await plus.evaluate(el=>{
     const r=el.getBoundingClientRect()
     return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))
   }), 'Plus must remain clickable without scrolling')
   await plus.click()
   await shot('08-narrow-menu')
   await menu.press('Escape')
   await menu.waitFor({state:'hidden'})
   await plus.click()
   await click('新規ホームチャット')
   await page.getByRole('dialog').getByRole('button',{name:'新規ホームチャット'}).click()
   await hidden('ホームだけの記録')
   assert(!loadJournal(name).some(m=>m.text==='ホームだけの記録'))
   await open(350,800)
   await page.getByRole('button',{name:'新しいタブ',exact:true}).click()
   const search=page.getByPlaceholder('開いているタブ、履歴、Agent…')
   await search.fill(tab)
   await search.press('Enter')
   await page.getByText('最初の応答の続き',{exact:true}).first().waitFor()
   await shot('09-reloaded')
   console.log('PASS menu, empty side, streams, tabs, home, reload')
 }catch(e){await shot('failure');console.log(await page.locator('body').innerText());throw e}
 finally{await browser.close()}
 assert.deepEqual(errors,[])
}
run().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>fs.rmSync(fake,{recursive:true,force:true}))
