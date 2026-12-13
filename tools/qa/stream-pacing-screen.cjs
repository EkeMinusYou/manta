// Run after pnpm run build (host-side dedicated Headless Shell, like
// input-performance.cjs). Issue #125: a burst of streaming text
// deltas must coalesce into a handful of transcript appends /
// Markdown parses instead of one per delta, the finished bubble
// must equal the exact concatenation (nothing lost or duplicated),
// a turn_end right after more deltas must still land complete
// (boundary flush), and typing into the composer while the burst
// flushes must keep every character. Synthetic data only.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { resolve } = require('node:path')
const launch = require('./headless-shell.cjs')
const root = resolve(process.argv[2] || 'out/renderer')
const probes = ['MarkdownMessage', 'groupTurnRows']
const CHUNKS = 240
const chunkText = i => '断片' + i
const expected = Array.from({ length: CHUNKS }, (_, i) => chunkText(i)).join('')

function fixture(size) {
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
  window.emit = event => handlers.onSessionEvent({botName:bot.name,event})
  window.burst = (count, from) => {
    for (let i = from; i < from + count; i++) {
      handlers.onSessionEvent({botName:bot.name,event:{type:'text',text:'断片'+i}})
    }
  }
  window.renders = Object.create(null)
}

async function run() {
  const browser = await launch()
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, locale: 'ja-JP' })
    const errors = []
    page.on('pageerror', e => errors.push(e.message) && console.error(e.stack?.slice(0, 380)))
    await page.addInitScript(fixture, 8)
    await page.route('**/*', route => {
      const u = new URL(route.request().url())
      const file = resolve(root, '.' + u.pathname)
      if (u.host !== 'manta.invalid' || !file.startsWith(root + '/')) return route.abort()
      if (/\/index-[^/]+\.js$/.test(file)) {
        let body = fs.readFileSync(file, 'utf8')
        for (const key of probes) {
          const re = new RegExp('function ' + key + '[(][^)]*[)] [{]')
          assert(re.test(body), key)
          body = body.replace(re, '$& window.renders.' + key + '++;')
        }
        return route.fulfill({ body, contentType: 'application/javascript' })
      }
      return route.fulfill({ path: file })
    })
    await page.goto('https://manta.invalid/index.html')
    await page.waitForFunction(() => document.querySelectorAll('.markdown').length >= 8, null, { timeout: 7000 })
    await page.evaluate(() => {
      window.emit({ type: 'user_message', text: '長い回答をください' })
    })
    await page.evaluate(probes => { window.renders = Object.fromEntries(probes.map(k => [k, 0])) }, probes)

    // One synchronous burst of CHUNKS deltas, then real typing into
    // the composer while the coalesced flush is still pending.
    await page.evaluate(n => window.burst(n, 0), CHUNKS)
    const field = page.locator('.composer textarea').first()
    await field.click()
    await field.pressSequentially('あいうえお')
    assert.equal(await field.inputValue(), 'あいうえお')

    const lastBubble = page.locator('.markdown').last()
    await page.waitForFunction(
      text => document.querySelectorAll('.markdown')[document.querySelectorAll('.markdown').length - 1]?.textContent === text,
      expected, { timeout: 5000 })
    assert.equal(await lastBubble.textContent(), expected)

    const during = await page.evaluate(() => ({ ...window.renders }))
    console.log(JSON.stringify({ chunks: CHUNKS, rendersDuringBurstFlush: during }))
    assert(during.MarkdownMessage <= 8,
      'streaming burst re-parsed per delta: ' + during.MarkdownMessage)
    assert(during.groupTurnRows <= 8,
      'streaming burst regrouped per delta: ' + during.groupTurnRows)

    // Boundary: more deltas immediately followed by turn_end must
    // land complete behind the flush that precedes the boundary.
    const tail = '追記1追記2追記3'
    await page.evaluate(tailText => {
      for (const text of ['追記1', '追記2', '追記3']) window.emit({ type: 'text', text })
      window.emit({ type: 'turn_end' })
    }, tail)
    await page.waitForFunction(
      text => document.querySelectorAll('.markdown')[document.querySelectorAll('.markdown').length - 1]?.textContent === text,
      expected + tail, { timeout: 5000 })
    assert.equal(await lastBubble.textContent(), expected + tail)

    // Boundary races (#125 follow-up): pending text must land before
    // tool rows, error lines and turn boundaries that arrive inside
    // the flush window, survive into the next user turn without
    // mixing, and vanish with a cleared conversation.
    const bodyHas = text => page.waitForFunction(
      t => document.body.innerText.includes(t), text, { timeout: 5000 })

    await page.evaluate(() => {
      window.emit({ type: 'user_message', text: 'ツール前' })
      window.emit({ type: 'text', text: '前段1' })
      window.emit({ type: 'text', text: '前段2' })
      window.emit({ type: 'tool', id: 'tool1', tool: 'Bash', summary: '確認コマンド', phase: 'start' })
    })
    await bodyHas('前段1前段2')
    await bodyHas('確認コマンド')
    await page.evaluate(() => window.emit({ type: 'turn_end' }))

    await page.evaluate(() => {
      window.emit({ type: 'user_message', text: 'エラー前' })
      window.emit({ type: 'text', text: '部分1' })
      window.emit({ type: 'text', text: '部分2' })
      window.emit({ type: 'error', message: '失敗の表示' })
    })
    await bodyHas('部分1部分2')
    await bodyHas('失敗の表示')

    await page.evaluate(() => {
      window.emit({ type: 'user_message', text: '終了前' })
      window.emit({ type: 'text', text: '途中1' })
      window.emit({ type: 'text', text: '途中2' })
      window.emit({ type: 'exit' })
    })
    await bodyHas('途中1途中2')

    await page.evaluate(() => {
      window.emit({ type: 'user_message', text: '次ターン' })
      window.emit({ type: 'text', text: '旧文ABC' })
      window.emit({ type: 'user_message', text: '次の質問' })
    })
    await bodyHas('旧文ABC')
    await bodyHas('次の質問')
    await page.evaluate(() => window.emit({ type: 'turn_end' }))

    await page.evaluate(() => {
      window.emit({ type: 'text', text: '消去対象ABC' })
      window.emit({ type: 'conversation_cleared' })
    })
    // Past the flush cadence: dropped text must not resurrect.
    await page.waitForTimeout(400)
    assert(!(await page.locator('body').innerText()).includes('消去対象ABC'),
      'cleared stream text resurrected')

    assert.deepEqual(errors, [])
    await page.close()
  } finally { await browser.close() }
}
run().catch(error => { console.error(error); process.exitCode = 1 })
