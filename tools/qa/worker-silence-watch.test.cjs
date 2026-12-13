// node --test tools/qa/worker-silence-watch.test.cjs
//
// #150: a bot-launched worker with no output/tool progress for 15
// continuous minutes is reported once to its bot's Home (Orca's
// chat-worker-model-wait, adapted — see worker-silence-watch.ts).
// A fake clock + mock delivery port drive every case: the 15-minute
// boundary, activity resets (mid-stretch and after a report),
// approval/question waiting (announced and read live), task end /
// stop / dispose / restart suppression, a refused delivery's retry,
// and independent stretches per task. No real notification is sent.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')

const load = require('jiti').createJiti(__filename, { fsCache: false })
const {
  WORKER_SILENCE_MS,
  WorkerSilenceWatch,
  workerSilenceNoticeText
} = load('../../src/main/worker-silence-watch.ts')

const MIN = 60_000

class FakeClock {
  constructor() {
    this.nowMs = 1_800_000_000_000
    this.timers = []
    this.seq = 0
  }
  now = () => this.nowMs
  setTimer = (run, delayMs) => {
    const timer = { id: ++this.seq, at: this.nowMs + delayMs, run, cancelled: false }
    this.timers.push(timer)
    return () => {
      timer.cancelled = true
    }
  }
  advance(ms) {
    const target = this.nowMs + ms
    for (;;) {
      const due = this.timers
        .filter((t) => !t.cancelled && t.at <= target)
        .sort((a, b) => a.at - b.at || a.id - b.id)[0]
      if (!due) break
      due.cancelled = true
      this.nowMs = due.at
      due.run()
    }
    this.nowMs = target
  }
  pending() {
    return this.timers.filter((t) => !t.cancelled).length
  }
}

const target = (patch = {}) => ({
  botId: 'bot-1',
  botName: 'bot',
  workerId: 'wk-1',
  workerName: 'default',
  taskId: 'w-1',
  ...patch
})

function harness(deps = {}) {
  const clock = new FakeClock()
  const delivered = []
  const attempts = []
  const watch = new WorkerSilenceWatch({
    deliver: (notice) => {
      attempts.push(notice)
      const ok = deps.deliver ? deps.deliver(notice, attempts.length) : true
      if (ok) delivered.push(notice)
      return ok
    },
    ...(deps.isRunning ? { isRunning: deps.isRunning } : {}),
    ...(deps.isWaiting ? { isWaiting: deps.isWaiting } : {}),
    now: clock.now,
    setTimer: clock.setTimer
  })
  return { clock, delivered, attempts, watch }
}

test('the limit is fifteen continuous minutes, fired on the boundary', () => {
  assert.equal(WORKER_SILENCE_MS, 15 * MIN)
  const { clock, delivered, watch } = harness()
  watch.begin(target())
  clock.advance(15 * MIN - 1)
  assert.equal(delivered.length, 0)
  clock.advance(1)
  assert.equal(delivered.length, 1)
  const notice = delivered[0]
  assert.equal(notice.taskId, 'w-1')
  assert.equal(notice.workerId, 'wk-1')
  assert.equal(notice.workerName, 'default')
  assert.equal(notice.waitedMs, 15 * MIN)
  assert.match(notice.stretchKey, /^w-1:/)
})

test('the same silence is reported once, however long it runs on', () => {
  const { clock, delivered, watch } = harness()
  watch.begin(target())
  clock.advance(15 * MIN)
  assert.equal(delivered.length, 1)
  clock.advance(120 * MIN)
  assert.equal(delivered.length, 1)
})

test('activity resets the clock mid-stretch (the old deadline rearms, never fires)', () => {
  const { clock, delivered, watch } = harness()
  watch.begin(target())
  clock.advance(10 * MIN)
  watch.noteActivity('w-1')
  clock.advance(5 * MIN) // the original 15-minute deadline passes quietly
  assert.equal(delivered.length, 0)
  clock.advance(10 * MIN - 1)
  assert.equal(delivered.length, 0)
  clock.advance(1)
  assert.equal(delivered.length, 1)
  assert.equal(delivered[0].waitedMs, 15 * MIN)
})

test('activity after a report starts a new stretch that may be reported again', () => {
  const { clock, delivered, watch } = harness()
  watch.begin(target())
  clock.advance(15 * MIN)
  assert.equal(delivered.length, 1)
  watch.noteActivity('w-1')
  clock.advance(15 * MIN - 1)
  assert.equal(delivered.length, 1)
  clock.advance(1)
  assert.equal(delivered.length, 2)
  assert.notEqual(delivered[1].stretchKey, delivered[0].stretchKey)
})

