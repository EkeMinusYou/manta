// node --test tools/qa/side-chat.test.cjs
const { test, after } = require('node:test')
const assert = require('node:assert/strict')
const { mkdirSync, mkdtempSync, rmSync } = require('node:fs')
const { join } = require('node:path')
const home = mkdtempSync(join(require('node:os').tmpdir(), 'manta-side-'))
after(() => rmSync(home, { recursive: true, force: true }))
process.env.HOME = process.env.MANTA_HOME = home
const load = require('jiti').createJiti(__filename, { fsCache: false })
const { SessionManager } = load('../../src/main/sessions.ts')
const { appendJournal, loadJournal, loadProviderSession, saveProviderSession } = load('../../src/main/journal.ts')

function fixture(name, agent = 'codex') {
  mkdirSync(join(home, 'bots', name), { recursive: true })
  const bot = { id: name, name, agent }
  const events = []
  const sessions = new Map()
  const manager = new SessionManager((_, event) => events.push(event))
  manager.createSession = (owner, emit, scope) => {
    const session = {
      emit, scope, resumed: loadProviderSession(owner.name, scope),
      send() {}, dispose() {}
    }
    sessions.set(scope?.threadId ?? 'home', session)
    return session
  }
  return { manager, bot, sessions, events }
}

for (const [agent, field] of Object.entries({
  codex: 'codexThreadId', 'claude-code': 'claudeSessionId', antigravity: 'agyConversationId'
})) {
  test(agent + ' starts empty, then resumes only its own thread after restart', () => {
    const { bot, manager, sessions } = fixture(agent, agent)
    appendJournal(agent, { role: 'user', text: 'private', at: new Date().toISOString() })
    saveProviderSession(agent, { [field]: 'home-id' })
    const { id } = manager.createSideChat(bot)
    const scope = { threadId: id }
    assert.deepEqual(loadJournal(agent, scope), [])
    manager.sendChat(bot, id, 'side')
    assert.deepEqual(sessions.get(id).resumed, {})
    assert.equal(sessions.get(id).scope.dispatchChat.chatId, id)
    saveProviderSession(agent, { [field]: 'side-id' }, sessions.get(id).scope)
    const restarted = fixture(agent, agent)
    restarted.manager.sendChat(bot, id, 'again')
    assert.deepEqual(restarted.sessions.get(id).resumed, { [field]: 'side-id' })
    assert.deepEqual(loadProviderSession(agent), { [field]: 'home-id' })
    assert.deepEqual(loadJournal(agent).map(m => m.text), ['private'])
    assert.deepEqual(loadJournal(agent, scope).filter(m => m.role === 'user').map(m => m.text), ['side', 'again'])
  })
}

test('interleaved home and side deltas, disposed sessions and bot prefix isolation', () => {
  const { manager, bot, sessions, events } = fixture('Bot Two')
  manager.send(bot, 'home')
  const a = manager.createSideChat(bot).id
  const b = manager.createSideChat(bot).id
  manager.sendChat(bot, a, 'one')
  manager.sendChat(bot, b, 'two')
  manager.refreshSessions('Bot')
  for (const id of [a, 'home', b, a]) sessions.get(id).emit({ type: 'text', text: id })
  for (const id of [b, 'home', a]) sessions.get(id).emit({ type: 'turn_end' })
  assert.deepEqual(events.filter(e => e.type === 'text').map(e => e.chatId), [a, undefined, b, a])
  for (const id of [a, 'home', b]) {
    const rows = loadJournal(bot.name, id === 'home' ? undefined : { threadId: id })
    assert.deepEqual(rows.filter(m => m.role === 'assistant').map(m => m.text), [id === a ? a + a : id])
  }
  manager.disposeChat(bot.name, a)
  const count = events.length
  sessions.get(a).emit({ type: 'text', text: 'late' })
  sessions.get(a).emit({ type: 'turn_end' })
  assert.equal(events.length, count)
  for (const id of ['', 'unknown']) assert.throws(() => manager.sendChat(bot, id, 'bad'))
})

test('new home protects queued input and preserves legacy side history and fork seed', () => {
  const { manager, bot } = fixture('legacy')
  const scope = { threadId: manager.createSideChat(bot).id }
  const seed = { forkFromCodexThreadId: 'old' }
  saveProviderSession(bot.name, seed, scope)
  appendJournal(bot.name, { role: 'user', text: 'old' }, scope)
  saveProviderSession(bot.name, { codexThreadId: 'home' })
  const state = manager.stateFor(bot)
  state.queue.push({ text: 'queued' })
  assert.equal(manager.clearConversation(bot, true), false)
  assert.equal(state.queue.pop().text, 'queued')
  assert.equal(manager.clearConversation(bot, true), true)
  assert.deepEqual(loadProviderSession(bot.name), {})
  assert.deepEqual(loadProviderSession(bot.name, scope), seed)
  assert.equal(loadJournal(bot.name, scope)[0].text, 'old')
})

test('blank requests reuse only untouched tabs across restarts, never explicit chats or drafts', () => {
  const { manager, bot } = fixture('blank')
  const create = (protectedIds = []) => manager.createSideChat(bot, undefined, protectedIds).id
  const explicit = manager.createSideChat(bot).id
  const a = create()
  assert.notEqual(a, explicit)
  assert.equal(create(), a)
  assert.equal(fixture(bot.name).manager.createSideChat(bot, undefined, []).id, a)
  const b = create([a])
  assert.notEqual(a, b)
  assert.equal(create([a]), b)
  manager.sendChat(bot, b, 'first')
  assert.notEqual(create([a]), b)
  assert.notEqual(manager.createSideChat(bot, 'named', []).id, a)
})

test('no reuse of a journal, provider seed, renamed or configured chat', () => {
  const { renameBotChat, updateBotChatChoices } = load('../../src/main/chats.ts')
  const { manager, bot } = fixture('reserved')
  const create = () => manager.createSideChat(bot, undefined, []).id
  const ids = []
  for (const reserve of [
    id => appendJournal(bot.name, {role:'assistant',text:'prior'}, {threadId:id}),
    id => saveProviderSession(bot.name, {forkFromCodexThreadId:'legacy'}, {threadId:id}),
    id => renameBotChat(bot.name, id, 'Side chat 4'),
    id => updateBotChatChoices(bot.name, id, {model:'custom'}),
    id => manager.setChatModeChoice(bot, id, 'plan')
  ]) {
    const id = create()
    ids.push(id)
    reserve(id)
  }
  ids.push(create())
  assert.equal(new Set(ids).size, ids.length)
})
