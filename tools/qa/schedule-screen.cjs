// Run after npm run build. Only the dedicated Playwright Chromium headless shell is allowed.
// Set PLAYWRIGHT_CORE and HEADLESS_SHELL for installations outside the macOS Playwright cache.
const fs = require('node:fs')
const { join, resolve, basename } = require('node:path')
const { homedir, tmpdir } = require('node:os')
const assert = require('node:assert/strict')
const cache = join(homedir(), 'Library/Caches/ms-playwright')
const shell = process.env.HEADLESS_SHELL || join(cache, 'chromium_headless_shell-1255/chrome-headless-shell-mac-arm64/chrome-headless-shell')
assert.equal(basename(fs.realpathSync(shell)), 'chrome-headless-shell')
const core = process.env.PLAYWRIGHT_CORE || fs.readdirSync(join(cache,'.links')).map(name =>
  fs.readFileSync(join(cache,'.links',name),'utf8').trim()
).find(path => fs.existsSync(join(path,'browsers.json')) && require(join(path,'browsers.json')).browsers.some(
  b => b.name === 'chromium-headless-shell' && shell.includes('shell-'+b.revision)))
const {chromium} = require(core || 'playwright-core')
const out = resolve(process.argv[2] || 'out/schedule-check')
fs.mkdirSync(out, {recursive:true})
const fake = fs.mkdtempSync(join(tmpdir(),'manta-screens-'))
process.env.MANTA_HOME = process.env.HOME = fake
process.env.ELECTRON_OVERRIDE_DIST_PATH = fake
const load = require('jiti').createJiti(__filename, {fsCache:false})
const schedules = load('../../src/main/schedules.ts')
const bot = {...load('../../src/main/bots.ts').createBot({name:'Studio',agent:'codex'}),
  loginStatus:{loggedIn:true},identity:null,avatar:null,latestLine:null,firstRun:false}

function mocks({bot,width,language}) {
  const data = {
    listBots:[bot], listItems:{items:[],corruptCount:0}, getBotsEnabled:true,
    getPanelWidth:width, getSidebarWidth:220, getLanguage:{language,locale:language},
    getChatPermission:'ask', getHistory:[], getPermissionRules:[], getBotMemory:null,
    getHostAppearance:{theme:'dark',appFontFamily:'',reduceVisualEffects:true},
    getAgentAvailability:{available:true}, getBotAvatarData:null,
    getComposerCatalog:{models:[{id:'demo',label:'Demo model'}],efforts:[],modelChoice:null,commands:[],skills:[]}
  }
  window.manta = new Proxy({}, {get(_, key) {
    if (key.startsWith('on')) return () => () => {}
    return async (...args) => {
      if (['listSchedules','setSchedules','precheckSchedule'].includes(key)) return window.backend(key,...args)
      if (key in data) return data[key]
      if (key.startsWith('list')) return []
      return new Promise(()=>{})
    }
  }})
}

