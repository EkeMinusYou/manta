/**
 * The orchestration server: the app's local endpoint for the bot-facing
 * CLI (cli/manta.mjs). Orca's shape — its `orca` CLI is a thin client
 * that RPCs the running app (RuntimeClient over the app's socket), and
 * the worker machinery lives in exactly one place — translated to
 * Manta's no-relay model (DESIGN.md §7): a Unix socket inside
 * MANTA_HOME, newline-delimited JSON, no network listener, nothing
 * reachable from outside this machine. The CLI carries the calling
 * bot's id (baked into its generated `./manta` launcher); the server
 * resolves the bot from it, so a bot can only ever act as itself.
 *
 * One code path, two front doors: every method here lands on the same
 * WorkerManager the UI's dispatch uses (workers.ts).
 */
import { existsSync, unlinkSync } from 'node:fs'
import { connect, createServer, type Server, type Socket } from 'node:net'
import { isAbsolute, join } from 'node:path'
import {
  botImportDoneText,
  botImportPlanText,
  findBotImportSources,
  readForImport,
  recordBotImportDone,
  recordBotImportPlan,
  validateBotImportDone,
  validateBotImportPlan
} from './bot-import'
import {
  botLookAround,
  getBotById,
  listBots,
  mantaHome,
  updateBotLookAround,
  type BotDefinition
} from './bots'
import { botOfLookRun, lookAroundView, suggestForRun } from './look-around'
import {
  LOOK_AROUND_EVERY_LABELS,
  lookAroundSupported,
  type BotLookAround
} from '../shared/look-around'
import { stageAttachmentFile } from './attachments'
import type { SessionAttachment } from './sessions'
import type { ProposalManager } from './proposals'
import {
  addSchedule,
  listSchedules,
  removeSchedule,
  updateSchedule,
  type ScheduleInput,
  type ScheduleSummary,
  type ScheduleTrigger
} from './schedules'
import type { WorkerManager } from './workers'
import { decodeDispatchChat } from '../shared/dispatch-chat'
import { getOrchestrationSettings } from './settings'
import {
  botItemActor,
  isOpenBotItemStatus,
  parseBotItemLinkRef,
  viewItem,
  type BotItemAsk,
  type BotItemAssignee,
  type BotItemStatus,
  type ItemDispatchFact,
  type ItemManager
} from './items'

/** The socket the CLI connects to: inside the app's home, local only. */
export function orchestrationSocketPath(): string {
  return join(mantaHome(), 'manta.sock')
}

interface RpcRequest {
  id?: unknown
  method?: unknown
  params?: unknown
}

type RpcResponse =
  | { id: unknown; ok: true; result: unknown }
  | { id: unknown; ok: false; error: string }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function stringParam(params: Record<string, unknown>, key: string): string {
  const value = params[key]
  if (typeof value !== 'string' || !value) throw new Error(`Missing parameter: ${key}`)
  return value
}

function optionalStringParam(
  params: Record<string, unknown>,
  key: string
): string | undefined {
  const value = params[key]
  return typeof value === 'string' && value ? value : undefined
}

/** What a `bot look-around-set` changed, in the words the CLI prints
 *  (Orca's lookAroundChangeText). */
function lookAroundChangeText(before: BotLookAround, after: BotLookAround): string {
  if (before.on !== after.on) {
    return after.on ? 'Look around turned on' : 'Look around turned off'
  }
  const parts: string[] = []
  if (before.focus !== after.focus) {
    parts.push(after.focus ? `looks for: ${after.focus}` : 'looks for anything waiting on you')
  }
  if (before.every !== after.every || before.weekdaysOnly !== after.weekdaysOnly) {
    parts.push(
      `${LOOK_AROUND_EVERY_LABELS[after.every]}${after.weekdaysOnly ? ', weekdays' : ', every day'}`
    )
  }
  return parts.length > 0 ? `Look around updated: ${parts.join('; ')}` : 'Look around unchanged'
}

/**
 * The batch-I ports: the pieces of the host the bot-initiated
 * creation flows need beyond the worker/item managers — the live
 * Scheduler (run-now fires through it; schedule CRUD itself is the
 * stateless store in schedules.ts), the proposal store, and the
 * session host line the import cards land through.
 */
