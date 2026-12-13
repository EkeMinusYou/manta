// Run after pnpm run build. Fake IPC only, using the dedicated headless shell.
const fs = require('node:fs')
const { join, resolve } = require('node:path')
const assert = require('node:assert/strict')
const launch = require('./headless-shell.cjs')
const out = resolve('out/resume-check')
fs.mkdirSync(out, { recursive: true })

function mocks() {
  const clearMode = location.search === "?clear"
  const started = localStorage.getItem('fixtureStart') ?? new Date().toISOString()
  localStorage.setItem('fixtureStart',started)
  const bot = {id:'b',name:'Studio',folder:'studio',agent:'codex',account:'demo',loginStatus:{loggedIn:true},
    avatar:null,purpose:'表示検証',paused:false,firstRun:false,createdAt:started,
    workers:[],tools:[],boundProject:null,disabledSkills:[],skillProjects:[],notifications:{},permissionMode:'ask'}
  const task = {id:'d1',botName:bot.name,workerId:'wk-demo',workerName:'default',projectName:'Sample',
    projectPath:'/demo',agent:'codex',account:'demo',task:'リリースノートの下書きを仕上げる',
    placement:'current',workdir:'/demo',createdAt:bot.createdAt,status:'failed',errorMessage:'App is quitting.'}
  Object.assign(task,{chat:{kind:'home'},botId:bot.id})
  const tasks = [task]
  const extra = []
  if (clearMode) {

    for(const [id,title] of [['a','リンクの点検'],['b','翻訳の確認'],['gate','判断待ち']]){
      const lastTask={...task,id,workerId:id,task:title}
      extra.push({...lastTask,status:'idle',lastTask,updatedAt:bot.createdAt})
    }
  }
  if(location.search==='?limit'){
    for(let i=1;i<=6;i++){
      const id='limit-'+i
      const finishedAt=new Date(Date.now()-i*60_000).toISOString()
      const lastTask={...task,id,workerId:id,task:'確認項目 '+i,finishedAt}
      extra.push({...lastTask,status:'idle',lastTask,updatedAt:finishedAt})
    }
  }
  if(location.search==='?expiry'){
    task.id='expiring'
    task.finishedAt=new Date(Date.now()-4*3600_000+2500).toISOString()
  }
  if(location.search==='?lineage'){
    // #94: an explicit successor is running, so the original failure
    // is history （失敗（再開中）), and a third failure whose lineage
    // cannot be told apart reads 要確認 instead of a plain failure.
    const d2={...task,id:'d2',status:'running',retryOf:'d1',continuedByTaskId:undefined,
      errorMessage:undefined,task:'リリースノートの下書きを仕上げ直す'}
    task.continuedByTaskId='d2'
    tasks.push(d2)
    const d3={...task,id:'d3',workerId:'wk-other',task:'翻訳の確認',
      continuedByTaskId:undefined,needsConfirmation:true,finishedAt:new Date().toISOString()}
    tasks.push(d3)
    // The dock pill renders only when a worker row is dock-visible:
    // d3's failure is dock-visible only through its own worker
    // instance, so the mock lists it like the real store would.
    extra.push({...d3,id:'wk-other',lastTask:d3,status:'idle',updatedAt:d3.finishedAt})
  }
  const worker = () => ({...task,id:task.workerId,lastTask:tasks.at(-1),updatedAt:bot.createdAt,
    chat:{kind:'home'},status:tasks.length===1?'closed':tasks.at(-1).status==='failed'?'idle':'running',resumableTaskId:tasks.length===1?'d1':undefined})
  const handlers = {}
  window.calls = []
  const emit = dispatch => handlers.onWorkerEvent({botName:bot.name,dispatch})
  window.lateFailure = () => {
    const next = {...task,id:'late',task:'新しい失敗'}
    tasks.push(next)
    emit(next)
  }
  window.retry = status => {
    const next={...task,id:'retry',workerId:'retry-worker',retryOf:'late',status,task:'再試行'}
    const row={...next,id:next.workerId,lastTask:next,updatedAt:started,status:status==='running'?'running':'idle'}
    if(status==='running') extra.push(row)
    else extra[extra.length-1]=row
    emit(next)
  }
  window.ask = (id,kind) => handlers.onWorkerPrompt({prompt:{
    botName:bot.name,workerId:id,workerName:'default',requestId:id,taskId:id,kind,
    toolName:'Read',summary:'承認待ち',questions:[{question:'質問待ち',options:[],multiSelect:false}]
  }})
  window.showFailure = () => emit(task)
  window.showDispatch = id => emit(tasks.find(entry=>entry.id===id))
  const data = {listBots:[bot],listItems:{items:[],corruptCount:0},getBotsEnabled:true,getPanelWidth:320,
    getSidebarWidth:220,getLanguage:{language:'ja',locale:'ja'},getChatPermission:'ask',getPermissionRules:[],
    getHostAppearance:{theme:'dark',appFontFamily:'',reduceVisualEffects:true},getBotMemory:null,getMemoryUpkeep:null,
    getLookAround:null,getAgentAvailability:{available:true},getBotAvatarData:null,
    getHistory:[]}
  window.manta = new Proxy({}, {get(_,key){
    if(key.startsWith('on')) return fn=>{handlers[key]=fn;return()=>delete handlers[key]}
    return async (...args) => {
      if(key==='resumeFailedWorker'){
        window.calls.push(args)
        await new Promise(resolve=>setTimeout(resolve,300))
        if(window.calls.length===1) throw new Error('同時実行数の上限です')
        const next = {...task,id:'d2',status:'running',retryOf:task.id,errorMessage:undefined}
        tasks.push(next)
        emit(next)
        return next
      }
      if(key==='listGates' && clearMode)return [{workerId:'gate',status:'pending',question:'確認してください',id:'gate',botName:bot.name}]
      if(key==='listWorkers')return [worker(),...extra]
      if(key==='readWorker')return {worker:worker(),tasks:[...tasks]}
      if(key==='listDispatches')return [...tasks,...extra.map(w=>w.lastTask)]
      if(key in data)return data[key]
      if(key.startsWith('list'))return []
      return new Promise(()=>{})
    }
  }})
}

