// #148 send-lineage QA fixture for the dedicated headless runner
// (workspace_headless_run `init`). One synthetic bot whose worker
// wk1 failed task F1 and later completed task L1 for the SAME item
// with no retryOf stamp (the pre-#148 record shape): the dock must
// read L1 as F1's successor through the item ledger, so only wk2's
// unrelated failure F2 counts. No real account, settings or network.
;(function () {
  const now = new Date().toISOString()
  const at = (min) => new Date(Date.now() - min * 60000).toISOString()
  const bot = {id:'test',name:'Studio',folder:'Studio',agent:'codex',account:'demo',
    loginStatus:{loggedIn:true},paused:false,firstRun:false,createdAt:at(120),
    workers:[],tools:[],disabledSkills:[],skillProjects:[],notifications:{},permissionMode:'ask'}
  const base = {botId:bot.id,botName:bot.name,workerName:'default',projectName:'Sample',
    projectPath:'/demo',agent:'codex',account:'demo',placement:'current',chat:{kind:'home'},origin:'bot'}
  const f1 = {...base,id:'F1',workerId:'wk1',task:'報告書の下書きを作る',
    createdAt:at(30),finishedAt:at(25),status:'failed',errorMessage:'App is quitting.'}
  const l1 = {...base,id:'L1',workerId:'wk1',task:'報告書の下書きを仕上げる',
    createdAt:at(20),finishedAt:at(15),status:'done',result:'下書き完成'}
  const f2 = {...base,id:'F2',workerId:'wk2',task:'翻訳の確認をする',
    createdAt:at(10),finishedAt:at(5),status:'failed',errorMessage:'Network error.'}
  const wk1 = {...l1,id:'wk1',lastTask:l1,updatedAt:at(15),status:'idle',taskCount:2,oneShot:false}
  const wk2 = {...f2,id:'wk2',lastTask:f2,updatedAt:at(5),status:'closed',taskCount:1,oneShot:false,resumableTaskId:'F2'}
  // Item #1 works on the wk1 dispatches only; wk2/F2 is other work.
  const item = {uid:'item-1',number:1,ownerBotId:bot.id,ownerBotName:bot.name,assignee:null,
    title:'報告書の下書き',description:null,doneMeans:null,status:'working',madeBy:null,
    question:null,closeNote:null,wait:null,version:3,lastEventId:'e3',othersLastEventId:null,
    snoozedUntil:null,snoozed:false,stale:false,unseen:false,lastActivityAt:Date.now(),createdAt:Date.now(),closedAt:null,
    group:'working',
    links:[{kind:'dispatch',ref:'F1',state:'failed',title:'報告書の下書きを作る'},
           {kind:'dispatch',ref:'L1',state:'done',title:'報告書の下書きを仕上げる'}]}
  const history = [
    {role:'user', at:at(31), text:'報告書の下書きをお願いします。'},
    {role:'worker', dispatchId:'F1', at:at(25)},
    {role:'worker', dispatchId:'L1', at:at(15)},
    {role:'worker', dispatchId:'F2', at:at(5)},
    {role:'assistant', at:at(4), text:'下書きは完成しました。翻訳の確認は失敗したままです。'}
  ]
  const data = {listBots:[bot],listAccounts:[],listChats:[],listGroups:[],
    listDispatches:[f1,l1,f2],listWorkers:[wk1,wk2],
    getThreadHistory:[],getGroupHistory:[],getHistory:history,
    getChatAppearance:{fontFamily:null,fontSize:13,codeFontSize:12,lineHeight:1.5,width:'comfortable',contrast:100},
    listItems:{items:[item],corruptCount:0},getBotsEnabled:true,
    getPanelWidth:360,getSidebarWidth:260,getLanguage:{language:'ja',locale:'ja'},getChatPermission:'ask',
    getHostAppearance:{theme:'light',appFontFamily:'',reduceVisualEffects:true},getPermissionRules:[],
    getBotMemory:null,getMemoryUpkeep:null,getLookAround:null,getBotAvatarData:null,
    getAgentAvailability:{available:true},getOrchestrationSettings:{maxWorkerDepth:6}}
  const handlers = {}
  window.__handlers = handlers
  window.manta = new Proxy({}, { get(_,key) {
    if(key.startsWith('on')) return fn=>{ handlers[key]=fn;return ()=>delete handlers[key] }
    if(key.startsWith('send') || key === 'sendMessage') return async () => ({queued:false})
    return async()=>key in data ? data[key] : key.startsWith('list')?[]:new Promise(()=>{})
  }})
})()
