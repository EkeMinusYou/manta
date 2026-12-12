const { test, after } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { join, resolve } = require('node:path')
fs.mkdirSync('out', { recursive: true })
const home = fs.mkdtempSync(resolve('out', 'item-history-'))
after(() => fs.rmSync(home, { recursive: true, force: true }))
process.env.HOME = process.env.MANTA_HOME = home
const load = require('jiti').createJiti(__filename, { fsCache: false })
const { ItemManager, ownerItemActor, botItemActor } = load('../../src/main/items.ts')
const { checkedItemAttachments, itemImageDataUrl, stageAttachmentData } = load(
  '../../src/main/attachments.ts'
)
const { itemActivity, itemWorkerApprovals, relatedTasks } = load('../../src/renderer/src/lib/item-activity.ts')
const { appendDelivery } = load('../../src/renderer/src/lib/home-delivery.ts')
const bot = { id: 'studio-id', name: 'Studio', folder: 'Studio', agent: 'codex', account: 'demo' }
fs.mkdirSync(join(home, 'bots', bot.name), { recursive: true })
fs.writeFileSync(join(home, 'bots', bot.name, 'bot.json'), JSON.stringify(bot))
const image = stageAttachmentData(bot.name, '案.png', Buffer.from('sample'))

test('only direct, regular staged images under the owner are previewable', () => {
  const rows = checkedItemAttachments(bot.name, [image, image])
  assert.deepEqual(rows, [image])
  assert.equal(itemImageDataUrl(bot.name, image.path), 'data:image/png;base64,c2FtcGxl')
  assert.equal(itemImageDataUrl('Other', image.path), null)
  const doc = stageAttachmentData(bot.name, 'file.svg', Buffer.from('test'))
  assert.equal(itemImageDataUrl(bot.name, doc.path), null)
  assert.equal(
    checkedItemAttachments(bot.name, [{ ...doc, mimeType: 'image/png' }])[0].mimeType,
    'image/svg+xml'
  )
  const link = image.path + '-alias.png'
  fs.symlinkSync(doc.path, link)
  assert.equal(itemImageDataUrl(bot.name, link), null)
  assert.throws(() => checkedItemAttachments(bot.name, [image, { ...image, path: link }]))
  assert.throws(() =>
    checkedItemAttachments(bot.name, [{ ...image, path: join(home, 'bots', bot.name, 'bot.json') }])
  )
})

test('old text comments, images, close, post while closed and reopen survive reread', () => {
  const manager = new ItemManager()
  const owner = ownerItemActor()
  const actor = botItemActor(bot)
  const { uid } = manager.addItem(bot, actor, { title: '記録', status: 'working', assignee: owner })
  manager.commentItem(bot, actor, uid, 'old comment')
  manager.doneItem(bot, actor, uid, { note: 'done' })
  manager.commentItem(bot, owner, uid, '', { attachments: checkedItemAttachments(bot.name, [image]) })
  assert.equal(manager.hasCommentImage(bot, uid, image.path), true)
  assert.equal(manager.hasCommentImage(bot, 'other', image.path), false)
  assert.equal(manager.hasCommentImage(bot, uid, 'unknown.png'), false)
  const closed = new ItemManager().showItem(bot, uid)
  assert.equal(closed.item.status, 'done')
  assert.equal(closed.events[1].data.text, 'old comment')
  assert.equal(closed.events.at(-1).data.images[0].path, image.path)
  manager.setItem(bot, owner, uid, { status: 'working' })
  const reopened = new ItemManager().showItem(bot, uid)
  assert.equal(reopened.item.status, 'working')
  assert.deepEqual(
    reopened.events.map((e) => e.kind),
    ['made', 'commented', 'status', 'commented', 'status']
  )
})

