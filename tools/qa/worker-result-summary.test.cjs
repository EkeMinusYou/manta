// node --test tools/qa/worker-result-summary.test.cjs
//
// #156: the screen's list IPCs carry a grapheme-safe summary of
// each result body instead of the full text; the full text stays
// in main/on disk and is fetched on demand (workers:read for a
// worker's conversation, workers:progress for one dispatch).
// These cases pin the boundary: briefs (panel search), failure
// headlines, counts, reuse/approval fields and result files pass
// through untouched, inputs are never mutated, and a joined emoji
// or combining sequence at the cut stays whole. The CLI/API path
// (orchestration-server worker.list -> listWorkers) is pinned to
// stay un-summarized, as is workers:read.

const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { join } = require('node:path')

const load = require('jiti').createJiti(__filename, { fsCache: false })
const {
  WORKER_RESULT_SUMMARY_GRAPHEMES,
  summarizeResultText,
  summarizeDispatchForList,
  summarizeDispatchesForList,
  summarizeWorkerForList,
  summarizeWorkersForList
} = load('../../src/shared/worker-result-summary.ts')

const graphemes = (text) =>
  Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text), (p) => p.segment)

const baseDispatch = (overrides = {}) => ({
  id: 'wk-1',
  workerId: 'w-1',
  botId: 'bot-1',
  botName: 'Studio',
  workerName: 'default',
  agent: 'codex',
  account: 'demo',
  projectPath: '/demo',
  projectName: 'Sample',
  placement: 'current',
  effectivePlacement: 'current',
  workdir: '/demo/w',
  task: '依頼の本文です',
  status: 'done',
  createdAt: '2026-12-13T00:00:00.000Z',
  finishedAt: '2026-12-13T00:01:00.000Z',
  chat: { kind: 'home' },
  resultText: '',
  resultTruncated: false,
  ...overrides
})

test('the summary bound is 280 graphemes, ellipsis included, and short text is untouched', () => {
  assert.equal(WORKER_RESULT_SUMMARY_GRAPHEMES, 280)
  const short = '短い結果です。'
  assert.equal(summarizeResultText(short), short)
  const exact = 'あ'.repeat(280)
  assert.equal(summarizeResultText(exact), exact)
  const over = summarizeResultText('あ'.repeat(281))
  assert.equal(graphemes(over).length, 280)
  assert.ok(over.endsWith('…'))
  assert.equal(over.slice(0, -1), 'あ'.repeat(279))
  // Empty stays empty (a done dispatch with no output keeps saying so).
  assert.equal(summarizeResultText(''), '')
})

test('the cut never splits a joined emoji or a combining sequence', () => {
  const family = '👨‍👩‍👧‍👦'
  const text = family.repeat(400) + '末尾'
  const summary = summarizeResultText(text)
  assert.equal(graphemes(summary).length, 280)
  assert.ok(summary.endsWith('…'))
  // Every kept grapheme is a whole family emoji — no lone surrogate,
  // no orphaned ZWJ half.
  assert.ok(graphemes(summary.slice(0, -1)).every((part) => part === family))
  const combining = 'é'.repeat(400)
  const cut = summarizeResultText(combining)
  assert.equal(graphemes(cut).length, 280)
  assert.ok(graphemes(cut.slice(0, -1)).every((part) => part === 'é'))
  // Astral single emoji and Hangul jamo syllables take the grapheme
  // path too and stay whole at the cut.
  const astral = summarizeResultText('😀'.repeat(400))
  assert.equal(graphemes(astral).length, 280)
  assert.ok(graphemes(astral.slice(0, -1)).every((part) => part === '😀'))
  const jamo = '각'
  const jamoCut = summarizeResultText(jamo.repeat(400))
  assert.equal(graphemes(jamoCut).length, 280)
  assert.ok(graphemes(jamoCut.slice(0, -1)).every((part) => part === jamo))
})