async function run() {
  const profile = fs.mkdtempSync(join(out,'profile-'))
  let browser, page
  const errors=[]
  async function start() {
    browser=await launch(profile)
    page=await browser.newPage()
    await page.setViewportSize({width:960,height:850})
    page.setDefaultTimeout(3500)
    page.on('pageerror',error=>{errors.push(error.message);console.error(error.stack?.slice(0,400))})
    await page.route('**/*',route=>{
      const u=new URL(route.request().url())
      const file=resolve('out/renderer','.'+u.pathname)
      if(u.host!=='manta.invalid'||!file.startsWith(resolve('out/renderer')+'/'))return route.abort()
      return route.fulfill({path:file})
    })
    await page.addInitScript(mocks)
  }
  const shot=async label=>{
    await page.mouse.move(1,1)
    await page.waitForTimeout(220)
    await page.screenshot({path:join(out,label+'.png'),animations:'disabled'})
  }
  try {
    await start()
    await page.goto('https://manta.invalid/index.html')
    await page.locator('[data-worker-dock-pill]').waitFor()
    await page.evaluate(()=>window.showFailure())
    let card=page.locator('[data-dispatch-id=d1]')
    await card.locator('[data-dispatch-toggle]').click()
    await card.getByText('App is quitting.').waitFor()
    await page.locator('[data-worker-dock-pill]').click()
    const row=page.locator('.worker-dock-roster [data-resume-task=d1]')
    await row.waitFor()
    await shot('01-list')
    await row.dblclick()
    await page.getByText('同時実行数の上限です').waitFor()
    assert.equal(await page.evaluate(()=>window.calls.length),1)
    await shot('02-rejected')
    await page.keyboard.press('Escape')
    await card.locator('.worker-open-conversation').click()
    const view=page.locator('.worker-view')
    await view.getByText('App is quitting.').waitFor()
    await page.setViewportSize({width:960,height:850})
    await shot('03-detail')
    await view.locator('[data-resume-task=d1]').click()
    await page.getByText('ワーカーを再開しました').waitFor()
    await view.getByText('実行中',{exact:true}).first().waitFor()
    assert.equal(await page.locator('[data-resume-task]').count(),0)
    assert.deepEqual(await page.evaluate(()=>window.calls),Array(2).fill(['Studio','wk-demo','d1']))
    await shot('04-started')
    await page.goto('https://manta.invalid/index.html?clear')
    let pill=page.locator('[data-worker-dock-pill]')
    await pill.click()
    let bulk=page.locator('[data-clear-failures]')
    let clear=page.locator('[data-clear-failure]')
    await page.locator('.worker-dock-row').getByText('確認してください').waitFor()
    assert.equal(await clear.count(),3)
    assert.match(await pill.innerText(),/4 件の対応待ち/)
    await shot('05-before')
    await page.locator('[data-clear-failure=a]').click()
    assert.match(await bulk.innerText(),/2 件/)
    assert.match(await pill.innerText(),/3 件の対応待ち/)
    await bulk.click()
    assert.equal(await clear.count(),0)
    assert.match(await pill.innerText(),/1 件の対応待ち/)
    await shot('06-gate')
    await browser.close()
    await start()
    await page.goto('https://manta.invalid/index.html?clear')
    pill=page.locator('[data-worker-dock-pill]')
    bulk=page.locator('[data-clear-failures]')
    clear=page.locator('[data-clear-failure]')
    card=page.locator('[data-dispatch-id=d1]')
    await pill.click()
    await page.locator('.worker-dock-row').getByText('確認してください').waitFor()
    assert.equal(await clear.count(),0)
    await page.evaluate(()=>window.showFailure())
    await card.locator('[data-dispatch-toggle]').click()
    await card.locator('[data-resume-task=d1]').waitFor()
    await card.getByText('App is quitting.').waitFor()
    await page.evaluate(()=>window.lateFailure())
    await pill.click()
    await page.locator('[data-clear-failure=late]').waitFor()
    assert.equal(await clear.count(),1)
    assert.equal(await bulk.count(),0)
    assert.match(await pill.innerText(),/2 件の対応待ち/)
    await shot('07-new-failure')
    await page.evaluate(()=>window.retry('running'))
    await page.locator('[data-clear-failure=late]').waitFor({state:'detached'})
    await page.locator('.worker-dock-row').getByText('再試行',{exact:true}).waitFor()
    assert.match(await pill.innerText(),/1 件の対応待ち.*2 件のワーカー/)
    await shot('08-retrying')
    await page.evaluate(()=>window.retry('failed'))
    await page.locator('[data-clear-failure=retry]').waitFor()
    assert.equal(await clear.count(),1)
    assert.match(await pill.innerText(),/2 件の対応待ち/)
    await shot('09-refailed')
    await clear.click()
    await page.evaluate(()=>{window.ask('a','approval');window.ask('b','question')})
    await page.locator('.worker-dock-row').getByText('質問待ち').waitFor()
    await page.locator('.worker-dock-row').getByText('承認待ち').waitFor()
    assert.match(await pill.innerText(),/3 件の対応待ち/)
    assert.equal(await clear.count(),0)
    await shot('10-requests')
    await page.goto('https://manta.invalid/index.html?limit')
    await pill.click()
    await bulk.waitFor()
    assert.match(await pill.innerText(),/失敗 4 件/)
    assert.deepEqual(await clear.evaluateAll(nodes=>nodes.map(node=>node.dataset.clearFailure)),
      ['limit-1','limit-2','limit-3','limit-4'])
    await shot('11-limit')
    await bulk.click()
    assert.match(await pill.innerText(),/失敗 2 件/)
    assert.deepEqual(await clear.evaluateAll(nodes=>nodes.map(node=>node.dataset.clearFailure)),['limit-5','limit-6'])
    await shot('12-refill')
    await page.goto('https://manta.invalid/index.html?lineage')
    await page.locator('[data-worker-dock-pill]').waitFor()
    await page.evaluate(()=>window.showDispatch('d1'))
    card=page.locator('[data-dispatch-id=d1]')
    await card.getByText('失敗（再開中）').waitFor()
    assert.equal(await card.locator('[data-resume-task]').count(),0)
    await card.locator('[data-dispatch-toggle]').click()
    await card.getByText('App is quitting.').waitFor()
    await page.evaluate(()=>window.showDispatch('d3'))
    await page.locator('[data-dispatch-id=d3]').getByText('要確認').waitFor()
    await shot('13-lineage')
    await page.goto('https://manta.invalid/index.html?expiry')
    await pill.waitFor()
    await pill.waitFor({state:'detached',timeout:5000})
    await shot('13-expired')
    assert.deepEqual(await page.evaluate(()=>window.calls),[])
    assert.deepEqual(errors,[])
    console.log('PASS closed failure, list, double click, refusal, detail, start, individual and bulk clear, gate, restart, history, retry start, refailure, four-row limit, refill, lineage latest-state and timed expiry')
  } catch(error) {
    if (page && !page.isClosed()) await shot('failure').catch(() => {})
    throw error
  } finally {await browser?.close(); fs.rmSync(profile,{recursive:true,force:true})}
}
run().catch(error=>{console.error(error);process.exitCode=1})
