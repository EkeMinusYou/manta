// #139 chat-layout QA fixture for the dedicated headless runner
// (workspace_headless_run `init`), mirroring the addInitScript
// fixtures in tools/qa/*-screen.cjs. Injected before page scripts;
// serves one synthetic bot whose journal carries a long Japanese
// user turn and an assistant reply exercising headings, paragraphs,
// lists, a quote, a GFM table, inline code and a fenced block —
// plus a short second turn so non-latest message actions exist.
// No real account, settings or network is touched.
;(function () {
  const now = new Date().toISOString()
  const at = (min) => new Date(Date.now() - min * 60000).toISOString()
  const longJp =
    'これは行長の確認です。日本語の長文が広い窓のなかでどのように折り返されるかを観察するための文章です。' +
    '一行が長すぎると視線の移動量が増え、行末から次の行頭へのジャンプで読み手が位置を見失いやすくなります。' +
    '逆に短すぎると改行が頻繁になり、文のつながりを追いにくくなります。ちょうどよい行長は、' +
    '一画面で一度に読める文量と、行の終わりで意味のまとまりが切れるリズムの両方に影響します。' +
    'この段落はその両方を確かめるために、あえて長めに書かれています。'
  const userLong =
    '調査結果をまとめてください。特に日本語長文の行長と会話のリズム、`src/renderer/src/styles.css` の表の見た目を確認したいです。\n' +
    '表は見出しの揃えと罫線の強さも見てください。'
  const assistantLong = [
    '## 調査のまとめ',
    '',
    longJp,
    '',
    'ポイントは三つです。',
    '',
    '- 行長は日本語で四十数文字程度に収めると、行のジャンプが楽になります。',
    '- 会話と会話の間は、段落の間隔より広く、ただし操作列の高さを含めて大きくなりすぎないようにします。',
    '- 表は見出しを見やすくし、罫線の強さを弱めて本文の邪魔をしないようにします。',
    '',
    '> 引用の例です。これは段落と区別され、本文より一段静かに読める必要があります。長く書いて折り返しも確かめます。',
    '',
    '| 項目 | 幅の目安 | 備考 |',
    '| --- | ---: | :--- |',
    '| 日本語長文 | 44em | 一行の文字数で数えます |',
    '| 会話の間隔 | 16px | 操作列は隙間に重ねます |',
    '| 表の行 | 横罫線のみ | 縦罫線は入れません |',
    '',
    'コードの例です。`npm run build` で型検査とビルドが通ることを確かめます。',
    '',
    '```ts',
    'const message = "a very long single line of code that must scroll sideways instead of widening the chat column ------------------------------"',
    'export const build = (): string => message',
    '```',
    '',
    '最後に、表の列が狭い窓でも崩れないことも確かめます。長いセルテキスト日本語の折り返しと横スクロールです。'
  ].join('\n')
  const bot = {id:'test',name:'Studio',folder:'Studio',agent:'codex',account:'demo',
    loginStatus:{loggedIn:true},paused:false,firstRun:false,createdAt:now,
    workers:[],tools:[],disabledSkills:[],skillProjects:[],notifications:{},permissionMode:'ask'}
  const history = [
    {role:'user', at:at(9), text:userLong},
    {role:'assistant', at:at(8), text:assistantLong},
    {role:'user', at:at(3), text:'ありがとうございます。では狭い窓でも確認します。'},
    {role:'assistant', at:at(2), text:'承知しました。狭い幅では表とコードが横にはみ出さず、スクロールして読める形で表示します。'}
  ]
  const data = {listBots:[bot],listAccounts:[],listChats:[],listGroups:[],
    getThreadHistory:[],getGroupHistory:[],getHistory:history,
    getChatAppearance:{fontFamily:null,fontSize:13,codeFontSize:12,lineHeight:1.5,width:'comfortable',contrast:100},
    listItems:{items:[],corruptCount:0},getBotsEnabled:true,
    getPanelWidth:350,getSidebarWidth:220,getLanguage:{language:'ja',locale:'ja'},getChatPermission:'ask',
    // Follow the runner's emulated color scheme so the same fixture
    // serves the dark and light captures.
    getHostAppearance:{theme:window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light',appFontFamily:'',reduceVisualEffects:true},getPermissionRules:[],
    getBotMemory:null,getMemoryUpkeep:null,getLookAround:null,getBotAvatarData:null,
    getAgentAvailability:{available:true},getOrchestrationSettings:{maxWorkerDepth:6}}
  const handlers = {}
  window.__handlers = handlers
  window.__copied = null
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: async (text) => { window.__copied = text } }
  })
  window.manta = new Proxy({}, { get(_,key) {
    if(key.startsWith('on')) return fn=>{ handlers[key]=fn;return ()=>delete handlers[key] }
    if(key.startsWith('send')) return async () => ({queued:false})
    return async()=>key in data ? data[key] : key.startsWith('list')?[]:new Promise(()=>{})
  }})
  // Layout probe for evaluate steps: rects/styles of the first turn.
  window.__layoutProbe = () => {
    const rect = (el) => {
      if (!el) return null
      const r = el.getBoundingClientRect()
      return {top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width), height: Math.round(r.height)}
    }
    const bubbles = [...document.querySelectorAll('.markdown')]
    const all = [...document.querySelectorAll('*')]
    const userBubble = all.find((el) => el.textContent?.includes('調査結果をまとめてください') && el.className?.includes?.('max-w-[80%]'))
    const firstP = document.querySelectorAll('.markdown p')[1] ?? document.querySelector('.markdown p')
    const table = document.querySelector('.markdown table')
    const th = table?.querySelector('th')
    const td = table?.querySelector('tbody td')
    const thStyle = th ? getComputedStyle(th) : null
    const tdStyle = td ? getComputedStyle(td) : null
    const wrap = table?.parentElement
    const code = document.querySelector('.code-block')
    const assistantRow = bubbles[1]?.closest('.group') ?? bubbles[1]
    // The second assistant row's actions: non-latest => overlay expected.
    const rows = [...document.querySelectorAll('[data-quote-source]')]
    const lastRow = rows[rows.length - 1]
    const lastActions = lastRow?.querySelector(':scope > div:last-child') ?? null
    const firstAssistantActions = rows[0]?.querySelectorAll?.(':scope > div')
    return {
      firstParagraph: rect(firstP),
      firstParagraphLineHeight: firstP ? getComputedStyle(firstP).lineHeight : null,
      userBubble: rect(userBubble),
      firstAssistantTop: rectassistantTop(),
      table: {rect: rect(table), wrapRect: rect(wrap), wrapScrollWidth: wrap?.scrollWidth ?? null, wrapClientWidth: wrap?.clientWidth ?? null,
        thAlign: thStyle?.textAlign ?? null, thBorderLeft: thStyle?.borderLeftWidth ?? null, thBorderBottom: thStyle?.borderBottomWidth ?? null, thWeight: thStyle?.fontWeight ?? null,
        tdBorderLeft: tdStyle?.borderLeftWidth ?? null, tdBorderBottom: tdStyle?.borderBottomWidth ?? null},
      codeBlock: rect(code),
      codeScrollWidth: code?.querySelector('.code-block-body')?.scrollWidth ?? code?.querySelector('pre')?.scrollWidth ?? null,
      docScrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      contentColumn: rect(document.querySelector('.markdown')?.parentElement?.parentElement),
      lastActions: lastActions ? {rect: rect(lastActions), position: getComputedStyle(lastActions).position} : null,
      firstRowActionsCount: firstAssistantActions?.length ?? null
    }
  }
  function rectassistantTop() {
    const rows = [...document.querySelectorAll('[data-quote-source]')]
    const el = rows[0]
    if (!el) return null
    const r = el.getBoundingClientRect()
    return {top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right)}
  }
})()
