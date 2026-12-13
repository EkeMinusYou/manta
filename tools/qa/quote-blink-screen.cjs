// Issue #62: the quoted part of the composer draft blinked while
// typing. Root cause: the live-Markdown backdrop hid itself and
// the textarea's own opaque text showed instead for the whole
// duration of every IME conversion, so the quote bar/faint text
// (and heading sizes) vanished and snapped back per conversion.
// The fix keeps the backdrop painted through a composition (the
// composing segment underlined, the textarea text transparent
// throughout), matching Orca's editor, which never swaps layers.
//
// Run after `pnpm run build` on a machine with the dedicated
// Playwright headless shell (tools/qa/headless-shell.cjs). It
// launches no Chrome GUI and touches no real account: the
// window.manta fixture records each send locally, including its destination.
//
//   node tools/qa/quote-blink-screen.cjs
const assert = require('node:assert/strict')
const { resolve } = require('node:path')
const launch = require('./headless-shell.cjs')
const root = resolve('out/renderer')

function fixture() {
  const now = new Date().toISOString()
  const bot = {id:'test',name:'Studio',folder:'Studio',agent:'codex',account:'demo',
    loginStatus:{loggedIn:true},paused:false,firstRun:false,createdAt:now,
    workers:[],tools:[],disabledSkills:[],skillProjects:[],notifications:{},permissionMode:'ask'}
  const task = {id:'task-w',workerId:'w',workerName:'default',projectName:'Sample',
    agent:'codex',account:'demo',status:'running',createdAt:now,task:'WorkerQA',
    sentBy:'bot',chat:{kind:'home'},queuedBriefs:[]}
  const worker = {...task,id:'w',updatedAt:now,lastTask:task,approvalMode:{active:'auto',next:'ask'}}
  const data = {listBots:[bot],listAccounts:[],listDispatches:[task],listWorkers:[worker],
    listChats:[{id:'side',title:'SideQA',createdAt:now,updatedAt:now,busy:false}],
    listGroups:[{id:'g',name:'GroupQA',memberBotIds:[bot.id],replyMode:{kind:'all'},createdAt:now}],
    getThreadHistory:[],getGroupHistory:[],readWorker:{worker,tasks:[task]},dispatchProgress:task,
    getHistory:[{role:'user',at:now,text:'確認します'},{role:'assistant',at:now,text:'了解 **内容** です。'},
      {role:'worker',dispatchId:task.id,text:task.task,at:now}],
    listItems:{items:[],corruptCount:0},getBotsEnabled:true,
    getPanelWidth:350,getSidebarWidth:220,getLanguage:{language:'ja',locale:'ja'},getChatPermission:'ask',
    getHostAppearance:{theme:'dark',appFontFamily:'',reduceVisualEffects:true},getPermissionRules:[],
    getBotMemory:null,getMemoryUpkeep:null,getLookAround:null,getBotAvatarData:null,
    getAgentAvailability:{available:true},getOrchestrationSettings:{maxWorkerDepth:6},
  }
  const handlers = {}
  window.__sent = []
  window.manta = new Proxy({}, { get(_,key) {
    if(key.startsWith('on')) return fn=>{ handlers[key]=fn;return ()=>delete handlers[key] }
    if(key.startsWith('send')) return async (...args) => {
      window.__sent.push([key,...args])
      return {queued:false}
    }
    return async()=>key in data ? data[key] : key.startsWith('list')?[]:new Promise(()=>{})
  }})
}

const routes = {
  Home: ['sendMessage', 'Studio'],
  SideQA: ['sendChatMessage', 'Studio', 'side'],
  GroupQA: ['sendGroupMessage', 'g'],
  Worker: ['sendWorkerMessage', 'Studio', 'w']
}

