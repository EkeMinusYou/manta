// node --test tools/qa/worker-done-report.test.mjs
// #147: a worker task settles done only on an explicit completion
// report (Orca's worker_done shape), judged provider-commonly in
// the settle path — never from turn end alone. Mock providers only;
// no real CLI, account, keychain, or additional worker beyond the
// fixture's own manager.
//
// The integration fixture replaces only the bot registry and the
// journal with in-memory/file stubs (via jiti aliases) and answers
// git rev-parse for the plain fixture folder itself: several
// sandboxes refuse to create bot.json/conversation.jsonl at all,
// which would otherwise block the whole suite before the real
// WorkerManager, runners, and judge ever run. The manager, the
// provider runners, and judgeWorkerReport are the real code.
import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { createJiti } from 'jiti'

// git rev-parse for this fixture's plain folders only (they live
// inside the repository, so a real git would find the parent repo
// and turn the placement into a worktree). Everything else delegates.
const realExecFile = childProcess.execFile
childProcess.execFile = (command, args, options, callback) => {
  const cb = typeof options === 'function' ? options : callback
  const target = Array.isArray(args) ? args[1] : undefined
  if (String(command).endsWith('git') && Array.isArray(args) && args.includes('rev-parse') &&
    typeof target === 'string' && target.includes('.done-test-')) {
    const err = Object.assign(new Error('git rev-parse failed'), {
      code: 128,
      stderr: 'fatal: not a git repository (or any of the parent directories): .git\n',
      stdout: ''
    })
    return cb(err, '', err.stderr)
  }
  return realExecFile(command, args, options, callback)
}
// Process-group kills are denied under some sandboxes; the mock
// providers also answer turn/interrupt, so swallowing a failed
// kill here never changes the judged outcome.
const realKill = process.kill.bind(process)
process.kill = (pid, signal) => {
  try { return realKill(pid, signal) } catch { return true }
}

const load = createJiti(import.meta.url, { fsCache: false })
const { judgeWorkerReport, workerDoneReportExcerpt } = load('../../src/main/worker-done.ts')

const MARKER = 'MANTA_DONE_01234567-89ab-cdef-0123-456789abcdef '
const COMMIT = 'MANTA_COMMIT_01234567-89ab-cdef-0123-456789abcdef '
const FOREIGN_COMMIT = 'MANTA_COMMIT_ffffffff-ffff-ffff-ffff-ffffffffffff '
const done = (outcome, summary) => MARKER + JSON.stringify({ outcome, summary })
const commit = message => COMMIT + JSON.stringify({ message })
const noAnnouncement = () => false
const startOnly = body => body.startsWith('STARTONLY')
const assertNoMarkers = text => assert.doesNotMatch(text, /MANTA_(DONE|COMMIT)_/)

test('a valid succeeded marker over a short substantive report settles done', () => {
  const judged = judgeWorkerReport('42\n' + done('succeeded', 'answer'), MARKER, noAnnouncement)
  assert.equal(judged.kind, 'succeeded')
  assert.equal(judged.body, '42')
  assert.equal(judged.hostCommitLine, undefined)
})

test('finished research with bad findings is succeeded when the worker says so', () => {
  const body = '調査結果: 問題を2件発見しました。詳細は本文のとおり。'
  const judged = judgeWorkerReport(body + '\n' + done('succeeded', 'found 2 problems'), MARKER, noAnnouncement)
  assert.equal(judged.kind, 'succeeded')
  assert.equal(judged.body, body)
})

test('failed and question markers preserve the report and name the reason, without internal markers', () => {
  const failed = judgeWorkerReport('リポジトリにアクセスできませんでした。\n' + done('failed', 'no repo access'), MARKER, noAnnouncement, COMMIT)
  assert.equal(failed.kind, 'failed')
  assert.match(failed.reason, /could not finish: no repo access/)
  assert.match(failed.body, /アクセスできませんでした/)
  assertNoMarkers(failed.body + '\n' + failed.reason)
  const question = judgeWorkerReport('どちらで進めますか？\n' + done('question', 'which option') + '\n' + commit('x'), MARKER, noAnnouncement, COMMIT)
  assert.equal(question.kind, 'question')
  assert.match(question.reason, /question for the bot or owner: which option/)
  assert.match(question.body, /進めますか/)
  assertNoMarkers(question.body + '\n' + question.reason)
})

