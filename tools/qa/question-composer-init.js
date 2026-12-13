// Issue #128: synthetic window.manta fixture for the dedicated
// headless runner (workspace_headless_run `init`), mirroring the
// addInitScript fixture in question-composer-screen.cjs. Injected
// before page scripts; records sends/answers locally and exposes
// __ask/__resolve/__probe helpers for evaluate steps. No real
// account, settings or network is touched.
;(function () {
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
      panel: Boolean(document.querySelector('.question-panel')),
      sent: window.__sent,
      calls: window.__questionCalls
    }
  }
  window.__markTa = () => { window.__ta = document.querySelector('.composer textarea') }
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
})()
