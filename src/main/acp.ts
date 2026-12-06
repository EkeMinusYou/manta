import type { ChildProcess } from 'node:child_process'

/**
 * A minimal JSON-RPC 2.0 peer over a child process's stdio, speaking
 * ACP's newline-delimited framing (one JSON object per line). This is
 * the transport half of Manta's Antigravity session; the protocol
 * shapes themselves live in sessions.ts, next to the other providers.
 *
 * The shape follows Orca's ACP peer (src/main/acp/transport in the
 * Orca repo, MIT): requests from the agent are dispatched without
 * blocking the read loop — a handler may answer long after the request
 * arrived (an approval waits for the owner), while notifications and
 * responses keep flowing. Unknown methods are the handler's to refuse;
 * Orca's peer answers them -32601, and the session handler here does
 * the same by throwing an AcpRpcError with that code.
 */

/** An error that carries a JSON-RPC error code (and optional data) back to the agent. */
export class AcpRpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
    readonly data?: unknown
  ) {
    super(message)
    this.name = 'AcpRpcError'
  }
}

export interface AcpPeerHandlers {
  /**
   * Answer a request from the agent. Return the result (or a promise
   * for it); throw AcpRpcError to answer with that error, or any other
   * error to answer -32603. Throw AcpRpcError(-32601, …) for methods
   * the host does not implement.
   */
  onRequest: (method: string, params: unknown) => Promise<unknown>
  /** A notification from the agent (no reply is ever sent). */
  onNotification: (method: string, params: unknown) => void
  /** The stream closed (process exit or dispose): pending calls reject. */
  onClose?: () => void
}

interface PendingCall {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export class AcpPeer {
  private buffer = ''
  private nextId = 1
  private pending = new Map<number, PendingCall>()
  private closed = false

  constructor(
    private child: ChildProcess,
    private handlers: AcpPeerHandlers
  ) {
    child.stdout?.on('data', (chunk: Buffer) => this.onData(chunk))
  }

  /** Call a method on the agent; resolves with its result, rejects with AcpRpcError. */
  call(method: string, params: unknown): Promise<unknown> {
    if (this.closed) {
      return Promise.reject(new AcpRpcError(-32000, 'ACP connection is closed'))
    }
    const id = this.nextId++
    return new Promise<unknown>((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.write({ jsonrpc: '2.0', id, method, params })
    })
  }

  /** Send a notification (no response is expected or awaited). */
  notify(method: string, params: unknown): void {
    if (this.closed) return
    this.write({ jsonrpc: '2.0', method, params })
  }

  /** Close the peer: every pending call rejects, later calls fail at once. */
  close(): void {
    if (this.closed) return
    this.closed = true
    const error = new AcpRpcError(-32000, 'ACP connection closed')
    for (const call of this.pending.values()) call.reject(error)
    this.pending.clear()
    this.handlers.onClose?.()
  }

  private write(message: Record<string, unknown>): void {
    try {
      this.child.stdin?.write(JSON.stringify(message) + '\n')
    } catch {
      // A dead stdin surfaces through the child's exit; nothing to do here.
    }
  }

  private onData(chunk: Buffer): void {
    this.buffer += chunk.toString('utf8')
    let index = this.buffer.indexOf('\n')
    while (index >= 0) {
      const line = this.buffer.slice(0, index)
      this.buffer = this.buffer.slice(index + 1)
      if (line.trim()) this.handleLine(line)
      index = this.buffer.indexOf('\n')
    }
  }

  private handleLine(line: string): void {
    let msg: Record<string, unknown>
    try {
      const parsed: unknown = JSON.parse(line)
      if (!isRecord(parsed)) return
      msg = parsed
    } catch {
      // Not JSON: the agent's stray stdout noise, never protocol. Ignore.
      return
    }
    const id = msg['id']
    const method = msg['method']
    if (typeof method === 'string') {
      if (typeof id === 'number' || typeof id === 'string') {
        // A request from the agent: dispatch without awaiting, so a
        // long-lived answer (an approval prompt) never stalls the
        // stream of notifications and responses behind it.
        void this.answerRequest(id, method, msg['params'])
      } else {
        this.handlers.onNotification(method, msg['params'])
      }
      return
    }
    if (typeof id === 'number') {
      const call = this.pending.get(id)
      if (!call) return
      this.pending.delete(id)
      if ('error' in msg && isRecord(msg['error'])) {
        const error = msg['error']
        call.reject(
          new AcpRpcError(
            typeof error['code'] === 'number' ? error['code'] : -32603,
            typeof error['message'] === 'string' ? error['message'] : 'ACP request failed',
            error['data']
          )
        )
      } else {
        call.resolve(msg['result'])
      }
    }
  }

  private async answerRequest(
    id: number | string,
    method: string,
    params: unknown
  ): Promise<void> {
    try {
      const result = await this.handlers.onRequest(method, params)
      this.write({ jsonrpc: '2.0', id, result: result ?? null })
    } catch (error) {
      if (error instanceof AcpRpcError) {
        this.write({
          jsonrpc: '2.0',
          id,
          error: {
            code: error.code,
            message: error.message,
            ...(error.data !== undefined ? { data: error.data } : {})
          }
        })
      } else {
        this.write({
          jsonrpc: '2.0',
          id,
          error: { code: -32603, message: error instanceof Error ? error.message : String(error) }
        })
      }
    }
  }
}