async function check(browser, mode) {
  const page = await browser.newPage({viewport:{width:1280,height:800},locale:'ja-JP'})
  try {
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    await page.addInitScript(fixture)
    await page.route('**/*', route => {
      const u = new URL(route.request().url())
      const file = resolve(root, '.' + u.pathname)
      if (u.host !== 'manta.invalid' || !file.startsWith(root + '/')) return route.abort()
      return route.fulfill({ path: file })
    })
    await page.goto('https://manta.invalid/index.html')
    await page.waitForFunction(() => document.querySelectorAll('.markdown').length >= 2, null, {timeout:7000})
    if (mode === 'Worker') {
      await page.locator('[data-dispatch-id=task-w] .worker-open-conversation').click()
    } else if (mode !== 'Home') {
      await page.getByText(mode, {exact:true}).first().click()
    }
    const field = page.locator('textarea:visible')
    await field.waitFor()
    const client = await page.context().newCDPSession(page)

    await field.evaluate(ta => {
      window.__paint = () => {
        const bd = ta.parentElement.querySelector('.composer-backdrop')
        const lines = Array.from(bd.firstElementChild.children, line =>
          line.childElementCount === 0 && line.textContent === '\u200b' ? '' : line.textContent)
        const spans = Array.from(bd.querySelectorAll('span'))
        return {
          value: ta.value,
          backdropVisible: bd.checkVisibility({visibilityProperty:true, opacityProperty:true}),
          textareaTransparent: getComputedStyle(ta).color === 'rgba(0, 0, 0, 0)',
          backdropMatches: lines.join('\n') === ta.value,
          quoteBars: spans.filter(s => s.classList.contains('w-[2px]') &&
            s.getBoundingClientRect().width === 2 && s.getBoundingClientRect().height > 0).length,
          underlined: spans.filter(s => getComputedStyle(s).textDecorationLine.includes('underline'))
            .map(s => s.textContent)
        }
      }
    })
    // Check the immediate DOM and the next rendered frame independently.
    const paintState = () => page.evaluate(() => window.__paint())
    const nextPaint = () => page.evaluate(() => new Promise(resolve =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve(window.__paint())))))
    const assertSteadyPaint = async (bars) => {
      const s = await paintState()
      assert.equal(s.backdropVisible, true, 'backdrop must stay visible (no layer swap)')
      assert.equal(s.textareaTransparent, true, 'textarea text must stay transparent')
      assert.equal(s.backdropMatches, true, 'backdrop must paint the current text')
      assert.equal(s.quoteBars, bars, 'quote bar count')
      return s
    }

    // --- quoted draft + continuous input: no frame may swap layers ---
    await field.click()
    await field.pressSequentially('> 引用', {delay:30})
    await assertSteadyPaint(1)
    await page.evaluate(() => {
      window.__frames = []
      window.__recording = true
      const rec = () => {
        if (!window.__recording) return
        window.__frames.push(window.__paint())
        requestAnimationFrame(rec)
      }
      requestAnimationFrame(rec)
    })
    await field.pressSequentially('ですabc', {delay:40})
    assert.equal(await field.inputValue(), '> 引用ですabc')
    assert(await page.evaluate(() => window.__frames.some(f => f.value.startsWith('> 引用で'))),
      'frames recorded during continuous input')

    // --- Japanese IME conversion inside the quote ---
    await field.fill('> 引用')
    await field.evaluate(el => el.setSelectionRange(el.value.length, el.value.length))
    await client.send('Input.imeSetComposition', {text:'かな', selectionStart:2, selectionEnd:2})
    let s = await assertSteadyPaint(1)
    assert.equal(s.value, '> 引用かな')
    assert.deepEqual(s.underlined, ['かな'], 'composing segment underlined')
    assert.deepEqual(await nextPaint(), s)
    await client.send('Input.imeSetComposition', {text:'仮名', selectionStart:2, selectionEnd:2})
    s = await assertSteadyPaint(1)
    assert.equal(s.value, '> 引用仮名')
    assert.deepEqual(s.underlined, ['仮名'], 'updated composing segment underlined')
    assert.deepEqual(await nextPaint(), s)
    await client.send('Input.insertText', {text:'仮名'})
    s = await assertSteadyPaint(1)
    assert.equal(s.value, '> 引用仮名')
    assert.deepEqual(s.underlined, [], 'underline gone after commit')

    // --- Enter during composition must not send; after commit it sends ---
    await client.send('Input.imeSetComposition', {text:'です', selectionStart:2, selectionEnd:2})
    await field.evaluate(el => {
      el.dispatchEvent(new KeyboardEvent('keydown',
        {key:'Enter', bubbles:true, cancelable:true, isComposing:true, keyCode:229}))
    })
    assert.deepEqual(await page.evaluate(() => window.__sent), [], 'composing Enter must not send')
    s = await assertSteadyPaint(1)
    assert.equal(s.value, '> 引用仮名です')
    assert.deepEqual(s.underlined, ['です'])
    await client.send('Input.insertText', {text:'です'})
    const frames = await page.evaluate(() => {
      window.__recording = false
      return window.__frames
    })
    assert(frames.some(f => f.value === '> 引用かな'), 'IME frames recorded')
    for (const frame of frames) {
      assert.equal(frame.backdropVisible, true, 'backdrop visibility flickered during input')
      assert.equal(frame.textareaTransparent, true, 'textarea text alpha flickered during input')
      assert.equal(frame.backdropMatches, true, 'backdrop text lagged the textarea during input')
      assert.equal(frame.quoteBars, 1, 'quote bar vanished during input')
    }
    await field.press('Enter')
    await page.waitForFunction(() => window.__sent.length > 0)
    assert.equal(await field.inputValue(), '')
    const sent = await page.evaluate(() => window.__sent)
    const route = routes[mode]
    assert.equal(sent.length, 1, 'settled Enter sends once')
    assert.deepEqual(sent[0].slice(0, route.length + 1), [...route, '> 引用仮名です'])

    // A conversion within a line can have its own internal caret.
    await field.fill('> 前後')
    await field.evaluate(el => el.setSelectionRange(3, 3))
    await client.send('Input.imeSetComposition', {text:'かな', selectionStart:1, selectionEnd:1})
    s = await assertSteadyPaint(1)
    assert.equal(s.value, '> 前かな後')
    assert.deepEqual(s.underlined, ['かな'])
    await client.send('Input.insertText', {text:'仮名'})
    s = await assertSteadyPaint(1)
    assert.equal(s.value, '> 前仮名後')
    assert.deepEqual(s.underlined, [])

    // --- newline inside a quote: Shift+Enter adds a plain line (Orca agrees) ---
    await field.fill('> 一行目')
    await page.keyboard.down('Shift')
    await field.press('Enter')
    await page.keyboard.up('Shift')
    assert.equal((await assertSteadyPaint(1)).value, '> 一行目\n')
    await field.pressSequentially('二行目')
    s = await assertSteadyPaint(1)
    assert.equal(s.value, '> 一行目\n二行目')

    await field.press('Enter')
    await page.waitForFunction(() => window.__sent.length >= 2)
    const both = await page.evaluate(() => window.__sent)
    assert.equal(both.length, 2)
    assert.deepEqual(both[1].slice(0, route.length + 1), [...route, '> 一行目\n二行目'])
    assert.equal(await field.inputValue(), '')

    // --- quote removal: deleting > drops the quote painting ---
    await field.fill('> 残す行')
    await field.press('Home')
    await field.press('Delete')
    s = await assertSteadyPaint(0)
    assert.equal(s.value, ' 残す行')

    // --- standard Emacs chords stay native (never intercepted) ---
    await field.evaluate(el => {
      for (const key of 'abdefhknoptvy') {
        if (!el.dispatchEvent(new KeyboardEvent('keydown',
          {key, ctrlKey:true, bubbles:true, cancelable:true}))) {
          throw Error('Emacs editing key intercepted: ' + key)
        }
      }
    })
    assert.equal(await field.inputValue(), ' 残す行')

    // Exercise Chromium's native editing commands as mapped on macOS.
    await field.evaluate(el => el.setSelectionRange(4, 4))
    for (const [key, command, caret] of [['b','moveBackward',3], ['a','moveToBeginningOfLine',0],
      ['f','moveForward',1], ['e','moveToEndOfLine',4]]) {
      await client.send('Input.dispatchKeyEvent', {type:'rawKeyDown', modifiers:2, key, commands:[command]})
      await client.send('Input.dispatchKeyEvent', {type:'keyUp', modifiers:2, key})
      assert.equal(await field.evaluate(el => el.selectionStart), caret, command)
    }
    assert.equal(await field.inputValue(), ' 残す行')
    assert.deepEqual(await page.evaluate(() => window.__sent), both)
    await client.detach()
    assert.deepEqual(errors, [])
    console.log('quote-blink-screen OK', mode, frames.length, 'frames')
  } finally {
    await page.close()
  }
}

async function run() {
  const browser = await launch()
  try {
    for (const mode of Object.keys(routes)) await check(browser, mode)
  } finally {
    await browser.close()
  }
}
run().catch(error => { console.error(error); process.exitCode = 1 })
