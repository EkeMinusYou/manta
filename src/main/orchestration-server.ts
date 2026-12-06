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
import { getBotById, listBots, mantaHome, type BotDefinition } from './bots'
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

export class OrchestrationServer {
  private server: Server | null = null
  private sockets = new Set<Socket>()

  constructor(
    private workers: WorkerManager,
    private items?: ItemManager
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
      default:
        throw new Error(`Unknown method: ${method || '(none)'}`)
    }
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

function numberParam(params: Record<string, unknown>, key: string): number {
  const value = params[key]
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw new Error(`Missing or invalid parameter: ${key}`)
  }
  return value
}
