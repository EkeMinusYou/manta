// node --test tools/qa/tool-run-fold.test.cjs
//
// #124: consecutive tool calls (2+) of one response start folded —
// running or settled, live or history — behind a compact header;
// a single call stays an individual row. The owner's toggle is
// scoped to its conversation and first call, so appends,
// completions and redraws never flip it, and it never carries
// into another conversation or response.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const load = require('jiti').createJiti(__filename, { fsCache: false })
const {
  foldTranscriptToolRuns,
  mainConversationToolRunScope,
  toggleToolRunState,
  toolRunEffectiveOpen,
  toolRunIsOpen,
  toolRunSpans,
  toolRunSummary,
  withToolRunOpen,
} = load('../../src/renderer/src/lib/tool-run-fold.ts')

// #151: the fold's wiring lives in the App root (the calls) and in
// the split-out surfaces it folds (ToolRun rows, the worker card,
// the side-chat transcript). Same assertions, read across the split.
const readSrc = (rel) => readFileSync(join(__dirname, '../../src/renderer/src', rel), 'utf8')
const appSource = [
  readSrc('App.tsx'),
  readSrc('components/chat/ToolRows.tsx'),
  readSrc('components/worker/WorkerView.tsx'),
  readSrc('components/sidechat/SideChatView.tsx')
].join('\n')

const tool = (id, state = 'completed') => ({
  kind: 'tool', id, tool: 'Bash', summary: `run ${id}`, detail: `detail ${id}`, state, open: false,
})
const say = (text) => ({ kind: 'message', role: 'assistant', text })
const user = (text = '質問') => ({ kind: 'message', role: 'user', text })
const errorRow = () => ({ kind: 'message', role: 'system', text: '失敗しました' })
const emptyAssistant = () => ({ kind: 'message', role: 'assistant', text: '  ' })
const isTool = (row) => row.kind === 'tool'
const isEmptyAssistant = (row) =>
  row.kind === 'message' && row.role === 'assistant' && !row.text.trim()

const fold = (rows, display = 'full') =>
  foldTranscriptToolRuns(rows, display, isTool, isEmptyAssistant)
const kinds = (rows) => rows.map((row) => row.kind)

test('single -> multiple: one call stays a row, two or more fold into a run', () => {
  assert.deepEqual(fold([]), [])
  assert.deepEqual(kinds(fold([tool('a')])), ['tool'])
  const two = fold([tool('a'), tool('b')])
  assert.deepEqual(kinds(two), ['toolrun'])
  assert.deepEqual(two[0].items.map((item) => item.id), ['a', 'b'])
  const three = fold([tool('a'), tool('b'), tool('c')])
  assert.deepEqual(kinds(three), ['toolrun'])
  assert.equal(three[0].items.length, 3)
  // Growth crosses the threshold without the run changing identity:
  // the folded node's first call is the same call throughout.
  assert.equal(fold([tool('a'), tool('b'), tool('c')])[0].items[0].id, 'a')
})

test('the display setting still governs the extremes', () => {
  // 'compact' folds even a single call into its one summary line.
  assert.deepEqual(kinds(fold([tool('a')], 'compact')), ['toolrun'])
  assert.deepEqual(kinds(fold([tool('a'), tool('b')], 'compact')), ['toolrun'])
  // 'hidden' drops tool rows and keeps everything else in order.
  assert.deepEqual(
    kinds(fold([user(), tool('a'), tool('b'), say('完了')], 'hidden')),
    ['message', 'message']
  )
})

test('non-tool rows split runs and keep their order (text, errors, workers)', () => {
  const rows = fold([
    tool('a'), tool('b'),
    say('途中'),
    tool('c'),
    errorRow(),
    { kind: 'worker', dispatchId: 'd1' },
    tool('d'), tool('e'),
    user('次'),
  ])
  assert.deepEqual(kinds(rows), [
    'toolrun', 'message', 'tool', 'message', 'worker', 'toolrun', 'message',
  ])
  assert.equal(rows[5].items.map((item) => item.id).join(','), 'd,e')
})

test('an empty assistant row is transparent and does not split a run', () => {
  const rows = fold([tool('a'), emptyAssistant(), tool('b')])
  assert.deepEqual(kinds(rows), ['toolrun'])
  assert.deepEqual(rows[0].items.map((item) => item.id), ['a', 'b'])
})