test('linked task, worker aliases, wake and comment project once in time order', () => {
  const item = {
    uid: 'a',
    number: 1,
    createdAt: 0,
    links: ['w', 'task'].map((ref) => ({ kind: 'dispatch', ref }))
  }
  const at = (n) => new Date(n * 1000).toISOString()
  const task = { id: 'task', workerId: 'w', createdAt: at(2), finishedAt: at(5), status: 'done' }
  const tasks = relatedTasks(item, [
    task,
    { ...task, id: 'other', workerId: 'other' },
    { ...task, id: 'x', discarded: true }
  ])
  assert.deepEqual(tasks, [task])
  const messages = []
  appendDelivery(messages, { at: at(1), text: '#1 確認' })
  appendDelivery(messages, { at: at(2), text: 'wake', itemWakeUid: 'a', itemWakeNumber: 1 })
  const reply = (time, text) => messages.push({ kind: 'message', role: 'assistant', at: at(time), text })
  reply(3, '対処')
  reply(4, '報告')
  appendDelivery(messages, { at: at(5), text: '別件 PR #1' })
  reply(6, '関係なし')
  appendDelivery(messages, { at: at(7), text: 'wake', itemWakeUid: 'b', itemWakeNumber: 1 })
  reply(8, '別項目')
  const note = { id: 'e2', at: 4000, kind: 'commented', actor: { kind: 'bot' }, data: { text: '報告' } }
  const events = [note, note, { id: 'e1', at: 2500, kind: 'linked', data: { link: item.links[0] } }]
  const rows = itemActivity(item, events, tasks, messages)
  assert.deepEqual(
    rows.map((r) => r.kind),
    ['chat', 'started', 'chat', 'event', 'finished']
  )
  assert.deepEqual(
    rows.filter((r) => r.kind === 'chat').map((r) => r.text),
    ['#1 確認', '対処']
  )
})

test('worker approvals match an item by task, by worker and via related tasks, never across bots', () => {
  const at = (n) => new Date(n * 1000).toISOString()
  const task = { id: 'task', workerId: 'w', createdAt: at(2), finishedAt: at(5), status: 'running' }
  const followUp = { ...task, id: 'task-2' }
  const asks = [
    { requestId: 'by-task', taskId: 'task', workerId: 'w' },
    { requestId: 'by-worker', taskId: 'task-2', workerId: 'w' },
    { requestId: 'unlinked', taskId: 'other', workerId: 'other' },
    { requestId: 'other-bot', taskId: 'task', workerId: 'w', botName: 'Other' },
    { requestId: 'no-ids' }
  ]
  const byTaskLink = { uid: 'a', number: 1, createdAt: 0, links: [{ kind: 'dispatch', ref: 'task' }] }
  const byWorkerLink = { uid: 'b', number: 2, createdAt: 0, links: [{ kind: 'dispatch', ref: 'w' }] }
  const unlinked = { uid: 'c', number: 3, createdAt: 0, links: [] }
  const ids = (rows) => rows.map((row) => row.requestId)
  // Without an owner scope every ref-matching ask counts (the single-bot
  // panel's asks carry no botName); the views always pass their owner.
  assert.deepEqual(ids(itemWorkerApprovals(byTaskLink, [task, followUp], asks)), ['by-task', 'by-worker', 'other-bot'])
  assert.deepEqual(ids(itemWorkerApprovals(byWorkerLink, [task, followUp], asks)), ['by-task', 'by-worker', 'other-bot'])
  assert.deepEqual(ids(itemWorkerApprovals(byTaskLink, [task, followUp], asks, 'Studio')), ['by-task', 'by-worker'])
  assert.deepEqual(ids(itemWorkerApprovals(byTaskLink, [task, followUp], asks, 'Other')), ['by-task', 'by-worker', 'other-bot'])
  assert.deepEqual(itemWorkerApprovals(unlinked, [task], asks), [])
  // A URL link never matches, and a discarded task contributes no aliases.
  const urlItem = { uid: 'd', number: 4, createdAt: 0, links: [{ kind: 'url', ref: 'task' }] }
  assert.deepEqual(itemWorkerApprovals(urlItem, [task], asks), [])
  const discarded = { ...task, discarded: true }
  // The link ref itself still matches; the discarded record adds no aliases.
  assert.deepEqual(ids(itemWorkerApprovals(byWorkerLink, [discarded], asks)), ['by-task', 'by-worker', 'other-bot'])
})

test('a legacy quoted chat suppresses one echo, not a later identical instruction', () => {
  const item = { uid: 'a', number: 1, createdAt: 0, links: [] }
  const messages = []
  for (const at of [1, 2]) appendDelivery(messages, { text: '#1 進めて', at: new Date(at).toISOString() })
  const event = {
    id: 'e1',
    kind: 'commented',
    actor: { kind: 'bot' },
    at: 1,
    data: { text: 'You said in chat: #1 進めて' }
  }
  assert.deepEqual(itemActivity(item, [event], [], messages).map(row => row.kind), ['event', 'chat'])
})