test('a duplicate begin is activity on the same stretch, not a second watch', () => {
  const { clock, delivered, watch } = harness()
  watch.begin(target())
  clock.advance(10 * MIN)
  watch.begin(target())
  clock.advance(10 * MIN)
  assert.equal(delivered.length, 0)
  clock.advance(5 * MIN)
  assert.equal(delivered.length, 1)
})

test('waiting on a person freezes the clock; the waited-before part survives', () => {
  const { clock, delivered, watch } = harness()
  watch.begin(target())
  clock.advance(10 * MIN)
  watch.setWaiting('w-1', true)
  clock.advance(120 * MIN)
  assert.equal(delivered.length, 0)
  watch.setWaiting('w-1', false)
  clock.advance(5 * MIN - 1)
  assert.equal(delivered.length, 0)
  clock.advance(1)
  assert.equal(delivered.length, 1)
})

test('waiting from the start counts nothing until it ends', () => {
  const { clock, delivered, watch } = harness()
  watch.begin(target())
  watch.setWaiting('w-1', true)
  clock.advance(60 * MIN)
  assert.equal(delivered.length, 0)
  watch.setWaiting('w-1', false)
  clock.advance(15 * MIN - 1)
  assert.equal(delivered.length, 0)
  clock.advance(1)
  assert.equal(delivered.length, 1)
})

test('a wait read live at fire time (isWaiting) pauses instead of notifying', () => {
  let waiting = false
  const { clock, delivered, watch } = harness({ isWaiting: () => waiting })
  watch.begin(target())
  waiting = true
  clock.advance(15 * MIN)
  assert.equal(delivered.length, 0)
  clock.advance(60 * MIN)
  assert.equal(delivered.length, 0)
  waiting = false
  watch.setWaiting('w-1', false)
  clock.advance(1)
  assert.equal(delivered.length, 1)
})

test('a reported stretch stays reported across a wait — no second notice for one silence', () => {
  const { clock, delivered, watch } = harness()
  watch.begin(target())
  clock.advance(15 * MIN)
  assert.equal(delivered.length, 1)
  watch.setWaiting('w-1', true)
  clock.advance(30 * MIN)
  watch.setWaiting('w-1', false)
  clock.advance(60 * MIN)
  assert.equal(delivered.length, 1)
  // Real activity is what re-arms reporting.
  watch.noteActivity('w-1')
  clock.advance(15 * MIN)
  assert.equal(delivered.length, 2)
})

test('end (settle/stop) cancels the watch: nothing fires afterwards, activity is ignored', () => {
  const { clock, delivered, watch } = harness()
  watch.begin(target())
  clock.advance(14 * MIN)
  watch.end('w-1')
  watch.end('w-1') // idempotent
  assert.equal(watch.has('w-1'), false)
  assert.equal(clock.pending(), 0)
  watch.noteActivity('w-1')
  watch.setWaiting('w-1', false)
  clock.advance(120 * MIN)
  assert.equal(delivered.length, 0)
})

test('end after a report silences the stretch for good', () => {
  const { clock, delivered, watch } = harness()
  watch.begin(target())
  clock.advance(15 * MIN)
  assert.equal(delivered.length, 1)
  watch.end('w-1')
  watch.noteActivity('w-1')
  clock.advance(60 * MIN)
  assert.equal(delivered.length, 1)
})

test('a task no longer running at fire time ends quietly (no notice for finished work)', () => {
  let running = true
  const { clock, delivered, watch } = harness({ isRunning: () => running })
  watch.begin(target())
  clock.advance(10 * MIN)
  running = false
  clock.advance(5 * MIN)
  assert.equal(delivered.length, 0)
  assert.equal(watch.has('w-1'), false)
  running = true
  clock.advance(60 * MIN)
  assert.equal(delivered.length, 0)
})

test('dispose (app quit/restart) cancels every timer; a fresh watch starts clean', () => {
  const clock = new FakeClock()
  const delivered = []
  const deps = {
    deliver: (notice) => {
      delivered.push(notice)
      return true
    },
    now: clock.now,
    setTimer: clock.setTimer
  }
  const first = new WorkerSilenceWatch(deps)
  first.begin(target())
  first.begin(target({ taskId: 'w-2' }))
  clock.advance(10 * MIN)
  first.dispose()
  assert.equal(first.has('w-1'), false)
  assert.equal(first.has('w-2'), false)
  assert.equal(clock.pending(), 0)
  // Restart: a new watch over the same clock; the pre-restart
  // watches can never fire, and the new stretch fires exactly once.
  const second = new WorkerSilenceWatch(deps)
  second.begin(target())
  clock.advance(120 * MIN)
  assert.equal(delivered.length, 1)
  assert.equal(delivered[0].waitedMs, 15 * MIN)
})