async function check(browser,language,width) {
  const ja = language === 'ja'
  const page = await browser.newPage({viewport:{width:width===0?1600:1280,height:850},colorScheme:'dark',locale:ja?'ja-JP':'en-US'})
  page.setDefaultTimeout(3500)
  const errors = []
  page.on('pageerror',e=>{errors.push(e.message);console.error(e.stack?.slice(0,360))})
  await page.route('**/*',route=>{
    const u=new URL(route.request().url())
    const file=resolve('out/renderer','.'+u.pathname)
    if(u.host!=='manta.invalid'||!file.startsWith(resolve('out/renderer')+'/'))return route.abort()
    return route.fulfill({path:file})
  })
  load('../../src/main/settings.ts').setLanguage(language)
  const checks=[]
  schedules.setBotSchedules(bot.name,[])
  await page.exposeFunction('backend',(key,name,input)=>{
    assert.equal(name,bot.name)
    if(key==='precheckSchedule'){
      const result=schedules.precheckSchedule(input)
      checks.push([input.trigger.kind,result.ok])
      return result
    }
    if(key==='setSchedules')return schedules.setBotSchedules(name,input)
    return schedules.listSchedules(name)
  })
  await page.addInitScript(mocks,{bot,width:width||350,language})
  const shot=async label=>{
    await page.mouse.move(1,1)
    await page.waitForTimeout(220)
    await page.screenshot({path:join(out,`${language}-${width||'wide'}-${label}.png`),animations:'disabled'})
  }
  try {
    await page.goto('https://manta.invalid/index.html')
    await page.locator('.composer textarea').first().waitFor()
    await page.waitForTimeout(320)
    if(width) await page.locator('[data-bot-panel-gear]').click()
    else {
      await page.getByRole('button',{name:ja?'設定':'Settings',exact:true}).first().click()
      await page.locator('.settings-view-shell aside').getByText(bot.name,{exact:true}).click()
    }
    await page.locator('[data-settings-page=schedules]').click()
    const form=page.locator('[data-schedule-form]').first()
    const name=form.getByPlaceholder(ja?'スケジュールの名前':'Schedule name')
    const prompt=form.getByPlaceholder(ja?'実行するプロンプト':'Prompt to run')
    const kind=form.getByRole('combobox').first()
    const submit=form.getByRole('button').last()
    const verify=form.getByRole('button',{name:ja?'検証':'Verify'})
    const choose=async (trigger,index)=>{
      await trigger.click()
      await page.getByRole('option').nth(index).click()
    }
    await name.waitFor()
    assert(await submit.isDisabled())
    await shot('daily')
    if(width===560){
      await page.setViewportSize({width:1280,height:457})
      await page.waitForTimeout(220)
      const button=await submit.boundingBox()
      assert(button.y+button.height<=425)
      await page.screenshot({path:join(out,language+'-reference.png'),clip:{x:720,y:0,width,height:425}})
      await page.setViewportSize({width:1280,height:850})
    }
    console.log(language,width,await form.boundingBox())
    await name.fill(ja?'毎朝の進捗確認':'Morning summary')
    await prompt.fill(ja?'進行中のタスクをまとめてください。':'Summarize the tasks in progress.')
    const measure=async scope=>{
      const problems=await scope.evaluate(el=>{
        const rect=el.getBoundingClientRect()
        return [...el.querySelectorAll('button, input, textarea, label, summary, [data-slot=select-value]')]
          .filter(node=>{
            const r=node.getBoundingClientRect()
            return r.width && (r.left<rect.left-1 || r.right>rect.right+1 ||
              node.scrollWidth>node.clientWidth+1 || (node.role==='combobox'&&!node.textContent.trim()))
          }).map(node=>[node.outerHTML.slice(0,95),node.clientWidth,node.scrollWidth])
      })
      assert.deepEqual(problems,[])
    }
    for(const [index,type] of ['interval','daily','weekdays','weekly','once','custom'].entries()){
      await choose(kind,index)
      if(type==='once') await form.locator('[type=datetime-local]').fill('2035-05-12T09:30')
      if(type==='custom') await form.locator('input[spellcheck=false]').fill('30 9 * * *')
      if(type==='weekly') await form.getByPlaceholder('Asia/Tokyo').fill('Asia/Tokyo')
      await verify.click()
      await form.getByRole('status').waitFor()
      assert.deepEqual(checks.at(-1),[type,true])
      await measure(form)
      if(type==='weekly'||type==='once')await shot(type)
    }
    const expression=form.locator('input[spellcheck=false]')
    await expression.fill('bad cron')
    await verify.click()
    await form.locator('[aria-invalid=true]').waitFor()
    await expression.fill('FREQ=DAILY;BYHOUR=9;BYMINUTE=30')
    await form.getByRole('status').waitFor()
    assert.deepEqual(checks.at(-1),['custom',true])
    await choose(kind,3)
    await form.locator('summary').click()
    const model=form.locator('details').getByRole('combobox').first()
    assert.equal(await model.innerText(),ja?'ボットのモデル':'Bot model')
    await shot('advanced')
    await measure(form)
    await submit.scrollIntoViewIfNeeded()
    if(width===240)await shot('delivery')
    await choose(model,1)
    await choose(form.locator('details').getByRole('combobox').nth(1),1)
    await choose(form.locator('details').getByRole('combobox').nth(2),1)
    await form.locator('details textarea').fill('--demo')
    await submit.click()
    const edit=page.getByRole('button',{name:ja?'編集':'Edit',exact:true}).first()
    await edit.waitFor()
    await edit.scrollIntoViewIfNeeded()
    await shot('saved')
    await edit.click()
    const dialog=page.getByRole('dialog').last()
    await dialog.locator('summary').click()
    await measure(dialog.locator('[data-schedule-form]'))
    assert.equal(await dialog.locator('details textarea').inputValue(),'--demo')
    const [saved]=schedules.listSchedules(bot.name)
    assert.equal(saved.model,'demo')
    assert.equal(saved.trigger.kind,'weekly')
    assert.equal(saved.timezone,'Asia/Tokyo')
    await choose(dialog.locator('details').getByRole('combobox').first(),0)
    await dialog.getByPlaceholder(ja?'スケジュールの名前':'Schedule name').fill('Updated')
    await shot('edit')
    await dialog.getByRole('button',{name:ja?'保存':'Save',exact:true}).click()
    await dialog.waitFor({state:'hidden'})
    const [updated]=schedules.listSchedules(bot.name)
    assert.equal(updated.id,saved.id)
    assert.equal(updated.name,'Updated')
    assert.equal(updated.missedRunGraceMinutes,30)
    assert.equal(updated.resultsTo,'none')
    assert.equal(updated.model,undefined)
    assert.deepEqual(errors,[])
  } catch(error) {
    await shot('failure')
    throw error
  } finally { await page.close() }
}
async function run(){
  const browser=await chromium.launch({executablePath:shell,headless:true,args:['--disable-background-networking','--disable-sync','--disable-extensions']})
  try {
    for(const language of ['ja','en'])for(const width of [560,240,350,0])await check(browser,language,width)
  } finally {await browser.close()}
}
run().catch(error=>{console.error(error);process.exitCode=1})
