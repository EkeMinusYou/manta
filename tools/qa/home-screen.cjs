const fs = require('node:fs')
const { join, resolve } = require('node:path')
const { tmpdir } = require('node:os')
const assert = require('node:assert/strict')
const launchHeadlessShell = require('./headless-shell.cjs')
const out = resolve(process.argv[2] || 'out/screen-check')
fs.mkdirSync(out, {recursive:true})
const fake = fs.mkdtempSync(join(tmpdir(),'manta-screens-'))
process.env.GIT_CEILING_DIRECTORIES = fs.realpathSync(fake)
process.env.MANTA_HOME = process.env.HOME = fake
const load = require('jiti').createJiti(__filename, {fsCache:false})
const {SessionManager} = load('../../src/main/sessions.ts')
const {loadHomeHistory, appendJournal} = load('../../src/main/journal.ts')
const projects=load('../../src/main/projects.ts')
// Preload the per-row setup modules once, before the browser starts:
// the backend handlers below used to jiti-load them on each call, so
// the first candidate/trust lookups paid the transpile cost inside
// the page's timed waits (the alpha candidate wait timed out at 6s
// once the trust surface added its own lookup next to the candidate).
const {suggestProjectSetup}=load('../../src/main/setup-suggestion.ts')
const repoSetupHost=load('../../src/main/repo-setup.ts')
const {updateBotBoundProject}=load('../../src/main/bots.ts')
const name = 'Studio'
const bot = {id:'b1',name,folder:name,agent:'codex',account:'demo',loginStatus:{loggedIn:true},identity:null,
  avatar:null, purpose:'検証用の会話', latestLine:null, paused:false, firstRun:false, createdAt:new Date().toISOString(),
  workers:[],tools:[],boundProject:null,disabledSkills:[],skillProjects:[],notifications:{},permissionMode:'ask',model:null,effort:null}
fs.mkdirSync(join(fake,'bots',name),{recursive:true})
const {getBotById,updateBotWorkerLimit}=load('../../src/main/bots.ts')
fs.writeFileSync(join(fake,'bots',name,'bot.json'), JSON.stringify(bot))
const title='配色の確認'
const items = [title,'操作の確認','最終レビュー'].map((label,i)=>({
  uid:'item-'+i,number:i+1,title:label,version:1,group:'working',status:'working',description:'見出しと本文のコントラストを確認してください。\n\n変更点はコメントで共有します。',
  links:[],createdAt:Date.now(),lastActivityAt:Date.now(),snoozedUntil:null,assignee:{kind:'owner'}
}))
const stamp = n => new Date(Date.now()-600000+n*30000).toISOString()
const tasks = ['一覧の表示を点検','一覧の表示を点検','別件の検証','画面の調整'].map((task,i)=>({
  id:'d'+i,workerId:i<2?'first':'w'+i,workerName:'default',projectName:'Sample',projectPath:'/demo',agent:'codex',
  account:'demo',task,placement:'current',createdAt:stamp(2*i),finishedAt:i<3?stamp(2*i+1):null,
  status:['failed','done','failed','running'][i],errorMessage:'検証用エラー '+i,result:i===1?'再検証完了':null
}))
for(const task of tasks.slice(0,3))appendJournal(name,{role:'worker',dispatchId:task.id,text:task.task,at:task.createdAt})
appendJournal(name,{role:'assistant',text:'表示を確認します。',at:stamp(7)})
const {stageAttachmentData}=load('../../src/main/attachments.ts')
const photo=stageAttachmentData(name,'デザイン案.png',Buffer.from('image'))
const events=[],sent=[],calls=[],inputs=[]
const manager=new SessionManager((_,e)=>events.push(e))
const state=manager.stateFor(bot)
const session=manager.createSession(bot,event=>events.push(event))
manager.sessions.set(name,session)
Object.assign(session,{turnActive:true,turnSettled:false,turnId:'active',threadId:'thread',
  peer:{call:async(method,params)=>{assert.equal(method,'turn/steer');inputs.push(params.input);sent.push(params.input[0].text);await new Promise(r=>setTimeout(r,170))}},
  send:text=>sent.push(text),stop:()=>assert.fail('unexpected stop'),interruptTurn:()=>assert.fail('unexpected interrupt')})
