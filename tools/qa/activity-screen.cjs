// Run after pnpm run build. Only the dedicated Playwright Chromium headless shell is allowed.
const fs = require('node:fs')
const { join, resolve } = require('node:path')
const { tmpdir } = require('node:os')
const assert = require('node:assert/strict')
const launchHeadlessShell = require('./headless-shell.cjs')
const out = resolve(process.argv[2] || 'out/activity-check')
fs.mkdirSync(out, {recursive:true})
const fake = fs.mkdtempSync(join(tmpdir(),'manta-screens-'))
process.env.MANTA_HOME = process.env.HOME = fake

function mocks({command}) {
  const bot = {id:'b',name:'Studio',folder:'studio',agent:'codex',account:'demo',loginStatus:{loggedIn:true},
    avatar:null,purpose:'表示検証',paused:false,firstRun:false,createdAt:new Date().toISOString(),
    workers:[],tools:[],boundProject:null,disabledSkills:[],skillProjects:[],notifications:{},permissionMode:'ask'}
  const task = {id:'d1',workerId:'wk-demo',workerName:'default',projectName:'Sample',projectPath:'/demo',
    agent:'codex',account:'demo',task:'狭い画面の一覧を確認',placement:'current',workdir:'/demo',
    createdAt:bot.createdAt,status:'running'}
  const worker = () => ({...task,id:task.workerId,lastTask:task,updatedAt:bot.createdAt,
    chat:{kind:'home'},status:task.status==='running'?'running':'idle'})
  const handlers = {}
  window.emit = event => handlers.onSessionEvent({botName:bot.name,event})
  window.dispatch = status => {
    Object.assign(task,{status,...(status==='done'?{finishedAt:new Date().toISOString(),resultText:'一覧の確認完了'}:{})})
    handlers.onWorkerEvent({botName:bot.name,dispatch:structuredClone(task)})
  }
  const data = {listBots:[bot],listItems:{items:[],corruptCount:0},getBotsEnabled:true,getPanelWidth:320,
    getSidebarWidth:220,getLanguage:{language:'ja',locale:'ja'},getChatPermission:'ask',getPermissionRules:[],
    getHostAppearance:{theme:'dark',appFontFamily:'',reduceVisualEffects:true},getBotMemory:null,getMemoryUpkeep:null,
    getLookAround:null,getAgentAvailability:{available:true},getBotAvatarData:null,
    getHistory:[{role:'tool',toolName:'Bash',text:command,toolOutput:'history output',at:bot.createdAt}]}
  window.manta = new Proxy({}, {get(_,key){
    if(key.startsWith('on')) return fn=>{handlers[key]=fn;return()=>delete handlers[key]}
    return async () => {
      if(key==='listWorkers')return [worker()]
      if(key==='readWorker')return {worker:worker(),tasks:[task]}
      if(key==='listDispatches')return [task]
      if(key==='dispatchProgress')return task
      if(key in data)return data[key]
      if(key.startsWith('list'))return []
      return new Promise(()=>{})
    }
  }})
}

