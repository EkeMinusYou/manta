// Issue #128: the Home question card must not take the composer's
// DOM node, draft, selection or focus lifecycle with it. Synthetic
// data only — the window.manta fixture records sends/answers
// locally and questions are injected through the captured
// onSessionEvent handler; no real account, network or GUI browser.
//
// Run after `pnpm run build`, on a host with the dedicated
// headless shell (tools/qa/headless-shell.cjs):
//
//   node tools/qa/question-composer-screen.cjs
//
// Proves, in the built renderer:
//  1. answer path — same textarea node + draft + selection across
//     the question, card claims focus (digit answers), Enter on the
//     inert composer sends nothing, focus+selection restored after,
//     typing continues there without sending;
//  2. cancel path — dismissing restores the same way;
//  3. no-steal — question resolved while focus sits in another
//     control leaves that focus exactly where it is;
//  4. IME — a question landing mid-composition does not inert or
//     blur the composer until the conversion settles, then the
//     card claims focus and the restore lands after the commit;
//  5. conversation switch — leaving for a side chat while a
//     question stands, then resolving it there, restores nothing
//     on return (draft preserved, focus not claimed);
//  6. held Enter in the free-text answer advances once, not per repeat;
//  7. held Enter/Space repeats on card buttons are swallowed (fresh
//     presses are not), and a Space released over another node does
//     not activate it;
//  8/9. a key held through the answer and the focus restore sends
//     nothing and inserts nothing; the next intentional press works.
const assert = require('node:assert/strict')
const { resolve } = require('node:path')
const launch = require('./headless-shell.cjs')
const root = resolve('out/renderer')

function fixture() {
  const now = new Date().toISOString()
  const bot = {id:'test',name:'Studio',folder:'Studio',agent:'codex',account:'demo',
    loginStatus:{loggedIn:true},paused:false,firstRun:false,createdAt:now,
    workers:[],tools:[],disabledSkills:[],skillProjects:[],notifications:{},permissionMode:'ask'}
  const data = {listBots:[bot],listAccounts:[],listChats:[{id:'side',title:'SideQA',createdAt:now,updatedAt:now,busy:false}],
    listGroups:[],getThreadHistory:[],getGroupHistory:[],
    getHistory:[{role:'user',at:now,text:'確認します'},{role:'assistant',at:now,text:'了解です。'}],
    listItems:{items:[],corruptCount:0},getBotsEnabled:true,
    getPanelWidth:350,getSidebarWidth:220,getLanguage:{language:'ja',locale:'ja'},getChatPermission:'ask',
    getHostAppearance:{theme:'dark',appFontFamily:'',reduceVisualEffects:true},getPermissionRules:[],
    getBotMemory:null,getMemoryUpkeep:null,getLookAround:null,getBotAvatarData:null,
    getAgentAvailability:{available:true},getOrchestrationSettings:{maxWorkerDepth:6},
  }
  const handlers = {}
  window.__sent = []
  window.__questionCalls = []
  window.__handlers = handlers
  window.manta = new Proxy({}, { get(_,key) {
    if(key.startsWith('on')) return fn=>{ handlers[key]=fn;return ()=>delete handlers[key] }
    if(key==='respondQuestion'||key==='dismissQuestion') return async (...args) => {
      window.__questionCalls.push([key,...args])
    }
    if(key.startsWith('send')) return async (...args) => {
      window.__sent.push([key,...args])
      return {queued:false}
    }
    return async()=>key in data ? data[key] : key.startsWith('list')?[]:new Promise(()=>{})
  }})
}

