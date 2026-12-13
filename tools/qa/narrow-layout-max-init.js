// #141 narrow-layout QA fixture (MAXIMUM saved widths) for the
// dedicated headless runner (workspace_headless_run `init`).
// Identical to narrow-layout-init.js except the persisted widths
// are the drag maxima (sidebar 480px, right panel 560px), so the
// sheet cap and the wide-restore are measured at the extremes:
// 480 + 560 exceeds even a 1280px window once the 360px main
// column is reserved. Serves one synthetic bot whose journal
// carries a long Japanese
// user turn, an assistant reply with headings/paragraphs/lists/a
// quote/a GFM table/inline+fenced code, one completed tool row and
// one worker dispatch, plus a short second turn. The sent-message
// log records mock IPC sends so quote/send still work in the probe.
// No real account, settings or network is touched.
;(function () {
  const now = new Date().toISOString()
  const at = (min) => new Date(Date.now() - min * 60000).toISOString()
  const jp =
    'これは行長の確認です。日本語の長文が狭い窓のなかでどのように折り返されるかを観察するための文章です。' +
    '一行が長すぎると視線の移動量が増え、行末から次の行頭へのジャンプで読み手が位置を見失いやすくなります。' +
    '逆に短すぎると改行が頻繁になり、文のつながりを追いにくくなります。ちょうどよい行長は、' +
    '一画面で一度に読める文量と、行の終わりで意味のまとまりが切れるリズムの両方に影響します。'
  const userLong =
    '調査結果をまとめてください。特に日本語長文の行長と表の見た目、`src/renderer/src/styles.css` を確認したいです。\n' +
    '狭い窓でも読める形にしてください。'
  const assistantLong = [
    '## 調査のまとめ',
    '',
    jp,
    '',
    '- 行長は日本語で四十数文字程度に収めると、行のジャンプが楽になります。',
    '- 操作列は隙間に重ね、本文の幅は確保します。',
    '',
    '> 引用の例です。これは段落と区別され、本文より一段静かに読める必要があります。',
    '',
    '| 項目 | 幅の目安 | 備考 |',
    '| --- | ---: | :--- |',
    '| 日本語長文 | 44em | 一行の文字数で数えます |',
    '| 会話の間隔 | 16px | 操作列は隙間に重ねます |',
    '| 表の行 | 横罫線のみ | 縦罫線は入れません |',
    '',
    'コードの例です。`npm run build` でビルドが通ることを確かめます。',
    '',
    '```ts',
    'const message = "a very long single line of code that must scroll sideways instead of widening the chat column ------------------------------"',
    'export const build = (): string => message',
    '```'
  ].join('\n')
  const bot = {id:'test',name:'Studio',folder:'Studio',agent:'codex',account:'demo',
    loginStatus:{loggedIn:true},paused:false,firstRun:false,createdAt:now,
    workers:[],tools:[],disabledSkills:[],skillProjects:[],notifications:{},permissionMode:'ask'}
  const history = [
    {role:'user', at:at(9), text:userLong},
    {role:'tool', toolName:'Bash', text:'npm run build && echo narrow-ok', toolOutput:'narrow-ok', at:at(8)},
    {role:'worker', dispatchId:'narrow-d1', at:at(8)},
    {role:'assistant', at:at(8), text:assistantLong},
    {role:'user', at:at(3), text:'ありがとうございます。では狭い窓でも確認します。'},
    {role:'assistant', at:at(2), text:'承知しました。狭い幅では表とコードが横にはみ出さず、スクロールして読める形で表示します。'}
  ]
  const dispatch = {id:'narrow-d1',workerId:'w1',workerName:'default',projectName:'Sample',
    projectPath:'/demo',agent:'codex',account:'demo',task:'狭幅レイアウトの確認タスク',
    placement:'current',createdAt:at(20),finishedAt:at(10),status:'done',errorMessage:'',result:'確認完了'}
  const worker = {...dispatch, id:'w1', lastTask:dispatch, updatedAt:at(10),
    chat:{kind:'home'}, status:'idle'}
  const data = {listBots:[bot],listAccounts:[],listChats:[],listGroups:[],
    listDispatches:[dispatch],listWorkers:[worker],
    getThreadHistory:[],getGroupHistory:[],getHistory:history,
    getChatAppearance:{fontFamily:null,fontSize:13,codeFontSize:12,lineHeight:1.5,width:'comfortable',contrast:100},
    listItems:{items:[],corruptCount:0},getBotsEnabled:true,
    // #137 reproduction widths.
    getPanelWidth:560,getSidebarWidth:480,getLanguage:{language:'ja',locale:'ja'},getChatPermission:'ask',
    getHostAppearance:{theme:window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light',appFontFamily:'',reduceVisualEffects:true},getPermissionRules:[],
    getBotMemory:null,getMemoryUpkeep:null,getLookAround:null,getBotAvatarData:null,
    getAgentAvailability:{available:true},getOrchestrationSettings:{maxWorkerDepth:6}}
  const handlers = {}
  window.__handlers = handlers
  window.__sent = []
  window.__layoutProbe = () => {
    const rect = (el) => {
      if (!el) return null
      const r = el.getBoundingClientRect()
      return {top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width), height: Math.round(r.height)}
    }
    const byLabel = (label) => document.querySelector(`[aria-label="${label}"]`)
    const sidebar = document.querySelector('aside.sidebar')
    const settingsSidebar = document.querySelector('.settings-view-shell aside')
    const panel = document.querySelector('.bot-panel')
    const main = document.querySelector('main')
    const firstP = document.querySelectorAll('.markdown p')[1] ?? document.querySelector('.markdown p')
    const table = document.querySelector('.markdown table')
    const composer = document.querySelector('textarea')
    const sendBtn = [...document.querySelectorAll('button')].find((b) => /送信|send/i.test(b.getAttribute('aria-label') || '') || /送信|send/i.test(b.title || ''))
    return {
      innerWidth: window.innerWidth,
      docScrollWidth: document.documentElement.scrollWidth,
      bodyScrollWidth: document.body.scrollWidth,
      sidebar: rect(sidebar),
      sidebarPosition: sidebar ? getComputedStyle(sidebar).position : null,
      sidebarOverlay: sidebar?.getAttribute('data-narrow-overlay') ?? null,
      settingsSidebar: rect(settingsSidebar),
      panel: rect(panel),
      panelPosition: panel ? getComputedStyle(panel).position : null,
      panelOverlay: panel?.getAttribute('data-narrow-overlay') ?? null,
      main: rect(main),
      firstParagraph: rect(firstP),
      table: rect(table),
      tableWrapScrollWidth: table?.parentElement?.scrollWidth ?? null,
      composer: rect(composer),
      composerValue: composer ? composer.value : null,
      activeTag: document.activeElement?.tagName ?? null,
      activeAria: document.activeElement?.getAttribute('aria-label') ?? null,
      sidebarToggle: rect(byLabel('サイドバーを切り替え')),
      panelToggle: rect(byLabel('ボットパネル')),
      panelClose: rect(byLabel('パネルを閉じる')),
      sendButton: rect(sendBtn),
      sent: window.__sent.slice()
    }
  }
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: async (text) => { window.__copied = text } }
  })
  window.manta = new Proxy({}, { get(_,key) {
    if(key.startsWith('on')) return fn=>{ handlers[key]=fn;return ()=>delete handlers[key] }
    if(key.startsWith('send') || key === 'sendMessage') return async (...args) => { window.__sent.push([key, ...args]); return {queued:false} }
    return async(...args)=>key in data ? data[key] : key.startsWith('list')?[]:new Promise(()=>{})
  }})
})()
