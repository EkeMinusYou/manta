// #114: an owner's item status change wakes the assignee bot in Home
// exactly once, after the write succeeds — never for a same-status
// set, a bot/host write, or a failed write, and never twice when the
// owner's comment/answer moves the item itself. After a cross-bot
// reassignment the wake follows the item to its new bot's Home (and
// only there), still exactly once.
const { test, after } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { join, resolve } = require('node:path')
fs.mkdirSync('out', { recursive: true })
const home = fs.mkdtempSync(resolve('out', 'item-owner-status-'))
after(() => fs.rmSync(home, { recursive: true, force: true }))
process.env.HOME = process.env.MANTA_HOME = home
// Alias electron like the other QA drivers: the package's binary may
// be absent in a fresh worktree, and the chain only needs app.getLocale().
const electronStub = join(home, 'electron.cjs')
fs.writeFileSync(electronStub, 'module.exports = { app: { getLocale: () => "ja-JP" } }')

const bot = {
  id: 'studio-id', name: 'Studio', folder: 'Studio', agent: 'codex', account: 'demo',
  permissionMode: 'own', createdAt: '2026-01-01T00:00:00.000Z'
}
const otherBot = {
  id: 'other-id', name: 'Other', folder: 'Other', agent: 'codex', account: 'demo',
  permissionMode: 'own', createdAt: '2026-01-01T00:00:00.000Z'
}
const fixtureBots = [bot, otherBot]

// The bot registry fixture only: prefer the real on-disk ledger
// (bot.json per bot folder, exactly what the app reads). Some
// sandboxes (the Manta worker Seatbelt) refuse creating a file
// named bot.json outright; there — and only there — serve the same
// two records from an in-memory ledger by intercepting the three
// fs reads the registry uses. ItemManager, the item store
// (items.jsonl) and every write path stay the real product code
// either way; no product permission is loosened for the test.
let useMemoryLedger = false
try {
  for (const fixtureBot of fixtureBots) {
    const dir = join(home, 'bots', fixtureBot.folder)
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(join(dir, 'bot.json'), JSON.stringify(fixtureBot))
  }
} catch {
  useMemoryLedger = true
}
if (useMemoryLedger) {
  const botJsonByPath = new Map(
    fixtureBots.map((fixtureBot) => [
      join(home, 'bots', fixtureBot.folder, 'bot.json'),
      JSON.stringify(fixtureBot)
    ])
  )
  const botsDir = join(home, 'bots')
  const origReadFileSync = fs.readFileSync
  const origExistsSync = fs.existsSync
  const origReaddirSync = fs.readdirSync
  fs.readFileSync = (path, ...args) => {
    const served = botJsonByPath.get(String(path))
    return served !== undefined ? served : origReadFileSync(path, ...args)
  }
  fs.existsSync = (path, ...args) =>
    botJsonByPath.has(String(path)) ? true : origExistsSync(path, ...args)
  fs.readdirSync = (path, ...args) =>
    String(path) === botsDir
      ? fixtureBots.map((fixtureBot) => ({
          name: fixtureBot.folder,
          isDirectory: () => true
        }))
      : origReaddirSync(path, ...args)
  for (const fixtureBot of fixtureBots) {
    fs.mkdirSync(join(home, 'bots', fixtureBot.folder), { recursive: true })
  }
}

const load = require('jiti').createJiti(__filename, {
  fsCache: false,
  alias: { electron: electronStub }
})
const { ItemManager, ownerItemActor, botItemActor } = load('../../src/main/items.ts')

const owner = ownerItemActor()
const botActor = botItemActor(bot)
let facts = []
const wakes = []
const manager = new ItemManager(
  { onWake: (target, item, text) => wakes.push({ target, item, text }) },
  { dispatches: () => facts }
)
const clear = () => {
  wakes.length = 0
}
const add = (title, status = 'working', extra = {}) =>
  manager.addItem(bot, botActor, { title, status, ...extra })

test('owner moving to Waiting wakes Home once with from/to and the wait note', () => {
  facts = [{ id: 'w1', status: 'running', task: 'linked work' }]
  const item = add('CI の結果待ち')
  manager.linkItem(bot, botActor, item.uid, 'dispatch:w1')
  clear()
  const updated = manager.setItem(bot, owner, item.uid, {
    status: 'waiting',
    note: 'CI の完了待ち'
  })
  assert.equal(updated.status, 'waiting')
  assert.equal(wakes.length, 1)
  assert.equal(wakes[0].target.name, bot.name)
  assert.equal(wakes[0].item.uid, item.uid)
  assert.match(wakes[0].text, new RegExp(`item #${item.number} — "CI の結果待ち" \\(from In progress to Waiting\\)`))
  assert.match(wakes[0].text, /Note: CI の完了待ち/)
  assert.match(wakes[0].text, /do not start work on it/)
  // The wake only queues a message: the linked running worker fact is untouched.
  assert.deepEqual(facts, [{ id: 'w1', status: 'running', task: 'linked work' }])
  assert.equal(new ItemManager().getItem(bot, item.uid).status, 'waiting')
})

