import type { ChildProcess } from 'node:child_process'
import { t } from './i18n'

/**
 * A minimal JSON-RPC peer over a child process's stdio, speaking
 * newline-delimited JSON (the ACP wire format). Used by the agy ACP
 * session and the Codex app-server session.
 *
 * The robustness limits follow Orca's ACP transport
 * (src/main/acp/transport/, MIT License — see THIRD-PARTY-NOTICES.md):
 * a per-line size cap with prefix-based settlement of oversized frames
 * (acp-peer-limits.ts, acp-oversized-lines.ts and the prefix classifier
 * of src/shared/json-stream/json-rpc-record-prefix.ts), a serialized
 * byte-capped write queue (acp-write-queue.ts over
 * provider-stdio-write-queue.ts), caps on pending and incoming
 * requests (acp-pending-calls.ts, acp-incoming-requests.ts) and a
 * per-request deadline (acp-errors.ts startAcpRequestDeadline).
 * Without them one stalled or giant stream could wedge a turn
 * forever: an unbounded buffer grows, a write to a dead stream
 * silently vanishes, and a request nobody answers never settles.
 *
 * Not ported, because Manta has no equivalent surface: Orca's relay
 * and output-drain machinery (the peer here owns the child's stdio
 * directly), its late-reply handlers and abort-withdraw plumbing (a
 * timed-out call here is simply rejected; a late reply is dropped as
 * an unknown id, which ACP agents tolerate), and the SDK-coupled
 * frame accounting of acp-connection-framing.ts (this peer measures
 * the buffer itself).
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

/** A frame grew past the line cap (Orca's AcpFrameTooLargeError). */
export class AcpFrameTooLargeError extends Error {
  readonly method: string | null
  readonly observedBytes: number
  readonly maxBytes: number
  constructor(args: { method: string | null; observedBytes: number; maxBytes: number }) {
    super(
      `ACP frame too large${args.method ? ` for ${args.method}` : ''}: ` +
        `${args.observedBytes} bytes exceeds ${args.maxBytes} bytes`
    )
    this.name = 'AcpFrameTooLargeError'
    this.method = args.method
    this.observedBytes = args.observedBytes
    this.maxBytes = args.maxBytes
  }
}

/** The stream ended or a write failed while calls were in flight. */
export class AcpConnectionClosedError extends Error {
  constructor(message = 'ACP connection closed') {
    super(message)
    this.name = 'AcpConnectionClosedError'
  }
}

/** A request's deadline passed with no reply (Orca's AcpRequestTimeoutError). */
export class AcpRequestTimeoutError extends Error {
  readonly method: string
  readonly timeoutMs: number
  constructor(args: { method: string; timeoutMs: number }) {
    super(t('ACP リクエストがタイムアウトしました：{method}（{timeoutMs}ms）', { method: args.method, timeoutMs: args.timeoutMs }))
    this.name = 'AcpRequestTimeoutError'
    this.method = args.method
    this.timeoutMs = args.timeoutMs
  }
}

/**
 * Orca's ACP_MAX_LINE_BYTES: below the ACP SDK's 32 MiB read cap, so
 * the largest legitimate frame still fits.
 */
export const ACP_MAX_LINE_BYTES = 31 * 1024 * 1024

export interface AcpPeerOptions {
  /** Per-line cap in bytes. Default ACP_MAX_LINE_BYTES. */
  maxLineBytes?: number
  /** Bytes allowed to sit queued for the child's stdin. Default 2× the line cap. */
  maxQueuedWriteBytes?: number
  /** Outgoing calls allowed in flight at once. Default 128. */
  maxPendingRequests?: number
  /** Incoming agent requests handled at once. Default 128. */
  maxIncomingRequests?: number
  /**
   * Default per-request deadline in ms; null (the default) leaves a
   * call unbounded unless the call itself passes a timeout — turns
   * and prompts run as long as the agent needs.
   */
  requestTimeoutMs?: number | null
}

export interface AcpCallOptions {
  /** This call's deadline in ms; null leaves it unbounded. Overrides the peer default. */
  timeoutMs?: number | null
}