test('a long dispatch is summarized in both result fields; everything else passes through', () => {
  const long = 'これは長い結果本文です。'.repeat(800) // 9,600 graphemes
  const dispatch = baseDispatch({
    result: long.slice(0, 4000),
    resultText: long,
    sessionId: 'sess-1'
  })
  const summarized = summarizeDispatchForList(dispatch)
  assert.notEqual(summarized, dispatch)
  assert.equal(graphemes(summarized.resultText).length, 280)
  assert.equal(graphemes(summarized.result).length, 280)
  // The list cut is flagged on its own field; the display-cap fact
  // is untouched (this body was never display-capped).
  assert.equal(summarized.resultSummarized, true)
  assert.equal(summarized.resultTruncated, false)
  // The full text is not overwritten anywhere: the input record the
  // manager handed over keeps both bodies byte for byte.
  assert.equal(dispatch.resultText, long)
  assert.equal(dispatch.result.length, 4000)
  assert.equal(dispatch.resultTruncated, false)
  // Brief (panel search), identity, status and session stamps are
  // carried over untouched.
  for (const key of ['id', 'workerId', 'task', 'status', 'errorMessage', 'sessionId', 'createdAt', 'finishedAt']) {
    assert.equal(summarized[key], dispatch[key], key)
  }
})

test('a failed dispatch keeps its failure reason verbatim and is not flagged as a summary cut', () => {
  const reason = '失敗の理由です。'.repeat(200)
  const dispatch = baseDispatch({
    status: 'failed',
    resultText: '',
    resultTruncated: false,
    errorMessage: reason,
    failure: { kind: 'unknown' }
  })
  const summarized = summarizeDispatchForList(dispatch)
  assert.equal(summarized, dispatch)
  assert.equal(summarized.errorMessage, reason)
  assert.deepEqual(summarized.failure, { kind: 'unknown' })
})

test('an already display-capped dispatch keeps its flag and result file', () => {
  const dispatch = baseDispatch({
    resultText: 'あ'.repeat(20_000),
    resultTruncated: true,
    resultFile: '/demo/w.result.md'
  })
  const summarized = summarizeDispatchForList(dispatch)
  assert.equal(graphemes(summarized.resultText).length, 280)
  // Both facts coexist: display-capped upstream AND list-summarized.
  assert.equal(summarized.resultTruncated, true)
  assert.equal(summarized.resultSummarized, true)
  assert.equal(summarized.resultFile, '/demo/w.result.md')
})

test('worker summaries summarize only lastTask; counts, reuse and approval pass through', () => {
  const lastTask = baseDispatch({ resultText: 'あ'.repeat(5000), result: 'あ'.repeat(4000) })
  const worker = {
    id: 'w-1',
    workerName: 'default',
    taskCount: 42,
    resumableTaskId: 'wk-9',
    reuse: { state: 'reusable', reason: 'closed but retained', next: 'manta orchestration send' },
    approvalMode: { active: 'auto', next: 'ask' },
    lastTask
  }
  const summarized = summarizeWorkerForList(worker)
  assert.notEqual(summarized, worker)
  assert.equal(summarized.taskCount, 42)
  assert.equal(summarized.resumableTaskId, 'wk-9')
  assert.deepEqual(summarized.reuse, worker.reuse)
  assert.deepEqual(summarized.approvalMode, worker.approvalMode)
  assert.equal(graphemes(summarized.lastTask.resultText).length, 280)
  // The brief the search and row labels read is untouched, and the
  // worker's own lastTask copy keeps the full text.
  assert.equal(summarized.lastTask.task, worker.lastTask.task)
  assert.equal(worker.lastTask.resultText.length, 5000)
  // A worker with no task, or a short last result, passes through as-is.
  const idle = { id: 'w-2', workerName: 'reader', taskCount: 0 }
  assert.equal(summarizeWorkerForList(idle), idle)
  const shortWorker = { ...worker, lastTask: baseDispatch({ resultText: '完了' }) }
  assert.equal(summarizeWorkerForList(shortWorker), shortWorker)
})

test('list lengths are preserved', () => {
  const dispatches = Array.from({ length: 50 }, (_, i) =>
    baseDispatch({ id: `wk-${i}`, resultText: 'あ'.repeat(1000 + i) }))
  const summarized = summarizeDispatchesForList(dispatches)
  assert.equal(summarized.length, 50)
  const workers = dispatches.map((d) => ({ id: d.workerId, taskCount: 1, lastTask: d }))
  assert.equal(summarizeWorkersForList(workers).length, 50)
})

