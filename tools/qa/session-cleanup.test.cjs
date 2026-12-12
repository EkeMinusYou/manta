// Exercise synchronous callbacks without starting a provider or an Electron window.
const { test, after } = require('node:test')
const assert = require('node:assert/strict')
const { mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const home = mkdtempSync(join(tmpdir(), 'manta-cleanup-'))
after(() => rmSync(home, { recursive: true, force: true }))
process.env.HOME = process.env.MANTA_HOME = home
const load = require('jiti').createJiti(__filename, { fsCache: false })
const { SessionManager } = load('../../src/main/sessions.ts')
const { WorkerManager } = load('../../src/main/workers.ts')
const { ASCII_CONTROLS } = load('../../src/main/ascii-controls.ts')
const { isValidBotName, validateModelId } = load('../../src/main/bots.ts')
const { redactBotText } = load('../../src/main/bot-import.ts')

test('bot names reject C0, DEL and C1, model ids reject ASCII controls and whitespace', () => {
  for (let code = 0; code <= 0xa0; code++) {
    const value = 'a' + String.fromCharCode(code) + 'b'
    const asciiControl = code < 32 || code === 127
    const forbidden = asciiControl || (code >= 128 && code <= 159) || code === 47 || code === 92
    assert.equal(isValidBotName(value), !forbidden, code.toString())
    assert.equal((value + value).replace(ASCII_CONTROLS, ' '), asciiControl ? 'a ba b' : value + value)
    if (asciiControl || code === 32 || code === 160) assert.throws(() => validateModelId(value))
    else assert.equal(validateModelId(value), value)
  }
  assert.equal(validateModelId(' β/🐳 '), 'β/🐳')
  assert.equal(isValidBotName('🐳'), true)
})

test('import strips URL credentials and queries without swallowing surrounding quotes', () => {
  const text = '"https://user:pass@example.com/path?x=y"'
  assert.equal(redactBotText(text).text, '"https://example.com/path?…"')
})

test('session cleanup ignores sessions and rounds created by callbacks during the same pass', () => {
  for (const action of ['refreshSessions', 'disposeBot']) {
    const manager = new SessionManager(() => {})
    const calls = []
    const late = { dispose: () => calls.push('late') }
    const groups = manager.groupSessions
    const turns = manager.groupTurns
    const nextTurn = { queue: [{ onSettled: () => calls.push('late turn') }] }
    groups.set('a\ngrp-old', { dispose() {
      calls.push('old')
      groups.set('a\ngrp-next', late)
    } })
    groups.set('ab\ngrp-other', late)
    turns.set('a\ngrp-old', { queue: [{ onSettled(result) {
      assert.equal(result.failed, true)
      calls.push('settled')
      turns.set('a\ngrp-next', nextTurn)
    } }] })
    manager[action]('a')
    assert.deepEqual(calls, ['old', 'settled'])
    assert.equal(groups.get('a\ngrp-next'), late)
    assert.equal(groups.get('ab\ngrp-other'), late)
    assert.equal(turns.get('a\ngrp-next'), nextTurn)
  }
})

test('worker prompt resolution only settles prompts present at entry', () => {
  const calls = []
  const prompt = { botName: 'a', taskId: 'task' }
  const manager = new WorkerManager(() => {}, {
    onPromptResolved(_, id) {
      calls.push(id)
      if (id === 'one') manager.pendingPrompts.set('late', { prompt })
    }
  })
  manager.pendingPrompts.set('one', { prompt, settleApproval: value => calls.push(value) })
  manager.pendingPrompts.set('two', { prompt, settleQuestion: value => calls.push(value) })
  manager.settlePromptsForTask('a', 'task')
  assert.deepEqual(calls, ['one', 'dismissed', 'two', null])
  assert.deepEqual([...manager.pendingPrompts.keys()], ['late'])
})

test('Claude cancellation leaves questions added during settlement for the next pass', () => {
  for (const action of ['stop', 'interruptTurn']) {
    const manager = new SessionManager(() => {})
    const session = manager.createSession({ id: 'a', name: 'a', agent: 'claude-code' }, () => {})
    session.turnActive = true
    session.pendingQuestions.set('old', { settle(value) {
      assert.equal(value, null)
      session.pendingQuestions.set('new', { settle: () => assert.fail('new question dropped') })
    } })
    session[action]()
    assert.deepEqual([...session.pendingQuestions.keys()], ['new'])
  }
})

test('Codex predictions read the current thread and connection at sample time', async () => {
  const manager = new SessionManager(() => {})
  const session = manager.createSession({ id: 'a', name: 'a', agent: 'codex' }, () => {})
  const sampler = session.prediction()
  const calls = []
  for (const id of ['first', 'fork']) {
    session.threadId = id
    session.peer = { call: async (method, params) => calls.push([id, method, params.threadId]) }
    await sampler.sample('turn')
  }
  assert.deepEqual(calls, [['first', 'thread/sample', 'first'], ['fork', 'thread/sample', 'fork']])
})