test('same-status set and bot writes never wake', () => {
  const item = add('そのまま')
  clear()
  const before = manager.getItem(bot, item.uid)
  manager.setItem(bot, owner, item.uid, { status: 'working' })
  manager.setItem(bot, owner, item.uid, { status: 'waiting', note: 'x' })
  // The second call above did move it (one wake); reset the count, then
  // prove a same-status waiting set (even with a new note) adds nothing.
  assert.equal(wakes.length, 1)
  const waiting = manager.getItem(bot, item.uid)
  clear()
  manager.setItem(bot, owner, item.uid, { status: 'waiting', note: '別の理由' })
  assert.equal(wakes.length, 0)
  assert.equal(manager.getItem(bot, item.uid).version, waiting.version)
  manager.setItem(bot, botActor, item.uid, { status: 'working' })
  assert.equal(wakes.length, 0)
  assert.equal(manager.getItem(bot, item.uid).status, 'working')
  assert.notEqual(manager.getItem(bot, item.uid).version, before.version)
})

test('owner done with open work fails without a wake; done and cancel wake once each', () => {
  facts = [{ id: 'w2', status: 'running', task: 'busy' }]
  const item = add('閉じられる案件')
  manager.linkItem(bot, botActor, item.uid, 'dispatch:w2')
  clear()
  assert.throws(() => manager.doneItem(bot, owner, item.uid), /still has a working worker/)
  assert.equal(wakes.length, 0)
  assert.equal(manager.getItem(bot, item.uid).status, 'working')
  facts = []
  manager.doneItem(bot, owner, item.uid, { note: '終わり' })
  assert.equal(wakes.length, 1)
  assert.match(wakes[0].text, /your owner marked it Done/)
  assert.match(wakes[0].text, /\(from In progress to Done\)/)
  assert.match(wakes[0].text, /Note: 終わり/)
  assert.throws(() => manager.doneItem(bot, owner, item.uid), /already done/)
  assert.equal(wakes.length, 1)

  const other = add('やめる案件', 'planned')
  clear()
  manager.cancelItem(bot, owner, other.uid, { reason: '不要になった' })
  assert.equal(wakes.length, 1)
  assert.match(wakes[0].text, /your owner canceled it/)
  assert.match(wakes[0].text, /\(from Planned to Canceled\)/)
  assert.match(wakes[0].text, /Note: 不要になった/)
  assert.throws(() => manager.cancelItem(bot, owner, other.uid, { reason: 'x' }), /already canceled/)
  assert.equal(wakes.length, 1)
})

test('reopen wakes once; a failed Waiting move wakes never', () => {
  const item = add('戻す案件', 'planned')
  manager.cancelItem(bot, owner, item.uid, { reason: '一旦閉じる' })
  clear()
  const reopened = manager.setItem(bot, owner, item.uid, { status: 'planned' })
  assert.equal(reopened.status, 'planned')
  assert.equal(wakes.length, 1)
  assert.match(wakes[0].text, /reopened it as Planned/)
  assert.match(wakes[0].text, /\(from Canceled to Planned\)/)

  const waiting = add('理由なしでは待てない')
  clear()
  assert.throws(
    () => manager.setItem(bot, owner, waiting.uid, { status: 'waiting' }),
    /Waiting item needs its reason/
  )
  assert.equal(wakes.length, 0)
  assert.equal(manager.getItem(bot, waiting.uid).status, 'working')
})

test('an owner-assigned item changes silently: there is no bot to wake', () => {
  const item = manager.addItem(bot, botActor, {
    title: 'オーナーの案件',
    status: 'working',
    assignee: { kind: 'owner' }
  })
  clear()
  manager.setItem(bot, owner, item.uid, { status: 'planned' })
  assert.equal(manager.getItem(bot, item.uid).status, 'planned')
  assert.equal(wakes.length, 0)
})

test('a comment riding a status move lands in the same single wake', () => {
  const item = add('コメント同梱')
  clear()
  manager.setItem(bot, owner, item.uid, { status: 'planned', comment: '後でやる' })
  assert.equal(wakes.length, 1)
  assert.match(wakes[0].text, /\(from In progress to Planned\)/)
  assert.match(wakes[0].text, /Comment: 後でやる/)
})