test('history starts folded: running, completed and failed runs all default closed', () => {
  for (const state of ['running', 'completed', 'failed']) {
    const items = [tool('a', state), tool('b', state)]
    assert.equal(
      toolRunIsOpen({}, 'bot\nmain', items), false,
      `${state} run must start closed`
    )
  }
})

test('the owner toggle survives appends, completion and redraws of the same run', () => {
  const scope = 'bot\nmain'
  let state = {}
  const two = [tool('a', 'running'), tool('b', 'running')]
  state = toggleToolRunState(state, scope, two)
  assert.equal(toolRunIsOpen(state, scope, two), true)
  // A third call appends (streaming): still open.
  const three = [...two, tool('c', 'running')]
  assert.equal(toolRunIsOpen(state, scope, three), true)
  // Calls complete: still open. Failure settles: still open.
  const settled = three.map((item) => ({ ...item, state: 'completed' }))
  assert.equal(toolRunIsOpen(state, scope, settled), true)
  const failed = settled.map((item, index) =>
    index === 0 ? { ...item, state: 'failed' } : item)
  assert.equal(toolRunIsOpen(state, scope, failed), true)
  // Toggling never mutates the previous state object.
  const snapshot = { ...state }
  const closed = toggleToolRunState(state, scope, settled)
  assert.deepEqual(state, snapshot)
  assert.equal(toolRunIsOpen(closed, scope, settled), false)
  // Appending after a manual close keeps it closed.
  assert.equal(toolRunIsOpen(closed, scope, [...settled, tool('d')]), false)
})

test('a manual close during streaming is not reopened by later appends or completion', () => {
  const scope = 'bot\nmain'
  let state = toggleToolRunState({}, scope, [tool('a', 'running'), tool('b', 'running')])
  state = toggleToolRunState(state, scope, [tool('a', 'running'), tool('b', 'running')])
  assert.equal(toolRunIsOpen(state, scope, [tool('a'), tool('b'), tool('c')]), false)
})

test('toggles do not carry into another conversation, bot, or response', () => {
  const items = [tool('history-10'), tool('history-11')]
  let state = toggleToolRunState(
    {}, mainConversationToolRunScope('botA'), items
  )
  assert.equal(toolRunIsOpen(state, mainConversationToolRunScope('botA'), items), true)
  // Same first id (history indices collide across conversations) in
  // another bot — and another side chat of the same bot — stays shut.
  assert.equal(toolRunIsOpen(state, mainConversationToolRunScope('botB'), items), false)
  assert.equal(toolRunIsOpen(state, 'botA\nchat-xyz', items), false)
  // A different response in the same conversation starts shut.
  const nextResponse = [tool('history-40'), tool('history-41')]
  assert.equal(
    toolRunIsOpen(state, mainConversationToolRunScope('botA'), nextResponse),
    false
  )
  // Toggling in one scope leaves the others untouched.
  const other = toggleToolRunState(state, 'botA\nchat-xyz', items)
  assert.equal(toolRunIsOpen(other, 'botA\nchat-xyz', items), true)
  assert.equal(
    toolRunIsOpen(other, mainConversationToolRunScope('botA'), items), true
  )
})

test('find-current default opens the run over its recorded fold without rewriting it', () => {
  const scope = 'bot\nmain'
  const items = [tool('a'), tool('b')]
  // No toggle recorded: the find default (current hit) opens it.
  assert.equal(toolRunEffectiveOpen({}, scope, items, true), true)
  assert.equal(toolRunEffectiveOpen({}, scope, items, false), false)
  // The find default opens over a recorded manual close (the turns'
  // unfoldedForFind rule), while the recorded state itself is left
  // untouched: with find gone the run is closed again. A recorded
  // open likewise stays open without find.
  const closed = withToolRunOpen({}, scope, items, false)
  assert.equal(toolRunEffectiveOpen(closed, scope, items, true), true)
  assert.equal(toolRunEffectiveOpen(closed, scope, items, false), false)
  const opened = withToolRunOpen({}, scope, items, true)
  assert.equal(toolRunEffectiveOpen(opened, scope, items, false), true)
  // The toggle write side flips the *effective* state: clicking a
  // find-opened header records a close that takes effect as soon
  // as find moves off this hit.
  const flipped = withToolRunOpen(
    {}, scope, items,
    !toolRunEffectiveOpen({}, scope, items, true)
  )
  assert.deepEqual(flipped, { [`${scope}\na`]: false })
  assert.equal(toolRunEffectiveOpen(flipped, scope, items, false), false)
  // withToolRunOpen never mutates its input.
  const before = { ...closed }
  withToolRunOpen(closed, scope, items, true)
  assert.deepEqual(closed, before)
})