test('turn end alone is incomplete: missing, foreign, malformed, and mid-body markers', () => {
  assert.equal(judgeWorkerReport('問題なし。', MARKER, noAnnouncement).kind, 'incomplete-no-marker')
  const foreign = judgeWorkerReport('問題なし。\nMANTA_DONE_other-task {"outcome":"succeeded","summary":"x"}', MARKER, noAnnouncement)
  assert.equal(foreign.kind, 'incomplete-no-marker')
  assert.equal(foreign.body, '問題なし。')
  assertNoMarkers(foreign.body)
  assert.equal(judgeWorkerReport('問題なし。\n' + MARKER + 'not json', MARKER, noAnnouncement).kind, 'incomplete-invalid-marker')
  assert.equal(judgeWorkerReport('問題なし。\n' + done('ok', 'x'), MARKER, noAnnouncement).kind, 'incomplete-invalid-marker')
  assert.equal(judgeWorkerReport('問題なし。\n' + MARKER + '{"outcome":"succeeded","summary":"x","sha":"y"}', MARKER, noAnnouncement).kind, 'incomplete-invalid-marker')
  const midBody = judgeWorkerReport(done('succeeded', 'x') + '\nline2\nline3', MARKER, noAnnouncement)
  assert.equal(midBody.kind, 'incomplete-invalid-marker')
  assertNoMarkers(midBody.body)
})

test('closing position is exact: arbitrary line, foreign commit, reverse order, and duplicates are invalid', () => {
  const arbitrary = judgeWorkerReport('問題なし。\n' + done('succeeded', 'x') + '\n追記行', MARKER, noAnnouncement, COMMIT)
  assert.equal(arbitrary.kind, 'incomplete-invalid-marker')
  assert.equal(arbitrary.body, '問題なし。\n追記行')
  assertNoMarkers(arbitrary.body + '\n' + arbitrary.reason)

  const foreignCommit = judgeWorkerReport('変更しました。\n' + done('succeeded', 'x') + '\n' + FOREIGN_COMMIT + '{"message":"x"}', MARKER, noAnnouncement, COMMIT)
  assert.equal(foreignCommit.kind, 'incomplete-invalid-marker')
  assertNoMarkers(foreignCommit.body + '\n' + foreignCommit.reason)

  const reversed = judgeWorkerReport('変更しました。\n' + commit('x') + '\n' + done('succeeded', 'x'), MARKER, noAnnouncement, COMMIT)
  assert.equal(reversed.kind, 'incomplete-invalid-marker')
  assert.equal(reversed.body, '変更しました。')
  assertNoMarkers(reversed.body + '\n' + reversed.reason)

  const duplicated = judgeWorkerReport('問題なし。\n' + done('succeeded', 'x') + '\n' + done('succeeded', 'y'), MARKER, noAnnouncement, COMMIT)
  assert.equal(duplicated.kind, 'incomplete-invalid-marker')
  assertNoMarkers(duplicated.body + '\n' + duplicated.reason)

  const duplicatedCommit = judgeWorkerReport('変更しました。\n' + done('succeeded', 'x') + '\n' + commit('x') + '\n' + commit('y'), MARKER, noAnnouncement, COMMIT)
  assert.equal(duplicatedCommit.kind, 'incomplete-invalid-marker')

  const reversedForeign = judgeWorkerReport('変更しました。\n' + FOREIGN_COMMIT + '{"message":"x"}\n' + done('succeeded', 'x'), MARKER, noAnnouncement)
  assert.equal(reversedForeign.kind, 'incomplete-invalid-marker')
  assertNoMarkers(reversedForeign.body + '\n' + reversedForeign.reason)
})