test('owner comment and answer keep their single wake (no status double-fire)', () => {
  const plain = add('通常案件')
  clear()
  manager.commentItem(bot, owner, plain.uid, 'ひとこと')
  assert.equal(wakes.length, 1)
  assert.match(wakes[0].text, /your owner commented on item/)
  assert.equal(manager.getItem(bot, plain.uid).status, 'working')

  const asked = add('選んでほしい案件')
  manager.setItem(bot, botActor, asked.uid, {
    status: 'needs_you',
    ask: 'どちらにする？'
  })
  clear()
  manager.commentItem(bot, owner, asked.uid, 'A にする')
  assert.equal(wakes.length, 1)
  assert.match(wakes[0].text, /your owner answered item/)
  assert.doesNotMatch(wakes[0].text, /moved it to In progress/)
  assert.equal(manager.getItem(bot, asked.uid).status, 'working')

  const structured = add('選択肢の案件')
  manager.setItem(bot, botActor, structured.uid, {
    status: 'needs_you',
    ask: { questions: [{ prompt: 'どっち?', options: [{ label: 'A' }, { label: 'B' }] }] }
  })
  clear()
  manager.answerItem(bot, structured.uid, [{ picks: [1] }])
  assert.equal(wakes.length, 1)
  assert.match(wakes[0].text, /your owner answered item/)
  assert.equal(manager.getItem(bot, structured.uid).status, 'working')
})

test('the host usage-limit wait moves silently both ways', () => {
  const item = add('上限で待つ案件')
  clear()
  const waited = manager.usageLimitWait(bot, item.uid, 'リセットまで待機')
  assert.equal(waited.status, 'waiting')
  const back = manager.usageLimitWait(bot, item.uid, null)
  assert.equal(back.status, 'working')
  assert.equal(wakes.length, 0)
})

test('after a cross-bot reassignment the status wake follows the item to its new bot, once', () => {
  facts = []
  const item = add('引き継がれる案件')
  clear()
  const moved = manager.reassignItem(bot, owner, item.uid, {
    kind: 'bot',
    botId: otherBot.id,
    name: otherBot.name
  })
  // The handoff itself wakes the new bot exactly once, in its Home.
  assert.equal(wakes.length, 1)
  assert.equal(wakes[0].target.id, otherBot.id)
  assert.match(wakes[0].text, /reassigned this item to you/)
  assert.equal(typeof moved.number, 'number')
  assert.equal(manager.getItem(otherBot, item.uid).uid, item.uid)

  // The owner's status change now lands in the new bot's store and
  // wakes only the new bot, under the item's number there.
  clear()
  manager.setItem(otherBot, owner, item.uid, { status: 'waiting', note: '相手の返事待ち' })
  assert.equal(wakes.length, 1)
  assert.equal(wakes[0].target.id, otherBot.id)
  assert.match(
    wakes[0].text,
    new RegExp(`item #${moved.number} — "引き継がれる案件" \\(from In progress to Waiting\\)`)
  )
  assert.match(wakes[0].text, /Note: 相手の返事待ち/)

  // The old store no longer holds the item: a status write against
  // it fails and wakes nobody (no stale-store notification).
  clear()
  assert.throws(
    () => manager.setItem(bot, owner, item.uid, { status: 'planned' }),
    /is not in/
  )
  assert.equal(wakes.length, 0)

  // An owner comment in the new store still wakes only the new bot,
  // once, with the comment shape — no second status wake rides it.
  clear()
  manager.commentItem(otherBot, owner, item.uid, '新担当で確認して')
  assert.equal(wakes.length, 1)
  assert.equal(wakes[0].target.id, otherBot.id)
  assert.match(wakes[0].text, /your owner commented on item/)
  assert.doesNotMatch(wakes[0].text, /moved it to/)
})

test('a failing wake hook never breaks the durable status write', () => {
  let attempts = 0
  const fragile = new ItemManager(
    {
      onWake: () => {
        attempts += 1
        throw new Error('queue down')
      }
    },
    { dispatches: () => [] }
  )
  const item = fragile.addItem(bot, botActor, { title: 'キュー故障でも書く', status: 'working' })
  const updated = fragile.setItem(bot, owner, item.uid, { status: 'planned' })
  assert.equal(updated.status, 'planned')
  assert.equal(attempts, 1)
  assert.equal(fragile.getItem(bot, item.uid).status, 'planned')
})