export interface OrchestrationDeps {
  scheduler?: {
    runNow: (botName: string, scheduleId: string) => ScheduleSummary[]
  }
  proposals?: ProposalManager
  sessions?: {
    postHostLine: (bot: BotDefinition, text: string) => void
  }
}

export class OrchestrationServer {
  private server: Server | null = null
  private sockets = new Set<Socket>()

  constructor(
    private workers: WorkerManager,
    private items?: ItemManager,
    private deps: OrchestrationDeps = {}
  ) {}

  /**
   * Listen on the orchestration socket. A socket file left behind by a
   * crashed run is unlinked once a connect probe proves nothing is
   * listening; a live listener (another app instance) is an error the
   * caller reports — two apps must never serve the same home.
   */
  async start(): Promise<void> {
    if (this.server) return
    const path = orchestrationSocketPath()
    if (existsSync(path)) {
      const live = await new Promise<boolean>((resolve) => {
        const probe = connect(path)
        probe.once('connect', () => {
          probe.end()
          resolve(true)
        })
        probe.once('error', () => resolve(false))
      })
      if (live) {
        throw new Error(`Another Manta instance is already serving ${path}`)
      }
      unlinkSync(path)
    }
    const server = createServer((socket) => this.accept(socket))
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(path, () => {
        server.removeListener('error', reject)
        resolve()
      })
    })
    this.server = server
  }

  /** Stop listening and drop open CLI connections (app quit). */
  dispose(): void {
    for (const socket of this.sockets) socket.destroy()
    this.sockets.clear()
    this.server?.close()
    this.server = null
    const path = orchestrationSocketPath()
    if (existsSync(path)) {
      try {
        unlinkSync(path)
      } catch {
        // Already gone; nothing to clean.
      }
    }
  }

  private accept(socket: Socket): void {
    this.sockets.add(socket)
    socket.setEncoding('utf8')
    let buffer = ''
    socket.on('data', (chunk: string) => {
      buffer += chunk
      let newline = buffer.indexOf('\n')
      while (newline >= 0) {
        const line = buffer.slice(0, newline)
        buffer = buffer.slice(newline + 1)
        newline = buffer.indexOf('\n')
        if (line.trim()) void this.respond(socket, line)
      }
    })
    socket.on('close', () => this.sockets.delete(socket))
    socket.on('error', () => this.sockets.delete(socket))
  }

  private async respond(socket: Socket, line: string): Promise<void> {
    let request: RpcRequest
    try {
      const parsed: unknown = JSON.parse(line)
      if (!isRecord(parsed)) throw new Error('Request must be a JSON object.')
      request = parsed
    } catch (err) {
      this.write(socket, {
        id: null,
        ok: false,
        error: err instanceof Error ? err.message : String(err)
      })
      return
    }
    const id = request.id ?? null
    try {
      const result = await this.dispatch(request)
      this.write(socket, { id, ok: true, result })
    } catch (err) {
      this.write(socket, {
        id,
        ok: false,
        error: err instanceof Error ? err.message : String(err)
      })
    }
  }

  private write(socket: Socket, response: RpcResponse): void {
    if (!socket.destroyed) socket.write(JSON.stringify(response) + '\n')
  }

  private botFor(params: Record<string, unknown>): BotDefinition {
    const botId = stringParam(params, 'botId')
    const bot = getBotById(botId)
    if (!bot) throw new Error(`Unknown bot id: ${botId}`)
    return bot
  }

  private async dispatch(request: RpcRequest): Promise<unknown> {
    const method = typeof request.method === 'string' ? request.method : ''
    const params = isRecord(request.params) ? request.params : {}
    switch (method) {
      case 'ping':
        return { app: 'manta', ok: true }
      // Look around (batch BG): a look's `bot suggest` — answered
      // only for the calling bot's own live look run, which the CLI
      // names from its MANTA_LOOK_RUN env — and the bot reading or
      // changing its own patrol setting when its owner asks in chat.
      case 'bots.suggest': {
        const bot = this.botFor(params)
        const outcome = suggestForRun(bot.id, stringParam(params, 'lookRunId'), {
          title: stringParam(params, 'title'),
          why: stringParam(params, 'why'),
          ask: stringParam(params, 'ask'),
          ...(optionalStringParam(params, 'link')
            ? { link: optionalStringParam(params, 'link') }
            : {})
        })
        if (!outcome.ok) throw new Error(outcome.refusal)
        return { suggestion: { id: outcome.suggestion.id, title: outcome.suggestion.title } }
      }
      case 'bots.lookAround.get': {
        const bot = this.botFor(params)
        const view = lookAroundView(bot)
        return {
          supported: view.supported,
          setting: view.setting,
          running: view.state.running,
          lastLookedAt: view.state.lastLookedAt,
          nextAt: view.state.nextAt,
          suggestions: view.items.length
        }
      }
      case 'bots.lookAround.set': {
        const bot = this.botFor(params)
        // A look itself only reads, so it can't widen or turn off what it is.
        const runId = optionalStringParam(params, 'lookRunId')
        if (runId && botOfLookRun(bot.id, runId)) {
          throw new Error('Looking around can only read.')
        }
        if (!lookAroundSupported(bot.agent)) {
          throw new Error('Look around needs a Claude Code or Codex bot.')
        }
        const before = botLookAround(bot)
        const patch: Partial<BotLookAround> = {
          ...(typeof params['on'] === 'boolean' ? { on: params['on'] } : {}),
          ...(typeof params['every'] === 'string'
            ? { every: params['every'] as BotLookAround['every'] }
            : {}),
          ...(typeof params['weekdaysOnly'] === 'boolean'
            ? { weekdaysOnly: params['weekdaysOnly'] }
            : {}),
          ...(typeof params['focus'] === 'string' ? { focus: params['focus'] } : {})
        }
        const saved = updateBotLookAround(bot.name, patch)
        return { bot: saved.name, change: lookAroundChangeText(before, botLookAround(saved)) }
      }
      case 'worker.start': {
        const bot = this.botFor(params)
        const itemNumber = this.explicitItemNumber(params)
        if (itemNumber !== undefined) this.requireOpenItem(bot, itemNumber)
        const started = this.workers.startWorker(bot, {
          // Leave omission distinct from an explicit definition named default.
          workerName: optionalStringParam(params, 'workerName') ?? '',
          coordinator: optionalStringParam(params, 'coordinator'),
          // Older clients sent a project selector. Validate it against the binding.
          project: optionalStringParam(params, 'project'),
          task: stringParam(params, 'spec'),
          origin: 'bot',
          oneShot: params['oneShot'] === true,
          // Absent --model means the definition's model applies;
          // startWorker's undefined carries exactly that.
          model: optionalStringParam(params, 'model'),
          // Nesting (batch K, F2): the CLI forwards the calling
          // run's identity from its environment; the manager nests
          // the new worker under it and enforces the depth cap.
          ...(optionalStringParam(params, 'parentWorkerId')
            ? {
                parent: {
                  workerId: optionalStringParam(params, 'parentWorkerId')!,
                  taskId: optionalStringParam(params, 'parentTaskId') ?? ''
                }
              }
            : {}),
          // Dispatching conversation (batch AO): the calling bot
          // session's MANTA_CHAT, forwarded verbatim by the CLI and
          // decoded here. A parent start overrides it in the
          // manager's derivation — a worker run's own words name
          // the worker, never the session it inherited nothing from.
          ...(optionalStringParam(params, 'chat')
            ? { chat: decodeDispatchChat(optionalStringParam(params, 'chat')) }
            : {}),
          ...(params['keepOpen'] === true ? { keepOpen: true } : {}),
          // Gate-held starts park the number on the worker; the
          // manager stamps and links it when the held task begins.
          ...(itemNumber !== undefined ? { itemNumber } : {}),
          ...(optionalStringParam(params, 'retryOf')
            ? { retryOf: optionalStringParam(params, 'retryOf') }
            : {}),
          ...(isRecord(params['gate'])
            ? {
                gate: {
                  question: stringParam(params['gate'], 'question'),
                  ...(Array.isArray(params['gate']['options'])
                    ? {
                        options: params['gate']['options'].filter(
                          (option): option is string => typeof option === 'string'
                        )
                      }
                    : {})
                }
              }
            : {})
        })
        // A gate-held start has no dispatch yet, so there is nothing
        // to link; the link lands when a real dispatch starts.
        if (!started.task) return started
        const retryOf = optionalStringParam(params, 'retryOf')
        const refs = [started.worker.id, started.task.id]
        if (retryOf) {
          refs.push(retryOf)
          const source = this.dispatchFacts(bot.name).find((fact) => fact.id === retryOf)
          if (source?.workerId) {
            refs.push(
              source.workerId,
              ...this.dispatchFacts(bot.name)
                .filter((fact) => fact.workerId === source.workerId)
                .map((fact) => fact.id)
            )
          }
        }
        const linked = this.linkDispatchToItem(bot, started.task.id, itemNumber, refs, {
          moveToWorking: !optionalStringParam(params, 'parentWorkerId')
        })
        return linked !== undefined ? { ...started, itemNumber: linked } : started
      }
      case 'worker.release': {
        const bot = this.botFor(params)
        return this.workers.releaseWorker(bot.name, stringParam(params, 'workerId'))
      }
      case 'worker.keepOpen': {
        const bot = this.botFor(params)
        return this.workers.keepOpenWorker(bot.name, stringParam(params, 'workerId'))
      }
      // Decision gates (batch K, F2): a bot parks a gate on a worker
      // (its own, or — as coordinator — on a worker it dispatched),
      // and resolves gates the same way. The owner's answers land
      // through the same manager methods from the chat UI.
      case 'gate.create': {
        const bot = this.botFor(params)
        return this.workers.createGate(bot, {
          workerId: stringParam(params, 'workerId'),
          question: stringParam(params, 'question'),
          ...(Array.isArray(params['options'])
            ? {
                options: params['options'].filter(
                  (option): option is string => typeof option === 'string'
                )
              }
            : {})
        })
      }
      case 'gate.resolve': {
        const bot = this.botFor(params)
        return this.workers.resolveGate(
          bot.name,
          stringParam(params, 'gateId'),
          stringParam(params, 'resolution'),
          'coordinator'
        )
      }
      case 'gate.list': {
        const bot = this.botFor(params)
        return { gates: this.workers.listGates(bot.name) }
      }
      // Coordinator-approve (batch K, F2): with the host opt-in on,
      // the bot may answer its workers' parked APPROVAL prompts.
      // The manager's pending map is the claim — the owner's answer
      // and the bot's race, and the first one wins; a prompt already
      // answered (or a question, which stays owner-only) refuses.
      case 'worker.promptAnswer': {
        const bot = this.botFor(params)
        if (!getOrchestrationSettings().coordinatorApproveWorkerPrompts) {
          throw new Error(
            'Coordinator approve is off. Your owner can turn it on in Settings → オーケストレーション; until then worker prompts are theirs to answer.'
          )
        }
        const requestId = stringParam(params, 'requestId')
        const prompt = this.workers
          .listPendingPrompts(bot.name)
          .find((candidate) => candidate.requestId === requestId)
        if (!prompt) {
          throw new Error(
            `No parked prompt ${requestId} — it may already be answered (the first answer wins).`
          )
        }
        if (prompt.kind !== 'approval') {
          throw new Error('Only approval prompts can be answered by the coordinator; questions are your owner\u2019s.')
        }
        if (prompt.ownerOnly) throw new Error('Only the owner can answer this approval.')
        const decision = stringParam(params, 'decision')
        if (decision !== 'allow' && decision !== 'deny' && decision !== 'allow_always') {
          throw new Error(`Unknown decision: ${decision}`)
        }
        const settled = this.workers.respondApproval(requestId, decision)
        if (!settled) {
          throw new Error(
            `Prompt ${requestId} was already answered (the first answer wins).`
          )
        }
        return { answered: true, requestId }
      }
      case 'worker.send': {
        const bot = this.botFor(params)
        const itemNumber = this.explicitItemNumber(params)
        if (itemNumber !== undefined) this.requireOpenItem(bot, itemNumber)
        const workerId = stringParam(params, 'workerId')
        const task = await this.workers.sendToWorker(bot, workerId, stringParam(params, 'body'), {
          interrupt: params['interrupt'] === true,
          coordinator: optionalStringParam(params, 'coordinator'),
          sentBy: optionalStringParam(params, 'parentWorkerId') ? 'worker' : 'bot',
          // #148: the explicit successor designation and the
          // explicit --item both reach the manager's send-time
          // lineage judgement (certain grounds only).
          ...(itemNumber !== undefined ? { itemNumber } : {}),
          ...(optionalStringParam(params, 'continueOf')
            ? { continueOf: optionalStringParam(params, 'continueOf') }
            : {})
        })
        const refs = [
          workerId,
          ...this.dispatchFacts(bot.name)
            .filter((fact) => fact.workerId === workerId)
            .map((fact) => fact.id)
        ]
        const linked = this.linkDispatchToItem(bot, task.id, itemNumber, refs, {
          moveToWorking: !optionalStringParam(params, 'parentWorkerId')
        })
        return linked !== undefined ? { ...task, itemNumber: linked } : task
      }
      case 'worker.diffHandoff': {
        const bot = this.botFor(params)
        return this.workers.startDiffHandoff(bot, stringParam(params, 'toWorkerId'),
          stringParam(params, 'fromWorkerId'), stringParam(params, 'sha'), {
            coordinator: optionalStringParam(params, 'coordinator')
          })
      }
      case 'worker.list': {
        const bot = this.botFor(params)
        return { workers: this.workers.listWorkers(bot.name) }
      }
      case 'worker.read': {
        const bot = this.botFor(params)
        return this.workers.readWorker(bot.name, stringParam(params, 'workerId'))
      }
      case 'worker.stop': {
        const bot = this.botFor(params)
        return this.workers.stopWorker(bot.name, stringParam(params, 'workerId'))
      }
      case 'worker.discard': {
        const bot = this.botFor(params)
        return this.workers.discardWorker(bot.name, stringParam(params, 'workerId'), {
          interruptLive: true
        })
      }
      // Bot items (items.ts): the calling bot acts on its own store;
      // add --for and reassign are the only cross-bot writes, the
      // same boundary Orca's item writes draw (not_owner).
      case 'items.add': {
        const bot = this.botFor(params)
        const forName = optionalStringParam(params, 'forBotName')
        const links = Array.isArray(params['links'])
          ? params['links']
              .filter((ref): ref is string => typeof ref === 'string')
              .map((ref) => parseBotItemLinkRef(ref))
          : []
        const input = {
          title: stringParam(params, 'title'),
          description: optionalStringParam(params, 'description') ?? null,
          doneMeans: optionalStringParam(params, 'doneMeans') ?? null,
          status: optionalStringParam(params, 'status') as BotItemStatus | undefined,
          links
        }
        if (forName) {
          const target = listBots().find((candidate) => candidate.name === forName)
          if (!target) throw new Error(`Unknown bot: ${forName}`)
          if (target.id === bot.id) throw new Error('--for names another bot, not your own.')
          const item = this.itemManager().addItem(target, botItemActor(bot), input, { forBot: true })
          return { item: viewItem(item, this.dispatchFacts(target.name)) }
        }
        const item = this.itemManager().addItem(bot, botItemActor(bot), input)
        return { item: viewItem(item, this.dispatchFacts(bot.name)) }
      }
      case 'items.list': {
        const bot = this.botFor(params)
        const all = params['all'] === true
        const statusFilter = optionalStringParam(params, 'status')
        const facts = this.dispatchFacts(bot.name)
        const items = this.itemManager()
          .listItems(bot)
          .filter(
            (item) =>
              (all || item.status === 'planned' || item.status === 'working' ||
                item.status === 'waiting' || item.status === 'needs_you') &&
              (!statusFilter || item.status === statusFilter)
          )
          .map((item) => viewItem(item, facts))
        return { items }
      }
      case 'items.show': {
        const bot = this.botFor(params)
        return this.itemManager().showItem(bot, numberParam(params, 'number'))
      }
      case 'items.set': {
        const bot = this.botFor(params)
        const patch: Record<string, unknown> = isRecord(params['patch']) ? params['patch'] : {}
        const item = this.itemManager().setItem(bot, botItemActor(bot), numberParam(params, 'number'), {
          ...(typeof patch['title'] === 'string' ? { title: patch['title'] } : {}),
          ...(typeof patch['description'] === 'string' || patch['description'] === null
            ? { description: patch['description'] as string | null }
            : {}),
          ...(typeof patch['doneMeans'] === 'string' || patch['doneMeans'] === null
            ? { doneMeans: patch['doneMeans'] as string | null }
            : {}),
          ...(typeof patch['status'] === 'string'
            ? { status: patch['status'] as BotItemStatus }
            : {}),
          ...(typeof patch['note'] === 'string' ? { note: patch['note'] } : {}),
          ...(typeof patch['ask'] === 'string' || isRecord(patch['ask'])
            ? { ask: patch['ask'] as string | BotItemAsk }
            : {}),
          ...(typeof patch['comment'] === 'string' ? { comment: patch['comment'] } : {}),
          ...(typeof patch['expectedVersion'] === 'number'
            ? { expectedVersion: patch['expectedVersion'] }
            : {})
        })
        return { item: viewItem(item, this.dispatchFacts(bot.name)) }
      }
      case 'items.comment': {
        const bot = this.botFor(params)
        // A bot's --file paths (batch AT; Orca's `bot reply --file`):
        // absolute paths on this host, copied into the bot's own
        // attachments directory by the staging intake, then admitted
        // by the comment path like any staged row.
        const files = Array.isArray(params['files'])
          ? params['files'].filter((file): file is string => typeof file === 'string')
          : []
        const attachments: SessionAttachment[] = files.map((file) => {
          if (!isAbsolute(file)) {
            throw new Error(`Comment file must be an absolute path: ${file}`)
          }
          return stageAttachmentFile(bot.name, file)
        })
        const item = this.itemManager().commentItem(
          bot,
          botItemActor(bot),
          numberParam(params, 'number'),
          stringParam(params, 'text'),
          attachments.length > 0 ? { attachments } : {}
        )
        return { item: viewItem(item, this.dispatchFacts(bot.name)) }
      }
      case 'items.done': {
        const bot = this.botFor(params)
        const item = this.itemManager().doneItem(bot, botItemActor(bot), numberParam(params, 'number'), {
          note: optionalStringParam(params, 'note'),
          force: params['force'] === true,
          reason: optionalStringParam(params, 'reason')
        })
        return { item: viewItem(item, this.dispatchFacts(bot.name)) }
      }
      case 'items.cancel': {
        const bot = this.botFor(params)
        const item = this.itemManager().cancelItem(bot, botItemActor(bot), numberParam(params, 'number'), {
          reason: stringParam(params, 'reason'),
          force: params['force'] === true
        })
        return { item: viewItem(item, this.dispatchFacts(bot.name)) }
      }
      case 'items.link': {
        const bot = this.botFor(params)
        const refs = Array.isArray(params['refs'])
          ? params['refs'].filter((ref): ref is string => typeof ref === 'string')
          : []
        if (refs.length === 0) throw new Error('Missing parameter: refs')
        let item = this.itemManager().getItem(bot, numberParam(params, 'number'))
        for (const ref of refs) {
          item = this.itemManager().linkItem(bot, botItemActor(bot), item.uid, ref)
        }
        return { item: viewItem(item, this.dispatchFacts(bot.name)) }
      }
      case 'items.reassign': {
        const bot = this.botFor(params)
        const to = stringParam(params, 'to')
        let assignee: BotItemAssignee
        if (to === 'owner') {
          assignee = { kind: 'owner' }
        } else {
          const target = listBots().find((candidate) => candidate.name === to)
          if (!target) throw new Error(`Unknown bot: ${to}`)
          assignee = { kind: 'bot', botId: target.id, name: target.name }
        }
        const item = this.itemManager().reassignItem(
          bot,
          botItemActor(bot),
          numberParam(params, 'number'),
          assignee,
          optionalStringParam(params, 'note')
        )
        return { item: viewItem(item, this.dispatchFacts(item.ownerBotName ?? bot.name)) }
      }
      // Automations (schedules.ts): the bot manages its OWN
      // automations through the same store the owner's Settings
      // form edits — add/update/remove land on the whole-list save,
      // run-now on the live Scheduler. Origin is stamped here, the
      // one place bot-created definitions enter ('bot', or 'import'
      // for the automations an import brings over).
      case 'schedules.list': {
        const bot = this.botFor(params)
        return { schedules: listSchedules(bot.name) }
      }
      case 'schedules.add': {
        const bot = this.botFor(params)
        const input = scheduleInputParam(params)
        const schedule = addSchedule(bot.name, {
          ...input,
          // The import flow (bot-import.ts) marks the automations it
          // brings over; every other bot-created schedule is 'bot'.
          origin: input.origin === 'import' ? 'import' : 'bot'
        })
        return { schedule }
      }
      case 'schedules.update': {
        const bot = this.botFor(params)
        const patch = isRecord(params['patch']) ? params['patch'] : {}
        const schedule = updateSchedule(bot.name, stringParam(params, 'scheduleId'), {
          ...(typeof patch['name'] === 'string' ? { name: patch['name'] } : {}),
          ...(typeof patch['prompt'] === 'string' ? { prompt: patch['prompt'] } : {}),
          ...(isRecord(patch['trigger'])
            ? { trigger: patch['trigger'] as unknown as ScheduleTrigger }
            : {}),
          ...(typeof patch['enabled'] === 'boolean' ? { enabled: patch['enabled'] } : {}),
          ...(typeof patch['timezone'] === 'string' || patch['timezone'] === null
            ? { timezone: patch['timezone'] as string | null }
            : {})
        })
        return { schedule }
      }
      case 'schedules.remove': {
        const bot = this.botFor(params)
        const schedule = removeSchedule(bot.name, stringParam(params, 'scheduleId'))
        return { schedule }
      }
      case 'schedules.runNow': {
        const bot = this.botFor(params)
        if (!this.deps.scheduler) {
          throw new Error('The scheduler is not available on this server.')
        }
        const schedules = this.deps.scheduler.runNow(
          bot.name,
          stringParam(params, 'scheduleId')
        )
        return { schedules }
      }
      // Bot proposals (proposals.ts, F10): a bot proposes; the
      // record waits for the owner's Create press in the app. The
      // CLI gets the pending proposal back as its receipt.
      case 'bots.propose': {
        const bot = this.botFor(params)
        const proposal = this.proposalManager().propose(bot, {
          name: stringParam(params, 'name'),
          purpose: optionalStringParam(params, 'purpose') ?? null,
          agent: stringParam(params, 'agent') as BotDefinition['agent'],
          account: optionalStringParam(params, 'account') ?? null,
          ...(optionalStringParam(params, 'permissionMode')
            ? {
                permissionMode: optionalStringParam(
                  params,
                  'permissionMode'
                ) as BotDefinition['permissionMode']
              }
            : {})
        })
        return { proposal }
      }
      // Bot import (bot-import.ts, D3): the importing bot's own
      // surface — discovery is the host's list, the read is guarded,
      // and the plan/done cards are recorded in the bot's home and
      // posted into its chat as host lines.
      case 'bot.importSources': {
        this.botFor(params)
        return { sources: findBotImportSources() }
      }
      case 'bot.importRead': {
        this.botFor(params)
        return { text: readForImport(stringParam(params, 'path')) }
      }
      case 'bot.importPlan': {
        const bot = this.botFor(params)
        const plan = validateBotImportPlan(params['plan'])
        recordBotImportPlan(bot.name, plan)
        this.deps.sessions?.postHostLine(bot, botImportPlanText(plan))
        return { message: 'Plan posted in your chat. Wait for your owner\u2019s answer before setting anything up.' }
      }
      case 'bot.importDone': {
        const bot = this.botFor(params)
        const done = validateBotImportDone(params['done'])
        recordBotImportDone(bot.name, done)
        this.deps.sessions?.postHostLine(bot, botImportDoneText(done))
        return { message: 'Import summary posted in your chat.' }
      }
      default:
        throw new Error(`Unknown method: ${method || '(none)'}`)
    }
  }

  /** The proposal manager, or a refusal when this server was built without one. */
  private proposalManager(): ProposalManager {
    if (!this.deps.proposals) throw new Error('Proposals are not available on this server.')
    return this.deps.proposals
  }

  /** The item manager, or a refusal when this server was built without one. */
  private itemManager(): ItemManager {
    if (!this.items) throw new Error('Items are not available on this server.')
    return this.items
  }

  /**
   * The explicit --item number on worker-start/send, when given. Only
   * the caller's own flag names an item — a number inside the brief
   * text is never guessed at.
   */
  private explicitItemNumber(params: Record<string, unknown>): number | undefined {
    const raw = params['item']
    if (raw === undefined) return undefined
    if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1) {
      throw new Error('--item must be an item number.')
    }
    return raw
  }

  /** An explicit --item must name an open item in the calling bot's store. */
  private requireOpenItem(bot: BotDefinition, number: number): void {
    const item = this.itemManager().getItem(bot, number)
    if (!isOpenBotItemStatus(item.status)) {
      throw new Error(
        `Item #${number} is ${item.status}; reopen it before starting work on it.`
      )
    }
  }

  /**
   * Link a dispatch that just started successfully to its item
   * (Orca's linkStartedWorker, #113): the explicit --item number when
   * given, else — for a follow-up or retry with no number — the one
   * open item already linked to this worker's dispatches, but only
   * when that relationship is unique. Returns the linked item's
   * number, or undefined when nothing was linked. A link failure
   * after a successful start never fails the start: the dispatch is
   * already running and its receipt is the starter's to act on.
   */
  private linkDispatchToItem(
    bot: BotDefinition,
    dispatchId: string,
    explicitNumber: number | undefined,
    inheritRefs: readonly string[],
    options: { moveToWorking: boolean }
  ): number | undefined {
    try {
      if (explicitNumber !== undefined) {
        return this.itemManager().linkStartedWorker(
          bot,
          botItemActor(bot),
          explicitNumber,
          dispatchId,
          options
        )?.number
      }
      if (!this.items) return undefined
      const candidates = this.items.itemsLinkingDispatches(bot, inheritRefs)
      if (candidates.length !== 1) return undefined
      return this.items.linkStartedWorker(
        bot,
        botItemActor(bot),
        candidates[0]!.uid,
        dispatchId,
        options
      )?.number
    } catch {
      return undefined
    }
  }

  /** A bot's dispatch records as item-link facts (the close guard's view). */
  private dispatchFacts(botName: string): ItemDispatchFact[] {
    return this.workers.listDispatches(botName).map((dispatch) => ({
      id: dispatch.id,
      ...(dispatch.workerId ? { workerId: dispatch.workerId } : {}),
      status: dispatch.status,
      ...(dispatch.discarded ? { discarded: true } : {}),
      task: dispatch.task
    }))
  }
}

/**
 * A ScheduleInput out of RPC params (the CLI's automation-add). The
 * trigger rides through as-is: schedules.ts validates it under the
 * strict new-input gate and throws its own field-naming errors.
 */
function scheduleInputParam(params: Record<string, unknown>): ScheduleInput {
  const input = isRecord(params['input']) ? params['input'] : {}
  return {
    name: stringParam(input, 'name'),
    prompt: stringParam(input, 'prompt'),
    trigger: input['trigger'] as ScheduleTrigger,
    ...(typeof input['enabled'] === 'boolean' ? { enabled: input['enabled'] } : {}),
    ...(typeof input['timezone'] === 'string' ? { timezone: input['timezone'] } : {}),
    ...(input['origin'] === 'import' ? { origin: 'import' as const } : {})
  }
}

function numberParam(params: Record<string, unknown>, key: string): number {
  const value = params[key]
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw new Error(`Missing or invalid parameter: ${key}`)
  }
  return value
}