test('50 long results: the after payload is a small fraction of the before bytes', () => {
  // Same synthetic shape as the #156 before/after measurement:
  // resultText at the 20,000 display cap, result inline at 4,000.
  const unit = (i) => `結果${i}:これは長い結果本文です。検証の要点と変更内容を確認しました。`
  const longText = (i, len) => {
    const tail = `末尾${i}-終端`
    return unit(i).repeat(Math.ceil(len / unit(i).length)).slice(0, len - tail.length) + tail
  }
  const dispatches = Array.from({ length: 50 }, (_, i) => baseDispatch({
    id: `wk-20261213000000-${i}`,
    workerId: `w-${i}`,
    task: `依頼${i}:` + '短い依頼文です。'.repeat(10),
    result: longText(i, 4000),
    resultText: longText(i, 20_000)
  }))
  const before = Buffer.byteLength(JSON.stringify(dispatches))
  const after = Buffer.byteLength(JSON.stringify(summarizeDispatchesForList(dispatches)))
  console.log(`#156 synthetic 50 long results: before=${before}B after=${after}B`)
  assert.ok(after < before / 20, `after ${after}B should be under 5% of before ${before}B`)
  const afterJson = JSON.stringify(summarizeDispatchesForList(dispatches))
  // The tail of a long result is gone from the list payload (it
  // stays in the record; detail fetches read it back from main).
  assert.ok(!afterJson.includes('末尾49-終端'))
  assert.ok(JSON.stringify(dispatches).includes('末尾49-終端'))
})

test('merging a list refetch keeps an already-fetched full body of the same result', () => {
  const { mergeDispatches } = load('../../src/renderer/src/lib/worker-progress.ts')
  const fullText = 'これは取得済みの全文です。'.repeat(400)
  const full = baseDispatch({ resultText: fullText, result: fullText.slice(0, 4000), resultTruncated: false })
  // A later list refetch of the same dispatch: summarized body, but
  // a follow-up fact and a discarded mark have landed since.
  const refetched = {
    ...summarizeDispatchForList(full),
    continuedByTaskId: 'wk-next',
    discarded: true
  }
  const merged = mergeDispatches([full], [refetched])
  assert.equal(merged.length, 1)
  // State/follow-up updates land...
  assert.equal(merged[0].continuedByTaskId, 'wk-next')
  assert.equal(merged[0].discarded, true)
  // ...while the held full body and its display-cap fact survive,
  // and the summary flag does not.
  assert.equal(merged[0].resultText, fullText)
  assert.equal(merged[0].result, full.result)
  assert.equal(merged[0].resultTruncated, false)
  assert.equal(merged[0].resultSummarized, undefined)
})

test('merging still takes a summarized copy whose head is a different body, and a full detail over a summary', () => {
  const { mergeDispatches } = load('../../src/renderer/src/lib/worker-progress.ts')
  const held = baseDispatch({ resultText: '旧い本文です。'.repeat(400) })
  const other = baseDispatch({ resultText: 'まったく別の新しい本文です。'.repeat(400) })
  const summarizedOther = summarizeDispatchForList(other)
  const merged = mergeDispatches([held], [summarizedOther])
  assert.equal(merged[0].resultText, summarizedOther.resultText)
  assert.equal(merged[0].resultSummarized, true)
  // And the reverse: a full detail arriving over a held summary wins whole.
  const heldSummary = summarizeDispatchForList(other)
  const restored = mergeDispatches([heldSummary], [other])
  assert.equal(restored[0].resultText, other.resultText)
  assert.equal(restored[0].resultSummarized, undefined)
})