export interface AcpPeerHandlers {
  /**
   * Answer a request from the agent. Return the result (or a promise
   * for it); throw AcpRpcError to answer with that error, or any other
   * error to answer -32603. Throw AcpRpcError(-32601, …) for methods
   * the host does not implement.
   */
  onRequest: (method: string, params: unknown) => Promise<unknown> | unknown
  /** A notification from the agent (no reply is ever sent). */
  onNotification: (method: string, params: unknown) => void
  /** The stream closed (process exit or dispose): pending calls reject. */
  onClose?: () => void
}

interface PendingCall {
  method: string
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout> | null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function bounded(name: string, value: number): number {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error(`Invalid ACP peer limit: ${name}`)
  }
  return value
}

function requestTimeout(value: number | null | undefined): number | null {
  if (value === null || value === undefined) return null
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error('Invalid ACP peer limit: requestTimeoutMs')
  }
  return value
}

// ---------------------------------------------------------------------------
// The leading-fields scan and prefix classification, ported from Orca's
// src/shared/json-stream/json-rpc-record-prefix.ts (MIT). It reads the
// envelope of a possibly-truncated line without parsing the whole frame,
// so an oversized line can be settled from its first fields alone.
// ---------------------------------------------------------------------------

type JsonRpcPrefix =
  | { kind: 'server-request'; id: number | string; method: string }
  | { kind: 'response'; id: number }
  | { kind: 'response-unknown' }
  | { kind: 'notification' }
  | { kind: 'other' }

interface LeadingProperty {
  key: string
  value?: string | number | boolean | null
  unreadableNumber?: true
}

function readJsonStringEnd(text: string, start: number): number | null {
  if (text[start] !== '"') return null
  let cursor = start + 1
  while (cursor < text.length) {
    if (text[cursor] === '\\') {
      cursor += 2
      continue
    }
    if (text[cursor] === '"') return cursor + 1
    cursor += 1
  }
  return null
}

function skipJsonContainer(text: string, start: number): number | null {
  const stack: string[] = []
  let cursor = start
  while (cursor < text.length) {
    const char = text[cursor]
    if (char === '"') {
      const end = readJsonStringEnd(text, cursor)
      if (end === null) return null
      cursor = end
      continue
    }
    if (char === '{' || char === '[') {
      stack.push(char === '{' ? '}' : ']')
      cursor += 1
      continue
    }
    if (char === '}' || char === ']') {
      if (stack.pop() !== char) return null
      cursor += 1
      if (stack.length === 0) return cursor
      continue
    }
    cursor += 1
  }
  return null
}

function skipJsonLiteral(text: string, start: number): number | null {
  for (const literal of ['true', 'false', 'null'] as const) {
    if (!text.startsWith(literal, start)) continue
    const end = start + literal.length
    return /[\s,}\]]/.test(text[end] ?? '') ? end : null
  }
  return null
}

/**
 * The leading top-level fields of a JSON object, read without parsing
 * it. The scan ends at the first object or array value (its key is
 * still listed), so an envelope's params/result payload is never
 * walked.
 */
function leadingJsonProperties(prefix: string): LeadingProperty[] {
  const properties: LeadingProperty[] = []
  let cursor = 0
  const skipWhitespace = (): void => {
    while (/\s/.test(prefix[cursor] ?? '')) cursor += 1
  }
  /** Steps past the separator after a value; true when another field follows. */
  const next = (): boolean => {
    skipWhitespace()
    const isComma = prefix[cursor] === ','
    cursor += 1
    return isComma
  }
  skipWhitespace()
  if (prefix[cursor] !== '{') return properties
  cursor += 1
  while (properties.length < 8) {
    skipWhitespace()
    const keyEnd = readJsonStringEnd(prefix, cursor)
    if (keyEnd === null) break
    let key: unknown
    try {
      key = JSON.parse(prefix.slice(cursor, keyEnd))
    } catch {
      break
    }
    cursor = keyEnd
    skipWhitespace()
    if (prefix[cursor] !== ':') break
    cursor += 1
    skipWhitespace()
    if (prefix[cursor] === '{' || prefix[cursor] === '[') {
      properties.push({ key: String(key) })
      break
    }
    const literalEnd = skipJsonLiteral(prefix, cursor)
    if (literalEnd !== null) {
      properties.push({ key: String(key) })
      cursor = literalEnd
      if (!next()) break
      continue
    }
    const stringEnd = readJsonStringEnd(prefix, cursor)
    if (stringEnd !== null) {
      try {
        properties.push({ key: String(key), value: JSON.parse(prefix.slice(cursor, stringEnd)) })
      } catch {
        break
      }
      cursor = stringEnd
      if (!next()) break
      continue
    }
    // The whole JSON number, ended by a delimiter, so `1e3` or a `12`
    // cut from `123` is never read as another id.
    const rest = prefix.slice(cursor)
    const match = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(rest)
    const numberEnd = cursor + (match?.[0].length ?? 0)
    if (!match || !/[\s,}]/.test(prefix[numberEnd] ?? '')) {
      if (match || /^-?$/.test(rest)) {
        properties.push({ key: String(key), unreadableNumber: true })
      }
      break
    }
    properties.push({ key: String(key), value: Number(match[0]) })
    cursor = numberEnd
    if (!next()) break
  }
  return properties
}