const report='[Manta: worker "default" done] Read: manta orchestration worker-read --worker w1 --task t1'
function mocks({bot,tasks,items,width,photo,accounts,itemScenario}){
  const handlers={}
  window.changeLocale = locale => handlers.onLocaleChanged(locale)
  window.emit = event=>handlers.onSessionEvent({botName:bot.name,event})
  window.gateEvent=gate=>handlers.onGateEvent({botName:bot.name,gate})
  window.workerPrompt=prompt=>handlers.onWorkerPrompt({prompt:{...prompt,botName:bot.name}})
  const surface={items,corruptCount:0}
  window.calls=[]
  const data={listBots:[bot],listAccounts:accounts,listDispatches:tasks,
    listWorkers:tasks.slice(1).map(lastTask=>({...lastTask,id:lastTask.workerId,lastTask,
      updatedAt:lastTask.createdAt,chat:{kind:'home'},status:lastTask.status==='running'?'running':'idle'})),listItems:surface,getBotsEnabled:true,
    getPanelWidth:width,getSidebarWidth:220,getLanguage:{language:'ja',locale:'ja'},getChatPermission:'ask',
    getHostAppearance:{theme:'dark',appFontFamily:'',reduceVisualEffects:true},getPermissionRules:[],getBotMemory:null,getMemoryUpkeep:null,getLookAround:null,
    getAgentAvailability:{available:true},getBotAvatarData:null,
    pickAttachments:[photo]}
  const running=tasks.at(-1)
  let active='ask', next='ask'
  window.startNext=()=>{active=next;handlers.onWorkerEvent({botName:bot.name,dispatch:running})}
  const api={
    pickFolder:async()=>window.folderChoice??null,
    suggestProjectSetup:ref=>window.backend('suggest',[ref]),
    repoSetup:ref=>window.backend('repoSetup',[ref]),
    approveRepoSetup:(ref,hash)=>window.backend('approveRepoSetup',[ref,hash]),
    revokeRepoSetup:ref=>window.backend('revokeRepoSetup',[ref]),
    createProject:input=>window.backend('create',[input]),
    deleteProject:ref=>window.backend('delete',[ref]),
    listProjects:()=>window.backend('projects',[]),
    importProjects:paths=>window.backend('import',paths),
    async setBotBoundProject(target,ref){
      const updated=await window.backend('bind',[target,ref])
      Object.assign(bot,updated)
      return bot
    },
    async updateProject(ref,patch){
      const updated=await window.backend('update',[ref,patch])
      if(bot.boundProjectRef===ref)bot.boundProject=updated
      return updated
    },
    getOrchestrationSettings:async()=>({maxWorkerDepth:6}),
    listBots:async()=>[{...bot,...await window.backend('limits',[])}],
    getModelCatalog:async(agent,account)=>{
      if(account==='offline')throw Error('offline')
      if(account==='fallback')return {source:'catalog',models:[{id:'static',label:'Static Model'}],efforts:[]}
      const models=agent==='codex' && account==='demo'
        ? [{id:'test-model',label:'Test Model 1'}]
        : agent==='opencode-go' ? [{id:'opencode-go/test',label:'Go Demo'}] : []
      return {models,source:'live',efforts:[]}
    },
    setBotWorkers:async(_,workers)=>{
      if(window.failSetBotWorkers)throw new Error('保存に失敗しました（検証用）')
      bot.workers=workers
      if(!workers.some(w=>w.name===bot.defaultWorker))bot.defaultWorker=null
    },
    dispatchWorker:async()=>{},
    setBotDefaultWorker:async(_,name)=>{bot.defaultWorker=name},
    setBotWorkerLimit:(...args)=>window.backend('limit',args),
    listWorkers:async()=>data.listWorkers.map(w=>w.id===running?.workerId?{...w,approvalMode:{active,next}}:w),
    readWorker:async(_,id)=>({worker:(await api.listWorkers()).find(w=>w.id===id),tasks:tasks.filter(t=>t.workerId===id)}),
    setSessionPermissionMode:async(_,choice)=>{next=choice;return active},
    clearSessionPermissionMode:async()=>{next='ask';return active},
    dispatchProgress:async(_,id)=>tasks.find(t=>t.id===id),
    showItem:async(_,id)=>({item:items.find(i=>i.uid===id),events:[]}),
    getHistory:()=>window.backend('history',[]),
    sendMessage:(_,text,atts,queue)=>window.backend('send',[text,queue,atts]),
    steerQueued:(_,id)=>window.backend('now',[id]),
    sendAllQueued:(_,ids)=>window.backend('all',ids),
    editQueued:(_,id,text)=>window.backend('edit',[id,text])
  }
  if(itemScenario){
    const row=items[0]
    const actor={kind:'bot',botId:bot.id}
    const images=['red','blue','green'].map(name=>({name:name+'.png',path:'/mock/'+name,bytes:1}))
    const at=Date.parse(tasks[1].createdAt)
    row.createdAt=at-1000
    row.links=[{kind:'dispatch',ref:tasks[1].id,title:'関連タスク',state:'completed'}]
    const events=[
      {id:'e1',kind:'commented',actor,at:at-500,data:{text:'画像の確認です。'.repeat(180),images}},
      {id:'e2',kind:'status',actor,at:at+60000,data:{to:'done'}}
    ]
    Object.assign(api,{
      getHistory:async()=>[{role:'user',at:new Date(at+1000).toISOString(),text:'#1 追加の確認'}],
      showItem:async(_,uid)=>({item:items.find(i=>i.uid===uid),events:row.uid===uid?events:[]}),
      itemAttachmentDataUrl:async(_,uid,path)=>{
        if(uid!==row.uid||!images.some(i=>i.path===path))return null
        const canvas=document.createElement('canvas')
        const c=canvas.getContext('2d')
        c.fillStyle=path.split('/').at(-1)
        c.fillRect(0,0,300,150)
        return canvas.toDataURL()
      },
      getPathForFile:()=>'',
      stageAttachmentData:async(_,name)=>({...photo,name,path:'/mock/paste.png'}),
      dictateItemComment:async()=>document.activeElement?.getAttribute('aria-label')==='コメント',
      doneItem:async()=>{
        Object.assign(row,{status:'done',group:'closed',version:row.version+1})
        return structuredClone(surface)
      },
      commentItem:async(_,uid,text)=>{
        if(window.failComment)throw new Error('投稿失敗')
        await new Promise(done=>setTimeout(done,100))
        events.push({id:'e3',kind:'commented',actor:{kind:'owner'},at:Date.now(),data:{text}})
        row.version++
        return structuredClone(surface)
      }
    })
  }
  window.manta=new Proxy({}, {get(_,key){
    if(key.startsWith('on'))return fn=>{handlers[key]=fn;return()=>delete handlers[key]}
    return (...args)=>{
      window.calls.push([key,...args])
      if(key in api)return api[key](...args)
      if(key in data)return Promise.resolve(data[key])
      if(key.startsWith('list'))return Promise.resolve([])
      if(['linkItem','commentItem','setItem','markItemSeen','snoozeItem','reassignItem'].includes(key)){
        if(key==='linkItem')items.find(i=>i.uid===args[1]).links.push({kind:'url',ref:args[2]})
        return Promise.resolve(structuredClone(surface))
      }
      return new Promise(()=>{})
    }
  }})
}
async function run(){
 const browser=await launchHeadlessShell()
 const errors=[]
 let page
 const check=async(label,fn)=>{
   try {await fn(); console.log('PASS',label)}catch(e){
     console.error('FAIL',label,e.stack?.slice(0,1000))
     errors.push(label)
     await shot('failed-'+label)
     console.log((await page.locator('body').innerText()).slice(-450))
   }
 }
 const shot=async label=>{
   await page.mouse.move(1,1)
   await page.waitForTimeout(180)
   await page.screenshot({path:join(out,label+'.png'),animations:'disabled'})
 }
 const flush=async()=>{for(const e of events.splice(0)) await page.evaluate(event=>window.emit(event),e)}
 async function open(width,height,dispatches=tasks,accounts=[],itemScenario=false){
   if(page)await page.close()
   page=await browser.newPage({viewport:{width:1280,height},colorScheme:'dark',locale:'ja-JP'})
   page.setDefaultTimeout(2800)
   page.on('pageerror',e=>{errors.push(e.message);console.log(e.stack?.slice(0,600))})
   await page.route('**/*',route=>{
     const u=new URL(route.request().url())
     const file=resolve('out/renderer', '.'+u.pathname)
     if(u.host!=='manta.invalid'||!file.startsWith(resolve('out/renderer')+'/'))return route.abort()
     return route.fulfill({path:file})
   })
   await page.exposeFunction('backend',async(action,args)=>{
     if(action==='limit'){updateBotWorkerLimit(...args);return}
     if(action==='limits'){
       const {maxConcurrentWorkers,maxWorkerDepth}=getBotById(bot.id)
       return {maxConcurrentWorkers,maxWorkerDepth}
     }
     if(action==='create'){
       assert.ok(args[0].path.startsWith(fake+'/'))
       return projects.createProject(args[0])
     }
     if(action==='delete'){
       assert.ok(projects.isValidProjectName(args[0]))
       return projects.deleteProject(args[0])
     }
     if(action==='suggest')return suggestProjectSetup(args[0])
     if(action==='repoSetup')return repoSetupHost.repoSetupForProject(args[0])
     if(action==='approveRepoSetup')return repoSetupHost.approveProjectRepoSetup(args[0],args[1])
     if(action==='revokeRepoSetup')return repoSetupHost.revokeProjectRepoSetup(args[0])
     if(action==='projects')return projects.listProjects().map(project=>({
       ...project,referencingBots:projects.referencingBots(project.name)
     }))
     if(action==='import'){
       assert.equal(args.length,1)
       assert.ok(args[0].startsWith(fake+'/'))
       return projects.importProjects(args)
     }
     if(action==='bind'){
       assert.equal(args[0],name)
       const updated=updateBotBoundProject(...args)
       return {boundProjectRef:updated.boundProject,boundProject:projects.resolveBoundProject(updated),
         boundProjectSecretGrants:updated.boundProjectSecretGrants}
     }
     if(action==='update')return projects.projectRefOf(projects.updateProject(...args))
     if(action==='history')return loadHomeHistory(name)
     calls.push([action,args])
     if(action==='send'){
       if(args[1]){
         manager.send(bot,args[0],{attachments:args[2]})
         // Native delivery of a wake follow-up settles asynchronously.
         if(state.pendingBatch){
           await flush()
           await state.pendingBatch?.promise
         }
       }
       else await manager.sendOwnerMessage(bot,args[0],args[2])
     }
     if(action==='now')await manager.steerQueued(bot,args[0])
     if(action==='edit')manager.editQueued(bot,...args)
     if(action==='all'){
       const result=manager.sendAllQueued(bot,args)
       await flush()
       await result
     }
     await flush()
   })
   await page.addInitScript(mocks,{bot,tasks:dispatches,items,width,photo,accounts,itemScenario})
   await page.goto('https://manta.invalid/index.html')
   await page.locator('.composer textarea').first().waitFor()
   await page.waitForTimeout(320)
 }
 try{
   if(process.argv.includes('--setup-only')){
     const refs=['alpha','beta','conflict','empty','reposetup',...Array.from({length:100},(_,i)=>'sample-'+i)]
     for(const ref of refs){
       const path=join(fake,ref==='alpha'?'Custom-Workspace':ref)
       const displayName=ref==='alpha'?'Orchid Studio':ref==='beta'?'Beta '+'long project '.repeat(8):ref
       fs.mkdirSync(path)
       fs.mkdirSync(projects.projectDir(ref),{recursive:true})
       fs.writeFileSync(join(projects.projectDir(ref),'project.json'),JSON.stringify({name:ref,displayName,path,kind:'git'}))
       if(ref!=='empty')fs.writeFileSync(join(path,'package.json'),'{}')
       if(ref!=='empty')fs.writeFileSync(join(path,ref==='alpha'?'yarn.lock':'pnpm-lock.yaml'),'')
       if(ref==='conflict')fs.writeFileSync(join(path,'bun.lock'),'')
       if(ref==='reposetup')fs.writeFileSync(join(path,'orca.yaml'),'scripts:\n  setup: |\n    npm ci\n    echo repo-setup-ok\n')
     }
     await open(1100,800)
     const button=(root,name)=>root.getByRole('button',{name,exact:true})
     await button(page,'設定').first().click()
     await button(page.locator('.settings-view-shell aside'),'プロジェクト').click()
     const row=ref=>page.locator('[data-project-access="'+ref+'"]')
     const draft=ref=>row(ref).getByLabel('ワークツリーのセットアップ')
     page.setDefaultTimeout(6000)
     const toggle=ref=>page.locator('[data-project-row="'+ref+'"] summary')
     const visible=page.locator('[data-project-row]:visible')
     const search=page.getByLabel('プロジェクトを検索',{exact:true})
     await search.waitFor()
     assert.equal(await visible.count(),refs.length)
     assert.equal(await page.locator('[data-project-row][open]').count(),0)
     assert.equal(await page.evaluate(()=>window.calls.filter(c=>c[0]==='suggestProjectSetup').length),0)
     await shot('projects-collapsed')
     await search.fill('  CHiD stU  ')
     assert.equal(await visible.count(),1)
     await toggle('alpha').press('Enter')
     await row('alpha').getByText('yarn install',{exact:true}).waitFor()
     assert.deepEqual(await page.evaluate(()=>[...new Set(window.calls.filter(c=>c[0]==='suggestProjectSetup').map(c=>c[1]))]),['alpha'])
     const alpha=page.locator('[data-project-row="alpha"]')
     await alpha.getByLabel('プロジェクトの表示名').fill('Draft display')
     await button(alpha,'編集').click()
     await button(alpha,'環境変数を追加').click()
     await alpha.getByPlaceholder('NAME',{exact:true}).fill('DRAFT_KEY')
     await draft('alpha').fill('manual')
     await row('alpha').getByLabel('外部読取専用ディレクトリ').fill('draft-path')
     await toggle('alpha').press('Space')
     assert.equal(await alpha.evaluate(el=>el.open),false)
     await search.fill('STOM-workS')
     assert.equal(await visible.count(),1)
     await toggle('alpha').press('Space')
     await search.fill('sample-99')
     assert.equal(await visible.count(),1)
     await search.fill('not-present')
     await page.getByText('検索に一致するプロジェクトがありません。').waitFor()
     await page.evaluate(()=>window.changeLocale('en'))
     await page.getByText('No projects match your search.').waitFor()
     await page.setViewportSize({width:560,height:750})
     await button(page,'Clear search').click()
     const english=page.getByLabel('Search projects',{exact:true})
     assert.ok(await english.evaluate(el=>el===document.activeElement))
     assert.equal(await visible.count(),refs.length)
     await english.fill('BeTA')
     await shot('projects-narrow-en')
     assert.equal(await visible.count(),1)
     assert.ok(await visible.evaluate(el=>el.scrollWidth<=el.clientWidth))
     await toggle('beta').press('Enter')
     await button(row('beta'),'Use suggestion').waitFor()
     await row('beta').scrollIntoViewIfNeeded()
     await shot('projects-expanded-en')
     assert.ok(await visible.evaluate(el=>el.scrollWidth<=el.clientWidth))
     await page.evaluate(()=>window.changeLocale('ja'))
     await button(page,'検索をクリア').click()
     await page.setViewportSize({width:1100,height:800})
     assert.equal(await alpha.evaluate(el=>el.open),true)
     assert.equal(await draft('alpha').inputValue(),'manual')
     assert.equal(await alpha.getByLabel('プロジェクトの表示名').inputValue(),'Draft display')
     assert.equal(await alpha.getByPlaceholder('NAME',{exact:true}).inputValue(),'DRAFT_KEY')
     assert.equal(await row('alpha').getByLabel('外部読取専用ディレクトリ').inputValue(),'draft-path')
     assert.equal(await draft('beta').inputValue(),'')
     await draft('alpha').fill('')
     for(const ref of ['empty','conflict'])await toggle(ref).click()
     await row('empty').getByText('セットアップ候補は見つかりませんでした。').waitFor()
     await row('conflict').getByText(/複数のパッケージ管理ツール/).waitFor()
     await row('alpha').getByText('yarn install',{exact:true}).waitFor()
     await row('beta').getByText('pnpm install',{exact:true}).waitFor()
     await row('alpha').scrollIntoViewIfNeeded()
     await shot('setup-candidates')
     await draft('alpha').fill('manual')
     await button(row('beta'),'候補を入力').click()
     assert.equal(await draft('alpha').inputValue(),'manual')
     assert.equal(await draft('beta').inputValue(),'pnpm install')
     assert.equal(await button(row('alpha'),'候補を入力').count(),0)
     assert.equal(projects.getProject('beta').setupCommand,undefined)
     await draft('beta').fill('pnpm install --offline')
     await button(row('beta'),'セットアップを保存').click()
     await page.waitForFunction(()=>window.calls.some(c=>c[0]==='updateProject'))
     await page.waitForSelector('[data-project-access="beta"] textarea:enabled')
     assert.equal(projects.getProject('beta').setupCommand,'pnpm install --offline')
     assert.equal(await draft('alpha').inputValue(),'manual')
     assert.deepEqual(errors,[])
     // #97: the repository script shows its exact content and approval
     // state; approving stores the host-computed hash, and a changed
     // script reads as changed until it is approved again.
     const repoSha=text=>require('node:crypto').createHash('sha256').update(text).digest('hex')
     await search.fill('reposetup')
     await toggle('reposetup').press('Enter')
     await row('reposetup').getByText(/echo repo-setup-ok/).waitFor()
     await row('reposetup').getByText('承認されていません。実行されません。内容を確認して承認してください。').waitFor()
     await button(row('reposetup'),'この内容で承認').click()
     await row('reposetup').getByText('承認済みです。内容が変わった場合は実行されず、再確認が必要になります。').waitFor()
     assert.equal(projects.getProject('reposetup').repoSetupTrust.contentHash,repoSha('npm ci\necho repo-setup-ok'))
     await shot('repo-setup-trust')
     fs.writeFileSync(join(fake,'reposetup','orca.yaml'),'scripts:\n  setup: pnpm install\n')
     await toggle('reposetup').click()
     await toggle('reposetup').click()
     await row('reposetup').getByText('前回承認した内容から変更されています。実行されません。新しい内容を確認して承認し直してください。').waitFor()
     await button(row('reposetup'),'この内容で承認').click()
     await row('reposetup').getByText('承認済みです。内容が変わった場合は実行されず、再確認が必要になります。').waitFor()
     assert.equal(projects.getProject('reposetup').repoSetupTrust.contentHash,repoSha('pnpm install'))
     await button(row('reposetup'),'承認を取り消す').click()
     await row('reposetup').getByText('承認されていません。実行されません。内容を確認して承認してください。').waitFor()
     assert.equal(projects.getProject('reposetup').repoSetupTrust,undefined)
     await button(row('reposetup'),'この内容で承認').click()
     await row('reposetup').getByText('承認済みです。内容が変わった場合は実行されず、再確認が必要になります。').waitFor()
     assert.equal(projects.getProject('reposetup').repoSetupTrust.contentHash,repoSha('pnpm install'))
     await search.fill('')
     assert.equal(await visible.count(),refs.length)
     assert.deepEqual(errors,[])
     const added=join(fake,'addition')
     fs.mkdirSync(added)
     await page.getByPlaceholder('/Users/you/src/project',{exact:true}).fill(added)
     await button(page,'プロジェクトを追加').click()
     await toggle('addition').click()
     await button(page.locator('[data-project-row="addition"]'),'削除').click()
     await toggle('addition').waitFor({state:'detached'})
     assert.equal(await draft('alpha').inputValue(),'manual')
     assert.deepEqual(errors,[])
     console.log('PASS setup-only')
     return
   }
   await open(350,800)
   await shot('01-home')
   await check('home-local-main',async()=>{
     // #85: integration has no dedicated button or dialog; it is an
     // ordinary request to the bot (or a direct worker message), and
     // any confirmation rides the normal worker approval card.
     assert.equal(await page.getByRole('button',{name:'ローカル main に統合',exact:true}).count(),0)
     assert.equal(await page.getByRole('dialog').count(),0)
   })

   for(const narrow of [false,true])await check(narrow?'worker-panel':'worker-page',async()=>{
     await open(330,1024,tasks,[{
       provider:'codex',name:'demo',displayName:'Demo',loginStatus:{loggedIn:true},referencingBots:[]
     }])
     if(narrow)await page.locator('[data-bot-panel-gear]').click()
     else{
       await page.getByRole('button',{name:'設定',exact:true}).first().click()
       await page.locator('.settings-view-shell aside').getByText(name,{exact:true}).click()
     }
     await page.locator('[data-settings-page=workers]').click()
     const screen=page.locator('[data-settings-screen=workers]')
     const input=screen.getByLabel('ワーカー名')
     const model=screen.getByLabel('モデル（任意）')
     const add=screen.getByRole('button',{name:'ワーカーを追加'})
     await add.scrollIntoViewIfNeeded()
     await shot(narrow?'worker-panel-empty':'worker-page-empty')
     assert.equal(await input.evaluate(el=>getComputedStyle(el).borderLeftWidth),'1px')
     const boxes=await screen.locator('label').filter({has:page.locator('input,[role=combobox]')}).evaluateAll(
       els=>els.map(el=>el.getBoundingClientRect().left))
     assert.equal(new Set(boxes).size,narrow?1:3)
     await screen.getByRole('status').filter({hasText:'別のエージェント'}).waitFor()
     await input.fill(' reviewer ')
     assert.ok(await add.isDisabled())
     await screen.getByRole('combobox',{name:'エージェント'}).click()
     await page.getByRole('option',{name:'Codex',exact:true}).click()
     await screen.getByText('Demo',{exact:true}).waitFor()
     await model.click()
     await page.getByRole('option',{name:'Test Model 1'}).waitFor()
     await shot(narrow?'worker-panel-models':'worker-page-models')
     await page.getByRole('option',{name:'Test Model 1'}).click()
     assert.ok(await add.isEnabled())
     assert.ok(await screen.evaluate(el=>el.scrollWidth<=el.clientWidth))
     await shot(narrow?'worker-panel-ready':'worker-page-ready')
     await add.click()
     const remove=screen.getByRole('button',{name:'削除'})
     await remove.waitFor()
     assert.deepEqual(await page.evaluate(()=>window.calls.find(c=>c[0]==='setBotWorkers').slice(1)),
       [name,[{name:'reviewer',model:'test-model',agent:'codex',account:'demo',permissionMode:'ask',placement:'new-top-level'}]])
     assert.equal(await input.inputValue(),'')
     assert.match(await model.innerText(),/既定のモデル/)
     const choose=screen.getByRole('button',{name:'デフォルトに設定'})
     const reset=screen.getByRole('button',{name:'Bot 継承に戻す'})
     const badge=screen.getByText('デフォルト',{exact:true})
     await screen.getByText(/デフォルト未設定/).waitFor()
     await choose.click()
     await badge.waitFor()
     assert.deepEqual(await page.evaluate(()=>window.calls.find(c=>c[0]==='setBotDefaultWorker').slice(1)),
       [bot.id,'reviewer'])
     await reset.scrollIntoViewIfNeeded()
     await shot(narrow?'default-panel':'default-page')
     assert.ok(await screen.evaluate(el=>el.scrollWidth<=el.clientWidth))
     await reset.click()
     await badge.waitFor({state:'hidden'})
     await screen.getByText(/デフォルト未設定/).waitFor()
     await shot(narrow?'inherit-panel':'inherit-page')
     await choose.click()
     await badge.waitFor()
     await remove.click()
     await screen.getByText(/デフォルト未設定/).waitFor()
     await remove.waitFor({state:'hidden'})
   })
   await check('worker-model-switch',async()=>{
     const accounts=['demo','offline','fallback'].map(name=>({
       provider:'codex',name,displayName:name.toUpperCase(),loginStatus:{loggedIn:true},referencingBots:[]
     }))
     await open(330,960,tasks,accounts)
     const screen=page.locator('[data-settings-screen=workers]')
     const select=async(label,value)=>{
       await screen.getByRole('combobox',{name:label}).click()
       await page.getByRole('option',{name:value,exact:true}).click()
     }
     const openWorkers=async()=>{
       await page.getByRole('button',{name:'設定',exact:true}).first().click()
       await page.locator('.settings-view-shell aside').getByText(name,{exact:true}).click()
       await page.locator('[data-settings-page=workers]').click()
     }
     await openWorkers()
     const input=screen.getByLabel('ワーカー名')
     const model='モデル（任意）'
     const add=screen.getByRole('button',{name:'ワーカーを追加'})
     await input.fill('writer')
     await select('エージェント','Codex')
     await select(model,'Test Model 1')
     await select('アカウント','FALLBACK')
     await screen.getByText(/モデル一覧を取得できません/).waitFor()
     await screen.getByLabel(model).click()
     assert.equal(await page.getByRole('option',{name:'Static Model'}).count(),0)
     await page.keyboard.press('Escape')
     await select('アカウント','OFFLINE')
     await screen.getByText(/モデル一覧を取得できません/).waitFor()
     assert.match(await screen.getByLabel(model).innerText(),/既定のモデル/)
     await screen.getByLabel(model).click()
     assert.equal(await page.getByRole('option',{name:'Test Model 1'}).count(),0)
     await page.keyboard.press('Escape')
     await shot('worker-model-offline')
     await add.click()
     await screen.getByText('writer',{exact:true}).waitFor()
     await input.fill('custom')
     await select(model,'カスタム…')
     const custom=screen.getByLabel('カスタムモデル ID')
     await custom.fill('Display Name')
     assert.ok(await add.isDisabled())
     await custom.fill('vendor/custom:2')
     await add.click()
     await screen.getByText('custom',{exact:true}).waitFor()
     await input.fill('review')
     await select('アカウント','DEMO')
     await select(model,'Test Model 1')
     await select('エージェント','OpenCode Go')
     assert.match(await screen.getByLabel(model).innerText(),/既定のモデル/)
     await select(model,'Go Demo')
     await select('エージェント','Codex')
     await select(model,'Test Model 1')
     await add.click()
     await screen.getByText('review',{exact:true}).waitFor()
     const saved=await page.evaluate(()=>window.calls.filter(c=>c[0]==='setBotWorkers').at(-1)[2])
     assert.deepEqual(saved.map(w=>[w.account,w.model]),[['offline',null],['offline','vendor/custom:2'],['demo','test-model']])
     bot.workers=saved
     await open(330,960,tasks,accounts)
     await openWorkers()
     await page.locator('[data-settings-screen=workers]').getByText(/Test Model 1/).waitFor()
     await shot('worker-model-reload')
   })
   await check('dispatch-default',async()=>{
     const definition={agent:'codex',account:'demo',permissionMode:'ask',placement:'new-top-level'}
     bot.workers=['default','reviewer'].map(name=>({...definition,name}))
     bot.boundProject={name:'Sample',path:'/demo',kind:'folder'}
     for(const choice of ['reviewer',null]){
       bot.defaultWorker=choice
       await open(330,820)
       for(const explicit of [true,false]){
         await page.locator('.dispatch-toggle').click()
         const panel=page.locator('.dispatch-panel')
         const picker=panel.getByRole('combobox')
         await picker.filter({hasText:choice || 'Bot から継承'}).waitFor()
         if(explicit){
           await picker.click()
           await page.getByRole('option',{name:/^default/}).click()
         }
         await panel.locator('textarea').fill('sample')
         if(!explicit)await shot(choice?'dispatch-selected':'dispatch-inherit')
         await panel.getByRole('button',{name:'依頼する'}).click()
         await panel.waitFor({state:'hidden'})
         assert.deepEqual(await page.evaluate(()=>window.calls.filter(c=>c[0]==='dispatchWorker').at(-1).slice(1)),
           [name,explicit?'default':choice || '','sample'])
       }
     }
   })
   bot.workers=[]
   bot.defaultWorker=null
   bot.boundProject=null
   await open(350,800)
   await tests({open,shot,check,flush,getPage:()=>page})
   await check("approval-settings",()=>approvalAndSettings({open,shot,getPage:()=>page}))
 }finally{

   await browser.close()
 }
 assert.deepEqual(errors,[])
}
async function approvalAndSettings({open,shot,getPage}){
 const sharedPath=join(fake,'long-path-'.repeat(10),'existing')
 const otherPath=join(fake,'new-folder')
 fs.mkdirSync(sharedPath,{recursive:true})
 fs.mkdirSync(otherPath)
 fs.writeFileSync(join(sharedPath,'package.json'),JSON.stringify({packageManager:'pnpm@9'}))
 const project=projects.createProject({path:sharedPath,displayName:'Manta Studio'})
 const projectFile=join(projects.projectDir(project.name),'project.json')
 const shared={...project,kind:'git',icon:'star',color:'#123456',env:{LANGUAGE:'ja'},
   secrets:[{name:'DEMO',keychainService:'demo'}],worktreeBaseRef:'main'}
 // Issue #99 fixtures: one effective registration per external list
 // plus one invalid read-only entry the editor must surface (with
 // its reason) instead of silently dropping. `shared` is the RAW
 // stored record written to disk (diagnostics are computed at read
 // time, never persisted); `sharedDisplay` is the normalized shape
 // getProject returns for it. Unrelated saves must keep the raw
 // unresolved entry (asserted below), never normalize it away.
 const seedRead=fs.mkdtempSync(join(fs.realpathSync(tmpdir()),'manta-screen-seed-read-'))
 const seedWrite=fs.mkdtempSync(join(fs.realpathSync(tmpdir()),'manta-screen-seed-write-'))
 shared.externalReadDirs=['relative/path',seedRead]
 shared.externalDirs=[seedWrite]
 fs.writeFileSync(projectFile,JSON.stringify(shared))
 const sharedDisplay={...shared,externalReadDirs:[seedRead],
   externalDirIssues:[{path:'relative/path',list:'readOnly',reason:'path must be absolute'}]}
 const botFile=join(fake,'bots',name,'bot.json')
 bot.boundProjectRef=project.name
 bot.boundProjectSecretGrants=['DEMO']
 fs.writeFileSync(botFile,JSON.stringify({...bot,boundProject:project.name}))
 bot.boundProject=projects.projectRefOf(sharedDisplay)
 await open(350,680)
 const p=getPage()
 const button=(root,name)=>root.getByRole('button',{name,exact:true})
 const wait=()=>p.waitForTimeout(140)
 const top=el=>el.evaluate(e=>e.scrollTop)
 const scroll=async(el,y)=>{
   await el.evaluate((e,y)=>e.scrollTop=y,y)
   await wait()
   assert.equal(await top(el),y)
 }
 const line=()=>p.evaluate(()=>window.emit({type:'text',text:'\n\n確認用のメッセージです。'.repeat(30)}))
 const transcript=p.locator('.chat-appearance .scrollbar-sleek.h-full.overflow-y-auto').first()
 const atEnd=async()=>{await wait();assert.ok(await transcript.evaluate(e=>e.scrollHeight>e.clientHeight&&e.scrollHeight-e.clientHeight-e.scrollTop<4))}
 await line()
 await atEnd()
 const request={type:'approval_request',requestId:'bot-1',toolName:'Bash',summary:'echo '+ 'abcdef'.repeat(48),detail:'{"command":"echo demo"}',alwaysAllowLabel:'echo *'}
 const input=p.locator('.composer textarea').first()
 await input.focus()
 await p.evaluate(q=>window.emit(q),request)
 const card=p.locator('.chat-appearance .approval-panel').first()
 await card.waitFor()
 assert.ok(await input.evaluate(el=>el===document.activeElement))
 await p.setViewportSize({width:920,height:680})
 await atEnd()
 await button(card,'許可').press('Shift+Enter')
 await button(card,'詳細').press('Enter')
 await card.getByText(request.detail).waitFor()
 assert.ok(await card.evaluate(e=>e.scrollWidth<=e.clientWidth))
 await shot('approval-narrow')
 const reason=card.getByRole('textbox')
 await reason.fill('保留')
 await reason.press('Enter')
 assert.ok(await button(card,'許可').isDisabled())
 await reason.press('Escape')
 assert.equal(await reason.inputValue(),'')
 await reason.fill('保留')
 await button(card,'拒否').press('Enter')
 await p.evaluate(q=>window.workerPrompt({...q,kind:'approval',requestId:'worker-1',workerName:'default'}),request)
 await button(card,'詳細').press('Enter')
 await button(card,'常に許可').press('Enter')
 await p.evaluate(q=>window.emit({...q,requestId:'bot-2',summary:"/opt/homebrew/bin/zsh -lc 'opencode --version'",alwaysAllowLabel:undefined}),request)
 await atEnd()
 assert.equal(await button(card,'常に許可').count(),0)
 await shot('approval-short')
 await button(card,'許可').click()
 assert.deepEqual(await p.evaluate(()=>window.calls.filter(c=>c[0].startsWith('respond')).map(c=>c.slice(2,5))),[
   ['bot-1','deny','保留'],['worker-1','allow_always'],['bot-2','allow',undefined]
 ])
 await p.setViewportSize({width:1280,height:680})
 await wait()
 await scroll(transcript,172)
 await p.locator('[data-bot-panel-gear]').click()
 const panel=p.locator('[data-bot-settings-view=panel] [data-settings-screen=root]')
 const field=root=>root.getByLabel('ワークツリーの基点',{exact:true})
 const group=root=>root.locator('section').filter({has: p.getByRole('heading',{name:'プロジェクト',exact:true})})
 const projectPanel=group(panel)
 const choose=async(path,label='変更')=>{
   await p.evaluate(path=>window.folderChoice=path,path)
   await button(projectPanel,label).click()
   await wait()
 }
 const grantNames=()=>JSON.parse(fs.readFileSync(botFile)).boundProjectSecretGrants
 await projectPanel.scrollIntoViewIfNeeded()
 await wait()
 assert.ok(await panel.evaluate(e=>e.scrollWidth<=e.clientWidth))
 await projectPanel.getByText(sharedPath,{exact:true}).waitFor()
 await projectPanel.getByText('Manta Studio',{exact:true}).waitFor()
 assert.doesNotMatch(await projectPanel.innerText(),/登録|取り込む|管理|アイコン|表示名/)
 assert.ok(await field(panel).isHidden())
 await shot('project-panel')
 await choose(null)
 await choose(sharedPath)
 assert.deepEqual(grantNames(),['DEMO'])
 assert.equal(await p.evaluate(()=>window.calls.filter(c=>c[0]==='setBotBoundProject').length),0)
 await choose(join(fake,'missing'))
 await projectPanel.getByRole('alert').waitFor()
 assert.deepEqual(grantNames(),['DEMO'])
 await choose(otherPath)
 await projectPanel.getByText(otherPath,{exact:true}).waitFor()
 assert.deepEqual(grantNames(),[])
 assert.equal(projects.listProjects().length,2)
 assert.equal(await projectPanel.locator('details').count(),0)
 await button(projectPanel,'解除').click()
 await button(projectPanel,'フォルダーを選ぶ').waitFor()
 assert.equal(JSON.parse(fs.readFileSync(botFile)).boundProject,null)
 await shot('project-empty')
 await choose(sharedPath,'フォルダーを選ぶ')
 await projectPanel.getByText(sharedPath,{exact:true}).waitFor()
 assert.equal(projects.listProjects().length,2)
 assert.equal(fs.readFileSync(projectFile,'utf8'),JSON.stringify(shared))
 await projectPanel.getByRole('button',{name:/編集/}).click()
 await button(projectPanel,'環境変数を追加').click()
 await button(projectPanel,'シークレットを追加').click()
 assert.ok(await panel.evaluate(e=>e.scrollWidth<=e.clientWidth))
 await button(projectPanel,'閉じる').click()
 await projectPanel.getByRole('button',{name:/編集/}).click()
 await projectPanel.getByPlaceholder('値',{exact:true}).fill('en')
 await button(projectPanel,'保存').click()
 await projectPanel.getByRole('button',{name:/編集/}).waitFor()
 shared.env.LANGUAGE='en'
 assert.deepEqual(projects.getProject(project.name),sharedDisplay)
 await p.setViewportSize({width:1280,height:420})
 await panel.locator('[data-settings-page=agent]').first().click()
 const panelTop=await p.evaluate(()=>document.querySelector('[data-settings-screen=agent]')?.scrollTop)
 assert.equal(panelTop,0)
 await p.locator('[data-bot-settings-back]').click()
 await panel.waitFor()
 await panel.locator('[data-settings-page=workers]').click()
 const workers=p.locator('[data-bot-settings-view=panel] [data-settings-screen=workers]')
 const form=workers.getByLabel('ワーカー名')
 await form.fill('reader')
 await workers.getByRole('combobox').filter({hasText:'Claude Code'}).click()
 await p.getByRole('option',{name:'OpenCode Go'}).click()
 const permission=workers.getByRole('combobox').filter({hasText:'Ask for approval'}).last()
 await permission.click()
 const choices=['Ask for approval','Workspace access','Full access']
 await p.getByRole('option',{name:'Workspace access'}).waitFor()
 assert.deepEqual(await p.getByRole('option').allTextContents(),choices)
 await shot('go-worker-select')
 await p.getByRole('option',{name:'Workspace access'}).click()
 await button(workers,'ワーカーを追加').click()
 await permission.waitFor()
 const added=await p.evaluate(()=>window.calls.filter(c=>c[0]==='setBotWorkers').at(-1)[2].at(-1))
 assert.equal(added.goWorkspaceAccess,true)
 assert.equal(added.permissionMode,'workspace')
 const reader=workers.locator('[data-worker-row="reader"]')
 await button(reader,'デフォルトに設定').click()
 await button(reader,'Bot 継承に戻す').waitFor()
 await shot('go-default')
 await button(reader,'Bot 継承に戻す').click()
 await button(reader,'デフォルトに設定').waitFor()
 await form.fill('tools')
 await workers.getByLabel('モデル（任意）').click()
 await p.getByRole('option',{name:'Go Demo',exact:true}).click()
 await button(workers,'ワーカーを追加').click()
 await permission.waitFor()
 const saved=await p.evaluate(()=>window.calls.filter(c=>c[0]==='setBotWorkers').at(-1)[2])
 assert.equal(saved.at(-1).permissionMode,'ask')
 assert.equal(saved.at(-2).goWorkspaceAccess,true)
 // Permission edits go through the shared form (the row carries no
 // permission control of its own): 編集 opens it populated, the
 // explanation/full-access warning shows inside it, and 保存 writes
 // the entry back at its position with the model preserved.
 const editWorkerPermission=async(rowName,label)=>{
   await button(workers.locator(`[data-worker-row="${rowName}"]`),'編集').click()
   await workers.locator('[data-worker-form-mode="edit"]').waitFor()
   const control=workers.locator('[data-worker-form]').getByRole('combobox').filter({hasText:/Ask for approval|Workspace access|Full access/}).last()
   await control.click()
   await p.getByRole('option',{name:label,exact:true}).waitFor()
   assert.deepEqual(await p.getByRole('option').allTextContents(),choices)
   await p.getByRole('option',{name:label,exact:true}).click()
   if(label==='Workspace access')await workers.locator('[data-worker-form]').getByText(/隔離できない場合/).waitFor()
   if(label==='Full access')await workers.locator('[data-worker-form]').getByRole('alert').filter({hasText:'機密情報'}).waitFor()
   await button(workers.locator('[data-worker-form]'),'保存').click()
   await workers.locator('[data-worker-form-mode="add"]').waitFor()
 }
 const savedTools=()=>p.evaluate(()=>window.calls.filter(c=>c[0]==='setBotWorkers').at(-1)[2].find(w=>w.name==='tools'))
 await editWorkerPermission('tools','Workspace access')
 assert.equal((await savedTools()).goWorkspaceAccess,true)
 assert.equal((await savedTools()).permissionMode,'workspace')
 assert.equal((await savedTools()).model,'opencode-go/test')
 assert.equal((await savedTools()).goAutoTools,undefined)
 await workers.locator('[data-worker-row="tools"]').scrollIntoViewIfNeeded()
 await shot('go-workspace-worker')
 await editWorkerPermission('tools','Full access')
 assert.equal((await savedTools()).goWorkspaceAccess,undefined)
 assert.equal((await savedTools()).goFullAccess,true)
 assert.equal((await savedTools()).model,'opencode-go/test')
 assert.equal((await savedTools()).goAutoTools,undefined)
 await workers.locator('[data-worker-row="tools"]').scrollIntoViewIfNeeded()
 assert.ok(await workers.evaluate(e=>e.scrollWidth<=e.clientWidth))
 await shot('go-full-worker')
 await editWorkerPermission('tools','Ask for approval')
 await workers.getByRole('alert').waitFor({state:'hidden'})
 assert.equal((await savedTools()).goFullAccess,undefined)
 assert.equal((await savedTools()).model,'opencode-go/test')
 assert.equal((await savedTools()).permissionMode,'ask')
 // Renaming the default worker through the form keeps its position
 // and moves the default designation to the new name (the mock's
 // setBotWorkers clears a vanished default, as main does).
 await button(workers.locator('[data-worker-row="tools"]'),'デフォルトに設定').click()
 await workers.locator('[data-worker-row="tools"]').getByText('デフォルト',{exact:true}).waitFor()
 await button(workers.locator('[data-worker-row="tools"]'),'編集').click()
 await workers.locator('[data-worker-form-mode="edit"]').waitFor()
 await form.fill('toolkit')
 await button(workers.locator('[data-worker-form]'),'保存').click()
 await workers.locator('[data-worker-row="toolkit"]').getByText('デフォルト',{exact:true}).waitFor()
 assert.deepEqual(await p.evaluate(()=>window.calls.filter(c=>c[0]==='setBotDefaultWorker').at(-1).slice(1)),[bot.id,'toolkit'])
 const renamed=await p.evaluate(()=>window.calls.filter(c=>c[0]==='setBotWorkers').at(-1)[2])
 assert.deepEqual(renamed.map(w=>w.name),['reader','toolkit'])
 assert.equal(renamed.at(-1).model,'opencode-go/test')
 const chooseMode=async(control,label)=>{
   await control.click()
   await p.getByRole('option',{name:label,exact:true}).waitFor()
   assert.deepEqual(await p.getByRole('option').allTextContents(),choices)
   await p.getByRole('option',{name:label,exact:true}).click()
 }
 await form.fill('explicit')
 await workers.getByLabel('モデル（任意）').click()
 await p.getByRole('option',{name:'Go Demo',exact:true}).click()
 await chooseMode(permission,'Full access')
 await workers.getByRole('alert').scrollIntoViewIfNeeded()
 await shot('go-full-new')
 await button(workers,'ワーカーを追加').click()
 const explicitRow=workers.locator('[data-worker-row="explicit"]')
 await explicitRow.waitFor()
 const explicit=await p.evaluate(()=>window.calls.filter(c=>c[0]==='setBotWorkers').at(-1)[2].at(-1))
 assert.equal(explicit.goFullAccess,true)
 assert.equal(explicit.model,'opencode-go/test')
 assert.equal(explicit.permissionMode,'full-access')
 // The Full access row is the same one-line anatomy as every other
 // row: no permission control and no long warning beside the summary.
 assert.equal(await explicitRow.getByRole('combobox').count(),0)
 assert.equal(await explicitRow.getByText(/機密情報/).count(),0)
 assert.match(await explicitRow.innerText(),/Full access/)
 // No always-visible move buttons: reorder runs through the grip
 // (its menu, or ArrowUp/ArrowDown on the handle) and drag-and-drop.
 assert.equal(await explicitRow.getByRole('button',{name:'explicitを上へ移動',exact:true}).count(),0)
 await button(explicitRow,'explicitを並べ替え').click()
 await button(p,'explicitを上へ移動').click()
 await p.waitForFunction(()=>[...document.querySelectorAll('[data-worker-row]')].map(e=>e.dataset.workerRow).join(',')==='reader,explicit,toolkit')
 await workers.locator('[data-worker-drag-handle="toolkit"]').focus()
 await p.keyboard.press('ArrowUp')
 await p.waitForFunction(()=>[...document.querySelectorAll('[data-worker-row]')].map(e=>e.dataset.workerRow).join(',')==='reader,toolkit,explicit')
 const savedWorkerOrders=()=>p.evaluate(()=>window.calls.filter(c=>c[0]==='setBotWorkers').length)
 // Drag reorder through the grip handle lands on the same path.
 await workers.locator('[data-worker-drag-handle="toolkit"]').evaluate(el=>{el.dispatchEvent(new DragEvent('dragstart',{bubbles:true,cancelable:true,dataTransfer:new DataTransfer()}))})
 await wait()
 await workers.locator('[data-worker-row="reader"]').evaluate(el=>{
   const rect=el.getBoundingClientRect()
   const init={bubbles:true,cancelable:true,clientY:rect.top+rect.height/4,dataTransfer:new DataTransfer()}
   el.dispatchEvent(new DragEvent('dragover',init))
   el.dispatchEvent(new DragEvent('drop',init))
 })
 await p.waitForFunction(()=>[...document.querySelectorAll('[data-worker-row]')].map(e=>e.dataset.workerRow).join(',')==='toolkit,reader,explicit')
 assert.deepEqual((await p.evaluate(()=>window.calls.filter(c=>c[0]==='setBotWorkers').at(-1)[2])).map(w=>w.name),['toolkit','reader','explicit'])
 assert.equal(await workers.locator('[data-worker-row="toolkit"]').getByText('デフォルト',{exact:true}).count(),1)
 await explicitRow.scrollIntoViewIfNeeded()
 await shot('go-reordered-workers')
 const savesBeforeCancel=await savedWorkerOrders()
 await workers.locator('[data-worker-drag-handle="reader"]').evaluate(el=>{el.dispatchEvent(new DragEvent('dragstart',{bubbles:true,cancelable:true,dataTransfer:new DataTransfer()}))})
 await wait()
 await workers.locator('[data-worker-row="explicit"]').evaluate(el=>{
   const rect=el.getBoundingClientRect()
   el.dispatchEvent(new DragEvent('dragover',{bubbles:true,cancelable:true,clientY:rect.bottom-rect.height/4,dataTransfer:new DataTransfer()}))
 })
 await workers.locator('[data-worker-row="explicit"] [data-worker-drop-indicator]').waitFor()
 assert.equal(await savedWorkerOrders(),savesBeforeCancel)
 await workers.locator('[data-worker-drag-handle="reader"]').evaluate(el=>{el.dispatchEvent(new DragEvent('dragend',{bubbles:true,cancelable:true}))})
 await wait()
 assert.equal(await savedWorkerOrders(),savesBeforeCancel)
 assert.equal(await p.evaluate(()=>[...document.querySelectorAll('[data-worker-row]')].map(e=>e.dataset.workerRow).join(',')),'toolkit,reader,explicit')
 await p.evaluate(()=>{window.failSetBotWorkers=true})
 await button(workers.locator('[data-worker-row="toolkit"]'),'toolkitを並べ替え').click()
 await button(p,'toolkitを下へ移動').click()
 await p.getByText('保存に失敗しました（検証用）',{exact:true}).waitFor({state:'attached'})
 await wait()
 assert.equal(await p.evaluate(()=>[...document.querySelectorAll('[data-worker-row]')].map(e=>e.dataset.workerRow).join(',')),'toolkit,reader,explicit')
 await p.evaluate(()=>{window.failSetBotWorkers=false})
 // Cancel discards the edit in flight; nothing is saved.
 await button(workers.locator('[data-worker-row="reader"]'),'編集').click()
 await workers.locator('[data-worker-form-mode="edit"]').waitFor()
 await form.fill('changed')
 await button(workers.locator('[data-worker-form]'),'キャンセル').click()
 await workers.locator('[data-worker-form-mode="add"]').waitFor()
 assert.equal(await form.inputValue(),'')
 assert.deepEqual((await p.evaluate(()=>window.calls.filter(c=>c[0]==='setBotWorkers').at(-1)[2])).map(w=>w.name),['toolkit','reader','explicit'])
 // A duplicate name is rejected in the form before any save.
 await form.fill('reader')
 await workers.locator('[data-worker-form]').getByRole('alert').filter({hasText:'同じ名前のワーカー'}).waitFor()
 assert.ok(await button(workers,'ワーカーを追加').isDisabled())
 await form.fill('')
 await scroll(workers,95)
 await p.locator('[data-bot-settings-back]').click()
 await panel.locator('[data-settings-page=workers]').click()
 await wait()
 assert.equal(await top(workers),95)
 await p.locator('[data-bot-settings-back]').click()
 await p.setViewportSize({width:1280,height:680})
 // The ref restores the saved offset on the first frame after remount.
 // Start the next user scroll after that frame and the viewport resize.
 await panel.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
 await scroll(panel,221)
 await button(p,'設定').first().click()
 const nav=p.locator('.settings-view-shell aside')
 const goBot=()=>nav.getByText(name,{exact:true}).click()
 await goBot()
 const shell=p.locator('[data-settings-scroll]')
 const projectPage=group(shell)
 await projectPage.scrollIntoViewIfNeeded()
 await wait()
 await shot('project-wide')
 await projectPage.locator('summary').click()
 assert.equal(await field(shell).inputValue(),'main')
 await field(shell).fill('release')
 await shot('project-details')
 await button(projectPage,'保存').click()
 await wait()
 assert.deepEqual(await p.evaluate(()=>window.calls.filter(c=>c[0]==='updateProject').at(-1).slice(1)),[project.name,{worktreeBaseRef:'release'}])
 assert.deepEqual(projects.getProject(project.name),{...sharedDisplay,worktreeBaseRef:'release'})
 await scroll(shell,304)
 await button(nav,'プロジェクト').click()
 await wait()
 assert.equal(await top(shell),0)
 await button(shell,'フォルダから取り込む').waitFor()
 await shell.locator('[data-project-row="'+project.name+'"] summary').click()
 const hostRow=shell.locator('div[data-inset-row]').filter({has:field(p)}).first()
 await hostRow.getByLabel('プロジェクトの色').fill('#22cc88')
 assert.ok(await button(hostRow,'表示を保存').isEnabled())
 // Issue #70/#99: the setup command and both external directory
 // lists save through projects:update like every other field.
 const extDir=fs.mkdtempSync(join(fs.realpathSync(tmpdir()),'manta-screen-ext-'))
 const accessRow=shell.locator('[data-project-access="'+project.name+'"]')
 const draft=accessRow.getByLabel('ワークツリーのセットアップ')
 const useCandidate=button(accessRow,'候補を入力')
 await useCandidate.scrollIntoViewIfNeeded()
 await accessRow.getByText('pnpm install',{exact:true}).waitFor()
 assert.equal(await draft.inputValue(),'')
 await shot('setup-suggestion')
 await useCandidate.click()
 assert.equal(await draft.inputValue(),'pnpm install')
 assert.equal(await useCandidate.count(),0)
 assert.equal(projects.getProject(project.name).setupCommand,undefined)
 await draft.fill('npm ci')
 await shot('project-access')
 await button(accessRow,'セットアップを保存').click()
 await wait()
 assert.deepEqual(await p.evaluate(()=>window.calls.filter(c=>c[0]==='updateProject').at(-1).slice(1)),[project.name,{setupCommand:'npm ci'}])
 assert.equal(projects.getProject(project.name).setupCommand,'npm ci')
 // Unrelated saves (env, base ref, setup) keep the unresolved raw
 // entry and never persist computed diagnostics.
 assert.ok(fs.readFileSync(projectFile,'utf8').includes('relative/path'))
 assert.equal(JSON.parse(fs.readFileSync(projectFile,'utf8')).externalDirIssues,undefined)
 assert.deepEqual(projects.getProject(project.name).externalDirIssues,
   [{path:'relative/path',list:'readOnly',reason:'path must be absolute'}])
 await draft.fill('')
 assert.equal(await useCandidate.count(),0)
 await draft.fill('npm ci')
 // Issue #99: the invalid stored entry is shown with its reason
 // and removable; writable registrations add/remove like the
 // workspace tree, and the legacy read-only seed is untouched by
 // either operation (no silent promotion).
 const issuesRow=shell.locator('[data-external-issues]')
 await issuesRow.getByText('relative/path',{exact:false}).waitFor()
 assert.match(await issuesRow.innerText(),/path must be absolute/)
 await button(issuesRow,'削除').click()
 await wait()
 assert.deepEqual(await p.evaluate(()=>window.calls.filter(c=>c[0]==='updateProject').at(-1).slice(1)),[project.name,{externalReadDirs:[seedRead],externalDirs:[seedWrite]}])
 assert.equal(projects.getProject(project.name).externalDirIssues,undefined)
 assert.ok(!fs.readFileSync(projectFile,'utf8').includes('relative/path'))
 const writableGroup=shell.locator('[data-external-writable]')
 const readonlyGroup=shell.locator('[data-external-readonly]')
 await writableGroup.locator('div').filter({hasText:seedWrite}).getByRole('button',{name:'削除'}).click()
 await wait()
 assert.deepEqual(await p.evaluate(()=>window.calls.filter(c=>c[0]==='updateProject').at(-1).slice(1)),[project.name,{externalDirs:[]}])
 assert.equal(projects.getProject(project.name).externalDirs,undefined)
 const writableDir=fs.mkdtempSync(join(fs.realpathSync(tmpdir()),'manta-screen-extw-'))
 await writableGroup.getByLabel('外部ディレクトリ（読み書き可能）').fill(writableDir)
 await button(writableGroup,'追加').click()
 await wait()
 assert.deepEqual(await p.evaluate(()=>window.calls.filter(c=>c[0]==='updateProject').at(-1).slice(1)),[project.name,{externalDirs:[writableDir]}])
 assert.deepEqual(projects.getProject(project.name).externalDirs,[writableDir])
 await writableGroup.locator('div').filter({hasText:writableDir}).getByRole('button',{name:'削除'}).click()
 await wait()
 assert.deepEqual(await p.evaluate(()=>window.calls.filter(c=>c[0]==='updateProject').at(-1).slice(1)),[project.name,{externalDirs:[]}])
 assert.equal(projects.getProject(project.name).externalDirs,undefined)
 fs.rmSync(writableDir,{recursive:true,force:true})
 await accessRow.getByLabel('外部読取専用ディレクトリ').fill(extDir)
 await button(readonlyGroup,'追加').click()
 await wait()
 assert.deepEqual(await p.evaluate(()=>window.calls.filter(c=>c[0]==='updateProject').at(-1).slice(1)),[project.name,{externalReadDirs:[seedRead,extDir]}])
 assert.deepEqual(projects.getProject(project.name).externalReadDirs,[seedRead,extDir])
 await readonlyGroup.locator('div').filter({hasText:extDir}).getByRole('button',{name:'削除'}).click()
 await wait()
 assert.deepEqual(await p.evaluate(()=>window.calls.filter(c=>c[0]==='updateProject').at(-1).slice(1)),[project.name,{externalReadDirs:[seedRead]}])
 assert.deepEqual(projects.getProject(project.name).externalReadDirs,[seedRead])
 fs.rmSync(extDir,{recursive:true,force:true})
 fs.rmSync(seedRead,{recursive:true,force:true})
 fs.rmSync(seedWrite,{recursive:true,force:true})
 await goBot()
 await wait()
 assert.equal(await top(shell),304)
 await button(nav,'チャットに戻る').click()
 await wait()
 assert.equal(await top(transcript),172)
 assert.equal(await top(panel),221)
 await line()
 await wait()
 assert.equal(await top(transcript),172)
 await button(p,'最新のメッセージへ').click()
 await atEnd()
 await button(p,'設定').first().click()
 await button(nav,'Manta について').click()
 await p.evaluate(()=>window.changeLocale('en'))
 await shell.getByText(/Manta is a host app for resident bots.*OpenCode Go/).waitFor()
 await shot('about-en')
 await p.evaluate(()=>window.changeLocale('ja'))
 await shell.getByText(/Manta は常駐 Bot.*OpenCode Go/).waitFor()
 await line()
 await button(nav,'チャットに戻る').click()
 await atEnd()
 await line()
 await atEnd()
 console.log('PASS approval actions, project settings, scroll restoration and follow')
}
async function tests({open,shot,check,flush,getPage}){
 const page=getPage()
 await check('worker-limits',async()=>{
   const screen=page.locator('[data-settings-screen=workers]')
   const concurrent=screen.getByLabel('最大同時実行数')
   const depth=screen.getByLabel('ワーカーの最大の深さ')
   async function settings(){
     await page.locator('[data-bot-panel-gear]').click()
     await page.locator('[data-settings-page=workers]').click()
     await depth.waitFor()
   }
   await settings()
   assert.equal(await concurrent.getAttribute('placeholder'),'4')
   assert.equal(await depth.getAttribute('placeholder'),'6')
   assert.match(await screen.innerText(),/直下を1/)
   await concurrent.fill('20')
   await concurrent.press('Enter')
   await depth.fill('2')
   await depth.press('Tab')
   await page.waitForTimeout(150)
   assert.equal(getBotById(bot.id).maxConcurrentWorkers,16)
   assert.equal(getBotById(bot.id).maxWorkerDepth,2)
   await shot('worker-limits')
   await page.reload()
   await settings()
   assert.equal(await concurrent.inputValue(),'16')
   assert.equal(await depth.inputValue(),'2')
   await depth.fill('1.5')
   await depth.press('Tab')
   assert.equal(await depth.inputValue(),'2')
   await concurrent.fill('')
   await concurrent.press('Tab')
   await page.waitForTimeout(100)
   assert.equal(getBotById(bot.id).maxConcurrentWorkers,undefined)
   assert.equal(getBotById(bot.id).maxWorkerDepth,2)
   await depth.fill('')
   await depth.press('Tab')
   await page.waitForTimeout(100)
   assert.equal(getBotById(bot.id).maxWorkerDepth,undefined)
   await page.reload()
   await page.locator('.composer textarea').first().waitFor()
 })
 await check('worker-mode',async()=>{
   const mode=page.locator('.worker-dock-row [role=status]')
   for(const [from,to] of [['Ask for approval','Approve for me'],['Approve for me','Ask for approval']]){
     await page.evaluate(()=>window.emit({type:'user_message',text:'切替テスト'}))
     await page.locator('.permission-chip').click()
     await page.getByRole('menuitemradio',{name:new RegExp(to)}).click()
     await page.locator('[data-worker-dock-pill]').click()
     await mode.getByText('次のターンから：'+to).waitFor()
     assert((await mode.innerText()).includes('現在の承認：'+from))
     assert(await mode.evaluate(el=>el.scrollWidth<=el.clientWidth))
     await page.locator('.composer [role=status]').getByText('次のターンから：'+to).waitFor()
     await shot('worker-mode-'+to.split(' ')[0])
     await page.evaluate(()=>window.emit({type:'turn_end'}))
     await page.locator('.composer [role=status]').waitFor({state:'hidden'})
     await page.evaluate(()=>window.startNext())
     await mode.getByText('次のターンから：'+to).waitFor({state:'hidden'})
     assert.equal(await mode.innerText(),'現在の承認：'+to)
     await mode.click()
     await page.locator('.worker-view').getByText('現在の承認：'+to).waitFor()
     await page.locator('.worker-view').getByLabel('ホームに戻る').click()
   }
 })
 await check('warning',async()=>{
   const bad=page.locator('[data-dispatch-id=d0]')
   assert.match(await bad.innerText(),/後続の依頼は成功/)
   assert.equal(await bad.locator('.bg-destructive').count(),0)
   assert.equal(await page.locator('[data-dispatch-id=d2] .bg-destructive').count(),1)
   await bad.locator('[data-dispatch-toggle]').click()
   await bad.getByText('検証用エラー 0',{exact:false}).first().waitFor()
   await shot('02-recovered')
   await bad.locator('[data-dispatch-toggle]').click()
 })
 const notices='[data-delivery-notice=worker]'
 state.busy=true
 for(let i=1;i<=2;i++)manager.send(bot,i===1?report:'second internal report',{worker:{id:'w'+i,name:'default',taskId:'t'+i}})
 state.busy=false
 manager.dispatchNext(name)
 await flush()
 await check('notification',async()=>{
   const notice=page.locator(notices)
   await notice.waitFor()
   assert.equal(await notice.count(),1)
   assert.equal(await page.getByText(report,{exact:false}).count(),0)
   await shot('03-folded')
   await notice.locator('button').click()
   assert.match(await notice.innerText(),/second internal report/)
   await shot('04-expanded')
   await notice.locator('button').click()
 })
 const field=page.locator('.composer textarea').first()
 await check('composer',async()=>{
   const min=await field.evaluate(el=>el.clientHeight)
   await field.fill('長文の折り返しを確認します。'.repeat(180))
   const [height,total]=await field.evaluate(el=>[el.clientHeight,el.scrollHeight])
   assert(height>min && total>height)
   await shot('05-grow')
   await field.fill('手入力🙂')
   const nativeB=async()=>{
     assert(await field.evaluate(el=>el.dispatchEvent(new KeyboardEvent('keydown',
       {key:'b',ctrlKey:true,bubbles:true,cancelable:true}))))
     await field.press('Control+b')
     assert.equal(await field.inputValue(),'手入力🙂')
   }
   await nativeB()
   await field.selectText()
   await nativeB()
   await field.selectText()
   const before=await field.boundingBox()
   await field.press('Meta+b')
   assert.equal(await field.inputValue(),'**手入力🙂**')
   assert.equal((await field.boundingBox()).x,before.x)
   await field.fill('')
   assert.equal(await field.evaluate(el=>el.clientHeight),min)
   await field.fill('変換中')
   await field.evaluate(el=>{
     el.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}))
     for(const key of ['b','Enter'])el.dispatchEvent(new KeyboardEvent('keydown',{key,ctrlKey:key==='b',isComposing:true,bubbles:true}))
     el.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}))
   })
   assert.equal(await field.inputValue(),'変換中')
   assert.equal(calls.length,0)
   console.log({min,height,total})
 })
 const approval=session.handleCommandApproval({itemId:'check', command:'pwd'})
 await flush()
 await check('manual',async()=>{
   await page.locator('.approval-panel').waitFor()
   await field.fill('手入力の確認です。')
   await field.press('Meta+Enter')
   await page.locator('.message-steered').first().waitFor()
   assert.equal(sent.at(-1),'手入力の確認です。')
   await page.locator('.composer button[title="停止"]').waitFor()
   await field.fill('送信ボタンの確認')
   assert.equal(await page.locator('.composer button[title="停止"]').count(),0)
   await page.locator('.composer button[title="送信"]').dblclick()
   await page.locator('.queued-row').waitFor()
   assert.equal(state.queue.length,1)
   assert.equal(state.queue[0].text,'送信ボタンの確認')
   assert.equal(await page.evaluate(()=>window.calls.filter(([k])=>k==='stopTurn').length),0)
   await field.press('Meta+Enter')
   await page.waitForFunction(()=>document.querySelectorAll('.message-steered').length===2)
   assert.equal(sent.at(-1),'送信ボタンの確認')
   await shot('06-owner')
   assert.equal(await page.getByText('…',{exact:true}).count(),0)
 })
 await check('dock-and-send-now',async()=>{
   const dock=page.locator('[data-worker-dock-pill]')
   assert.match(await dock.innerText(),/1 件の対応待ち.*2 件のワーカー/)
   await dock.click()
   assert.equal(await page.locator('.worker-dock-row').count(),2)
   await shot('06-roster')
   await dock.click()
   assert.equal(await page.locator('.background-strip').count(),0)
   await field.fill('個別に送信')
   await field.press('Enter')
   await page.locator('.queued-steer').click()
   await page.locator('.queued-bar').waitFor({state:'detached'})
   assert.equal(sent.at(-1),'個別に送信')
 })
 await check('batch',async()=>{
   for(const text of ['一つ目','二つ目']){
     if(text==='一つ目')await page.locator('.composer .attach-button').click()
     await field.fill(text)
     await field.press('Enter')
     if(text==='一つ目')manager.send(bot,'非表示の通知',{worker:{id:'w3',name:'default',taskId:'t3'}})
   }
   await page.waitForFunction(()=>document.querySelectorAll('.queued-row').length===2)
   const all=page.getByText('すべてまとめて送信',{exact:true})
   await page.locator('.queued-edit-button').first().click()
   assert(await all.isDisabled())
   await page.locator('.queued-edit').fill('修正した一つ目')
   await page.locator('.queued-bar').getByText('保存',{exact:true}).click()
   await page.locator('.queued-edit').waitFor({state:'detached'})
   const fold=page.locator('.queued-bar [aria-expanded]')
   await fold.click()
   assert(await page.locator('.queued-list').isHidden())
   await fold.click()
   await shot('07-queue')
   await all.click()
   await page.locator('.queued-bar').waitFor({state:'detached'})
   assert.match(sent.at(-2),/^修正した一つ目/)
   assert.equal(inputs.at(-2)[1].path,photo.path)
   assert.equal(sent.at(-1),'二つ目')
   assert.equal(inputs.at(-1).length,1)
   assert.equal(await page.locator('.message-steered').count(),5)
   assert.deepEqual(state.queue.map(i=>i.text),['非表示の通知'])
   assert.equal(calls.filter(c=>c[0]==='all').length,1)
   assert.equal(session.pendingApprovals.size,1)
   assert(await page.locator('.approval-panel').isVisible())
   await shot('08-individual')
   session.respondApproval('codex-a-1','deny')
   await approval
   await flush()
 })
 await check('reload',async()=>{
   await page.reload()
   await page.locator(notices).waitFor()
   assert.equal(await page.locator(notices).count(),1)
   assert.equal(await page.locator('.message-steered').count(),5)
   manager.syncQueue(bot)
   await flush()
   await page.locator('.composer button[title="停止"]').waitFor()
   await shot('09-reload')
   await page.locator(notices+' button').press('Enter')
   assert.match(await page.locator(notices).innerText(),/second internal report/)
   await page.locator(notices+' button').press('Enter')
   await page.locator(notices).getByText(report,{exact:false}).waitFor({state:'hidden'})
 })
 await check('running-count',async()=>{
   const running=Array.from({length:4},(_,i)=>({...tasks[3],id:'job'+i,workerId:'worker'+i}))
   await open(350,800,[tasks[1],...running])
   const p=getPage()
   const dock=p.locator('[data-worker-dock-pill]')
   assert.match(await dock.innerText(),/ワーカー 4 件が実行中/)
   assert.equal(await p.locator('.background-strip').count(),0)
   await shot('10-running-count')
   await dock.click()
   assert.equal(await p.locator('.worker-dock-row').count(),4)
   await dock.click()
 })
 await check('idle-send',async()=>{
   const p=getPage()
   const input=p.locator('.composer textarea').first()
   state.busy=false
   manager.dispatchNext(name)
   await flush()
   for (const action of ['Enter','Meta+Enter','button']) {
     state.busy=false
     await p.evaluate(()=>window.emit({type:'turn_end'}))
     await input.fill('idle '+action)
     if(action==='button')await p.locator('.composer button[title="送信"]').click()
     else await input.press(action)
     await p.locator('.composer button[title="停止"]').waitFor()
     assert.equal(sent.at(-1),'idle '+action)
     assert.equal(state.queue.length,0)
   }
   await p.evaluate(()=>window.emit({type:'turn_end'}))
   await p.evaluate(()=>window.emit({type:'user_message',text:'遅延した受領',steered:true}))
   await p.locator('.composer button[title="送信"]').waitFor()
 })
 await check('sidebar-worker-window',async()=>{
   const finished=Array.from({length:5},(_,i)=>({
     ...tasks[1],id:'finished'+i,workerId:'past'+i,task:'完了した作業 '+i
   }))
   await open(350,800,[tasks[0],...finished])
   const p=getPage()
   await p.getByRole('button',{name:/Home Chat/}).getByLabel('展開',{exact:true}).click()
   const rows=p.locator('button.group\\/worker')
   const more=p.getByRole('button',{name:'さらに 3 件のワーカーを表示'})
   await more.waitFor()
   assert.equal(await rows.count(),2)
   await more.click()
   const fewer=p.getByRole('button',{name:'表示数を減らす',exact:true})
   await fewer.waitFor()
   assert.equal(await rows.count(),5)
   await shot('sidebar-workers-expanded')
   await fewer.click()
   await more.waitFor()
   assert.equal(await rows.count(),2)
 })
 await check('no-workers',async()=>{
   await open(350,800,[])
   const p=getPage()
   const input=p.locator('.composer textarea').first()
   assert.equal(await p.locator('[data-worker-dock-pill]').count(),0)
   manager.syncQueue(bot)
   await flush()
   await input.fill('ワーカーなし')
   await input.press('Enter')
   await p.locator('.queued-row').waitFor()
   assert.equal(state.queue[0].text,'ワーカーなし')
   await input.fill('先に送信')
   await input.press('Meta+Shift+Enter')
   await p.locator('.queued-row').waitFor({state:'detached'})
   assert.equal(sent.at(-1),'ワーカーなし')
   assert.equal(await input.inputValue(),'先に送信')
   await p.keyboard.down('Meta')
   try {
     await p.locator('.composer button[title="今すぐ送信"]').click()
   } finally { await p.keyboard.up('Meta') }
   await p.locator('.composer button[title="停止"]').waitFor()
   assert.equal(sent.at(-1),'先に送信')
   await p.locator('.composer .attach-button').click()
   await p.locator('.composer button[title="送信"]').click()
   await p.locator('.queued-row').waitFor()
   assert.equal(state.queue[0].attachments[0].path,photo.path)
   await input.press('Meta+Enter')
   await p.locator('.queued-row').waitFor({state:'detached'})
   assert.equal(inputs.at(-1)[1].path,photo.path)
 })
 await check('wake-enter',async()=>{
   state.busy=false
   await open(350,800)
   const p=getPage()
   const input=p.locator('.composer textarea').first()
   await p.evaluate(()=>window.gateEvent({id:'gate1',workerId:'first',status:'pending',question:'判断待ちの確認'}))
   const dock=p.locator('[data-worker-dock-pill]')
   await dock.click()
   await p.getByText('判断待ちの確認',{exact:false}).first().waitFor()
   assert.match(await dock.innerText(),/2 件の対応待ち.*3 件のワーカー/)
   assert.equal(await p.locator('.worker-dock-row').count(),3)
   assert.equal(await p.locator('.worker-dock-roster').getByRole('button',{name:/画面の調整 を停止/}).count(),1)
   await dock.click()
   manager.send(bot,'完了通知',{worker:{id:'w4',name:'default',taskId:'t4'}})
   await flush()
   await input.fill('通知中の通常入力')
   await input.press('Enter')
   await p.locator('.message-steered').last().locator('..').getByText('通知中の通常入力',{exact:true}).waitFor()
   assert.equal(state.queue.length,0)
   assert.equal(sent.at(-1),'通知中の通常入力')
   await input.fill('追送の確認')
   await input.press('Meta+Enter')
   await p.locator('.message-steered').last().locator('..').getByText('追送の確認',{exact:true}).waitFor()
   await p.evaluate(()=>{
     window.emit({type:'tool',phase:'start',id:'tool-test',tool:'Shell',summary:'表示確認ツール'})
     window.emit({type:'text',text:'本文を保持しています。'})
   })
   await p.getByText('本文を保持しています。',{exact:true}).waitFor()
   await shot('11-wake-enter')
   assert.equal(await p.getByText('…',{exact:true}).count(),0)
   assert.equal(await p.locator('[data-quote-source]:empty').count(),0)
   assert.match(await p.locator('body').innerText(),/表示確認ツール/)
 })
 await check('compact-follow-up',async()=>{
   const page=getPage()
   const input=page.locator('.composer textarea').first()
   const {AcpRpcError}=load('../../src/main/acp.ts')
   const original=session.peer.call
   session.peer.call=async()=>{throw new AcpRpcError(-32600,'cannot steer a compact turn',{
     codexErrorInfo:{activeTurnNotSteerable:{turnKind:'compact'}}
   })}
   try {
     await input.fill('圧縮後の追送')
     await input.press('Meta+Enter')
     await page.getByText('圧縮が終わると自動で送信します。',{exact:true}).waitFor()
     await page.locator('.queued-row').getByText('圧縮待ち',{exact:true}).waitFor()
     await shot('12-compact-wait')
   } finally {session.peer.call=original}
   session.handleNotification('item/completed',{threadId:'thread',turnId:'active',item:{type:'contextCompaction'}})
   await new Promise(resolve=>setImmediate(resolve))
   await state.pendingBatch?.promise
   await flush()
   await page.locator('.queued-bar').waitFor({state:'detached'})
   await page.getByText('圧縮後の追送',{exact:true}).waitFor()
   assert.equal(sent.filter(text=>text==='圧縮後の追送').length,1)
   await shot('13-compact-sent')
 })
 for(const width of [560,240]){
   await check('item-history-'+width,async()=>{
     await open(width,850,tasks,[],true)
     const page=getPage()
     const enter=()=>page.getByText(title,{exact:true}).first().click()
     await enter()
     const pane=page.locator('[data-item-pane]')
     const field=pane.getByLabel('コメント',{exact:true})
     const list=pane.locator('[data-item-detail]')
     const tiles=list.locator('[data-item-images] img')
     await tiles.last().waitFor()
     assert.equal(await tiles.count(),3)
     assert.deepEqual(await list.locator('article').evaluateAll(nodes=>nodes.map(n=>n.dataset.itemActivity)),
       ['commented','started','chat','finished','status'])
     const fixed=()=>pane.evaluate(el=>['h2','textarea'].map(selector=>el.querySelector(selector).getBoundingClientRect().y))
     const initial=await fixed()
     await pane.getByText('さらに表示',{exact:true}).click()
     await list.evaluate(el=>{el.scrollTop=el.scrollHeight})
     assert.deepEqual(await fixed(),initial)
     assert(await pane.evaluate(el=>el.scrollWidth===el.clientWidth))
     await shot('item-history-'+width)
     await tiles.first().click()
     await page.getByRole('dialog').getByLabel('拡大').click()
     await page.getByText('200%',{exact:true}).waitFor()
     await shot('item-image-'+width)
     await page.keyboard.press('Escape')
     await page.getByRole('dialog').waitFor({state:'hidden'})
     await pane.getByLabel('音声入力').click()
     assert(await field.evaluate(el=>document.activeElement===el))
     await field.fill('確認の下書き')
     await field.evaluate(el=>{
       const files=new DataTransfer()
       files.items.add(new File(['mock'],'貼付.png',{type:'image/png'}))
       el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:files,bubbles:true,cancelable:true}))
     })
     await pane.locator('.attachment-chips').waitFor()
     await page.reload()
     await enter()
     assert.equal(await field.inputValue(),'確認の下書き')
     await pane.getByText('貼付.png',{exact:true}).waitFor()
     await pane.locator('button[aria-label^="状態"]').click()
     await page.getByRole('menuitem',{name:'完了',exact:true}).click()
     await pane.getByLabel(/^状態:\s*完了$/).waitFor()
     await page.evaluate(()=>{window.failComment=true})
     await field.press('Enter')
     await pane.getByRole('alert').waitFor()
     assert.equal(await field.inputValue(),'確認の下書き')
     await page.evaluate(()=>{window.failComment=false})
     await field.press('Enter')
     await field.press('Enter')
     await list.getByText('確認の下書き',{exact:true}).waitFor()
     assert.equal(await page.evaluate(()=>window.calls.filter(c=>c[0]==='commentItem').length),2)
     assert.equal(await field.inputValue(),'')
     await shot('item-closed-'+width)
     await pane.getByRole('button',{name:'ホーム',exact:true}).click()
     await pane.waitFor({state:'hidden'})
   })
 }
 for(const width of [560,240]){
   await check('item-worker-approval-'+width,async()=>{
     await open(width,850,tasks,[],true)
     const page=getPage()
     const respondCalls=()=>page.evaluate(()=>window.calls.filter(c=>c[0]==='respondWorkerApproval'))
     // Linked ordinary tool approval (itemScenario links item 1 to d1).
     await page.evaluate(()=>window.workerPrompt({kind:'approval',requestId:'item-worker-1',workerId:'first',taskId:'d1',workerName:'default',toolName:'Bash',summary:'echo linked approval',detail:'{"command":"echo linked"}'}))
     const askRow=page.locator('[data-panel-ask="worker:approval:item-worker-1"]')
     await askRow.waitFor()
     assert.ok((await page.locator('[data-items-tab]').innerText()).includes('承認待ちです'),await page.locator('[data-items-tab]').innerText())
     await askRow.locator('button').first().click()
     const answer=askRow.locator('[data-panel-ask-answer]')
     await answer.waitFor()
     assert.ok((await answer.innerText()).includes('ワーカー「default」'))
     assert.ok((await answer.innerText()).includes('echo linked'))
     await page.getByText(title,{exact:true}).first().click()
     const pane=page.locator('[data-item-pane]')
     const card=pane.locator('[data-item-worker-approval="item-worker-1"]')
     await card.waitFor()
     assert.ok((await card.innerText()).includes('default'))
     assert.ok((await card.innerText()).includes('echo linked'))
     assert.ok(await pane.evaluate(el=>el.scrollWidth<=el.clientWidth))
     await shot('item-worker-approval-'+width)
     await card.getByRole('button',{name:'拒否',exact:true}).click()
     await card.waitFor({state:'detached'})
     await askRow.waitFor({state:'detached'})
     assert.deepEqual(await respondCalls(),[['respondWorkerApproval','Studio','item-worker-1','deny']])
     await pane.getByRole('button',{name:'ホーム',exact:true}).click()
     await pane.waitFor({state:'hidden'})
     // A linked local-integration approval answers in the pane too, with
     // its file list (the impact scope) already expanded.
     await page.evaluate(()=>window.workerPrompt({kind:'approval',requestId:'item-worker-3',workerId:'first',taskId:'d1',workerName:'default',toolName:'ローカル統合（今回のみ）',summary:'main fast-forward /demo manta/sample/d1 main bbb -> aaa',detail:'sample.ts\nsrc/foo.ts'}))
     await page.getByText(title,{exact:true}).first().click()
     const intCard=pane.locator('[data-item-worker-approval="item-worker-3"]')
     await intCard.waitFor()
     assert.ok((await intCard.innerText()).includes('sample.ts'))
     assert.ok((await intCard.innerText()).includes('bbb'))
     await intCard.getByRole('button',{name:'拒否',exact:true}).click()
     await intCard.waitFor({state:'detached'})
     assert.deepEqual((await respondCalls()).at(-1),['respondWorkerApproval','Studio','item-worker-3','deny'])
     await pane.getByRole('button',{name:'ホーム',exact:true}).click()
     await pane.waitFor({state:'hidden'})
     // An approval with no item link still lists in Needs you and answers there.
     await page.evaluate(()=>window.workerPrompt({kind:'approval',requestId:'item-worker-2',workerId:'w9',taskId:'d9',workerName:'other',toolName:'ローカル統合（今回のみ）',summary:'main fast-forward /demo',detail:'sample.ts'}))
     const row2=page.locator('[data-panel-ask="worker:approval:item-worker-2"]')
     await row2.waitFor()
     await row2.locator('button').first().click()
     const answer2=row2.locator('[data-panel-ask-answer]')
     await answer2.waitFor()
     assert.ok((await answer2.innerText()).includes('sample.ts'))
     await answer2.getByRole('button',{name:'許可',exact:true}).click()
     await row2.waitFor({state:'detached'})
     assert.deepEqual((await respondCalls()).at(-1),['respondWorkerApproval','Studio','item-worker-2','allow'])
   })
 }
 for(const [label,width,height] of [['normal',560,850],['narrow',240,720],['short',350,480]]){
   await check(label,async()=>{
     await open(width,height)
     const p=getPage()
     await p.getByText(title,{exact:true}).first().click()
     const pane=p.locator('[data-item-pane]')
     const comment=pane.getByLabel('コメント',{exact:true})
     await comment.waitFor()
     assert(await pane.locator('h2').evaluate(el=>{
       const r=el.getBoundingClientRect()
       return el.contains(document.elementFromPoint(r.left+16,r.top+7))
     }))
     assert(await pane.locator('[data-item-step=previous]').isDisabled())
     await comment.fill('変更案を確認しました。')
     await shot('item-'+label)
     await comment.press('Shift+Enter')
     assert((await comment.inputValue()).includes('\n'))
     await pane.locator('[data-item-step=next]').click()
     await pane.locator('[data-item-detail="2"]').waitFor()
     await pane.locator('[data-item-step=next]').press('Enter')
     await pane.locator('[data-item-detail="3"]').waitFor()
     assert(await pane.locator('[data-item-step=next]').isDisabled())
     assert(await pane.evaluate(el=>el===document.activeElement))
     await p.keyboard.press('Meta+Alt+ArrowUp')
     await pane.locator('[data-item-detail="2"]').waitFor()
     await p.keyboard.press('Meta+Alt+ArrowUp')
     await pane.locator('[data-item-detail="1"]').waitFor()
     assert.match(await comment.inputValue(),/確認しました/)
     await pane.getByLabel('リンク（URL や PR）').click()
     if(label==='normal')await shot('item-link')
     await p.getByRole('dialog').locator('input').fill('https://example.invalid/'+ 'details'.repeat(18))
     await p.keyboard.press('Enter')
     await p.getByRole('dialog').waitFor({state:'hidden'})
     await pane.getByLabel('ファイルを添付').click()
     await pane.getByText('デザイン案.png').waitFor()
     await comment.fill('日本語の長いコメントです。'.repeat(60))
     await shot('item-'+label+'-long')
     const geometry=await pane.evaluate(el=>[el.clientWidth,el.scrollWidth,el.querySelector('[data-item-detail]').clientHeight,el.querySelector('[data-item-stepper]').getBoundingClientRect().bottom])
     console.log(label,geometry)
     assert(geometry[0]===geometry[1] && geometry[2]>24 && geometry[3]<height)
     await pane.locator('button[aria-label^="状態"]').click()
     if(label==='normal')await shot('item-status')
     await p.getByRole('menuitem',{name:'待ちにする（理由つき）'}).click()
     await p.getByRole('dialog').locator('input').waitFor()
     await p.keyboard.press('Escape')
     await p.getByRole('dialog').waitFor({state:'hidden'})
     await comment.fill('')
     await pane.getByLabel('送信',{exact:true}).click()
     const call=await p.evaluate(()=>window.calls.find(c=>c[0]==='commentItem'))
     assert.equal(call[4][0].name,'デザイン案.png')
     await comment.fill('確認済みです')
     await comment.press('Enter')
     assert.equal((await p.evaluate(()=>window.calls.filter(c=>c[0]==='commentItem').at(-1)))[3],'確認済みです')
     await pane.getByRole('button',{name:'ホーム'}).click()
     await pane.waitFor({state:'hidden'})
     await p.getByText(title,{exact:true}).first().hover()
     await p.locator('[data-item-action=cancel]').first().click()
     await p.getByRole('dialog').locator('textarea').waitFor()
   })
 }
}
run().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>fs.rmSync(fake,{recursive:true,force:true}))
