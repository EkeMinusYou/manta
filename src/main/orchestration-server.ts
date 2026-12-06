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
import { join } from 'node:path'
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
import { getBotById, listBots, mantaHome, type BotDefinition } from './bots'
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
import {
  botItemActor,
  parseBotItemLinkRef,
  viewItem,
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
      case 'worker.start': {
        const bot = this.botFor(params)
        return this.workers.startWorker(bot, {
          workerName: stringParam(params, 'workerName'),
          project: optionalStringParam(params, 'project'),
          task: stringParam(params, 'spec'),
          origin: 'bot',
          oneShot: params['oneShot'] === true,
          // Absent --model means the definition's model applies;
          // startWorker's undefined carries exactly that.
          model: optionalStringParam(params, 'model')
        })
      }
      case 'worker.send': {
        const bot = this.botFor(params)
        return this.workers.sendToWorker(bot, stringParam(params, 'workerId'), stringParam(params, 'body'), {
          interrupt: params['interrupt'] === true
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
          ...(typeof patch['ask'] === 'string' ? { ask: patch['ask'] } : {}),
          ...(typeof patch['comment'] === 'string' ? { comment: patch['comment'] } : {}),
          ...(typeof patch['expectedVersion'] === 'number'
            ? { expectedVersion: patch['expectedVersion'] }
            : {})
        })
        return { item: viewItem(item, this.dispatchFacts(bot.name)) }
      }
      case 'items.comment': {
        const bot = this.botFor(params)
        const item = this.itemManager().commentItem(
          bot,
          botItemActor(bot),
          numberParam(params, 'number'),
          stringParam(params, 'text')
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
