// Run after pnpm run build. Local renderer and mock IPC only.
const assert = require('node:assert/strict')
const { mkdirSync } = require('node:fs')
const { resolve, join } = require('node:path')
const launchHeadlessShell = require('./headless-shell.cjs')
const output = resolve(process.argv[2] || 'out/worker-conversation')
mkdirSync(output, { recursive: true })

function mocks() {
  const now = new Date().toISOString()
  const bot = { id:'b', name:'Studio', folder:'studio', agent:'codex', account:'demo',
    loginStatus:{loggedIn:true}, avatar:null, paused:false, firstRun:false, createdAt:now,
    workers:[], tools:[], boundProject:null, disabledSkills:[], skillProjects:[],
    notifications:{}, permissionMode:'ask' }
  const task = (id, text, parent, status='running') => ({
    id:'task-'+id, workerId:id, workerName:'default', projectName:'Sample', projectPath:'/demo',
    agent:'codex', account:'demo', status, createdAt:now, task:text, sentBy:'bot',
    branch:'manta/studio/'+id+'-feature-'+ 'long-name-'.repeat(12),
    workdir:'/demo/.manta/worktrees/'+'session-'.repeat(16)+id,
    chat:parent ? {kind:'worker',workerId:parent} : {kind:'home'}
  })
  const tasks = [
    task('w1','#48 承認の流れを確認\n設定画面から確認してください。'),
    task('w2','#52 会話のレイアウトを調整'),
    task('w3','実装を確認','w2'),
    task('w4','資料を確認','w2','done')
  ]
  const worker = t => ({...t, id:t.workerId, updatedAt:now, lastTask:t,
    status:t.status==='running'?'running':'idle', approvalMode:{active:'auto',next:'ask'}})
  const data = {listBots:[bot],listItems:{items:[],corruptCount:0},getBotsEnabled:true,
    getPanelWidth:350,getSidebarWidth:220,getLanguage:{language:'ja',locale:'ja'},
    getChatPermission:'ask',getPermissionRules:[],getHostAppearance:{theme:'dark'},
    getHistory:tasks.slice(0,2).map(t=>({role:'worker',dispatchId:t.id,text:t.task,at:now})),
    getBotAvatarData:null,getBotMemory:null,getMemoryUpkeep:null,getLookAround:null,
    getAgentAvailability:{available:true}}
  const handlers = {}
  window.stopped = []
  window.sent = []
  window.historyForWorker = []
  window.changeWorker = (status) => {
    const dispatch = tasks.find(t=>t.workerId==='w2')
    Object.assign(dispatch,{status,queuedBriefs:[]})
    window.historyForWorker = Array.from({length:24},(_,i)=>({
      ...dispatch,id:'history-'+i,status:'done',task:'確認項目 '+(i+1),
      resultText:'ワーカー会話の表示を確認しました。'
    }))
    handlers.onWorkerEvent({botName:bot.name,dispatch:structuredClone(dispatch)})
  }
  window.growWorker = () => {
    const dispatch = tasks.find(t=>t.workerId==='w2')
    const from = window.historyForWorker.length
    for (let i=from;i<from+10;i++) window.historyForWorker.push({
      ...dispatch,id:'history-'+i,status:'done',task:'確認項目 '+(i+1),
      resultText:'ワーカー会話の表示を確認しました。'
    })
    handlers.onWorkerEvent({botName:bot.name,dispatch:structuredClone(dispatch)})
  }
  window.delegate = parent => {
    const dispatch = task('w'+(tasks.length+1),'追加の依頼',parent)
    tasks.push(dispatch)
    handlers.onWorkerEvent({botName:bot.name,dispatch})
  }
  window.manta = new Proxy({}, {get(_,key) {
    if (key.startsWith('on')) return fn=>{handlers[key]=fn;return()=>delete handlers[key]}
    return async (name,id,text) => {
      if (key==='sendWorkerMessage') {
        const task=tasks.find(t=>t.workerId===id)
        const queued=task.status==='running'
        window.sent.push({name,id,text,queued})
        if (queued) task.queuedBriefs.push({text,at:now})
        return {queued}
      }
      if (key==='listWorkers') return tasks.map(worker)
      if (key==='readWorker') {
        const t=tasks.find(t=>t.workerId===id)
        return {worker:worker(t),tasks:id==='w2'?[...window.historyForWorker,t]:[t]}
      }
      if (key==='stopWorker') return window.stopped.push(id)
      if (key==='listDispatches') return tasks
      if (key==='dispatchProgress') return tasks.find(t=>t.id===id)
      if (key in data) return data[key]
      if (key.startsWith('list')) return []
      return new Promise(()=>{})
    }
  }})
}