function classifyJsonRpcPrefix(prefix: string): JsonRpcPrefix {
  // Inspect complete top-level fields only; nested result/params must
  // not impersonate JSON-RPC envelope keys.
  const properties = leadingJsonProperties(prefix)
  const method = properties.find((property) => property.key === 'method')?.value
  const idProperty = properties.find((property) => property.key === 'id')
  const id = idProperty?.value
  if (typeof method === 'string' && (typeof id === 'number' || typeof id === 'string')) {
    return { kind: 'server-request', id, method }
  }
  if (
    typeof id === 'number' &&
    properties.some((property) => property.key === 'result' || property.key === 'error')
  ) {
    return { kind: 'response', id }
  }
  // A numeric id cut off by the prefix could belong to any pending
  // call; a cut server request lands here too, since answering a
  // guessed id could cancel another live request.
  if (typeof id === 'number' || idProperty?.unreadableNumber) {
    return { kind: 'response-unknown' }
  }
  if (typeof method === 'string') {
    return { kind: 'notification' }
  }
  return { kind: 'other' }
}

// ---------------------------------------------------------------------------

/** How much of a truncated line the oversized settlement reads (Orca's bound). */
const ACP_OVERSIZED_PREFIX_CHARS = 64 * 1024

interface WriteFrame {
  payload: string
  bytes: number
  resolve: () => void
  reject: (error: Error) => void
}

export class AcpPeer {
  private readonly child: ChildProcess
  private readonly handlers: AcpPeerHandlers
  private readonly maxLineBytes: number
  private readonly maxQueuedWriteBytes: number
  private readonly maxPendingRequests: number
  private readonly maxIncomingRequests: number
  private readonly defaultTimeoutMs: number | null

  private buffer = ''
  /** True while the rest of an oversized line is being skipped. */
  private skippingOversized = false
  private nextId = 1
  private readonly pending = new Map<number, PendingCall>()
  private readonly incomingIds = new Set<number | string>()
  private incomingCount = 0

  private writeQueue: WriteFrame[] = []
  private queuedWriteBytes = 0
  private writeActive = false
  private closed = false

  constructor(child: ChildProcess, handlers: AcpPeerHandlers, options: AcpPeerOptions = {}) {
    this.child = child
    this.handlers = handlers
    this.maxLineBytes = bounded('maxLineBytes', options.maxLineBytes ?? ACP_MAX_LINE_BYTES)
    this.maxQueuedWriteBytes = bounded(
      'maxQueuedWriteBytes',
      options.maxQueuedWriteBytes ?? this.maxLineBytes * 2
    )
    this.maxPendingRequests = bounded('maxPendingRequests', options.maxPendingRequests ?? 128)
    this.maxIncomingRequests = bounded(
      'maxIncomingRequests',
      options.maxIncomingRequests ?? 128
    )
    this.defaultTimeoutMs = requestTimeout(options.requestTimeoutMs)

    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', (chunk: string) => this.onData(chunk))
    child.stdout?.on('close', () => this.shutdown())
    child.stdin?.on('error', () => this.shutdown())
  }