test('a refused delivery is not recorded as said: retried one interval later', () => {
  const { clock, delivered, attempts, watch } = harness({
    deliver: (_notice, attempt) => {
      if (attempt === 1) throw new Error('home busy')
      return attempt >= 3
    }
  })
  watch.begin(target())
  clock.advance(15 * MIN)
  assert.equal(attempts.length, 1)
  assert.equal(delivered.length, 0)
  clock.advance(15 * MIN - 1)
  assert.equal(attempts.length, 1)
  clock.advance(1)
  assert.equal(attempts.length, 2)
  assert.equal(delivered.length, 0)
  clock.advance(15 * MIN)
  assert.equal(attempts.length, 3)
  assert.equal(delivered.length, 1)
  assert.equal(delivered[0].waitedMs, 45 * MIN)
  clock.advance(60 * MIN)
  assert.equal(attempts.length, 3)
})

test('activity for an unwatched task is a no-op and creates nothing', () => {
  const { clock, delivered, watch } = harness()
  watch.noteActivity('w-ghost')
  watch.setWaiting('w-ghost', true)
  watch.end('w-ghost')
  assert.equal(watch.has('w-ghost'), false)
  clock.advance(60 * MIN)
  assert.equal(delivered.length, 0)
})

test('tasks are independent stretches', () => {
  const { clock, delivered, watch } = harness()
  watch.begin(target())
  clock.advance(5 * MIN)
  watch.begin(target({ taskId: 'w-2', workerId: 'wk-2' }))
  clock.advance(10 * MIN)
  assert.deepEqual(delivered.map((n) => n.taskId), ['w-1'])
  watch.noteActivity('w-2')
  clock.advance(10 * MIN)
  assert.deepEqual(delivered.map((n) => n.taskId), ['w-1'])
  clock.advance(5 * MIN)
  assert.deepEqual(delivered.map((n) => n.taskId), ['w-1', 'w-2'])
})

test('notice text names worker, task, item, the wait, and that it is still running', () => {
  const base = {
    botId: 'bot-1',
    botName: 'bot',
    workerId: 'wk-1',
    workerName: 'default',
    taskId: 'w-1',
    waitedMs: 15 * MIN,
    stretchKey: 'w-1:0:0',
    since: 0
  }
  const withItem = workerSilenceNoticeText({ ...base, itemNumber: 150 })
  assert.match(withItem, /^\[Manta: worker "default" \(wk-1\) has shown no output or tool progress for 15 minutes on task w-1 \(item #150\)\./)
  assert.match(withItem, /It is still running; nothing was stopped\./)
  assert.match(withItem, /worker-read --worker wk-1 --task w-1/)
  const withoutItem = workerSilenceNoticeText(base)
  assert.match(withoutItem, /on task w-1\. It is still running/)
  assert.doesNotMatch(withoutItem, /item #/)
})

test('index wiring: bot-origin tasks begin, prompts pause, settle/dispose end, delivery is a Home send', () => {
  const index = readFileSync('src/main/index.ts', 'utf8')
  assert.match(index, /new WorkerSilenceWatch\(\{/)
  assert.match(index, /task\.origin === 'bot' && !task\.localIntegration && !task\.diffHandoff/)
  assert.match(index, /workerSilenceWatch\?\.begin\(/)
  assert.match(index, /onTaskActivity: \(_botId, _botName, _workerId, taskId\) => \{\s*workerSilenceWatch\?\.noteActivity\(taskId\)/)
  assert.match(index, /silencePromptParked\(prompt\)/)
  assert.match(index, /silencePromptResolved\(requestId\)/)
  assert.match(index, /workerSilenceWatch\?\.end\(task\.id\)/)
  assert.match(index, /workerSilenceWatch\?\.dispose\(\)/)
  assert.match(index, /sessions\.send\(\s*bot,\s*workerSilenceNoticeText/)
  // The notice rides the worker-option send WITHOUT a taskId, so it
  // can never take a settle wake's dedupe slot.
  assert.match(index, /\{ worker: \{ id: notice\.workerId, name: notice\.workerName \} \}/)
  assert.doesNotMatch(index, /workerSilenceNoticeText[\s\S]{0,400}taskId: notice\.taskId/)
})

test('workers wiring: activity flows from the runner streams and running emits only', () => {
  const workers = readFileSync('src/main/workers.ts', 'utf8')
  assert.match(workers, /onTaskActivity\?: \(botId: string, botName: string, workerId: string, taskId: string\) => void/)
  // emit() reports activity only for still-running records.
  assert.match(workers, /record\.status === 'running' && !record\.discarded && record\.workerId/)
  // Claude SDK messages, Codex request+notification, ACP
  // request+session-update each report runner activity.
  assert.ok((workers.match(/opts\.onActivity\?\.\(\)/g) ?? []).length >= 5)
  assert.match(workers, /onActivity: \(\) => \{/)
})
