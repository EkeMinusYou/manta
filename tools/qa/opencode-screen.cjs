// Run after npm run build. Only the dedicated Playwright Chromium headless shell is allowed.
// Set PLAYWRIGHT_CORE and HEADLESS_SHELL for installations outside the macOS Playwright cache.
const fs = require('node:fs')
const { join, resolve, basename } = require('node:path')
const { homedir } = require('node:os')
const assert = require('node:assert/strict')
const cache = join(homedir(), 'Library/Caches/ms-playwright')
const shell = process.env.HEADLESS_SHELL || join(cache, 'chromium_headless_shell-1255/chrome-headless-shell-mac-arm64/chrome-headless-shell')
assert.equal(basename(fs.realpathSync(shell)), 'chrome-headless-shell')
const core = process.env.PLAYWRIGHT_CORE || fs.readdirSync(join(cache,'.links')).map(name =>
  fs.readFileSync(join(cache,'.links',name),'utf8').trim()
).find(path => fs.existsSync(join(path,'browsers.json')) && require(join(path,'browsers.json')).browsers.some(
  b => b.name === 'chromium-headless-shell' && shell.includes('shell-'+b.revision)))
const {chromium} = require(core || 'playwright-core')

async function check() {
  const browser = await chromium.launch({ executablePath: shell, headless: true })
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
            const created = {...bot,...args[0],id:'new',folder:'new',loginStatus:{loggedIn:false}}
            data.listBots.push(created)
            return created
          }
          if (key === 'startLogin') {
            handlers.onLoginEvent({account:{provider:agent,name:'demo'},event:{type:'done',ok:false,
              message:'cd /tmp/demo && opencode auth login opencode-go --standalone'}})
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
      await page.getByLabel('新規ボットまたはグループ').click()
      await page.getByText('新規ボット',{exact:true}).click()
      await page.getByLabel('ボット名',{exact:true}).fill('New Go')
      await page.locator('.create-agent-picker-trigger').click()
      await page.locator('[data-create-agent-tab="opencode-go"]').click()
      assert.equal(await page.locator('[data-create-permission-row="full-access"]').count(),0)
      await page.locator('[data-create-model-row="opencode-go/kimi-k3"]').click()
      if (await page.locator('.create-agent-picker').isVisible()) await page.keyboard.press('Escape')
      await page.getByRole('button',{name:'作成',exact:true}).click()
      await page.getByRole('button',{name:'コマンドをコピー'}).waitFor()
      assert.match(await page.locator('[data-login-panel]').first().innerText(),/auth login opencode-go --standalone/)
      const created = await page.evaluate(()=>window.created)
      assert.equal(created.agent,'opencode-go')
      assert.equal(created.model,'opencode-go/kimi-k3')
      assert.equal(await page.locator('[data-login-panel] input').count(),0)
      console.log('PASS create bot and terminal-only login panel')
    } finally {
      await page.screenshot({path:'out/opencode-login.png'})
    }
  } finally { await browser.close() }
}
check().catch(error=>{console.error(error);process.exitCode=1})
