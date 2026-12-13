// Synthetic IPC mock for #125 headless verification (stream-pacing-screen.cjs equivalent).
// Synthetic data only: two bots, 8 history messages each. getHistory for
// 'Second' is delayed so a live burst can race the history load.
//
// Rerun (workspace_headless_run, #112/#128): `pnpm run build`, copy this
// file to out/renderer/stream-init.js, then run page
// out/renderer/index.html with init out/renderer/stream-init.js at
// 1280x800. Helpers: window.emit(event, botName), window.burst(count,
// from, botName), window.startDiag()/window.diagResult() (DOM mutation
// and last-bubble snapshot counts, composer input/composition records),
// window.pageFacts(). The 40k streaming measurement adds
// window.startLongStream({slice, every, target, chatId}) (headings/
// lists/tables, no fenced-code highlighting), window.longFacts2()
// (sent/total, per-heading occurrence, sentinel), window.latSummary()
// (input event timestamp -> rAF1/rAF2 delays with sent size,
// Event Timing inputs, longtask totals) and window.profileSummary()
// (flush commit gaps by bubble size, longtasks since stream start)
// plus window.layoutProbe() (forced-layout read cost at the
// completed bubble), window.popoverFacts() (generated CSS selector
// for the titlebar new-tab choice), and stopTurn/sendMessage/
// createChat mocks that mimic the main side of stop/resume/side-chat
// creation. It is a mock: function-level render probes
// (MarkdownMessage/groupTurnRows) and real IME composition are not
// reproduced by this init.
(function () {
  var now = new Date().toISOString()
  function mkBot(id, name) {
    return { id: id, name: name, folder: name, agent: 'codex', account: 'demo',
      loginStatus: { loggedIn: true }, paused: false, firstRun: false, createdAt: now,
      workers: [], tools: [], disabledSkills: [], skillProjects: [], notifications: {}, permissionMode: 'ask' }
  }
  var bot = mkBot('test', 'Studio')
  var bot2 = mkBot('test2', 'Second')
  var task = { id: 'task', workerId: 'one', workerName: 'default', projectName: 'Test', projectPath: '/demo',
    account: 'demo', agent: 'codex', status: 'running', task: '確認', createdAt: now }
  var handlers = {}
  var history = Array.from({ length: 8 }, function (_, i) {
    return { role: i % 2 ? 'assistant' : 'user', at: now, text: 'メッセージ ' + i + ' **内容** と `value` を確認します。\n\n次の項目に進みます。' }
  })
  var data = { listBots: [bot, bot2], listAccounts: [], listDispatches: [task], listWorkers: [
    Object.assign({}, task, { id: 'one', lastTask: task, updatedAt: now, chat: { kind: 'home' } })
  ], listItems: { items: [], corruptCount: 0 }, getBotsEnabled: true,
  getPanelWidth: 350, getSidebarWidth: 220, getLanguage: { language: 'ja', locale: 'ja' }, getChatPermission: 'ask',
  getHostAppearance: { theme: 'dark', appFontFamily: '', reduceVisualEffects: true }, getPermissionRules: [],
  getBotMemory: null, getMemoryUpkeep: null, getLookAround: null, getBotAvatarData: null,
  getAgentAvailability: { available: true }, getOrchestrationSettings: { maxWorkerDepth: 6 }, dispatchProgress: task,
  getThreadHistory: [], listChats: [], getChats: [] }
  window.manta = new Proxy({}, { get: function (_, key) {
    if (typeof key === 'string' && key.indexOf('on') === 0) return function (fn) { handlers[key] = fn; return function () { delete handlers[key] } }
    if (key === 'getHistory') return async function (botName) {
      if (botName === 'Second') await new Promise(function (r) { setTimeout(r, 2500) })
      return history
    }
    if (key === 'createChat') return async function () {
      return { chatId: 'chat-side1', chats: [{ id: 'chat-side1', title: 'サイド会話1', createdAt: now, updatedAt: now, busy: false }] }
    }
    if (key === 'stopTurn') return async function (botName) {
      window.__stopCalls = (window.__stopCalls || 0) + 1
      if (window.__long && window.__long.timer) {
        clearInterval(window.__long.timer); window.__long.timer = null
        window.__long.stopped = true; window.__long.stoppedAt = Math.round(performance.now())
      }
      window.emit({ type: 'exit' }, botName)
      return undefined
    }
    if (key === 'sendMessage') return async function (botName, text) {
      window.emit({ type: 'user_message', text: text }, botName)
      var reply = '再開後の回答です。これは停止後の再開を確認するための短い応答です。'
      var i = 0
      var iv = setInterval(function () {
        var part = reply.slice(i, i + 6); i += 6
        if (part) window.emit({ type: 'text', text: part }, botName)
        if (i >= reply.length) { clearInterval(iv); window.emit({ type: 'turn_end' }, botName) }
      }, 80)
      return undefined
    }
    return async function () { return key in data ? data[key] : (typeof key === 'string' && key.indexOf('list') === 0 ? [] : new Promise(function () {})) }
  } })
  window.emit = function (event, botName) {
    handlers.onSessionEvent({ botName: botName || 'Studio', event: event })
  }
  window.burst = function (count, from, botName) {
    for (var i = from; i < from + count; i++) {
      handlers.onSessionEvent({ botName: botName || 'Studio', event: { type: 'text', text: '断片' + i } })
    }
    return 'burst-done'
  }
  window.__diag = null
  window.startDiag = function () {
    var d = { t0: performance.now(), mutations: 0, records: [], inputs: [], comp: [] }
    var last = ''
    var root = document.getElementById('root') || document.body
    var obs = new MutationObserver(function (ms) {
      d.mutations += ms.length
      var all = document.querySelectorAll('.markdown')
      var txt = all.length ? all[all.length - 1].textContent : ''
      if (txt !== last) { last = txt; d.records.push({ t: Math.round(performance.now() - d.t0), len: txt.length, tail: txt.slice(-24) }) }
    })
    if (root) obs.observe(root, { subtree: true, childList: true, characterData: true })
    document.addEventListener('input', function (e) {
      var el = e.target
      d.inputs.push({ t: Math.round(performance.now() - d.t0), len: el.value ? el.value.length : -1, val: el.value || '', composing: !!e.isComposing, cls: (el.className || '').slice(0, 40) })
    }, true)
    ;['compositionstart', 'compositionupdate', 'compositionend'].forEach(function (n) {
      document.addEventListener(n, function (e) { d.comp.push({ n: n, t: Math.round(performance.now() - d.t0), data: e.data || '' }) }, true)
    })
    window.__diag = d
    window.__obs = obs
    return 'diag-started'
  }
  window.diagResult = function () {
    if (!window.__diag) return 'no-diag'
    var d = window.__diag
    var all = document.querySelectorAll('.markdown')
    return JSON.stringify({
      mutations: d.mutations, recordCount: d.records.length, records: d.records.slice(-8),
      inputs: d.inputs, comp: d.comp, markdownCount: all.length,
      lastLen: all.length ? all[all.length - 1].textContent.length : 0,
      lastTail: all.length ? all[all.length - 1].textContent.slice(-40) : ''
    })
  }
  window.__lat = { inputs: [], evts: [], longtasks: [] }
  try {
    var po = new PerformanceObserver(function (l) {
      l.getEntries().forEach(function (e) {
        if (e.target && e.target.closest && e.target.closest('.composer')) {
          window.__lat.evts.push({ name: e.name, start: Math.round(e.startTime), dur: Math.round(e.duration), proc: e.processingStart ? Math.round(e.processingStart) : null })
        }
      })
    })
    po.observe({ type: 'event', durationThreshold: 0, buffered: true })
  } catch (err) { window.__lat.evErr = String(err) }
  try {
    var lt = new PerformanceObserver(function (l) {
      l.getEntries().forEach(function (e) { window.__lat.longtasks.push({ start: Math.round(e.startTime), dur: Math.round(e.duration) }) })
    })
    lt.observe({ type: 'longtask', buffered: true })
  } catch (err) { window.__lat.ltErr = String(err) }
  document.addEventListener('input', function (e) {
    var t = e.target
    if (!t || !t.closest || !t.closest('.composer')) return
    var rec = { ts: Math.round(e.timeStamp), val: t.value, sent: window.__long ? window.__long.sent : null }
    window.__lat.inputs.push(rec)
    requestAnimationFrame(function () {
      rec.raf1 = Math.round(performance.now())
      requestAnimationFrame(function () {
        rec.raf2 = Math.round(performance.now())
        setTimeout(function () { rec.settled = Math.round(performance.now()) }, 0)
      })
    })
  }, true)
  window.latSummary = function () {
    var L = window.__lat
    var inp = L.evts.filter(function (e) { return e.name === 'input' })
    var lts = L.longtasks.map(function (e) { return e.dur })
    return JSON.stringify({
      inputs: L.inputs.map(function (r) { return [r.sent, r.raf1 ? r.raf1 - r.ts : null, r.raf2 ? r.raf2 - r.ts : null, r.settled ? r.settled - r.ts : null] }),
      eventTimingInput: inp.map(function (e) { return [e.start, e.dur, e.proc] }),
      longtaskCount: lts.length, longtaskMax: lts.length ? Math.max.apply(null, lts) : null, longtaskOver100: lts.filter(function (d) { return d > 100 }).length,
      evErr: L.evErr || null, ltErr: L.ltErr || null
    })
  }
  window.profileSummary = function () {
    var d = window.__diag
    if (!d) return 'no-diag'
    var gaps = [], lateCount = 0
    for (var i = 1; i < d.records.length; i++) {
      if (d.records[i].len >= 12000) { gaps.push([d.records[i].len, d.records[i].t - d.records[i - 1].t]); lateCount++ }
    }
    var t0 = window.__long ? window.__long.startedAt : 0
    var late = window.__lat.longtasks.filter(function (e) { return e.start >= t0 })
    var durs = late.map(function (e) { return e.dur })
    return JSON.stringify({
      records: d.records.length, mutations: d.mutations,
      lateRecords: lateCount, lateGaps: gaps,
      longLateCount: late.length, longLateMax: durs.length ? Math.max.apply(null, durs) : null,
      longLateSum: durs.reduce(function (a, b) { return a + b }, 0), longLateOver100: durs.filter(function (x) { return x > 100 }).length
    })
  }
  window.layoutProbe = function () {
    var all = Array.prototype.slice.call(document.querySelectorAll('.markdown'))
    var b = all[all.length - 1]
    if (!b) return 'no-bubble'
    var sc = b
    while (sc && !(sc.scrollHeight > sc.clientHeight + 50)) sc = sc.parentElement
    var times = []
    for (var i = 0; i < 15; i++) {
      b.style.paddingLeft = i % 2 ? '1px' : '0px'
      var t0 = performance.now()
      var h = sc ? sc.scrollHeight : -1
      times.push(Math.round((performance.now() - t0) * 10) / 10)
    }
    b.style.paddingLeft = ''
    return JSON.stringify({ times: times, nodeCount: b.querySelectorAll('*').length, found: !!sc, scCls: sc ? String(sc.className).slice(0, 60) : '', h: sc ? sc.scrollHeight : null })
  }
  window.buildLongDoc = function (target) {
    var parts = []; var i = 0
    while (parts.join('').length < target) {
      var p = '## 第' + i + '節 テーマ' + i + '\n\n'
      p += 'これは第' + i + '節の本文です。**強調' + i + '**を含み、馬が跳ねる様子や川の流れのように、通常の段落が続きます。数値' + i + 'を確認しながら、*斜体' + i + '* や `code' + i + '` も混ぜて、Markdownの解析負荷を現実的にします。'
      p += 'さらに同じ節の続きとして、検証のための文を重ねます。入力の応答性は長文配信の後半でこそ問題になるため、見出しと段落とリストを組み合わせた文書を少しずつ流します。'
      p += '\n\n- 項目' + i + '-1 の説明です\n- 項目' + i + '-2 の説明です\n- 項目' + i + '-3 の説明です\n'
      if (i % 3 === 0) {
        p += '\n| 名前 | 値 |\n| --- | --- |\n'
        for (var r = 1; r <= 6; r++) p += '| 行' + i + '-' + r + ' | 値' + i + r + ' |\n'
      }
      p += '\n'
      parts.push(p); i++
    }
    parts.push('最終マーカーXYZ123 をここに置きます。')
    return parts.join('')
  }
  window.startLongStream = function (opts) {
    opts = opts || {}
    var slice = opts.slice || 120, every = opts.every || 30, target = opts.target || 40000, bot = opts.bot || 'Studio'
    var full = window.buildLongDoc(target)
    var headings = []
    var m
    var re = /第\d+節/g
    while ((m = re.exec(full)) !== null) { if (headings.indexOf(m[0]) < 0) headings.push(m[0]) }
    var chatId = opts.chatId || null
    var emitEv = function (ev) { if (chatId) ev.chatId = chatId; window.emit(ev, bot) }
    window.__long = { full: full, idx: 0, sent: 0, done: false, startedAt: Math.round(performance.now()), endedAt: null, timer: null, bot: bot, headings: headings, stopped: false }
    emitEv({ type: 'user_message', text: '長い回答をお願いします' })
    window.__long.timer = setInterval(function () {
      var L = window.__long
      var part = L.full.slice(L.idx, L.idx + slice)
      L.idx += part.length; L.sent += part.length
      emitEv({ type: 'text', text: part })
      if (L.idx >= L.full.length) {
        clearInterval(L.timer); L.timer = null; L.done = true; L.endedAt = Math.round(performance.now())
        emitEv({ type: 'turn_end' })
      }
    }, every)
    return 'long-started len=' + full.length + ' slices=' + Math.ceil(full.length / slice) + ' sections=' + headings.length
  }
  window.longFacts2 = function () {
    var L = window.__long
    if (!L) return 'no-long'
    var all = Array.prototype.slice.call(document.querySelectorAll('.markdown'))
    var txt = all.length ? all[all.length - 1].textContent : ''
    var bad = []
    L.headings.forEach(function (h) {
      var n = h.match(/\d+/)[0]
      var full = '第' + n + '節 テーマ' + n
      var occ = txt.split(full).length - 1
      if (L.done && occ !== 1) bad.push([full, occ])
    })
    return JSON.stringify({ sent: L.sent, total: L.full.length, done: L.done, stopped: !!L.stopped, bubbleLen: txt.length, headingBadCount: bad.length, headingBadSample: bad.slice(0, 5), sentinelOcc: txt.split('最終マーカーXYZ123').length - 1, mdCount: all.length })
  }
  window.popoverFacts = function () {
    var btns = Array.prototype.slice.call(document.querySelectorAll('button')).filter(function (b) { return (b.textContent || '').indexOf('新規 Codex チャット') >= 0 })
    if (!btns.length) return 'not-found'
    var el = btns[0]
    var path = []
    var cur = el
    for (var depth = 0; depth < 8 && cur; depth++) {
      var parent = cur.parentElement
      if (!parent) break
      var sibs = Array.prototype.filter.call(parent.children, function (c) { return c.tagName === cur.tagName })
      var idx = sibs.indexOf(cur) + 1
      var cls = (cur.className && typeof cur.className === 'string') ? '.' + cur.className.trim().split(/\s+/).filter(function (c) { return c && c.indexOf('[') < 0 && c.indexOf(':') < 0 && c.indexOf('/') < 0 }).slice(0, 2).join('.') : ''
      path.unshift(cur.tagName.toLowerCase() + ':nth-of-type(' + idx + ')' + cls)
      cur = parent
    }
    return JSON.stringify({ selector: path.join(' > '), txt: (el.textContent || '').trim().slice(0, 40), disabled: el.disabled })
  }
  window.pageFacts = function () {
    var tas = Array.from(document.querySelectorAll('textarea')).map(function (t) {
      var p = t.parentElement
      var chain = []
      for (var i = 0; i < 4 && p; i++) { chain.push(p.className && typeof p.className === 'string' ? p.className.slice(0, 60) : ''); p = p.parentElement }
      return { cls: (t.className || '').slice(0, 60), chain: chain, ph: t.placeholder || '' }
    })
    var items = Array.from(document.querySelectorAll('.bot-item')).map(function (b, idx) {
      return { idx: idx, text: (b.textContent || '').slice(0, 40), parentTag: b.parentElement ? b.parentElement.tagName : '', cls: (b.className || '').slice(0, 50) }
    })
    return JSON.stringify({ markdown: document.querySelectorAll('.markdown').length, textareas: tas, botItems: items, bodyStart: document.body.innerText.slice(0, 200) })
  }
})()