test('control lines never count as the report body: commit-only and start-plus-commit are incomplete', () => {
  const markerOnly = judgeWorkerReport(done('succeeded', 'x') + '\n' + commit('x'), MARKER, noAnnouncement, COMMIT)
  assert.equal(markerOnly.kind, 'incomplete-empty')
  assert.equal(markerOnly.body, '')
  assertNoMarkers(markerOnly.reason)

  const startWithCommit = judgeWorkerReport('STARTONLY now\n' + done('succeeded', 'x') + '\n' + commit('x'), MARKER, startOnly, COMMIT)
  assert.equal(startWithCommit.kind, 'incomplete-start-only')
  assert.equal(startWithCommit.body, 'STARTONLY now')

  const commitOnlyNoDone = judgeWorkerReport('問題なし。\n' + commit('x'), MARKER, noAnnouncement, COMMIT)
  assert.equal(commitOnlyNoDone.kind, 'incomplete-no-marker')
  assert.equal(commitOnlyNoDone.body, '問題なし。')
})

test('empty and start-announcement-only reports are incomplete even with a succeeded marker', () => {
  assert.equal(judgeWorkerReport('', MARKER, noAnnouncement).kind, 'incomplete-empty')
  assert.equal(judgeWorkerReport(done('succeeded', 'x'), MARKER, noAnnouncement).kind, 'incomplete-empty')
  const startOnlyMarked = judgeWorkerReport('STARTONLY now\n' + done('succeeded', 'x'), MARKER, startOnly)
  assert.equal(startOnlyMarked.kind, 'incomplete-start-only')
  assert.match(startOnlyMarked.reason, /only announces starting/)
  assert.equal(judgeWorkerReport('STARTONLY now', MARKER, startOnly).kind, 'incomplete-start-only')
})

test('a completion line before the genuine host-commit line closes the report and hands the line back', () => {
  const judged = judgeWorkerReport('変更しました。\n' + done('succeeded', 'changed') + '\n' + commit('s'), MARKER, noAnnouncement, COMMIT)
  assert.equal(judged.kind, 'succeeded')
  assert.equal(judged.body, '変更しました。')
  assert.equal(judged.hostCommitLine, commit('s'))
})

test('#160: a 205-character summary alone never fails an otherwise valid report', () => {
  const summary = '要約-' + 'あ'.repeat(200) + '末尾'
  assert.equal(summary.length, 205)
  const judged = judgeWorkerReport('本文です。\n' + done('succeeded', summary), MARKER, noAnnouncement)
  assert.equal(judged.kind, 'succeeded')
  assert.equal(judged.summary, summary)
  assert.equal(judged.body, '本文です。')
  // The former bound itself is untouched when a summary lands on it.
  const atBound = 'x'.repeat(200)
  const atJudged = judgeWorkerReport('42\n' + done('succeeded', atBound), MARKER, noAnnouncement)
  assert.equal(atJudged.kind, 'succeeded')
  assert.equal(atJudged.summary, atBound)
})

test('a longer Unicode summary is preserved whole — never cut — on every outcome', () => {
  const family = '👨‍👩‍👧‍👦'
  const summary = (family + '日本語の要約です。').repeat(60) + '末尾の印'
  assert.ok(summary.length > 1000)
  const succeeded = judgeWorkerReport('変更しました。\n' + done('succeeded', summary) + '\n' + commit('s'), MARKER, noAnnouncement, COMMIT)
  assert.equal(succeeded.kind, 'succeeded')
  assert.equal(succeeded.summary, summary)
  assert.ok(succeeded.summary.endsWith('末尾の印'))
  assert.equal(succeeded.body, '変更しました。')
  assert.equal(succeeded.hostCommitLine, commit('s'))

  const failed = judgeWorkerReport('できませんでした。\n' + done('failed', summary), MARKER, noAnnouncement)
  assert.equal(failed.kind, 'failed')
  assert.equal(failed.reason, `The worker reported that it could not finish: ${summary}`)
  const question = judgeWorkerReport('どちらで進めますか？\n' + done('question', summary) + '\n' + commit('q'), MARKER, noAnnouncement, COMMIT)
  assert.equal(question.kind, 'question')
  assert.equal(question.reason, `The worker ended with a question for the bot or owner: ${summary}`)
  assertNoMarkers(failed.reason + '\n' + question.reason)
})