async function main() {
  const browser = await launch()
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
    const field = page.locator('.composer textarea').first()
    await field.waitFor()
    const client = await page.context().newCDPSession(page)

    await page.evaluate(() => {
      window.__ta = document.querySelector('.composer textarea')
      window.__probe = () => {
        const ta = document.querySelector('.composer textarea')
        const active = document.activeElement
        return {
          sameNode: ta === window.__ta,
          value: ta?.value ?? null,
          start: ta?.selectionStart ?? null,
          end: ta?.selectionEnd ?? null,
          taFocused: active === ta,
          cardFocused: Boolean(active?.classList?.contains('question-panel')),
          inert: Boolean(ta?.closest('[inert]')),
          pending: document.querySelector('.composer')?.hasAttribute('data-composer-question-pending') ?? false,
          panel: Boolean(document.querySelector('.question-panel'))
        }
      }
      window.__ask = (requestId, questions) => {
        window.__handlers.onSessionEvent({
          botName: 'Studio',
          event: { type: 'question_request', requestId, questions: questions ?? [{
            question: 'どちらですか？', header: '確認', multiSelect: false,
            options: [{label:'はい', description:'yes'}, {label:'いいえ', description:'no'}]
          }] }
        })
      }
      window.__resolve = (requestId) => {
        window.__handlers.onSessionEvent({
          botName: 'Studio',
          event: { type: 'question_resolved', requestId, outcome: 'answered' }
        })
      }
    })
    const probe = () => page.evaluate(() => window.__probe())
    const sent = () => page.evaluate(() => window.__sent)
    const selectRange = async (from, count) => {
      await page.keyboard.press('Home')
      for (let i = 0; i < from; i++) await page.keyboard.press('ArrowRight')
      await page.keyboard.down('Shift')
      for (let i = 0; i < count; i++) await page.keyboard.press('ArrowRight')
      await page.keyboard.up('Shift')
    }
    const assertNoSend = async (why) => {
      assert.deepEqual(await sent(), [], `nothing may be sent (${why})`)
    }

    // ── 1. Answer path: identity, selection, card focus, restore ──
    await field.click()
    await field.pressSequentially('下書きメモです', {delay:20})
    await selectRange(0, 3)
    let s = await probe()
    assert.deepEqual([s.start, s.end], [0, 3], 'selection before the question')
    await page.evaluate(() => window.__ask('q1'))
    await page.locator('.question-panel').waitFor()
    s = await probe()
    assert.equal(s.sameNode, true, 'textarea DOM node must survive the question')
    assert.equal(s.value, '下書きメモです', 'draft must survive the question')
    assert.deepEqual([s.start, s.end], [0, 3], 'selection range must survive the question')
    assert.equal(s.inert, true, 'composer must be inert while the question stands')
    assert.equal(s.pending, true, 'composer must carry the question-pending mark')
    assert.equal(s.cardFocused, true, 'card claims focus (key sink) when it replaces a focused draft')
    // Enter aimed at the held composer must not send the draft.
    await page.evaluate(ta => {
      ta.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter', bubbles:true, cancelable:true}))
    }, await page.evaluateHandle(() => window.__ta))
    await assertNoSend('Enter on the inert composer')
    assert.equal((await probe()).value, '下書きメモです', 'draft untouched by the guarded Enter')
    // Digit on the focused card answers (single question, last step).
    await page.keyboard.press('1')
    await page.waitForFunction(() => !document.querySelector('.question-panel'), null, {timeout:7000})
    const calls = await page.evaluate(() => window.__questionCalls)
    assert.deepEqual(calls, [['respondQuestion', 'Studio', 'q1', {'どちらですか？':'はい'}]], 'digit answer reaches the host')
    await page.waitForFunction(() => {
      const p = window.__probe()
      return p.taFocused && p.start === 0 && p.end === 3
    }, null, {timeout:7000})
    s = await probe()
    assert.equal(s.sameNode, true, 'still the same node after the answer')
    assert.equal(s.inert, false, 'composer live again after the answer')
    // Continuous input right where the selection was (replaces 0..3).
    await field.pressSequentially('X', {delay:20})
    assert.equal((await probe()).value, 'Xモです', 'typing continues at the restored selection')
    await assertNoSend('typing after the restore')

    // ── 2. Cancel path ──
    await selectRange(0, 1)
    await page.evaluate(() => window.__ask('q2'))
    await page.locator('.question-panel').waitFor()
    await page.locator('.question-panel button[aria-label="質問を閉じる"]').click()
    await page.waitForFunction(() => {
      const p = window.__probe()
      return !p.panel && p.taFocused && p.start === 0 && p.end === 1
    }, null, {timeout:7000})
    assert.equal((await page.evaluate(() => window.__questionCalls)).some(
      c => c[0] === 'dismissQuestion' && c[2] === 'q2'), true, 'cancel reaches dismissQuestion')
    assert.equal((await probe()).value, 'Xモです', 'draft intact after cancel')

    // ── 3. No-steal: resolved while focus is on another control ──
    await page.evaluate(() => window.__ask('q3'))
    await page.locator('.question-panel').waitFor()
    await page.locator('.bot-home-chip').click()
    await page.evaluate(() => { window.__activeBefore = document.activeElement })
    const movedAway = await page.evaluate(() =>
      document.activeElement !== window.__ta && document.activeElement !== document.body)
    assert.equal(movedAway, true, 'test premise: focus moved to another control')
    await page.evaluate(() => window.__resolve('q3'))
    await page.waitForFunction(() => !window.__probe().pending, null, {timeout:7000})
    const steal = await page.evaluate(() =>
      document.activeElement === window.__activeBefore)
    assert.equal(steal, true, 'resolving must not steal focus back from the other control')
    await assertNoSend('external resolve')

    // ── 4. IME: question lands mid-composition ──
    await field.click()
    await page.keyboard.press('End')
    await field.pressSequentially('か', {delay:20})
    await client.send('Input.imeSetComposition', {text:'かな', selectionStart:2, selectionEnd:2})
    await page.evaluate(() => window.__ask('q4'))
    await page.locator('.question-panel').waitFor()
    s = await probe()
    assert.equal(s.panel, true, 'card shows during the composition')
    assert.equal(s.inert, false, 'composer must not go inert mid-composition')
    assert.equal(s.taFocused, true, 'composing textarea keeps focus')
    assert.equal(s.value.endsWith('かな'), true, 'preedit text intact')
    await page.evaluate(ta => {
      ta.dispatchEvent(new KeyboardEvent('keydown',
        {key:'Enter', bubbles:true, cancelable:true, isComposing:true, keyCode:229}))
    }, await page.evaluateHandle(() => window.__ta))
    await assertNoSend('composing Enter')
    await client.send('Input.insertText', {text:'仮名'})
    await page.waitForFunction(() => {
      const p = window.__probe()
      return p.inert && p.cardFocused
    }, null, {timeout:7000})
    s = await probe()
    assert.equal(s.value.endsWith('仮名'), true, 'conversion committed into the draft')
    await page.locator('.question-panel button[aria-label="質問を閉じる"]').click()
    await page.waitForFunction(() => window.__probe().taFocused, null, {timeout:7000})
    assert.equal((await probe()).value.endsWith('仮名'), true, 'committed text survives the dismiss')
    await assertNoSend('IME flow')

    // ── 5. Conversation switch while a question stands ──
    await page.keyboard.press('Home')
    await page.keyboard.down('Shift')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.up('Shift')
    const beforeSwitch = (await probe()).value
    await page.evaluate(() => window.__ask('q5'))
    await page.locator('.question-panel').waitFor()
    await page.getByText('SideQA', {exact:true}).first().click()
    await page.waitForFunction(() => !document.querySelector('.question-panel'), null, {timeout:7000})
    await page.evaluate(() => window.__resolve('q5'))
    await page.locator('.conversation-tabs').getByText('Home Chat', {exact:true}).click()
    await page.locator('.composer textarea').first().waitFor()
    await field.waitFor()
    s = await probe()
    // The node itself is NOT asserted here: switching surfaces
    // unmounts the home branch wholesale (as Orca swaps panes), so
    // identity is only promised across the question toggle itself.
    assert.equal(s.value, beforeSwitch, 'draft preserved across the switch')
    assert.equal(s.taFocused, false, 'returning must not claim focus into the composer')

    // ── 6. Held Enter in the free-text answer must not advance twice ──
    await field.click()
    await page.keyboard.press('End')
    await page.evaluate(() => window.__ask('q6', [
      {question:'一つ目？', header:'確認', multiSelect:false, options:[{label:'はい'},{label:'いいえ'}]},
      {question:'二つ目？', header:'確認', multiSelect:false, options:[{label:'はい'},{label:'いいえ'}]}
    ]))
    await page.locator('.question-panel').waitFor()
    const other = page.locator('.question-other')
    await other.click()
    await other.fill('はい')
    await page.evaluate(() => {
      document.querySelector('.question-other').dispatchEvent(
        new KeyboardEvent('keydown', {key:'Enter', bubbles:true, cancelable:true, repeat:true}))
    })
    await page.waitForTimeout(200)
    assert.equal(await page.locator('.question-panel').getByText('一つ目？').count(), 1,
      'repeat Enter in the answer field must not advance the card')
    await page.evaluate(() => {
      document.querySelector('.question-other').dispatchEvent(
        new KeyboardEvent('keydown', {key:'Enter', bubbles:true, cancelable:true, repeat:false}))
    })
    await page.waitForFunction(() =>
      document.querySelector('.question-panel')?.textContent.includes('二つ目？'), null, {timeout:7000})
    await page.locator('.question-panel button[aria-label="質問を閉じる"]').click()
    await page.waitForFunction(() => window.__probe().taFocused, null, {timeout:7000})
    await assertNoSend('free-text repeat Enter')

    // ── 7. Held Enter/Space on card buttons: repeats swallowed, fresh acts ──
    await page.evaluate(() => window.__ask('q7'))
    await page.locator('.question-panel').waitFor()
    const buttonSwallow = await page.evaluate(() => {
      const btns = [...document.querySelectorAll('.question-panel button')]
      const confirmBtn = btns.find(b => b.textContent?.includes('スキップ'))
      const first = btns.find(b => b.classList.contains('question-option'))
      const fire = (el, type, key, repeat) => el.dispatchEvent(
        new KeyboardEvent(type, {key, bubbles:true, cancelable:true, repeat}))
      return {
        repeatEnterPrevented: fire(confirmBtn, 'keydown', 'Enter', true) === false,
        repeatSpacePrevented: fire(confirmBtn, 'keydown', ' ', true) === false,
        freshEnterNotPrevented: fire(confirmBtn, 'keydown', 'Enter', false) === true,
        // Space pressed on confirm, released over another button: swallowed.
        spaceCrossReleasePrevented: (fire(confirmBtn, 'keydown', ' ', false),
          fire(first, 'keyup', ' ', false) === false),
        panelStillHere: Boolean(document.querySelector('.question-panel'))
      }
    })
    assert.deepEqual(buttonSwallow, {
      repeatEnterPrevented: true,
      repeatSpacePrevented: true,
      freshEnterNotPrevented: true,
      spaceCrossReleasePrevented: true,
      panelStillHere: true
    }, 'held repeats on card buttons are swallowed; fresh presses are not')
    await page.locator('.question-panel button[aria-label="質問を閉じる"]').click()
    await page.waitForFunction(() => window.__probe().taFocused, null, {timeout:7000})
    await assertNoSend('button repeats')

    // ── 8. Key held through the answer + focus restore: repeats swallowed ──
    await field.click()
    await page.keyboard.press('End')
    const beforeHeld = (await probe()).value
    await page.evaluate(() => window.__ask('q8'))
    await page.locator('.question-panel').waitFor()
    await page.locator('.question-panel').getByRole('button', {name:'スキップ'}).focus()
    await page.keyboard.down('Enter')
    await page.waitForFunction(() => !window.__probe().panel, null, {timeout:7000})
    await page.waitForFunction(() => window.__probe().taFocused, null, {timeout:7000})
    await page.waitForTimeout(300)
    const swallowedEnter = await page.evaluate(() => {
      const ta = document.querySelector('.composer textarea')
      return ta.dispatchEvent(new KeyboardEvent('keydown',
        {key:'Enter', bubbles:true, cancelable:true, repeat:true})) === false
    })
    assert.equal(swallowedEnter, true, 'held Enter repeats are swallowed after the restore')
    await page.keyboard.up('Enter')
    s = await probe()
    assert.equal(s.value, beforeHeld, 'held Enter inserted/sent nothing across the boundary')
    await assertNoSend('held Enter across the answer')
    // The next intentional input works normally.
    await field.pressSequentially('!', {delay:20})
    assert.equal((await probe()).value, beforeHeld + '!', 'fresh typing after release works')

    // ── 9. Held digit answers once; its repeats insert nothing ──
    await page.keyboard.press('End')
    const beforeDigit = (await probe()).value
    await page.evaluate(() => window.__ask('q9'))
    await page.locator('.question-panel').waitFor()
    assert.equal((await probe()).cardFocused, true, 'card key sink focused for the digit')
    await page.keyboard.down('1')
    await page.waitForFunction(() => !window.__probe().panel, null, {timeout:7000})
    await page.waitForFunction(() => window.__probe().taFocused, null, {timeout:7000})
    await page.waitForTimeout(300)
    const swallowedDigit = await page.evaluate(() => {
      const ta = document.querySelector('.composer textarea')
      return ta.dispatchEvent(new KeyboardEvent('keydown',
        {key:'1', bubbles:true, cancelable:true, repeat:true})) === false
    })
    assert.equal(swallowedDigit, true, 'held digit repeats are swallowed after the restore')
    await page.keyboard.up('1')
    assert.equal((await probe()).value, beforeDigit, 'held digit inserted nothing across the boundary')
    await field.pressSequentially('2', {delay:20})
    assert.equal((await probe()).value, beforeDigit + '2', 'fresh typing after release works')
    await assertNoSend('held digit across the answer')

    assert.deepEqual(errors, [], `page errors: ${errors.join(' | ')}`)
    console.log('question-composer-screen: all stages passed')
  } finally {
    await browser.close()
  }
}

main().catch(error => {
  console.error(error)
  process.exit(1)
})