test('single -> multiple keeps the first call object and its detail state', () => {
  const solo = { ...tool('a'), open: true }
  const folded = fold([solo, tool('b', 'running')])
  assert.deepEqual(kinds(folded), ['toolrun'])
  // The row the owner opened alone is the same object inside the
  // run: its detail reappears as soon as the run itself is opened.
  assert.equal(folded[0].items[0], solo)
  assert.equal(folded[0].items[0].open, true)
})

test('summary counts what the closed header must show at a glance', () => {
  assert.deepEqual(
    toolRunSummary([
      tool('a', 'running'), tool('b', 'running'),
      tool('c', 'failed'), tool('d', 'completed'),
    ]),
    { count: 4, running: 2, failed: 1, completed: 1 }
  )
  assert.deepEqual(toolRunSummary([]), { count: 0, running: 0, failed: 0, completed: 0 })
})

test('side-chat spans group runs without moving raw row indices', () => {
  const rows = [user(), tool('a'), emptyAssistant(), tool('b'), say('次'), tool('c')]
  const { runsByStart, covered } = toolRunSpans(rows, 'full', isTool, isEmptyAssistant)
  assert.deepEqual([...runsByStart.keys()], [1])
  assert.deepEqual(runsByStart.get(1).indices, [1, 3])
  assert.deepEqual(runsByStart.get(1).items.map((item) => item.id), ['a', 'b'])
  assert.deepEqual([...covered], [3])
  // A single trailing call is no span: it renders as its own row.
  assert.equal(runsByStart.has(5), false)
  assert.equal(covered.has(5), false)
})

test('a turn-record row splits spans like any other non-tool row', () => {
  const record = { kind: 'message', role: 'system', text: '', turnRecord: { turnId: 't1' } }
  const rows = [tool('a'), tool('b'), record, tool('c')]
  const { runsByStart, covered } = toolRunSpans(rows, 'full', isTool, isEmptyAssistant)
  assert.deepEqual([...runsByStart.keys()], [0])
  assert.deepEqual(runsByStart.get(0).indices, [0, 1])
  assert.equal(runsByStart.has(3), false)
  assert.equal(covered.has(3), false)
  assert.deepEqual(kinds(fold(rows)), ['toolrun', 'message', 'tool'])
})

test('spans respect the display setting and split on non-tool rows', () => {
  const hidden = toolRunSpans([tool('a'), tool('b'), say('x')], 'hidden', isTool, isEmptyAssistant)
  assert.equal(hidden.runsByStart.size, 0)
  assert.deepEqual([...hidden.covered].sort(), [0, 1])
  const compact = toolRunSpans([tool('a'), say('x')], 'compact', isTool, isEmptyAssistant)
  assert.deepEqual([...compact.runsByStart.keys()], [0])
})