async function composer(page,width,shot) {
  const view=page.locator('.worker-view')
  const history=view.locator('[data-worker-transcript]')
  const input=view.locator('textarea')
  const send=view.getByRole('button',{name:'送信',exact:true})
  const hint=view.getByText('現在のタスク終了後に送信',{exact:true})
  const bar=page.locator('.usage-strip-bar')
  const panel=page.locator('aside[aria-label="子ワーカー"]')
  const atEnd=async()=>{
    await page.waitForFunction(()=>{
      const el=document.querySelector('[data-worker-transcript]')
      return el && el.scrollHeight>el.clientHeight && el.scrollHeight-el.clientHeight-el.scrollTop<2
    })
  }
  const measure=async label=>{
    await atEnd()
    const [strip,field,button,log]=await Promise.all([bar,input,send,history].map(el=>el.boundingBox()))
    const {height}=page.viewportSize()
    assert.ok(strip.height>0 && Math.abs(strip.y+strip.height-height)<1)
    assert.ok(log.height>=40 && log.y+log.height<=field.y)
    for(const box of [field,button]){
      assert.ok(box.x>=0 && box.x+box.width<=width && box.y+box.height<=strip.y)
    }
    assert.equal(await send.isEnabled(),Boolean((await input.inputValue()).trim()))
    if (await send.isEnabled()) assert.ok(await send.evaluate(el=>{
      const r=el.getBoundingClientRect()
      return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))
    }))
    assert.ok(await history.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
    console.log(label,width,height,'transcript',log.height,'send bottom',button.y+button.height,'status top',strip.y)
    await shot(label)
  }
  await page.evaluate(()=>window.changeWorker('running'))
  await history.getByText('確認項目 24',{exact:true}).waitFor()
  await hint.waitFor()
  assert.equal(await view.getByText('実行中',{exact:true}).count(),1)
  await page.setViewportSize({width,height:420})
  await panel.waitFor()
  await measure('running')
  const draft=Array.from({length:20},(_,i)=>'追加の確認 '+(i+1)).join('\n')+'\n'+'a'.repeat(140)
  await input.fill(draft)
  await input.press('Control+End')
  await page.waitForFunction(()=>{const el=document.querySelector('.worker-view textarea');return el.scrollHeight>el.clientHeight})
  await measure('draft')
  await panel.getByLabel('パネルを閉じる').click()
  await panel.waitFor({state:'hidden'})
  await measure('closed')
  await send.click()
  await history.getByText('送信待ち',{exact:true}).waitFor()
  assert.equal(await input.inputValue(),'')
  await measure('queued')
  await history.evaluate(el=>{el.scrollTop=0})
  await page.waitForTimeout(100)
  await input.fill('次の確認')
  assert.equal(await history.evaluate(el=>el.scrollTop),0)
  await history.evaluate(el=>{el.scrollTop=el.scrollHeight})
  await atEnd()
  await page.evaluate(()=>window.changeWorker('done'))
  await view.getByText('待機中',{exact:true}).waitFor()
  await hint.waitFor({state:'hidden'})
  assert.doesNotMatch(await view.innerText(),/送信待ち/)
  await page.locator('.app-titlebar').getByLabel('子ワーカー').click()
  await panel.waitFor()
  await page.setViewportSize({width,height:360})
  await measure('idle')
  await send.click()
  await page.waitForFunction(()=>window.sent.length===2)
  assert.deepEqual(await page.evaluate(()=>window.sent),[
    {name:'Studio',id:'w2',text:draft,queued:true},
    {name:'Studio',id:'w2',text:'次の確認',queued:false}
  ])
}