  /** Call a method on the agent; resolves with its result, rejects with AcpRpcError. */
  call(method: string, params?: unknown, options: AcpCallOptions = {}): Promise<unknown> {
    if (this.closed) {
      return Promise.reject(new AcpConnectionClosedError())
    }
    if (this.pending.size >= this.maxPendingRequests) {
      return Promise.reject(
        new Error(`ACP pending request capacity exceeded (${this.maxPendingRequests})`)
      )
    }
    const id = this.nextId++
    const timeoutMs =
      options.timeoutMs !== undefined ? requestTimeout(options.timeoutMs) : this.defaultTimeoutMs
    return new Promise<unknown>((resolve, reject) => {
      const pending: PendingCall = { method, resolve, reject, timer: null }
      if (timeoutMs !== null) {
        pending.timer = setTimeout(() => {
          if (this.pending.delete(id)) {
            reject(new AcpRequestTimeoutError({ method, timeoutMs }))
          }
        }, timeoutMs)
        pending.timer.unref?.()
      }
      this.pending.set(id, pending)
      const message: Record<string, unknown> = { jsonrpc: '2.0', id, method }
      if (params !== undefined) message['params'] = params
      void this.enqueueWrite(JSON.stringify(message)).catch((error: unknown) => {
        // A failed write fails only this call; enqueueWrite has already
        // closed the peer when the stream itself is broken, which
        // settles every other pending call with it.
        if (this.pending.delete(id)) {
          if (pending.timer) clearTimeout(pending.timer)
          reject(error instanceof Error ? error : new Error(String(error)))
        }
      })
    })
  }

  /** Send a notification (no response is expected or awaited). */
  notify(method: string, params?: unknown): void {
    if (this.closed) return
    const message: Record<string, unknown> = { jsonrpc: '2.0', method }
    if (params !== undefined) message['params'] = params
    void this.enqueueWrite(JSON.stringify(message)).catch(() => undefined)
  }

  /** Close the peer: every pending call rejects, later calls fail at once. */
  close(): void {
    this.shutdown()
  }

  private shutdown(): void {
    if (this.closed) return
    this.closed = true
    const error = new AcpConnectionClosedError()
    for (const pending of this.pending.values()) {
      if (pending.timer) clearTimeout(pending.timer)
      pending.reject(error)
    }
    this.pending.clear()
    for (const frame of this.writeQueue) frame.reject(error)
    this.writeQueue = []
    this.queuedWriteBytes = 0
    try {
      this.handlers.onClose?.()
    } catch {
      // A close handler must never take the peer down with it.
    }
  }

  // -- writes (Orca's serialized, byte-capped write queue) ----------

  private enqueueWrite(line: string): Promise<void> {
    if (this.closed) return Promise.reject(new AcpConnectionClosedError())
    const payload = line + '\n'
    const bytes = Buffer.byteLength(payload)
    if (bytes > this.maxQueuedWriteBytes - this.queuedWriteBytes) {
      return Promise.reject(new Error('ACP write capacity exceeded'))
    }
    return new Promise<void>((resolve, reject) => {
      this.writeQueue.push({ payload, bytes, resolve, reject })
      this.queuedWriteBytes += bytes
      this.pumpWrites()
    })
  }

  private pumpWrites(): void {
    if (this.writeActive || this.closed) return
    const frame = this.writeQueue[0]
    if (!frame) return
    this.writeActive = true
    let settled = false
    const finish = (error?: Error): void => {
      if (settled) return
      settled = true
      this.writeActive = false
      this.writeQueue.shift()
      this.queuedWriteBytes -= frame.bytes
      if (error) {
        frame.reject(error)
        // The stream is broken: no queued frame can follow.
        this.shutdown()
        return
      }
      frame.resolve()
      this.pumpWrites()
    }
    try {
      const stdin = this.child.stdin
      if (!stdin || stdin.destroyed || !stdin.writable) {
        finish(new AcpConnectionClosedError('ACP stream is not writable'))
        return
      }
      const flushed = stdin.write(frame.payload, (writeError) => {
        if (writeError) finish(writeError)
      })
      if (flushed) finish()
      // Otherwise the write callback settles the frame when it flushes.
    } catch (error) {
      finish(error instanceof Error ? error : new Error(String(error)))
    }
  }

