// node --test tools/qa/schedule-restart-link.test.mjs
//
// A schedule run interrupted by an app restart is re-fired once as a
// continuation (batch L). #94: the continuation record names the
// interrupted run it continues (`continuedFromFiredAt`), so the
// history reads as one case — and the re-fire stays exactly once.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { rolldown } from 'rolldown'

const home = mkdtempSync(join(process.cwd(), '.schedule-link-test-'))
const originalHome = process.env.MANTA_HOME
process.env.MANTA_HOME = home
after(() => {
  if (originalHome === undefined) delete process.env.MANTA_HOME
  else process.env.MANTA_HOME = originalHome
  rmSync(home, { recursive: true, force: true })
})

const bundle = await rolldown({
  input: ['src/main/schedules.ts'],
  platform: 'node',
  external: ['electron', '@anthropic-ai/claude-agent-sdk']
})
await bundle.write({ dir: home, format: 'cjs', entryFileNames: '[name].cjs' })
await bundle.close()
const { Scheduler, loadScheduleRuns } = (await import(join(home, 'schedules.cjs'))).default

const bot = {
  id: 'sched', name: 'sched', folder: 'sched', agent: 'codex', account: 'demo',
  workers: [], paused: false
}
const folder = join(home, 'bots', 'sched')
mkdirSync(folder, { recursive: true })
const firedAt = '2026-01-01T00:00:00.000Z'
const now = new Date('2026-01-01T01:00:00.000Z')
writeFileSync(join(folder, 'schedules.json'), JSON.stringify([{
  id: 'nightly', name: 'nightly', prompt: 'collect facts', enabled: true,
  trigger: { kind: 'interval', everyMinutes: 60 }, createdAt: '2025-12-31T00:00:00.000Z',
  lastRunAt: firedAt, lastRunStatus: 'running', nextRunAt: '2026-01-01T02:00:00.000Z',
  lastThreadId: 'thread-original'
}]))

const fired = []
const sessions = {
  runScheduled: (_bot, _info, prompt, onSettled) => {
    fired.push({ prompt, onSettled })
    return 'thread-continuation'
  },
  deliverScheduleResult: () => {}
}
const scheduler = new Scheduler({
  sessions, listBots: () => [bot], getBot: () => bot, now: () => now, tickMs: 60_000
})

test('the interrupted run settles once and its continuation names it', () => {
  scheduler.start()
  try {
    assert.equal(fired.length, 1)
    // The continuation prompt override is a hardcoded literal (not
    // localized), so this form is locale-independent by construction.
    assert.match(fired[0].prompt, /再起動で中断された実行の継続/)
    let runs = loadScheduleRuns(bot.name)
    assert.equal(runs.length, 1)
    assert.equal(runs[0].status, 'failed')
    assert.equal(runs[0].firedAt, firedAt)
    // The detail is localized (t()); accept either catalog form.
    assert.match(runs[0].detail, /アプリの再起動で中断|Interrupted by an app restart\./)
    assert.match(runs[0].detail, /継続実行されました|The run continued after the restart\./)
    fired[0].onSettled('done', 'collected')
    runs = loadScheduleRuns(bot.name)
    assert.equal(runs.length, 2)
    const continuation = runs.find((run) => run.restartContinuation)
    assert.ok(continuation)
    assert.equal(continuation.status, 'done')
    assert.equal(continuation.continuedFromFiredAt, firedAt)
    assert.equal(continuation.threadId, 'thread-continuation')
  } finally {
    scheduler.stop()
  }
})

test('a second boot never re-fires the same interrupted run', () => {
  const again = new Scheduler({
    sessions, listBots: () => [bot], getBot: () => bot, now: () => now, tickMs: 60_000
  })
  again.start()
  try {
    assert.equal(fired.length, 1)
    assert.equal(loadScheduleRuns(bot.name).length, 2)
  } finally {
    again.stop()
  }
})