async function exercise(browser,width) {
  const page=await browser.newPage({viewport:{width,height:790},colorScheme:'dark',locale:'ja-JP'})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.setDefaultTimeout(3500)
  const shot=async label=>{
    await page.mouse.move(1,1)
    await page.waitForTimeout(180)
    await page.screenshot({path:join(output,width+'-'+label+'.png'),animations:'disabled'})
  }
  const view=page.locator('.worker-view')
  const panel=page.locator('.bot-panel')
  const child=page.locator('aside[aria-label="子ワーカー"]')
  const details=view.getByRole('button',{name:'ワーカーの詳細'})
  const toggle=page.locator('.app-titlebar').getByLabel('子ワーカー')
  const tab=text=>page.getByRole('tab').filter({hasText:text})
  const open=id=>page.locator('[data-dispatch-id=task-'+id+'] .worker-open-conversation').click()
  const back=()=>view.getByLabel('ホームに戻る').click()
  const key=()=>page.keyboard.press('a')
  const hidden=()=>panel.waitFor({state:'hidden'})
  try {
    await page.route('**/*',route=>{
      const url=new URL(route.request().url())
      const file=resolve('out/renderer','.'+url.pathname)
      if(url.host!=='manta.invalid'||!file.startsWith(resolve('out/renderer')+'/'))return route.abort()
      return route.fulfill({path:file})
    })
    await page.addInitScript(mocks)
    await page.goto('https://manta.invalid/index.html')
    const dock=page.locator('[data-worker-dock-pill]')
    await dock.waitFor()
    assert.match(await dock.innerText(),/ワーカー \d+ 件が実行中/)
    await panel.waitFor()
    await open('w1')
    await details.waitFor()
    await hidden()
    const emptyWidth=(await view.boundingBox()).width
    assert.ok(emptyWidth>=width-225)
    await view.getByText(/次のターンから/).last().waitFor()
    assert.match(await view.innerText(),/現在の承認：Approve for me/)
    await shot('empty')
    await details.click()
    const info=page.getByRole('dialog',{name:'ワーカーの詳細'})
    await info.waitFor()
    assert.match(await info.innerText(),/session-w1/)
    assert.match(await info.innerText(),/manta\/studio\/w1-feature/)
    assert.ok(await info.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
    await shot('details')
    await page.keyboard.press('Escape')
    await info.waitFor({state:'hidden'})
    await toggle.click()
    await child.getByText(/他のワーカーへの依頼/).waitFor()
    await shot('manual')
    await child.getByLabel('パネルを閉じる').click()
    await hidden()
    await back()
    await panel.locator('[data-bot-panel-gear]').waitFor()
    await open('w2')
    await child.getByText('実装を確認',{exact:true}).waitFor()
    await child.getByText('資料を確認',{exact:true}).waitFor()
    assert.ok((await view.boundingBox()).width>=315)
    assert.equal(await tab('#48').count(),1)
    assert.equal(await tab('#52').count(),1)
    assert.match(await tab('#52').getAttribute('title'),/default · w2/)
    await shot('children')
    await key()
    await hidden()
    await tab('#48').click()
    await view.getByText(/設定画面から確認/).waitFor()
    await hidden()
    await tab('#52').click()
    await hidden()
    await key()
    await child.waitFor()
    await child.getByText('実装を確認',{exact:true}).click()
    await hidden()
    await tab('実装を確認').waitFor()
    await page.evaluate(()=>window.delegate('w3'))
    await child.getByText('追加の依頼',{exact:true}).waitFor()
    await shot('live')
    await child.getByText('追加の依頼',{exact:true}).click()
    await hidden()
    await tab('#48').click()
    await hidden()
    await page.evaluate(()=>window.delegate('w1'))
    await page.waitForFunction(()=>document.querySelector('.worker-view')?.textContent.includes('#48'))
    await hidden()
    await toggle.click()
    await child.getByText('追加の依頼',{exact:true}).waitFor()
    await child.getByText('追加の依頼',{exact:true}).click()
    await tab('w6 · 追加の依頼').waitFor()
    assert.equal(await tab('w5 · 追加の依頼').count(),1)
    await shot('duplicates')
    await view.getByLabel('停止',{exact:true}).click()
    assert.deepEqual(await page.evaluate(()=>window.stopped),['w6'])
    await tab('w6 · 追加の依頼').getByLabel('タブを閉じる').click()
    await tab('w6 · 追加の依頼').waitFor({state:'detached'})
    await tab('Home Chat').click()
    await panel.locator('[data-bot-panel-gear]').waitFor()
    await shot('home')
    await panel.getByLabel('パネルを閉じる').click()
    await hidden()
    await tab('#52').click()
    await child.waitFor()
    await back()
    await hidden()
    await page.locator('.app-titlebar').getByLabel('ボットパネル').click()
    await panel.locator('[data-bot-panel-gear]').waitFor()
    await tab('#52').click()
    await composer(page,width,shot)
    // #88 reopened: sidebar (re)selection reveals the tail. A manual
    // scroll-up detaches (Orca's following end), so arriving history
    // grows below without pulling the reader back; re-selecting the
    // open worker and switching away and back both land at the tail,
    // and late growth keeps a following reader pinned there.
    const transcript = page.locator('[data-worker-transcript]')
    const aboveTail = () => page.waitForFunction(() => {
      const el = document.querySelector('[data-worker-transcript]')
      return el && el.scrollHeight > el.clientHeight + 100 &&
        el.scrollHeight - el.clientHeight - el.scrollTop > 100
    })
    const atTail = () => page.waitForFunction(() => {
      const el = document.querySelector('[data-worker-transcript]')
      return el && el.scrollHeight > el.clientHeight &&
        el.scrollHeight - el.clientHeight - el.scrollTop < 2
    })
    const sidebarWorker = (label) => page.getByRole('button', { name: label }).first()
    await transcript.evaluate((el) => { el.scrollTop = 0 })
    await aboveTail()
    await page.evaluate(() => window.growWorker())
    await view.getByText('確認項目 34', { exact: true }).waitFor()
    await page.waitForTimeout(200)
    assert.equal(await transcript.evaluate((el) => el.scrollTop), 0,
      'arriving history pulled a manually scrolled-up reader to the tail')
    await sidebarWorker(/会話のレイアウトを調整/).click()
    await atTail()
    await page.evaluate(() => window.growWorker())
    await view.getByText('確認項目 44', { exact: true }).waitFor()
    await atTail()
    await transcript.evaluate((el) => { el.scrollTop = 0 })
    await aboveTail()
    await sidebarWorker(/承認の流れを確認/).click()
    await view.getByText(/設定画面から確認/).waitFor()
    await sidebarWorker(/会話のレイアウトを調整/).click()
    await atTail()
    assert.deepEqual(errors,[])
    console.log('PASS',width,'empty',emptyWidth,'child rows, live event, details, toggles, tabs, Home')
  } catch (error) {
    await shot('failed')
    console.error(errors,(await page.locator('body').innerText()).slice(0,620))
    throw error
  } finally { await page.close() }
}

async function run() {
  const browser=await launchHeadlessShell()
  try { for(const width of [1440,840]) await exercise(browser,width) }
  finally { await browser.close() }
}
run().catch(error=>{console.error(error);process.exitCode=1})
