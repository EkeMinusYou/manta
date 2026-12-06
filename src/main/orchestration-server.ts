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
import { getBotById, mantaHome, type BotDefinition } from './bots'
import type { WorkerManager } from './workers'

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

  constructor(private workers: WorkerManager) {}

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
      default:
        throw new Error(`Unknown method: ${method || '(none)'}`)
    }
  }
}
