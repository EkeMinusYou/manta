const { resolve } = require('node:path')
const assert = require('node:assert/strict')
const launchHeadlessShell = require('./headless-shell.cjs')

async function check() {
  const browser = await launchHeadlessShell()
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 820 } })
    page.setDefaultTimeout(4000)
    const errors = []
    page.on('pageerror', e => { errors.push(e.message); console.error(e.message) })
    await page.route('**/*', route => {
      const url = new URL(route.request().url())
      const file = resolve('out/renderer', '.' + url.pathname)
      if (url.host !== 'manta.invalid' || !file.startsWith(resolve('out/renderer') + '/')) return route.abort()
      return route.fulfill({ path: file })
    })
    await page.addInitScript(() => {
      Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.copied=text}}})
      const agent = 'opencode-go'
      const bot = { id:'go', name:'Go demo', folder:'go', agent, account:'demo',
        loginStatus:{loggedIn:true}, firstRun:false, permissionMode:'ask', purpose:'',
        workers:[], tools:[], notifications:{}, disabledSkills:[], skillProjects:[], model:null }
      const data = {
        getPermissionRules:[],getBotMemory:null,getLookAround:null,getMemoryUpkeep:null,listBots:[bot], getBotsEnabled:true, getPanelWidth:340, getSidebarWidth:220,
        getLanguage:{language:'ja',locale:'ja'}, getChatPermission:'ask', getHostAppearance:{theme:'dark'},
        getDefaultAgent:'codex',getHistory:[], listItems:{items:[],corruptCount:0},
        getComposerCatalog:{models:['opencode-go/kimi-k3','opencode-go/glm-5.3'].map(id=>({id,label:id})),
          efforts:[],modelChoice:null,commands:[],skills:[]}
      }
      const handlers = {}
      const system = '__opencode_system__'
      window.probes = 0
      window.starts = []
      window.logins = []
      window.ready = true
      const status = ok => ({loggedIn:ok,goCredential:ok?'console':undefined})
      const command = 'cd /tmp/demo && opencode auth login --standalone'
      window.manta = new Proxy({}, {get(_,key) {
        if (key.startsWith('on')) return fn => {handlers[key]=fn;return ()=>{}}
        return async (...args) => {
          if (key === 'setBotPermissionMode') {
            bot.permissionMode=args[1]
            return {...bot}
          }
          if (key === 'setSessionPermissionMode') { bot.goHomeOverride=window.goMode=args[1]; return }
          if (key === 'clearSessionPermissionMode') { delete bot.goHomeOverride; window.goMode=null; return }
          if (key === 'getAgentAvailability') {
            if (args[0] !== agent) return {installed:true}
            window.availabilityChecks = (window.availabilityChecks || 0) + 1
            return {installed:window.availabilityChecks>1}
          }
          if (key === 'checkDefaultOpenCode') {
            window.probes++
            if (window.zen) return {status:{loggedIn:false,goCredential:'console'},message:command}
            return {status:status(window.ready),message:window.ready?'':command}
          }
          if (key === 'kickoffBot') {
            const current = data.listBots.find(b=>b.name===args[0])
            window.starts.push([current.name,current.account,current.loginStatus.loggedIn])
            current.firstRun = false
            handlers.onSessionEvent({botName:current.name,event:{type:'text',text:'Ready '+current.name}})
            return
          }
          if (key === 'getModelCatalog') return args[0]===agent ? data.getComposerCatalog : {models:[],efforts:[]}
          if (key === 'createBot') {
            window.created = args[0]
            const account = args[0].account === '__opencode_create__' ? 'isolated' : args[0].account
            const created = {...bot,...args[0],account,id:account,folder:account,firstRun:true,loginStatus:status(account===system && window.ready)}
            data.listBots = [...data.listBots,created]
            return created
          }
          if (key === 'startLogin' || key === 'startAccountLogin') {
            const name = key === 'startLogin' ? data.listBots.find(b=>b.name===args[0]).account : args[0].name
            window.logins.push(name)
            const ok = name===system ? window.ready : !!window.managedReady
            data.listBots = data.listBots.map(b=>b.account===name?{...b,loginStatus:status(ok)}:b)
            handlers.onLoginEvent({account:{provider:agent,name},event:{type:'done',ok,status:status(ok),
              message:ok?'':command}})
            return
          }
          if (key in data) return data[key]
          if (key.startsWith('list')) return []
          if (key === 'setSessionModel') { data.getComposerCatalog.modelChoice = args[1]; return }
          if (key === 'sendMessage') {
            window.sent = args[1]
            handlers.onSessionEvent({botName:bot.name,event:{type:'text',text:'Go reply'}})
          }
          return new Promise(()=>{})
        }
      }})
    })
    await page.goto('https://manta.invalid/index.html')
    try {
      const chip = page.locator('.model-chip').first()
      await chip.click()
      await page.getByText('opencode-go/glm-5.3',{exact:true}).first().click()
      const input = page.locator('.composer textarea').first()
      await input.fill('Hello Go')
      await input.press('Enter')
      await page.waitForFunction(()=>window.sent==='Hello Go')
      await page.getByText('Go reply',{exact:true}).first().waitFor()
      assert.match(await chip.innerText(), /glm-5.3/)
      console.log('PASS OpenCode Go model selection, send and reply')
      await page.screenshot({path:'out/opencode-go.png'})
      await page.locator('.permission-chip').click()
      const workspace=page.getByRole('menuitemradio',{name:/Workspace access/})
      const choices=['ask','workspace','full-access']
      assert.equal(await page.getByRole('menuitemradio').count(),3)
      assert.match(await workspace.innerText(),/隔離できない場合/)
      await page.screenshot({path:'out/go-workspace-home.png'})
      await workspace.click()
      await page.waitForFunction(()=>window.goMode==='workspace')
      await page.locator('.permission-chip').filter({hasText:'Workspace access'}).click()
      const full=page.getByRole('menuitemradio',{name:/Full access/})
      assert.match(await full.innerText(),/機密情報.*作業先外.*シェル/)
      await page.screenshot({path:'out/go-full-home.png'})
      await full.click()
      await page.waitForFunction(()=>window.goMode==='full-access')
      await page.locator('.permission-chip').filter({hasText:'Full access'}).waitFor()
      await page.locator('.permission-chip').click()
      await page.getByText('ボットの設定に戻す',{exact:true}).click()
      await page.waitForFunction(()=>window.goMode===null)
      await page.locator('[data-bot-panel-gear]').click()
      await page.locator('[data-settings-page=permissions]').click()
      await page.locator('[data-permission-choice=workspace]').waitFor()
      assert.deepEqual(await page.locator('[data-permission-choice]').evaluateAll(rows=>rows.map(row=>row.dataset.permissionChoice)),choices)
      await page.locator('[data-permission-choice=workspace]').click()
      await page.locator('[data-permission-choice=workspace][aria-checked=true]').waitFor()
      await page.screenshot({path:'out/go-workspace-bot.png'})
      const row=page.locator('[data-permission-choice="full-access"]')
      await row.click()
      await page.locator('[data-permission-choice="full-access"][aria-checked=true]').waitFor()
      await page.screenshot({path:'out/go-full-bot.png'})
      await page.locator('[data-permission-choice=ask]').click()
      await page.locator('[data-permission-choice=ask][aria-checked=true]').waitFor()
      await page.locator("[data-bot-settings-back]").click()
      await page.locator("[data-bot-settings-back]").click()
      const card = page.locator('[data-default-opencode]')
      const settings = async () => {
        const count = await page.evaluate(()=>window.probes)
        await page.getByRole('button',{name:'設定',exact:true}).first().click()
        await card.evaluate(el=>el.scrollIntoView({block:'center'}))
        await page.waitForFunction(n=>window.probes>n,count)
      }
      const ready = async () => {
        await card.getByText('OpenCode Go を利用できます',{exact:true}).waitFor()
        assert.equal(await card.locator('details,code,input').count(),0)
        assert.doesNotMatch(await card.locator('..').innerText(),/アカウントはまだありません|auth login|キー用/)
      }
      await settings()
      await ready()
      await card.getByText('認証を再確認').click()
      await page.waitForFunction(()=>window.probes===2)
      await ready()
      await card.locator('..').screenshot({path:'out/go-ready.png'})
      await page.getByText('チャットに戻る',{exact:true}).click()
      await page.evaluate(()=>{window.ready=false})
      await settings()
      await card.getByText('未ログイン',{exact:true}).waitFor()
      assert.doesNotMatch(await card.innerText(),/キー用|auth login|コマンドをコピー/)
      await card.locator('..').screenshot({path:'out/go-signed-out.png'})
      await card.getByText('ログイン手順を表示').click()
      await card.getByText('コマンドをコピー',{exact:true}).click()
      assert.match(await page.evaluate(()=>window.copied),/auth login --standalone$/)
      assert.doesNotMatch(await card.innerText(),/キー用|auth login/)
      await card.getByText('Go キーを使う（任意）').click()
      await card.getByRole('button',{name:/キー用コマンド/}).click()
      assert.match(await page.evaluate(()=>window.copied),/auth login opencode-go --standalone$/)
      await page.evaluate(()=>{window.zen=true})
      await card.getByText('認証を再確認').click()
      await card.getByText(/Go モデルがありません/).waitFor()
      assert.equal(await card.getByText('OpenCode Go でボットを作成').count(),0)
      await page.evaluate(()=>{window.ready=true;window.zen=false})
      await card.getByText('認証を再確認').click()
      await ready()
      await card.getByText('OpenCode Go でボットを作成').click()
      await page.getByLabel('ボット名',{exact:true}).fill('New Go')
      await page.getByText('通常の OpenCode',{exact:true}).last().waitFor()
      await page.screenshot({path:'out/go-create.png'})
      await page.getByRole('button',{name:'作成',exact:true}).click()
      await page.waitForFunction(()=>window.starts.length>0)
      assert.deepEqual(await page.evaluate(()=>window.starts),[['New Go','__opencode_system__',true]])
      assert.deepEqual(await page.evaluate(()=>window.logins),[])
      assert.equal(await page.evaluate(()=>window.created.agent),'opencode-go')
      assert.equal(await page.evaluate(()=>window.created.permissionMode),'ask')
      assert.equal(await page.evaluate(()=>window.created.account),'__opencode_system__')
      await settings()
      await ready()
      await card.locator('..').screenshot({path:'out/go-existing.png'})
      await card.getByText('「New Go」を開く').click()
      await card.waitFor({state:'hidden'})
      await page.screenshot({path:'out/go-open.png'})
      console.log('PASS first check, recheck, settings reopen, optional steps, create, startup, open')
      await page.getByLabel('新規ボットまたはグループ').click()
      await page.getByText('新規ボット',{exact:true}).click()
      await page.getByLabel('ボット名',{exact:true}).fill('Isolated Go')
      await page.locator('.create-agent-picker-trigger').click()
      await page.locator('[data-create-agent-tab="opencode-go"]').click()
      await page.locator('.create-agent-picker').getByRole('button',{name:/権限/}).click()
      await page.locator('[data-create-permission-row=workspace]').waitFor()
      assert.deepEqual(await page.locator('[data-create-permission-row]').evaluateAll(rows=>rows.map(row=>row.dataset.createPermissionRow)),choices)
      await page.locator('[data-create-permission-row=workspace]').click()
      await page.screenshot({path:'out/go-workspace-create.png'})
      await page.locator('[data-create-permission-row="full-access"]').click()
      await page.screenshot({path:'out/go-full-create.png'})
      await page.locator('[data-create-model-row="opencode-go/kimi-k3"]').click()
      if (await page.locator('.create-agent-picker').isVisible()) await page.keyboard.press('Escape')
      await page.getByText('通常の OpenCode',{exact:true}).last().click()
      await page.getByText('新しい専用アカウント',{exact:true}).last().click()
      assert.equal(await page.getByRole('alert').filter({hasText:'機密情報'}).count(),0)
      await page.locator('.create-agent-picker-trigger').click()
      if (!await page.locator('[data-create-permission-row=ask]').isVisible()) {
        await page.locator('.create-agent-picker').getByRole('button',{name:/権限/}).click()
      }
      await page.locator('[data-create-permission-row=workspace]').waitFor()
      assert.deepEqual(await page.locator('[data-create-permission-row]').evaluateAll(rows=>rows.map(row=>row.dataset.createPermissionRow)),choices)
      await page.locator('[data-create-permission-row=workspace]').click()
      await page.screenshot({path:'out/go-workspace-create.png'})
      await page.locator('[data-create-permission-row="full-access"]').click()
      await page.keyboard.press('Escape')
      await page.getByRole('alert').filter({hasText:'機密情報'}).waitFor()
      await page.getByRole('button',{name:'作成',exact:true}).click()
      const panel = page.locator('[data-login-panel]')
      await panel.getByText('ログイン手順を表示').waitFor()
      assert.equal(await page.evaluate(()=>window.created.permissionMode),'full-access')
      assert.equal(await page.evaluate(()=>window.created.goFullAccess),true)
      assert.deepEqual(await page.evaluate(()=>window.logins),['isolated'])
      assert.equal(await page.evaluate(()=>window.starts.length),1)
      assert.equal(await panel.locator('input').count(),0)
      await page.screenshot({path:'out/opencode-login.png'})
      await page.evaluate(()=>{window.managedReady=true})
      await panel.getByText('認証を再確認').click()
      await panel.waitFor({state:'hidden'})
      await page.waitForFunction(()=>window.starts.length===2)
      assert.deepEqual(await page.evaluate(()=>window.starts[1]),['Isolated Go','isolated',true])
      await settings()
      await ready()
      assert.doesNotMatch(await card.innerText(),/Isolated Go/)
      assert.deepEqual(errors,[])
      console.log('PASS isolated login, no early kickoff, successful recheck closes steps')
    } finally {
      await page.screenshot({path:'out/opencode-settings.png'})
    }
  } finally { await browser.close() }
}
check().catch(error=>{console.error(error);process.exitCode=1})