test('app wiring: runs fold at 2+, start closed, and stay toggleable in both transcripts', () => {
  // The home transcript folds through the shared helper…
  assert.match(appSource, /foldTranscriptToolRuns\(\s*currentMessages/)
  // …and the run's open state no longer derives from running state.
  assert.doesNotMatch(appSource, /items\.some\(\(entry\) => entry\.state === 'running'\)/)
  assert.match(appSource, /toolRunEffectiveOpen\(\s*toolRunOpen,\s*mainConversationToolRunScope\(current\.name\)/)
  // Find: the home search texts include each run's summaries, and
  // the current hit's run opens by default in both transcripts
  // (find opens over the recorded fold without rewriting it).
  assert.match(appSource, /item\.kind === 'toolrun'\s*\n\s*\? item\.items\.map/)
  assert.match(appSource, /mainFind\.open && mainFind\.currentRow === index/)
  assert.match(appSource, /props\.findOpen === true && runFindCurrent === true/)
  // The header announces count/running/failed and its expanded state.
  assert.match(appSource, /aria-expanded=\{props\.open\}/)
  assert.match(appSource, /'実行中 \{count\} 件'/)
  assert.match(appSource, /'失敗 \{count\} 件'/)
  // #134: the failed count is neutral like the rest of the header
  // (Orca's NativeChatToolRunCallCounts); the small corner badge on
  // the wrench is the header's only failure colour.
  assert.match(
    appSource,
    /<span className="shrink-0 text-chat-foreground-faint">\s*\n\s*\{translate\('失敗 \{count\} 件'/
  )
  assert.doesNotMatch(
    appSource,
    /<span className="shrink-0 text-destructive">\s*\n\s*\{translate\('失敗 \{count\} 件'/
  )
  assert.match(
    appSource,
    /\{failed && !running && \(\s*\n\s*<span className="absolute -right-1 -bottom-1 flex size-2 items-center justify-center rounded-full bg-destructive">/
  )
  // #138: no corner spinner badges remain on tool rows, run headers
  // or worker cards — the tail status line owns the home turn's one
  // spinner, a running tool row pulses its icon, and a worker card's
  // state pill already says 実行中.
  assert.doesNotMatch(appSource, /size-2 animate-spin/)
  // #138 follow-up: a running row's identification does not depend
  // on motion — the icon takes the strong colour statically, the
  // pulse stops under reduced-motion, and the row names its
  // running state to assistive tech.
  assert.match(appSource, /item\.state === 'running' && 'animate-pulse text-chat-foreground motion-reduce:animate-none'/)
  assert.match(appSource, /translate\('実行中'\)\} · \$\{item\.tool\} \$\{toolPreview\(item\)\}/)
  // #138: the folded header names a command call by its tool, never
  // by the raw command (that stays in the expanded row's detail).
  assert.match(appSource, /toolRunHeadLabel\(props\.items\[props\.items\.length - 1\]\)/)
  assert.doesNotMatch(appSource, /toolPreview\(props\.items\[props\.items\.length - 1\]\)/)
  assert.match(appSource, /return isCommandTool\(item\.tool\) \? item\.tool : toolPreview\(item\)/)
  // #138: the expanded run's rows sit one small gap apart, and the
  // worker card names its subject (ワーカー) so a settled home
  // turn's header above it never reads as the same run.
  assert.match(appSource, /id=\{bodyId\} className="mt-0\.5 flex flex-col gap-1"/)
  assert.match(appSource, /<span className="shrink-0 text-xs text-chat-foreground-faint">\s*\n\s*\{translate\('ワーカー'\)\}/)
  // #138 follow-up: the live clock carries only the elapsed time
  // ("{value} 経過", mirroring the settled bar's "{value} で完了");
  // the tail line alone says what the turn is doing now, so the
  // two never both read 作業中. Neither carries a negative margin
  // into the transcript gap (#139 owns that spacing).
  assert.match(appSource, /'\{value\} 経過'/)
  assert.doesNotMatch(appSource, /'作業中 \{value\}'/)
  assert.doesNotMatch(appSource, /data-turn-clock="" className="-mb-2/)
  assert.doesNotMatch(appSource, /turn-status -mt-2/)
  // The side-chat transcript folds through the span helper, keyed by
  // its own conversation at the call site.
  assert.match(appSource, /toolRunSpans\(/)
  assert.match(appSource, /toolRunScope=\{currentChatKey\}/)
  // Closed runs render no rows: the detail exists only behind `open`.
  assert.match(appSource, /\{props\.open && \(\s*<div id=\{bodyId\}/)
})

test('app wiring: approval and error surfaces are outside the fold', () => {
  // Approval cards render from their own props above/below the
  // transcript, never from transcript rows the fold could swallow.
  assert.match(appSource, /<ApprovalCard/)
  // Turn-failure guidance is a message row: the fold only drops
  // 'tool' rows (and empty assistants), so failure rows survive.
  const folded = fold([tool('a'), errorRow(), tool('b')])
  assert.deepEqual(kinds(folded), ['tool', 'message', 'tool'])
})
