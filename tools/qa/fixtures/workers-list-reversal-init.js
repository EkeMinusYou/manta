// Synthetic IPC mock for #149 headless verification (workers list reversal).
// Synthetic data only. listWorkers responses can be scripted through
// window.__queue ({delayMs, workers}) to reproduce a slow read sampled
// before a completion/deletion but delivered after the fresher read.
//
// Rerun (workspace_headless_run, #112): `pnpm run build`, copy this file
// to out/renderer/workers-list-init.js, then run page
// out/renderer/index.html with init out/renderer/workers-list-init.js.
// Helpers: window.fireDone() (d1 settles; next reads return the settled
// worker), window.fireRerun() (a NEW task d2 runs on the same worker),
// window.fireDeleted(delayMs) (reads return no workers; optionally the
// next read is delayed), window.listCallCount().
(function () {
  var now = '2026-01-01T00:00:00.000Z'
  var bot = { id: 'b', name: 'Studio', folder: 'studio', agent: 'codex', account: 'demo',
    loginStatus: { loggedIn: true }, avatar: null, purpose: '表示検証', paused: false,
    firstRun: false, createdAt: now, workers: [], tools: [], boundProject: null,
    disabledSkills: [], skillProjects: [], notifications: {}, permissionMode: 'ask' }
  function taskRow(id, status, finished) {
    var row = { id: id, workerId: 'wk-demo', workerName: 'default', projectName: 'Sample',
      projectPath: '/demo', agent: 'codex', account: 'demo', task: '一覧の順序を確認',
      placement: 'current', workdir: '/demo', createdAt: now, status: status }
    if (finished) row.finishedAt = '2026-01-01T00:00:03.000Z'
    return row
  }
  function workerRow(status, taskId, taskStatus, updatedAt) {
    var last = taskRow(taskId, taskStatus, taskStatus !== 'running')
    return { id: 'wk-demo', botName: 'Studio', workerName: 'default', projectName: 'Sample',
      projectPath: '/demo', agent: 'codex', account: 'demo', workdir: '/demo',
      placement: 'current', effectivePlacement: 'current', origin: 'ui', chat: { kind: 'home' },
      oneShot: false, status: status, taskCount: 1, latestTaskId: taskId, lastTask: last,
      createdAt: now, updatedAt: updatedAt }
  }
  var runningD1 = function () { return workerRow('running', 'd1', 'running', '2026-01-01T00:00:01.000Z') }
  var doneD1 = function () { return workerRow('idle', 'd1', 'done', '2026-01-01T00:00:02.000Z') }
  var runningD2 = function () { return workerRow('running', 'd2', 'running', '2026-01-01T00:00:04.000Z') }
  var handlers = {}
  var mode = 'running'
  var calls = 0
  // The boot read is the slow stale one: sampled running, delivered late.
  window.__queue = [{ delayMs: 1200, workers: [runningD1()] }]
  function currentWorkers() {
    if (mode === 'done') return [doneD1()]
    if (mode === 'rerun') return [runningD2()]
    if (mode === 'deleted') return []
    return [runningD1()]
  }
  function currentTask() {
    if (mode === 'done' || mode === 'deleted') return taskRow('d1', 'done', true)
    if (mode === 'rerun') return taskRow('d2', 'running', false)
    return taskRow('d1', 'running', false)
  }
  function fire(dispatch) {
    if (handlers.onWorkerEvent) handlers.onWorkerEvent({ botName: 'Studio', dispatch: dispatch })
  }
  window.listCallCount = function () { return calls }
  window.fireDone = function () { mode = 'done'; fire(taskRow('d1', 'done', true)); return 'done' }
  window.fireRerun = function () { mode = 'rerun'; fire(taskRow('d2', 'running', false)); return 'rerun' }
  window.fireDeleted = function (delayMs) {
    mode = 'deleted'
    if (delayMs) window.__queue.push({ delayMs: delayMs, workers: [] })
    fire(taskRow('d1', 'done', true))
    return 'deleted'
  }
  var data = { listBots: [bot], listAccounts: [], listItems: { items: [], corruptCount: 0 },
    getBotsEnabled: true, getPanelWidth: 320, getSidebarWidth: 220,
    getLanguage: { language: 'ja', locale: 'ja' }, getChatPermission: 'ask',
    getPermissionRules: [], getHostAppearance: { theme: 'dark', appFontFamily: '', reduceVisualEffects: true },
    getBotMemory: null, getMemoryUpkeep: null, getLookAround: null, getAgentAvailability: { available: true },
    getBotAvatarData: null, getHistory: [], getModelCatalog: { models: [], source: 'live', efforts: [] },
    getOrchestrationSettings: { maxWorkerDepth: 4 }, listChats: [], getChats: [] }
  window.manta = new Proxy({}, { get: function (_, key) {
    if (typeof key === 'string' && key.indexOf('on') === 0) {
      return function (fn) { handlers[key] = fn; return function () { delete handlers[key] } }
    }
    return async function () {
      if (key === 'listWorkers') {
        calls++
        var scripted = window.__queue.shift()
        if (scripted) {
          if (scripted.delayMs) await new Promise(function (r) { setTimeout(r, scripted.delayMs) })
          return scripted.workers
        }
        return currentWorkers()
      }
      if (key === 'listDispatches') return [currentTask()]
      if (key === 'readWorker') return { worker: currentWorkers()[0] || doneD1(), tasks: [currentTask()] }
      if (key === 'dispatchProgress') return currentTask()
      if (key in data) return data[key]
      if (typeof key === 'string' && key.indexOf('list') === 0) return []
      return new Promise(function () {})
    }
  } })
})()