test('length never rescues an otherwise invalid summary, body, or marker shape', () => {
  const long = 'x'.repeat(300)
  const invalid = (text, marker = MARKER, commitMarker) =>
    judgeWorkerReport(text, marker, noAnnouncement, commitMarker).kind
  // Whitespace-only and control characters are judged on the original value.
  assert.equal(invalid('問題なし。\n' + done('succeeded', ' '.repeat(300))), 'incomplete-invalid-marker')
  assert.equal(invalid('問題なし。\n' + done('succeeded', long + '\u0007')), 'incomplete-invalid-marker')
  assert.equal(invalid('問題なし。\n' + done('succeeded', long + '\t')), 'incomplete-invalid-marker')
  // Wrong types, extra keys, and bad outcomes stay invalid at any length.
  assert.equal(invalid('問題なし。\n' + MARKER + JSON.stringify({ outcome: 'succeeded', summary: [long] })), 'incomplete-invalid-marker')
  assert.equal(invalid('問題なし。\n' + MARKER + JSON.stringify({ outcome: 'succeeded', summary: long, sha: 'y' })), 'incomplete-invalid-marker')
  assert.equal(invalid('問題なし。\n' + done('ok', long)), 'incomplete-invalid-marker')
  // Duplicated markers and an empty body are not cured by a long summary either.
  assert.equal(invalid('問題なし。\n' + done('succeeded', long) + '\n' + done('succeeded', long), MARKER, COMMIT), 'incomplete-invalid-marker')
  assert.equal(invalid(done('succeeded', long), MARKER, COMMIT), 'incomplete-empty')
})

test('the report excerpt keeps the tail Home needs to judge an incomplete task', () => {
  const long = 'x'.repeat(3000)
  const excerpt = workerDoneReportExcerpt(long)
  assert.ok(excerpt.startsWith('…'))
  assert.equal(excerpt.length, 2001)
  assert.equal(workerDoneReportExcerpt('短い報告'), '短い報告')
})

// --- Integration through WorkerManager with mock providers ---

const BOTS_STUB = `
import { join } from 'node:path'
const registry = () => { globalThis.__doneStubBots ||= []; return globalThis.__doneStubBots }
export function __setBots(bots) { globalThis.__doneStubBots = [...bots] }
export function mantaHome() { return process.env.MANTA_HOME }
export function botsDir() { return join(mantaHome(), 'bots') }
export function botDir(name) {
  const bot = registry().find(b => b.name === name || b.id === name)
  return join(mantaHome(), 'bots', bot?.folder ?? name)
}
export function getBot(name) { return registry().find(b => b.name === name) ?? null }
export function getBotById(id) { return registry().find(b => b.id === id) ?? null }
export function listBots() { return [...registry()] }
export function botCliEnv(bot) {
  return { PATH: process.env.PATH, MANTA_SESSION_BOT_ID: bot.id, MANTA_CHAT: '', MANTA_LOOK_RUN: '' }
}
export function botLookAround() { return undefined }
export async function updateBotLookAround() {}
export function resolveBotFolder(name) { return registry().find(b => b.name === name)?.folder }
export function botItemsStaleDays() { return 30 }
export function validateModelId() { return true }
`

const JOURNAL_STUB = `
export class JournalIntegrityError extends Error {}
export function appendJournal() {}
export function loadJournal() { return [] }
export function loadSendQueue() { return { items: [] } }
export function loadPendingContinue() { return null }
export function loadProviderSession() { return null }
export function saveProviderSession() {}
export function archiveConversation() {}
export function copyJournalPrefixToThread() {}
export function rewindJournal() {}
export function repairJsonlTail() {}
export function isValidThreadId() { return false }
export function journalPath() { return '' }
export function sessionStatePath() { return '' }
export function latestAssistantLine() { return null }
export function loadHomeHistory() { return [] }
`