test('merging a worker list keeps the held full lastTask body while row updates land', () => {
  const { mergeWorkers } = load('../../src/renderer/src/lib/worker-list.ts')
  const fullText = 'ワーカーの全文です。'.repeat(400)
  const fullTask = baseDispatch({ resultText: fullText, result: fullText.slice(0, 4000) })
  const previous = {
    id: 'w-1', workerName: 'default', status: 'idle', taskCount: 3,
    updatedAt: '2026-12-13T00:00:00.000Z', lastTask: fullTask
  }
  const incoming = {
    ...previous,
    updatedAt: '2026-12-13T00:05:00.000Z',
    reuse: { state: 'reusable', reason: 'closed but retained', next: 'manta orchestration send' },
    lastTask: { ...summarizeDispatchForList(fullTask), continuedByTaskId: 'wk-next' }
  }
  const merged = mergeWorkers([previous], [incoming])
  assert.equal(merged[0].updatedAt, incoming.updatedAt)
  assert.deepEqual(merged[0].reuse, incoming.reuse)
  assert.equal(merged[0].lastTask.continuedByTaskId, 'wk-next')
  assert.equal(merged[0].lastTask.resultText, fullText)
  assert.equal(merged[0].lastTask.resultSummarized, undefined)
})

test('the summary is applied at the list IPC boundary only', () => {
  const index = fs.readFileSync(join(__dirname, '../../src/main/index.ts'), 'utf8')
  assert.match(index, /summarizeDispatchesForList\(workers\.listDispatches\(botName\)\)/)
  assert.match(index, /summarizeWorkersForList\(workers\.listWorkers\(botName\)\)/)
  // The detail read stays full.
  const read = index.slice(index.indexOf("'workers:read'"), index.indexOf("'workers:resumeFailed'"))
  assert.match(read, /return workers\.readWorker\(botName, workerId\)/)
  assert.doesNotMatch(read, /summarize/)
  // The CLI/API path stays full: orchestration-server's worker.list
  // still returns the manager's summaries unconverted.
  const server = fs.readFileSync(join(__dirname, '../../src/main/orchestration-server.ts'), 'utf8')
  assert.match(server, /return \{ workers: this\.workers\.listWorkers\(bot\.name\) \}/)
  assert.doesNotMatch(server, /worker-result-summary/)
  // The chat WorkerCard (now in components/worker/WorkerView.tsx)
  // and the item timeline share one detail hook: fetch on expand
  // keyed to bot+dispatch, retry after a failed read, and App
  // merges the card's detail back into the dispatch state.
  const hook = fs.readFileSync(
    join(__dirname, '../../src/renderer/src/lib/use-dispatch-result-detail.ts'), 'utf8')
  assert.match(hook, /dispatch\.resultSummarized === true/)
  assert.match(hook, /window\.manta\.dispatchProgress\?\.\(dispatch\.botName, dispatch\.id, 'check'\)/)
  assert.match(hook, /result\.botName === dispatch\.botName &&\s*\n?\s*result\.id === dispatch\.id/)
  assert.match(hook, /detail && detail\.botName === dispatch\.botName && detail\.id === dispatch\.id/)
  const card = fs.readFileSync(
    join(__dirname, '../../src/renderer/src/components/worker/WorkerView.tsx'), 'utf8')
  assert.match(card, /useDispatchResultDetail\(dispatch, expanded, props\.onResultDetailLoaded\)/)
  assert.match(card, /結果の詳細を読み込む/)
  assert.match(card, /onResultDetailLoaded/)
  // The item timeline fetches in place on expand (started rows do
  // not read the result) and always offers the affordance while
  // only a summary is held.
  const activity = fs.readFileSync(
    join(__dirname, '../../src/renderer/src/components/ItemActivity.tsx'), 'utf8')
  assert.match(activity, /useDispatchResultDetail\(task, wantDetail\)/)
  assert.match(activity, /expandAffordance=\{needsDetail\}/)
  assert.match(activity, /row\.kind === 'finished' \? <FinishedTaskText task=\{row\.task\} \/>/)
  const app = fs.readFileSync(join(__dirname, '../../src/renderer/src/App.tsx'), 'utf8')
  assert.match(app, /onResultDetailLoaded=\{\(loaded\) =>/)
  assert.match(app, /mergeDispatches\(prev\[loaded\.botName\] \?\? \[\], \[loaded\]\)/)
})