async function run() {
  const browser=await launchHeadlessShell()
  const page=await browser.newPage({viewport:{width:960,height:850},colorScheme:'dark',locale:'ja-JP'})
  page.setDefaultTimeout(3500)
  const errors=[]
  page.on('pageerror',error=>{errors.push(error.message);console.error(error.stack?.slice(0,400))})
  const shot=async label=>{
    await page.mouse.move(1,1)
    await page.waitForTimeout(220)
    await page.screenshot({path:join(out,label+'.png'),animations:'disabled'})
  }
  const emit=event=>page.evaluate(e=>window.emit(e),event)
  try {
    await page.route('**/*',route=>{
      const u=new URL(route.request().url())
      const file=resolve('out/renderer','.'+u.pathname)
      if(u.host!=='manta.invalid'||!file.startsWith(resolve('out/renderer')+'/'))return route.abort()
      return route.fulfill({path:file})
    })
    const command="/opt/homebrew/bin/zsh -lc 'manta  orchestration worker-read --worker wk-example-1234567890 --task test-task-activity-sample'"
    await page.addInitScript(mocks,{command})
    await page.goto('https://manta.invalid/index.html')
    const tools=page.locator('.tool-row')
    await tools.first().waitFor()
    await tools.first().locator('button').click()
    assert.equal(await tools.first().locator('pre').first().textContent(),command)
    assert.match(await tools.first().innerText(),/history output/)
    await tools.first().locator('button').click()
    await emit({type:'user_message',turnId:'turn1',text:'一覧の表示を確認してください。'})
    const tool={type:'tool',tool:'Bash',id:'cmd',summary:command}
    await emit({type:'activity',activity:{kind:'working',text:command}})
    await emit({...tool,phase:'start'})
    await page.evaluate(()=>window.dispatch('running'))
    const card=page.locator('[data-dispatch-id=d1]')
    const status=page.locator('.turn-status')
    await card.waitFor()
    await page.locator('[data-turn-clock]').waitFor()
    await status.waitFor()
    const dock=page.locator('[data-worker-dock-pill]')
    assert.match(await dock.innerText(),/ワーカー 1 件が実行中/)
    assert.equal(await status.innerText(),'作業中…')
    const preview=await tools.last().locator('button').innerText()
    assert.match(preview,/manta orchestration worker-read.*…/)
    assert.doesNotMatch(await page.locator('body').innerText(),/homebrew/)
    await page.waitForFunction(()=>document.querySelector('[data-turn-clock]')?.textContent !== '作業中 0s')
    await shot('01-narrow')
    for(const locator of [card,tools.last(),status]){
      assert(await locator.evaluate(el=>el.scrollWidth<=el.clientWidth+1 && el.getBoundingClientRect().right<=innerWidth))
    }
    await tools.last().locator('button').click()
    await emit({...tool,phase:'end',detail:'current output'})
    assert.equal(await tools.last().locator('pre').first().textContent(),command)
    await tools.last().getByText('current output').waitFor()
    assert.match(await tools.last().innerText(),/current output/)
    assert.equal(await status.innerText(),'作業中…')
    await card.locator('[data-dispatch-toggle]').click()
    await shot('02-expanded')
    await tools.last().locator('button').click()
    await emit({type:'approval_request',requestId:'approval',toolName:'Bash',summary:command,detail:'raw arguments'})
    await page.locator('pre').filter({hasText:'homebrew'}).first().waitFor()
    assert.equal(await page.locator('pre').filter({hasText:'homebrew'}).first().textContent(),command)
    await shot('03-approval')
    await emit({type:'approval_resolved',requestId:'approval'})
    await card.locator('.worker-open-conversation').click()
    await page.locator('.worker-view').waitFor()
    await shot('04-conversation')
    await page.locator('.worker-view').getByLabel('ホームに戻る').click()
    await card.waitFor()
    await emit({type:'turn_end'})
    await status.waitFor({state:'hidden'})
    await page.evaluate(()=>window.dispatch('done'))
    await emit({type:'user_message',turnId:'turn2',workerWakeId:'wk-demo',workerWakeTaskId:'d1',workerWakeName:'default',text:'配送した通知の原文'})
    await card.getByText('完了',{exact:true}).waitFor()
    assert.equal(await card.count(),1)
    assert.equal(await page.locator('[data-delivery-notice=worker]').count(),0)
    await card.locator('[data-dispatch-toggle]').click()
    await card.getByText('配送した通知の原文').waitFor()
    await emit({type:'turn_end'})
    await status.waitFor({state:'hidden'})
    await page.locator('[data-turn-clock]').waitFor({state:'hidden'})
    await dock.waitFor({state:'hidden'})
    await shot('05-completed')
    await page.setViewportSize({width:1580,height:850})
    await emit({type:'user_message',text:'連続したツールの確認',turnId:'turn3'})
    for (const id of ['one','two']) {
      await emit({...tool,id,phase:'start'})
    }
    // #124: two running calls already fold into one run that starts
    // closed, its header naming the count and the running calls.
    const run=page.locator('.tool-run').last()
    await run.waitFor()
    assert.equal(await run.locator('.tool-run-head').getAttribute('aria-expanded'),'false')
    assert.match(await run.locator('.tool-run-head').innerText(),/ツール2 件/)
    assert.match(await run.locator('.tool-run-head').innerText(),/実行中 2 件/)
    assert.equal(await run.locator('.tool-row').count(),0)
    assert.doesNotMatch(await run.innerText(),/homebrew/)
    // Keyboard: focus the header and open it with Enter.
    await run.locator('.tool-run-head').focus()
    await page.keyboard.press('Enter')
    assert.equal(await run.locator('.tool-run-head').getAttribute('aria-expanded'),'true')
    assert.equal(await run.locator('.tool-row').count(),2)
    // The owner's open state survives appends and completions
    // (including a failure, which the header now names).
    await emit({...tool,id:'three',phase:'start'})
    await emit({...tool,id:'three',phase:'end',detail:'third output'})
    await emit({...tool,id:'one',phase:'end',detail:'first output'})
    await emit({...tool,id:'two',phase:'end',failed:true,detail:'boom output'})
    assert.equal(await run.locator('.tool-row').count(),3)
    assert.match(await run.locator('.tool-run-head').innerText(),/失敗 1 件/)
    await run.locator('.tool-row-head').first().click()
    await run.locator('pre').first().waitFor()
    assert.equal(await run.locator('pre').first().textContent(),command)
    await shot('06-group')
    // A manual close sticks through the same streaming redraws.
    await run.locator('.tool-run-head').click()
    assert.equal(await run.locator('.tool-row').count(),0)
    assert.equal(await run.locator('.tool-run-head').getAttribute('aria-expanded'),'false')
    // Updates after the manual re-close do not reopen the run.
    await emit({...tool,id:'four',phase:'start'})
    await emit({...tool,id:'four',phase:'end',detail:'fourth output'})
    await page.waitForFunction(()=>/ツール4 件/.test(document.querySelector('.tool-run-head')?.textContent??''))
    assert.equal(await run.locator('.tool-row').count(),0)
    assert.equal(await run.locator('.tool-run-head').getAttribute('aria-expanded'),'false')
    assert.match(await run.locator('.tool-run-head').innerText(),/失敗 1 件/)
    // A single call stays an individual row, outside any run.
    await emit({type:'user_message',text:'単独ツールの確認',turnId:'turn4'})
    await emit({type:'tool',tool:'Bash',id:'solo',summary:'echo single-check',phase:'start'})
    await emit({type:'tool',tool:'Bash',id:'solo',phase:'end',detail:'solo output'})
    await page.locator('.tool-row').filter({hasText:'echo single-check'}).waitFor()
    assert.equal(await page.locator('.tool-run').count(),1)
    assert.match(await page.locator('.tool-row').filter({hasText:'echo single-check'}).innerText(),/echo single-check/)
    await shot('07-single-and-closed-run')
    // Find: walking to the hit inside the closed run opens that run;
    // closing find returns it to the owner's recorded close.
    await page.keyboard.press('Meta+f')
    const findInput=page.locator('.find-bar input')
    await findInput.waitFor()
    await findInput.fill('worker-read')
    const findNext=page.locator('.find-bar').getByRole('button',{name:'次の一致'})
    await findNext.click()
    await findNext.click()
    await run.locator('.tool-row').first().waitFor()
    assert.equal(await run.locator('.tool-row').count(),4)
    assert.equal(await run.locator('.tool-run-head').getAttribute('aria-expanded'),'true')
    await page.keyboard.press('Escape')
    await page.waitForFunction(()=>document.querySelector('.tool-run-head')?.getAttribute('aria-expanded')==='false')
    assert.equal(await page.locator('.find-bar').count(),0)
    assert.equal(await run.locator('.tool-row').count(),0)
    // Approval and question cards stay visible while the run is
    // closed: the fold only ever covers tool rows.
    await emit({type:'approval_request',requestId:'approval-124',toolName:'Bash',summary:command,detail:'raw arguments'})
    await page.locator('pre').filter({hasText:'homebrew'}).first().waitFor()
    assert.equal(await run.locator('.tool-row').count(),0)
    await emit({type:'approval_resolved',requestId:'approval-124'})
    await emit({type:'question_request',requestId:'question-124',questions:[{question:'確認の質問です',multiSelect:false,options:[{label:'はい',description:'続ける'},{label:'いいえ',description:'止める'}]}]})
    await page.getByText('確認の質問です',{exact:true}).waitFor()
    assert.equal(await run.locator('.tool-row').count(),0)
    await emit({type:'question_resolved',requestId:'question-124'})
    await shot('08-find-and-cards')
    assert.deepEqual(errors,[])
    console.log('PASS narrow, history, raw command, approval, dock, conversation, completion and merged delivery')
  } catch(error) {
    await shot('failure')
    throw error
  } finally {await browser.close()}
}
run().catch(error=>{console.error(error);process.exitCode=1})