function fixture(t) {
  const home = mkdtempSync(join(process.cwd(), '.done-test-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  process.env.GIT_CEILING_DIRECTORIES = home
  process.env.MANTA_HOME = home
  delete process.env.MANTA_WORKER_ID
  delete process.env.MANTA_TASK_ID
  process.env.PATH = home + ':' + process.env.PATH
  const electron = join(home, 'electron.cjs')
  writeFileSync(electron, 'module.exports = {}')
  const botsStub = join(home, 'bots-stub.mjs')
  const journalStub = join(home, 'journal-stub.mjs')
  writeFileSync(botsStub, BOTS_STUB)
  writeFileSync(journalStub, JOURNAL_STUB)
  const jiti = createJiti(import.meta.url, {
    fsCache: false,
    alias: { electron, './bots': botsStub, './journal': journalStub }
  })
  const stubMod = jiti(botsStub)
  const { WorkerManager, workerBriefText } = jiti('../../src/main/workers.ts')
  const { OrchestrationServer } = jiti('../../src/main/orchestration-server.ts')
  // Mock Claude Agent SDK (the host's injection seam): the fake
  // `claude` binary only has to exist for resolveAgentBinary; the
  // scripted query answers from the scenario in the brief's last
  // line, closing with the exact marker the brief asked for when
  // the scenario calls for one.
  const { setClaudeAgentSdkLoader } = jiti('../../src/main/claude-sdk.ts')
  setClaudeAgentSdkLoader(async () => ({
    query: ({ prompt }) => {
      const text0 = String(prompt)
      const marker = (text0.match(/MANTA_DONE_[0-9a-f-]+ /) || [''])[0]
      const scenario = text0.trim().split('\n').at(-1)
      const replies = {
        'claude-short': '42\n' + marker + JSON.stringify({ outcome: 'succeeded', summary: 'answer' }),
        'claude-no-marker': '調査結果: 問題なし。'
      }
      const resultText = replies[scenario] ?? ''
      async function* stream() {
        yield { type: 'assistant', session_id: 'claude-sess', message: { content: [{ type: 'text', text: resultText }] } }
        yield { type: 'result', subtype: 'success', is_error: false, result: resultText, session_id: 'claude-sess' }
      }
      const iterable = stream()
      iterable.interrupt = async () => {}
      return iterable
    }
  }))
  writeFileSync(join(home, 'claude'), '#!/bin/sh\nexit 99\n', { mode: 0o755 })
  const plain = join(home, 'plain')
  mkdirSync(plain)
  mkdirSync(join(home, 'projects', 'bound'), { recursive: true })
  writeFileSync(join(home, 'projects', 'bound', 'project.json'),
    JSON.stringify({ name: 'bound', displayName: 'Bound', path: plain, kind: 'folder' }))
  const bot = {
    name: 'DoneBot', id: 'test-bot', folder: 'done-bot', agent: 'codex',
    account: 'fixture', workers: [], boundProject: 'bound'
  }
  const claudeBot = {
    name: 'ClaudeBot', id: 'claude-bot', folder: 'claude-bot', agent: 'claude-code',
    account: 'fixture', workers: [], boundProject: 'bound'
  }
  const goBot = {
    name: 'GoBot', id: 'go-bot', folder: 'go-bot', agent: 'opencode-go',
    account: 'fixture', workers: [], boundProject: 'bound'
  }
  stubMod.__setBots([bot, claudeBot, goBot])
  mkdirSync(join(home, 'accounts', 'opencode-go', 'fixture'), { recursive: true })
  let settled = Promise.withResolvers()
  const workers = new WorkerManager((_, task) => {
    if (task.status !== 'running') settled.resolve(task)
  })
  const server = new OrchestrationServer(workers)
  // Mock Codex app-server: replies from the scenario named by the
  // brief's last line, using the exact completion marker the host
  // brief asked for when the scenario calls for one.
  writeFileSync(join(home, 'codex'), `#!${process.execPath}
    const fs = require('node:fs')
    const send = value => console.log(JSON.stringify({ jsonrpc: '2.0', ...value }))
    require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
      const { id, method, params } = JSON.parse(line)
      if (id == null) return
      if (method === 'thread/start') return send({ id, result: { thread: { id: 'fixture' } } })
      const finishTurn = status => {
        send({ method: 'turn/completed', params: { turn: { id: 'turn', status } } })
        // Self-exit so the suite does not depend on the host being
        // able to kill the process group (some sandboxes deny it).
        setTimeout(() => process.exit(0), 100)
      }
      if (method === 'turn/interrupt') {
        send({ id, result: {} })
        return finishTurn('interrupted')
      }
      if (method !== 'turn/start') return send({ id, result: {} })
      const prompt = params.input[0].text
      const marker = (prompt.match(/MANTA_DONE_[0-9a-f-]+ /) || [''])[0]
      const scenario = prompt.trim().split('\\n').at(-1)
      const doneLineFor = outcome => marker + JSON.stringify({ outcome, summary: 'mock ' + outcome })
      const foreignCommit = 'MANTA_COMMIT_ffffffff-ffff-ffff-ffff-ffffffffffff ' + JSON.stringify({ message: 'x' })
      const replies = {
        'short-done': '42\\n' + doneLineFor('succeeded'),
        'research-done': '調査結果: 問題を2件発見しました。\\n' + doneLineFor('succeeded'),
        'no-marker': '調査結果: 問題なし。',
        'start-only': 'まずコードを確認します。\\n' + doneLineFor('succeeded'),
        'question-outcome': 'どちらで進めますか？\\n' + doneLineFor('question'),
        'failed-outcome': 'リポジトリにアクセスできませんでした。\\n' + doneLineFor('failed'),
        'empty': '',
        'marker-arbitrary': '調査結果: 問題なし。\\n' + doneLineFor('succeeded') + '\\n追記行',
        'marker-duplicate': '調査結果: 問題なし。\\n' + doneLineFor('succeeded') + '\\n' + doneLineFor('succeeded'),
        'marker-foreign-commit': '変更しました。\\n' + doneLineFor('succeeded') + '\\n' + foreignCommit,
        'reverse-foreign-commit': '変更しました。\\n' + foreignCommit + '\\n' + doneLineFor('succeeded')
      }
      send({ id, result: { turn: { id: 'turn' } } })
      if (scenario === 'hang') {
        fs.writeFileSync('started-hang', 'started')
        return
      }
      if (scenario === 'multi-chunk-done') {
        for (const delta of ['調査', '結果: ', '問題なし。\\n' + doneLineFor('succeeded')]) {
          send({ method: 'item/agentMessage/delta', params: { itemId: 'item', delta } })
        }
        return finishTurn('completed')
      }
      const text = replies[scenario]
      if (text === undefined) process.exit(4)
      send({ method: 'item/completed', params: { item: { id: 'item', type: 'agentMessage', text } } })
      finishTurn('completed')
    })
  `, { mode: 0o755 })
  // Mock OpenCode Go ACP server: same scenario protocol over
  // session/prompt, including a tool call between pre-tool speech
  // and the final report (the sliced final segment is judged).
  writeFileSync(join(home, 'opencode'), `#!${process.execPath}
    const send = value => console.log(JSON.stringify({ jsonrpc: '2.0', ...value }))
    const chunk = text => send({ method: 'session/update', params: { sessionId: 'sid',
      update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } } })
    const tool = () => send({ method: 'session/update', params: { sessionId: 'sid',
      update: { sessionUpdate: 'tool_call', toolCallId: 'tool-1' } } })
    require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
      const { id, method, params } = JSON.parse(line)
      if (id == null) return
      if (method === 'initialize') return send({ id, result: { agentInfo: { name: 'OpenCode', version: '2.5.1' } } })
      if (method === 'session/new' || method === 'session/load') return send({ id, result: { sessionId: 'sid' } })
      if (method === 'session/set_config_option') {
        return send({ id, result: { configOptions: [{ id: 'model', currentValue: params.value }] } })
      }
      if (method !== 'session/prompt') return send({ id, result: {} })
      const prompt = params.prompt[0].text
      const marker = (prompt.match(/MANTA_DONE_[0-9a-f-]+ /) || [''])[0]
      const doneLine = marker + JSON.stringify({ outcome: 'succeeded', summary: 'mock' })
      const scenario = prompt.trim().split('\\n').at(-1)
      if (scenario === 'acp-short') {
        chunk('まず確認します。'); tool(); chunk('42\\n' + doneLine)
      } else if (scenario === 'acp-marker-only') {
        chunk('確認しました。問題はありませんでした。'); tool(); chunk('\\n' + doneLine)
      } else if (scenario === 'acp-start-only') {
        chunk('確認しました。問題はありませんでした。'); tool(); chunk('まずコードを確認します。')
      } else if (scenario === 'acp-multi') {
        chunk('調'); chunk('査結果: '); chunk('問題なし。\\n' + doneLine)
      } else process.exit(4)
      send({ id, result: { stopReason: 'end_turn' } })
      setTimeout(() => process.exit(0), 100)
    })
  `, { mode: 0o755 })
  const start = async (scenario, botId = bot.id) => {
    settled = Promise.withResolvers()
    return server.dispatch({ method: 'worker.start', params: { botId, spec: scenario } })
  }
  const run = async scenario => {
    await start(scenario)
    return settled.promise
  }
  const runClaude = async scenario => {
    await start(scenario, claudeBot.id)
    return settled.promise
  }
  const runGo = async scenario => {
    await start(scenario, goBot.id)
    return settled.promise
  }
  return { home, plain, bot, server, workers, workerBriefText, run, runClaude, runGo, start, settledTask: () => settled.promise }
}

test('worker briefs ask every provider for the explicit completion line', async t => {
  const { workerBriefText, bot } = fixture(t)
  const marker = 'MANTA_DONE_01234567-89ab-cdef-0123-456789abcdef '
  for (const agent of ['codex', 'opencode-go', 'claude-code', 'antigravity']) {
    const text = workerBriefText({ ...bot, agent }, { id: 'wk', workerName: 'default', depth: 1 },
      { effectivePlacement: 'current', workdir: '/fixture' }, 'a task', undefined, undefined, marker)
    assert.match(text, /Completion report: ending your turn is not by itself completion/, agent)
    assert.ok(text.includes(marker + '{"outcome":"succeeded","summary":"<short summary>"}'), agent)
    assert.match(text, /A short report is fine/, agent)
    // #166: the brief carries no numeric summary length limit.
    assert.doesNotMatch(text, /200\s*(characters|chars|文字)/i, agent)
  }
})

test('mock Codex: a short explicit succeeded report settles done', async t => {
  const { run } = fixture(t)
  const short = await run('short-done')
  assert.equal(short.status, 'done', short.errorMessage)
  assert.equal(short.resultText, '42')
})

test('mock Codex: research findings and multi-chunk reports settle done with their text', async t => {
  const { run } = fixture(t)
  const research = await run('research-done')
  assert.equal(research.status, 'done', research.errorMessage)
  assert.match(research.resultText, /問題を2件発見/)
  const multi = await run('multi-chunk-done')
  assert.equal(multi.status, 'done', multi.errorMessage)
  assert.equal(multi.resultText, '調査結果: 問題なし。')
})

test('mock Claude SDK: explicit succeeded settles done; no marker is incomplete', async t => {
  const { runClaude } = fixture(t)
  const short = await runClaude('claude-short')
  assert.equal(short.status, 'done', short.errorMessage)
  assert.equal(short.resultText, '42')
  const missing = await runClaude('claude-no-marker')
  assert.equal(missing.status, 'failed')
  assert.match(missing.errorMessage, /without an explicit completion report/)
  assert.equal(missing.resultText, '調査結果: 問題なし。')
})

test('mock Go ACP: a short final report after a tool call settles done', async t => {
  const { runGo } = fixture(t)
  const short = await runGo('acp-short')
  assert.equal(short.status, 'done', short.errorMessage)
  assert.equal(short.resultText, '42')
  const multi = await runGo('acp-multi')
  assert.equal(multi.status, 'done', multi.errorMessage)
  assert.equal(multi.resultText, '調査結果: 問題なし。')
})

test('mock Go ACP: marker-only and start-only final reports are incomplete with text preserved', async t => {
  const { runGo } = fixture(t)
  const markerOnly = await runGo('acp-marker-only')
  assert.equal(markerOnly.status, 'failed', markerOnly.errorMessage)
  assert.match(markerOnly.errorMessage, /with no report text/)
  assert.equal(markerOnly.resultText, '')
  assertNoMarkers(markerOnly.errorMessage)

  const startOnlyTask = await runGo('acp-start-only')
  assert.equal(startOnlyTask.status, 'failed', startOnlyTask.errorMessage)
  assert.match(startOnlyTask.errorMessage, /only announcing that it was starting/)
  assert.equal(startOnlyTask.resultText, 'まずコードを確認します。')
  assert.doesNotMatch(startOnlyTask.errorMessage, /問題はありませんでした/)
})

test('mock Codex: no marker, start-only, empty, question, and failed never settle done', async t => {
  const { run } = fixture(t)
  const missing = await run('no-marker')
  assert.equal(missing.status, 'failed')
  assert.match(missing.errorMessage, /without an explicit completion report/)
  assert.match(missing.errorMessage, /問題なし/)
  assert.equal(missing.resultText, '調査結果: 問題なし。')

  const startOnlyTask = await run('start-only')
  assert.equal(startOnlyTask.status, 'failed')
  assert.match(startOnlyTask.errorMessage, /only announces starting/)

  const empty = await run('empty')
  assert.equal(empty.status, 'failed')
  assert.match(empty.errorMessage, /without reporting any result/)

  const question = await run('question-outcome')
  assert.equal(question.status, 'failed')
  assert.match(question.errorMessage, /question for the bot or owner/)
  assert.match(question.resultText, /進めますか/)
  assertNoMarkers(question.errorMessage + question.resultText)

  const failedOutcome = await run('failed-outcome')
  assert.equal(failedOutcome.status, 'failed')
  assert.match(failedOutcome.errorMessage, /could not finish/)
  assert.match(failedOutcome.resultText, /アクセスできませんでした/)
  assertNoMarkers(failedOutcome.errorMessage + failedOutcome.resultText)
})

test('mock Codex: misplaced, duplicated, and foreign-commit completion lines never settle done', async t => {
  const { run } = fixture(t)
  for (const scenario of ['marker-arbitrary', 'marker-duplicate', 'marker-foreign-commit', 'reverse-foreign-commit']) {
    const task = await run(scenario)
    assert.equal(task.status, 'failed', scenario)
    assert.match(task.errorMessage, /wrong position/, scenario)
    assertNoMarkers(task.errorMessage + task.resultText)
    assert.ok(task.resultText.length > 0, scenario)
  }
})

test('mock Codex: an interrupted run stays an interruption, not an incomplete report', async t => {
  const { start, settledTask, workers, plain, bot } = fixture(t)
  const running = await start('hang')
  for (let i = 0; i < 200 && !existsSync(join(plain, 'started-hang')); i++) {
    await new Promise(resolve => setTimeout(resolve, 25))
  }
  assert.ok(existsSync(join(plain, 'started-hang')), 'mock turn started')
  await workers.stopWorker(bot.name, running.worker.id)
  const stopped = await settledTask()
  assert.equal(stopped.status, 'failed')
  assert.match(stopped.errorMessage, /Stopped/)
  assert.doesNotMatch(stopped.errorMessage, /completion report|incomplete/)
  assert.equal(stopped.resultText, '')
})
