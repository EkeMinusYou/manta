const { resolve } = require('node:path')
const assert = require('node:assert/strict')
const launchHeadlessShell = require('./headless-shell.cjs')

async function check() {
  const browser = await launchHeadlessShell()
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 820 } })
    page.setDefaultTimeout(4000)
    page.on('pageerror', e => console.error(e.message))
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
        getAgentAvailability:{installed:true}, getHistory:[], listItems:{items:[],corruptCount:0},
        getComposerCatalog:{models:['opencode-go/kimi-k3','opencode-go/glm-5.3'].map(id=>({id,label:id})),
          efforts:[],modelChoice:null,commands:[],skills:[]}
      }
      const handlers = {}
      window.manta = new Proxy({}, {get(_,key) {
        if (key.startsWith('on')) return fn => {handlers[key]=fn;return ()=>{}}
        return async (...args) => {
          if (key === 'getModelCatalog') return args[0]===agent ? data.getComposerCatalog : {models:[],efforts:[]}
          if (key === 'createBot') {
            window.created = args[0]
            const account = args[0].account === '__opencode_create__' ? 'isolated' : args[0].account
            const created = {...bot,...args[0],account,id:account,folder:account,loginStatus:{loggedIn:false}}
            data.listBots.push(created)
            return created
          }
          if (key === 'startLogin' || key === 'startAccountLogin') {
            const name = key === 'startLogin' ? data.listBots.at(-1).account : args[0].name
            window.checkedAccount = name
            const ok = !!window.checked
            window.checked = true
            handlers.onLoginEvent({account:{provider:agent,name},event:{type:'done',ok,status:{loggedIn:ok,goCredential:'console'},
              message:'cd /tmp/demo && opencode auth login --standalone'}})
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
      for (const managed of [false,true]) {
        await page.evaluate(()=>{window.checked=false})
        await page.getByLabel('新規ボットまたはグループ').click()
        await page.getByText('新規ボット',{exact:true}).click()
        await page.getByLabel('ボット名',{exact:true}).fill(managed?'Isolated Go':'New Go')
        await page.locator('.create-agent-picker-trigger').click()
        await page.locator('[data-create-agent-tab="opencode-go"]').click()
        assert.equal(await page.locator('[data-create-permission-row="full-access"]').count(),0)
        await page.locator('[data-create-model-row="opencode-go/kimi-k3"]').click()
        if (await page.locator('.create-agent-picker').isVisible()) await page.keyboard.press('Escape')
        const account = page.getByText('通常の OpenCode',{exact:true}).last()
        await account.waitFor()
        if (managed) {
          await account.click()
          await page.getByText('新しい専用アカウント',{exact:true}).last().click()
        }
        await page.getByRole('button',{name:'作成',exact:true}).click()
        await page.getByRole('button',{name:'コマンドをコピー',exact:true}).waitFor()
        assert.match(await page.locator('[data-login-panel]').first().innerText(),/auth login --standalone/)
        const created = await page.evaluate(()=>window.created)
        assert.equal(created.agent,'opencode-go')
        assert.equal(created.model,'opencode-go/kimi-k3')
        assert.equal(await page.locator('[data-login-panel] input').count(),0)
        assert.equal(created.account,managed?'__opencode_create__':'__opencode_system__')
        await page.getByText(/Go モデルがありません/).first().waitFor()
        await page.getByRole('button',{name:'コマンドをコピー',exact:true}).click()
        assert.match(await page.evaluate(()=>window.copied),/auth login --standalone$/)
        await page.getByRole('button',{name:/キー用コマンド/}).first().click()
        assert.match(await page.evaluate(()=>window.copied),/auth login opencode-go --standalone$/)
        await page.getByRole('button',{name:'認証を再確認'}).first().click()
        await page.getByText('OpenCode アカウントで Go を確認しました。').first().waitFor()
        console.log('PASS create, Console login, recheck, optional key, managed=' + managed)
      }
      await page.screenshot({path:'out/opencode-login.png'})
      await page.getByRole('button',{name:'設定',exact:true}).first().click()
      await page.getByRole('button',{name:'通常の OpenCode のログインを確認'}).click()
      await page.waitForFunction(()=>window.checkedAccount==='__opencode_system__')
      console.log('PASS settings normal OpenCode login')
    } finally {
      await page.screenshot({path:'out/opencode-settings.png'})
    }
  } finally { await browser.close() }
}
check().catch(error=>{console.error(error);process.exitCode=1})