  // -- reads ----------------------------------------------------------

  private onData(chunk: string): void {
    if (this.closed) return
    this.buffer += chunk
    for (;;) {
      const newline = this.buffer.indexOf('\n')
      if (this.skippingOversized) {
        if (newline === -1) {
          this.buffer = ''
          return
        }
        this.buffer = this.buffer.slice(newline + 1)
        this.skippingOversized = false
        continue
      }
      if (newline === -1) {
        if (Buffer.byteLength(this.buffer) > this.maxLineBytes) {
          this.settleOversizedLine()
          if (this.closed) return
          if (this.skippingOversized) {
            this.buffer = ''
            return
          }
          continue
        }
        return
      }
      const line = this.buffer.slice(0, newline)
      this.buffer = this.buffer.slice(newline + 1)
      if (Buffer.byteLength(line) > this.maxLineBytes) {
        this.settleOversizedLine(line)
        if (this.closed) return
        continue
      }
      this.handleLine(line)
      if (this.closed) return
    }
  }

  /**
   * Settle one oversized frame from its prefix alone (Orca's
   * settleOversizedAcpLine): a server request is refused so the agent
   * can retry smaller; a known response fails just that call; an
   * unidentifiable response poisons the stream (any pending call
   * could own the lost reply), so the connection closes; anything
   * else is ignored. `partialLine` is set when the newline already
   * arrived; without it the line is still streaming and its remainder
   * is skipped.
   */
  private settleOversizedLine(partialLine?: string): void {
    const source = partialLine ?? this.buffer
    const prefix = source.slice(0, ACP_OVERSIZED_PREFIX_CHARS)
    const observedBytes = Buffer.byteLength(source)
    const tooLarge = (method: string | null): AcpFrameTooLargeError =>
      new AcpFrameTooLargeError({ method, observedBytes, maxBytes: this.maxLineBytes })
    const classified = classifyJsonRpcPrefix(prefix)
    switch (classified.kind) {
      case 'server-request':
        void this.enqueueWrite(
          JSON.stringify({
            jsonrpc: '2.0',
            id: classified.id,
            error: { code: -32600, message: 'ACP frame too large' }
          })
        ).catch(() => undefined)
        break
      case 'response': {
        const pending = this.pending.get(classified.id)
        if (pending) {
          this.pending.delete(classified.id)
          if (pending.timer) clearTimeout(pending.timer)
          pending.reject(tooLarge(pending.method))
        }
        break
      }
      case 'response-unknown':
        this.shutdown()
        break
      default:
        break
    }
    if (partialLine === undefined) this.skippingOversized = true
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
        if (this.incomingIds.has(id)) return // A duplicate delivery is ignored.
        if (this.incomingCount >= this.maxIncomingRequests) {
          void this.enqueueWrite(
            JSON.stringify({
              jsonrpc: '2.0',
              id,
              error: { code: -32603, message: 'ACP incoming request capacity exceeded' }
            })
          ).catch(() => undefined)
          return
        }
        this.incomingIds.add(id)
        this.incomingCount += 1
        void this.answerRequest(id, method, msg['params']).finally(() => {
          this.incomingIds.delete(id)
          this.incomingCount -= 1
        })
      } else {
        try {
          this.handlers.onNotification(method, msg['params'])
        } catch {
          // A notification handler must never take the peer down.
        }
      }
      return
    }
    if (typeof id === 'number') {
      const call = this.pending.get(id)
      if (!call) return // A late or duplicate reply is dropped.
      this.pending.delete(id)
      if (call.timer) clearTimeout(call.timer)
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
      await this.enqueueWrite(JSON.stringify({ jsonrpc: '2.0', id, result: result ?? null }))
    } catch (error) {
      const rpcError =
        error instanceof AcpRpcError
          ? error
          : new AcpRpcError(
              -32603,
              error instanceof Error ? error.message : String(error)
            )
      await this.enqueueWrite(
        JSON.stringify({
          jsonrpc: '2.0',
          id,
          error: {
            code: rpcError.code,
            message: rpcError.message,
            ...(rpcError.data !== undefined ? { data: rpcError.data } : {})
          }
        })
      ).catch(() => undefined)
    }
  }
}
