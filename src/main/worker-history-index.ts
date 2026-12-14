/**
 * Worker history index (#157): a rebuildable SQLite index over the
 * per-dispatch JSON records in a bot's `dispatches/` folder.
 *
 * The JSON record files remain the source of truth. This module never
 * writes, rewrites, or deletes them; the database beside them
 * (`<botDir>/worker-history-index.sqlite3`) is derived data that can
 * be quarantined and rebuilt from the records at any time. That is
 * the same posture Orca's orchestration DB and T3 Code's persistence
 * take on node:sqlite: WAL mode, a damaged-file check on open, and a
 * rebuild instead of a repair attempt when the file is not a
 * database anymore.
 *
 * Generations, not flags. Builds and flushes run as serialized
 * operations (one at a time, through an internal queue) and apply
 * chunked commits, so the table can be mid-migration while an
 * operation runs. Readers therefore only ever see a SEALED
 * generation: a build seals (bumps the generation, stamps the
 * metadata) only when it provably reconciled the whole folder —
 * every listed file stat'ed and read or verified unchanged, no file
 * changed under it mid-scan (apply-time re-stat), and no dirty mark
 * arrived after the build's snapshot. Anything less (directory
 * unreadable, stat/read failure, a record rewritten or added
 * mid-import, a dirty mark surviving the build) leaves the index
 * unsealed and typically tainted: queries return null and callers
 * use the JSON records. A failed build never deletes rows on
 * suspicion; an unreadable directory is not an empty directory.
 *
 * Main-thread discipline (the review this module was rewritten
 * for): the constructor and the record-write hook do NO database
 * work. Opening (with its quick_check) happens lazily inside the
 * async build/flush, the write hook only marks the record dirty in
 * memory, and contention surfaces as a fast busy failure (timeout
 * 0) that keeps the dirty mark and retries later — never as a
 * multi-second synchronous wait on the input path.
 *
 * Bot isolation is physical first: one index file per bot folder.
 * A scope whose bot identity disagrees with the identity recorded
 * inside an existing index file (same folder, recreated bot)
 * quarantines that file instead of serving its rows; the registry
 * likewise refuses to hand back a connection whose scope identity
 * changed. The record's own `botId`/`botName` are also checked at
 * import (the same matching `listDispatches` applies).
 *
 * What the index stores is deliberately less than the record:
 * filter fields, lengths instead of bodies, short heads of task and
 * error text for candidate search, retryOf, and each source file's
 * size/mtime/hash. Provider session handles, account names, full
 * briefs, and full result bodies are NOT copied in. Search returns
 * candidates; verification against the source record is the read
 * path's job.
 *
 * Read paths and #154. `listDispatches` still serves from the JSON
 * scan (async bulk-read is #154's, the IPC summary shape #156's).
 * The connected consumer is `taskRecordsOf`, and only behind
 * `verifySnapshotSync`: every indexed file's size+mtime must still
 * match a fresh stat, with no foreign records at build time and no
 * dirty marks outstanding. Directory mtime alone cannot prove that
 * (it does not move when a file is overwritten in place), so it is
 * not used. Residual: a rewrite that preserves both size and mtime
 * evades the check — the same trust the record files themselves
 * already require. If #154's shared settle-read replaces
 * `taskRecordsOf` callers entirely, this connection should be
 * dropped rather than kept as decoration: maintenance without a
 * consumer is waste. Hydration, corrupt handling, and settling stay
 * on the existing code paths either way.
 */
import { createHash } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  readdirSync,
  renameSync,
  statSync
} from 'node:fs'
import { readFile, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'

/** The record fields the index reads. Structural, on purpose: this
 * module must not import workers.ts (that would cycle), and tests
 * load it standalone. */
export interface WorkerHistoryRecordLike {
  id: string
  botId?: string
  botName: string
  workerId?: string
  workerName?: string
  agent?: string
  status: string
  origin?: string
  createdAt: string
  finishedAt?: string
  discarded?: boolean
  retryOf?: string
  task?: string
  result?: string
  resultFile?: string
  errorMessage?: string
}

/** Where one bot's index lives and how its records are owned. */
export interface WorkerHistoryIndexScope {
  botName: string
  /** The bot's stable UUID when the bot is known; null mirrors
   * "no owner" in listDispatches (botId-bearing records then match
   * nothing, name-only records match by botName). */
  botId: string | null
  dispatchesDir: string
  indexPath: string
}

export interface WorkerHistoryIndexRow {
  id: string
  botId: string
  botName: string
  workerId: string | null
  workerName: string
  agent: string
  status: string
  origin: string | null
  createdAt: string
  finishedAt: string | null
  discarded: boolean
  taskLen: number
  taskHead: string
  resultLen: number
  hasResultFile: boolean
  errorHead: string
}

export interface WorkerHistoryIndexStats {
  /** True only when this run sealed a generation (or, for flush,
   * settled every mark it took). A false run may have applied some
   * chunks, but it is not servable and the JSON records carry reads
   * until a later run seals. */
  ok: boolean
  scanned: number
  added: number
  updated: number
  removed: number
  corrupt: number
  skippedForeign: number
  /** Files that changed between the stat snapshot and apply time;
   * skipped so a stale read can never overwrite a newer write. The
   * dirty mark / next refresh picks them up. */
  skippedChanged: number
}

export type WorkerHistoryIndexStatus = 'ready' | 'building' | 'unavailable' | 'failed'

export interface WorkerHistoryListQuery {
  status?: string
  workerId?: string
  limit?: number
  offset?: number
}

const HEAD_CAP = 160
/** Files processed per yielded chunk during import/refresh. */
const CHUNK = 96
/** Apply-batch size for the short write transactions. */
const APPLY_BATCH = 256
/** Bumped whenever the stored schema changes shape; an index file
 * whose recorded version differs is quarantined and rebuilt. */
const SCHEMA_VERSION = '2'
const RECORD_STATUSES = new Set(['running', 'done', 'failed'])

// --- node:sqlite access (lazy, Orca's sync-database pattern) ------
interface SqliteStatementLike {
  run(...params: unknown[]): unknown
  get(...params: unknown[]): Record<string, unknown> | undefined
  all(...params: unknown[]): Record<string, unknown>[]
}
interface SqliteDbLike {
  exec(sql: string): void
  prepare(sql: string): SqliteStatementLike
  close(): void
}
type DatabaseSyncCtor = new (
  path: string,
  options?: { readonly?: boolean; timeout?: number }
) => SqliteDbLike

function loadDatabaseSync(): DatabaseSyncCtor | null {
  try {
    const sqlite = process.getBuiltinModule?.('node:sqlite') as
      | { DatabaseSync?: unknown }
      | undefined
    return typeof sqlite?.DatabaseSync === 'function'
      ? (sqlite.DatabaseSync as DatabaseSyncCtor)
      : null
  } catch {
    return null
  }
}

let databaseSyncCtor: DatabaseSyncCtor | null | undefined

/** Whether this runtime (the packaged Electron Node included) can
 * open a node:sqlite database at all. */
export function isWorkerHistorySqliteAvailable(): boolean {
  databaseSyncCtor ??= loadDatabaseSync()
  return databaseSyncCtor !== null
}

/** SQLITE_CORRUPT / SQLITE_NOTADB low bytes (T3 Code's check). */
function isDamagedError(error: unknown): boolean {
  const code = (error as { errcode?: unknown } | null)?.errcode
  if (typeof code !== 'number') return false
  const low = code & 0xff
  return low === 11 || low === 26
}

function sha256Hex(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex')
}

function head(text: string | undefined): string {
  return text ? text.slice(0, HEAD_CAP) : ''
}

function escapeLike(term: string): string {
  return term.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_')
}

interface SourceStat {
  size: number
  mtimeMs: number
}

interface DirtyEntry {
  seq: number
  workerId: string | null
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS dispatches (
  id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL,
  bot_name TEXT NOT NULL,
  worker_id TEXT,
  worker_name TEXT NOT NULL DEFAULT '',
  agent TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL,
  origin TEXT,
  created_at TEXT NOT NULL,
  finished_at TEXT,
  discarded INTEGER NOT NULL DEFAULT 0,
  retry_of TEXT,
  task_len INTEGER NOT NULL DEFAULT 0,
  task_head TEXT NOT NULL DEFAULT '',
  result_len INTEGER NOT NULL DEFAULT 0,
  has_result_file INTEGER NOT NULL DEFAULT 0,
  error_head TEXT NOT NULL DEFAULT '',
  source_size INTEGER NOT NULL DEFAULT -1,
  source_mtime_ms INTEGER NOT NULL DEFAULT 0,
  source_sha256 TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_dispatches_created ON dispatches(created_at, id);
CREATE INDEX IF NOT EXISTS idx_dispatches_status_created ON dispatches(status, created_at, id);
CREATE INDEX IF NOT EXISTS idx_dispatches_worker_created ON dispatches(worker_id, created_at, id);
CREATE TABLE IF NOT EXISTS corrupt_dispatches (
  id TEXT PRIMARY KEY,
  source_size INTEGER NOT NULL DEFAULT -1,
  source_mtime_ms INTEGER NOT NULL DEFAULT 0
);`

const META_SCHEMA = `CREATE TABLE IF NOT EXISTS index_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
)`

const UPSERT_SQL = `INSERT INTO dispatches (
  id, bot_id, bot_name, worker_id, worker_name, agent, status, origin,
  created_at, finished_at, discarded, retry_of, task_len, task_head,
  result_len, has_result_file, error_head, source_size, source_mtime_ms,
  source_sha256
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET
  bot_id = excluded.bot_id, bot_name = excluded.bot_name,
  worker_id = excluded.worker_id, worker_name = excluded.worker_name,
  agent = excluded.agent, status = excluded.status, origin = excluded.origin,
  created_at = excluded.created_at, finished_at = excluded.finished_at,
  discarded = excluded.discarded, retry_of = excluded.retry_of,
  task_len = excluded.task_len, task_head = excluded.task_head,
  result_len = excluded.result_len,
  has_result_file = excluded.has_result_file, error_head = excluded.error_head,
  source_size = excluded.source_size,
  source_mtime_ms = excluded.source_mtime_ms,
  source_sha256 = excluded.source_sha256`

function rowParams(
  record: WorkerHistoryRecordLike,
  source: SourceStat & { sha256: string }
): unknown[] {
  return [
    record.id,
    record.botId ?? '',
    record.botName,
    record.workerId ?? null,
    record.workerName ?? '',
    record.agent ?? '',
    record.status,
    record.origin ?? null,
    record.createdAt,
    record.finishedAt ?? null,
    record.discarded ? 1 : 0,
    record.retryOf ?? null,
    record.task?.length ?? 0,
    head(record.task),
    record.result?.length ?? 0,
    record.resultFile ? 1 : 0,
    head(record.errorMessage),
    source.size,
    source.mtimeMs,
    source.sha256
  ]
}

/** The record-shape rules the JSON listing applies
 * (workers.ts isDispatchRecord): anything failing these is corrupt
 * for indexing purposes, tracked under its FILENAME id. */
function isIndexableRecord(value: unknown): value is WorkerHistoryRecordLike {
  if (typeof value !== 'object' || value === null) return false
  const r = value as Record<string, unknown>
  return (
    typeof r['id'] === 'string' &&
    // Mirror isDispatchRecord: a non-string botId is not a record
    // the JSON side can read either, so it must not be accepted
    // here under any scope matching.
    (r['botId'] === undefined || typeof r['botId'] === 'string') &&
    typeof r['botName'] === 'string' &&
    typeof r['task'] === 'string' &&
    typeof r['status'] === 'string' &&
    RECORD_STATUSES.has(r['status']) &&
    typeof r['createdAt'] === 'string' &&
    !Number.isNaN(Date.parse(r['createdAt']))
  )
}

function toRow(r: Record<string, unknown>): WorkerHistoryIndexRow {
  return {
    id: String(r['id']),
    botId: String(r['bot_id'] ?? ''),
    botName: String(r['bot_name'] ?? ''),
    workerId: r['worker_id'] == null ? null : String(r['worker_id']),
    workerName: String(r['worker_name'] ?? ''),
    agent: String(r['agent'] ?? ''),
    status: String(r['status']),
    origin: r['origin'] == null ? null : String(r['origin']),
    createdAt: String(r['created_at']),
    finishedAt: r['finished_at'] == null ? null : String(r['finished_at']),
    discarded: Number(r['discarded'] ?? 0) !== 0,
    taskLen: Number(r['task_len'] ?? 0),
    taskHead: String(r['task_head'] ?? ''),
    resultLen: Number(r['result_len'] ?? 0),
    hasResultFile: Number(r['has_result_file'] ?? 0) !== 0,
    errorHead: String(r['error_head'] ?? '')
  }
}

const ROW_COLUMNS = `id, bot_id, bot_name, worker_id, worker_name, agent, status,
  origin, created_at, finished_at, discarded, task_len, task_head,
  result_len, has_result_file, error_head`

function emptyStats(): WorkerHistoryIndexStats {
  return {
    ok: false,
    scanned: 0,
    added: 0,
    updated: 0,
    removed: 0,
    corrupt: 0,
    skippedForeign: 0,
    skippedChanged: 0
  }
}

export interface WorkerHistoryIndexOptions {
  sqliteAvailable?: boolean
  /** Test seam: substitute the DatabaseSync constructor (in-memory
   * databases, fault injection). Production passes nothing. */
  databaseSyncCtor?: DatabaseSyncCtor
}

/**
 * One bot's worker-history index. Cheap to construct (no database
 * work until the first async build/flush); obtain through
 * `getWorkerHistoryIndex` (registry) or directly in tests.
 */
export class WorkerHistoryIndex {
  readonly scope: WorkerHistoryIndexScope
  private db: SqliteDbLike | null = null
  private state: WorkerHistoryIndexStatus
  private lastError: string | null = null
  private buildPromise: Promise<WorkerHistoryIndexStats> | null = null
  private readonly forceUnavailable: boolean
  private readonly ctorOverride: DatabaseSyncCtor | null
  /** Sealed generation exists and may be served (when not tainted
   * and no operation is mid-apply). */
  private sealed = false
  /** A partial/failed operation may have mixed generations in the
   * tables; serving stays off until a build seals cleanly again. */
  private tainted = false
  private generation = 0
  private cachedForeignCount = 0
  private activeOps = 0
  private opChain: Promise<unknown> = Promise.resolve()
  private dirty = new Map<string, DirtyEntry>()
  private dirtySeq = 0
  private flushTimer: ReturnType<typeof setTimeout> | null = null
  private flushFailures = 0

  constructor(scope: WorkerHistoryIndexScope, opts: WorkerHistoryIndexOptions = {}) {
    this.scope = scope
    this.forceUnavailable = opts.sqliteAvailable === false
    this.ctorOverride = opts.databaseSyncCtor ?? null
    this.state =
      this.forceUnavailable ||
      (!this.ctorOverride && !isWorkerHistorySqliteAvailable())
        ? 'unavailable'
        : 'building'
  }

  status(): WorkerHistoryIndexStatus {
    return this.state
  }

  isForceUnavailable(): boolean {
    return this.forceUnavailable
  }

  lastErrorMessage(): string | null {
    return this.lastError
  }

  /** The sealed generation number (0 = never sealed). Bumped only
   * by a build that reconciled the whole folder. */
  generationNumber(): number {
    return this.generation
  }

  static indexPathForBotDir(botDirPath: string): string {
    return join(botDirPath, 'worker-history-index.sqlite3')
  }

  // --- operation serialization ---------------------------------------
  // Builds and flushes never interleave their async phases: each
  // enqueues behind the previous. Queries are synchronous reads on
  // the same connection and are gated by `servable()`, which is
  // false while any operation is mid-apply.

  private enqueue<T>(op: () => Promise<T>): Promise<T> {
    const run = this.opChain.then(op, op)
    this.opChain = run.then(
      () => undefined,
      () => undefined
    )
    return run
  }

  private async asOperation<T>(op: () => Promise<T>): Promise<T> {
    this.activeOps++
    try {
      return await op()
    } finally {
      this.activeOps--
    }
  }

  // --- opening (async contexts only: build/flush) ------------------

  private open(): boolean {
    if (this.db) return true
    if (this.state === 'unavailable') return false
    const Ctor = this.ctorOverride ?? loadDatabaseSync()
    if (!Ctor) {
      this.state = 'unavailable'
      return false
    }
    try {
      const db = new Ctor(this.scope.indexPath, { timeout: 0 })
      try {
        db.exec(`
          PRAGMA busy_timeout = 0;
          PRAGMA journal_mode = WAL;
          PRAGMA synchronous = NORMAL;
          PRAGMA temp_store = MEMORY;`)
        const check = db.prepare('PRAGMA quick_check').get()
        const verdict = check ? String(Object.values(check)[0] ?? '') : ''
        if (verdict !== 'ok') {
          throw Object.assign(new Error(`quick_check: ${verdict || 'no verdict'}`), {
            errcode: 11
          })
        }
        db.exec(META_SCHEMA)
        const version = this.metaGetOn(db, 'schema_version')
        const hasDispatches =
          db
            .prepare(
              "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'dispatches'"
            )
            .get() !== undefined
        const ownerBotId = this.metaGetOn(db, 'owner_bot_id')
        const ownerBotName = this.metaGetOn(db, 'owner_bot_name')
        const staleIdentity =
          (ownerBotId !== undefined &&
            this.scope.botId !== null &&
            ownerBotId !== '' &&
            ownerBotId !== this.scope.botId) ||
          (ownerBotName !== undefined &&
            ownerBotName !== '' &&
            ownerBotName !== this.scope.botName)
        if (
          staleIdentity ||
          (version !== undefined && version !== SCHEMA_VERSION) ||
          (version === undefined && hasDispatches)
        ) {
          db.close()
          this.quarantineDamagedFile()
          return this.openFresh(Ctor)
        }
        db.exec(SCHEMA)
        this.db = db
        if (version === undefined) {
          this.metaSet('schema_version', SCHEMA_VERSION)
          this.metaSet('owner_bot_id', this.scope.botId ?? '')
          this.metaSet('owner_bot_name', this.scope.botName)
        }
        this.adoptMeta()
        return true
      } catch (error) {
        try {
          db.close()
        } catch {
          // A failed close must not mask the original damage.
        }
        if (!isDamagedError(error)) throw error
        this.quarantineDamagedFile()
        return this.openFresh(Ctor)
      }
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error)
      this.state = 'failed'
      this.db = null
      return false
    }
  }

  private openFresh(Ctor: DatabaseSyncCtor): boolean {
    const db = new Ctor(this.scope.indexPath, { timeout: 0 })
    db.exec(`
      PRAGMA busy_timeout = 0;
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA temp_store = MEMORY;`)
    db.exec(SCHEMA)
    db.exec(META_SCHEMA)
    this.db = db
    this.metaSet('schema_version', SCHEMA_VERSION)
    this.metaSet('owner_bot_id', this.scope.botId ?? '')
    this.metaSet('owner_bot_name', this.scope.botName)
    this.sealed = false
    this.tainted = false
    this.generation = 0
    this.cachedForeignCount = 0
    this.chmodIndexFile()
    return true
  }

  private adoptMeta(): void {
    this.sealed = this.metaGet('built_at') !== undefined
    const gen = this.metaGet('generation')
    this.generation = gen ? Number(gen) || 0 : 0
    const foreign = this.metaGet('foreign_count')
    this.cachedForeignCount = foreign ? Number(foreign) : 0
    if (this.sealed) this.state = 'ready'
  }

  private quarantineDamagedFile(): void {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const suffix = `.damaged-${stamp}`
    for (const path of [
      this.scope.indexPath,
      `${this.scope.indexPath}-wal`,
      `${this.scope.indexPath}-shm`,
      `${this.scope.indexPath}-journal`
    ]) {
      try {
        if (existsSync(path)) renameSync(path, `${path}${suffix}`)
      } catch {
        // Best effort; in-memory scopes simply have no file to move.
      }
    }
  }

  private chmodIndexFile(): void {
    try {
      chmodSync(this.scope.indexPath, 0o600)
    } catch {
      // The bot folder's own protections still apply.
    }
  }

  private matchesBot(record: WorkerHistoryRecordLike): boolean {
    if (this.scope.botId !== null) {
      return record.botId !== undefined
        ? record.botId === this.scope.botId
        : record.botName === this.scope.botName
    }
    return record.botId === undefined && record.botName === this.scope.botName
  }

  private metaGetOn(db: SqliteDbLike, key: string): string | undefined {
    const row = db
      .prepare('SELECT value FROM index_meta WHERE key = ?')
      .get(key)
    return row ? String(row['value']) : undefined
  }

  private metaGet(key: string): string | undefined {
    return this.db ? this.metaGetOn(this.db, key) : undefined
  }

  private metaSet(key: string, value: string): void {
    this.db
      ?.prepare(
        'INSERT INTO index_meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
      )
      .run(key, value)
  }

  private indexedSources(): Map<string, SourceStat> {
    const out = new Map<string, SourceStat>()
    if (!this.db) return out
    for (const row of this.db
      .prepare('SELECT id, source_size, source_mtime_ms FROM dispatches')
      .all()) {
      out.set(String(row['id']), {
        size: Number(row['source_size'] ?? -1),
        mtimeMs: Number(row['source_mtime_ms'] ?? 0)
      })
    }
    for (const row of this.db
      .prepare('SELECT id, source_size, source_mtime_ms FROM corrupt_dispatches')
      .all()) {
      out.set(String(row['id']), {
        size: Number(row['source_size'] ?? -1),
        mtimeMs: Number(row['source_mtime_ms'] ?? 0)
      })
    }
    return out
  }

  // --- build / refresh ----------------------------------------------

  /**
   * Build if never sealed, otherwise reconcile against the records
   * folder. Concurrent calls share one run; builds and flushes are
   * serialized through the operation queue. Never throws: an
   * incomplete or failed run leaves the index unsealed (readers use
   * the JSON records) and reports `ok: false`.
   */
  ensureBuilt(): Promise<WorkerHistoryIndexStats> {
    if (this.state === 'unavailable') {
      return Promise.resolve(emptyStats())
    }
    this.buildPromise ??= this.enqueue(() =>
      this.asOperation(() => this.runBuild())
    ).finally(() => {
      this.buildPromise = null
    })
    return this.buildPromise
  }

  refresh(): Promise<WorkerHistoryIndexStats> {
    return this.ensureBuilt()
  }

  private async runBuild(): Promise<WorkerHistoryIndexStats> {
    const stats = emptyStats()
    const dirtyAtStart = new Map(this.dirty)
    let incomplete = false
    this.state = 'building'
    try {
      if (!this.open()) return stats
      const db = this.db
      if (!db) throw new Error('index closed during build')
      const dir = this.scope.dispatchesDir

      // An unreadable directory is NOT an empty directory: abort
      // without touching indexed rows, and do not seal.
      let entries
      try {
        entries = await readdir(dir, { withFileTypes: true })
      } catch (error) {
        this.lastError =
          error instanceof Error ? error.message : String(error)
        this.sealed = false
        this.tainted = true
        this.state = 'failed'
        return stats
      }
      const names = entries
        .filter((e) => e.isFile() && e.name.endsWith('.json'))
        .map((e) => e.name)
      const known = this.indexedSources()
      const present = new Set<string>()
      const toRead: { id: string; path: string; stat: SourceStat }[] = []

      // Phase A: stat-only comparison, chunked with yields. Files
      // whose size+mtime still match the index are trusted without
      // being re-read.
      for (let i = 0; i < names.length; i += CHUNK) {
        const slice = names.slice(i, i + CHUNK)
        for (const name of slice) {
          const id = name.slice(0, -'.json'.length)
          present.add(id)
          const path = join(dir, name)
          const st = await stat(path).catch(() => null)
          if (!st) {
            incomplete = true
            continue
          }
          stats.scanned++
          const prev = known.get(id)
          if (prev && prev.size === st.size && prev.mtimeMs === st.mtimeMs) {
            continue
          }
          toRead.push({
            id,
            path,
            stat: { size: st.size, mtimeMs: st.mtimeMs }
          })
        }
        await new Promise((resolve) => setImmediate(resolve))
      }

      const upsert = db.prepare(UPSERT_SQL)
      const corruptUpsert = db.prepare(
        `INSERT INTO corrupt_dispatches(id, source_size, source_mtime_ms) VALUES(?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET source_size = excluded.source_size,
           source_mtime_ms = excluded.source_mtime_ms`
      )
      const removeRow = db.prepare('DELETE FROM dispatches WHERE id = ?')
      const removeCorrupt = db.prepare(
        'DELETE FROM corrupt_dispatches WHERE id = ?'
      )
      const appliedIds = new Set<string>()

      // Phase B+C pipelined per chunk: read a chunk, apply it, yield.
      // At apply time each file is re-stat'ed against its snapshot;
      // a file changed since then is skipped and left to the dirty
      // flush / next refresh.
      for (let c = 0; c < toRead.length; c += CHUNK) {
        const slice = toRead.slice(c, c + CHUNK)
        const parsed: {
          id: string
          path: string
          stat: SourceStat
          sha256: string
          record: WorkerHistoryRecordLike | null
        }[] = []
        for (const item of slice) {
          const bytes = await readFile(item.path).catch(() => null)
          if (!bytes) {
            incomplete = true
            continue
          }
          let record: WorkerHistoryRecordLike | null = null
          try {
            const value: unknown = JSON.parse(bytes.toString('utf8'))
            if (isIndexableRecord(value) && value.id === item.id) {
              record = value
            }
          } catch {
            record = null
          }
          parsed.push({
            id: item.id,
            path: item.path,
            stat: item.stat,
            sha256: sha256Hex(bytes),
            record
          })
        }
        for (let i = 0; i < parsed.length; i += APPLY_BATCH) {
          const batch = parsed.slice(i, i + APPLY_BATCH)
          db.exec('BEGIN IMMEDIATE')
          try {
            for (const item of batch) {
              let current: SourceStat | null = null
              try {
                const st = statSync(item.path)
                current = { size: st.size, mtimeMs: st.mtimeMs }
              } catch {
                current = null
              }
              if (
                !current ||
                current.size !== item.stat.size ||
                current.mtimeMs !== item.stat.mtimeMs
              ) {
                // Changed (or vanished) after the snapshot: never
                // apply the stale read over it.
                stats.skippedChanged++
                continue
              }
              if (!item.record) {
                stats.corrupt++
                removeRow.run(item.id)
                corruptUpsert.run(item.id, item.stat.size, item.stat.mtimeMs)
                known.set(item.id, item.stat)
                appliedIds.add(item.id)
                continue
              }
              if (!this.matchesBot(item.record)) {
                stats.skippedForeign++
                removeRow.run(item.id)
                removeCorrupt.run(item.id)
                known.delete(item.id)
                continue
              }
              const existed = known.has(item.id)
              removeCorrupt.run(item.id)
              upsert.run(
                ...rowParams(item.record, { ...item.stat, sha256: item.sha256 })
              )
              known.set(item.id, item.stat)
              appliedIds.add(item.id)
              if (existed) stats.updated++
              else stats.added++
            }
            db.exec('COMMIT')
          } catch (error) {
            try {
              db.exec('ROLLBACK')
            } catch {
              // The build error below is the one that matters.
            }
            throw error
          }
        }
        await new Promise((resolve) => setImmediate(resolve))
      }

      // Deletions reconcile from the listing snapshot. A dirty mark
      // is only dropped when it is the same mark the build started
      // with (a newer mark for a re-created file must survive).
      const removedIds = [...known.keys()].filter((id) => !present.has(id))
      if (removedIds.length) {
        db.exec('BEGIN IMMEDIATE')
        try {
          for (const id of removedIds) {
            removeRow.run(id)
            removeCorrupt.run(id)
            const mark = this.dirty.get(id)
            if (!mark || dirtyAtStart.get(id)?.seq === mark.seq) {
              this.dirty.delete(id)
            }
          }
          db.exec('COMMIT')
        } catch (error) {
          try {
            db.exec('ROLLBACK')
          } catch {
            // as above
          }
          throw error
        }
        stats.removed = removedIds.length
      }

      if (stats.skippedChanged > 0) incomplete = true

      // The folder must look the same at the end as at the listing:
      // files added/removed mid-import mean the snapshot is stale.
      try {
        const endEntries = await readdir(dir, { withFileTypes: true })
        const endNames = new Set(
          endEntries
            .filter((e) => e.isFile() && e.name.endsWith('.json'))
            .map((e) => e.name.slice(0, -'.json'.length))
        )
        if (
          endNames.size !== present.size ||
          [...endNames].some((id) => !present.has(id))
        ) {
          incomplete = true
        }
      } catch {
        incomplete = true
      }

      // Dirty marks that arrived or changed during the build are not
      // covered by this build's reads.
      for (const [id, entry] of this.dirty) {
        if (dirtyAtStart.get(id)?.seq !== entry.seq) incomplete = true
      }

      // Settle only the marks the build started with and applied.
      for (const [id, entry] of dirtyAtStart) {
        if (
          appliedIds.has(id) &&
          this.dirty.get(id)?.seq === entry.seq
        ) {
          this.dirty.delete(id)
        }
      }

      if (incomplete) {
        // Partial chunks may have committed; the tables can mix
        // generations. Stay unsealed/tainted until a clean build.
        this.sealed = false
        this.tainted = true
        this.state = 'failed'
        return stats
      }

      this.generation++
      this.cachedForeignCount = stats.skippedForeign
      this.metaSet('built_at', new Date().toISOString())
      this.metaSet('generation', String(this.generation))
      this.metaSet('foreign_count', String(this.cachedForeignCount))
      this.sealed = true
      this.tainted = false
      this.lastError = null
      this.flushFailures = 0
      this.state = 'ready'
      stats.ok = true
    } catch (error) {
      this.lastError =
        error instanceof Error ? error.message : String(error)
      this.sealed = false
      this.tainted = true
      this.state = 'failed'
    }
    return stats
  }

  // --- dirty marking + flush (the record-write hook path) ----------

  /**
   * Mark a just-written record for later indexing. This is the hook
   * the synchronous record writers call: it touches only an
   * in-memory map (no stat, no BEGIN, no open) and schedules an
   * async flush. Returns false when the index is unavailable or the
   * record is not this bot's.
   */
  noteRecordWritten(record: WorkerHistoryRecordLike): boolean {
    if (this.state === 'unavailable') return false
    if (!this.matchesBot(record)) return false
    this.dirty.set(record.id, {
      seq: ++this.dirtySeq,
      workerId: record.workerId ?? null
    })
    this.scheduleFlush()
    return true
  }

  pendingDirtyCount(): number {
    return this.dirty.size
  }

  private scheduleFlush(): void {
    if (this.flushTimer || this.state === 'unavailable') return
    const timer = setTimeout(() => {
      this.flushTimer = null
      void this.flushDirty().catch(() => {
        // flushDirty records failures itself; dirty marks survive.
      })
    }, 0)
    timer.unref?.()
    this.flushTimer = timer
  }

  /**
   * Apply dirty marks by re-reading their files from disk (the hook
   * intentionally kept no record bodies in memory). Serialized with
   * builds and other flushes. A mark settles only when its outcome
   * is determinate (applied, or tracked corrupt); missing files,
   * foreign records, filename/id mismatches, and unreadable files
   * keep their mark and taint the index, so readers fall back to
   * the JSON records until a build reconciles deterministically.
   * Returns how many marks settled.
   */
  flushDirty(): Promise<number> {
    if (this.state === 'unavailable') return Promise.resolve(0)
    return this.enqueue(() => this.asOperation(() => this.flushDirtyInternal()))
  }

  private async flushDirtyInternal(): Promise<number> {
    if (this.dirty.size === 0) return 0
    if (!this.open()) return 0
    const db = this.db
    if (!db) return 0
    const snapshot = [...this.dirty.entries()]
    const rows: { id: string; params: unknown[] }[] = []
    const corrupt: { id: string; stat: SourceStat }[] = []
    let indeterminate = false
    for (const [id] of snapshot) {
      const path = join(this.scope.dispatchesDir, `${id}.json`)
      const st = await stat(path).catch(() => null)
      if (!st) {
        indeterminate = true
        continue
      }
      const bytes = await readFile(path).catch(() => null)
      if (!bytes) {
        indeterminate = true
        continue
      }
      let parsed: unknown = null
      let parseFailed = false
      try {
        parsed = JSON.parse(bytes.toString('utf8'))
      } catch {
        parseFailed = true
      }
      const claimedId =
        typeof parsed === 'object' && parsed !== null
          ? (parsed as { id?: unknown }).id
          : undefined
      if (!parseFailed && typeof claimedId === 'string' && claimedId !== id) {
        // Internal id disagrees with the filename: not ours to
        // settle here; the build reconciles it as corrupt.
        indeterminate = true
        continue
      }
      if (parseFailed || !isIndexableRecord(parsed)) {
        corrupt.push({
          id,
          stat: { size: st.size, mtimeMs: st.mtimeMs }
        })
        continue
      }
      const record = parsed
      if (!this.matchesBot(record)) {
        indeterminate = true
        continue
      }
      rows.push({
        id,
        params: rowParams(record, {
          size: st.size,
          mtimeMs: st.mtimeMs,
          sha256: sha256Hex(bytes)
        })
      })
    }
    try {
      const upsert = db.prepare(UPSERT_SQL)
      const corruptUpsert = db.prepare(
        `INSERT INTO corrupt_dispatches(id, source_size, source_mtime_ms) VALUES(?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET source_size = excluded.source_size,
           source_mtime_ms = excluded.source_mtime_ms`
      )
      const removeRow = db.prepare('DELETE FROM dispatches WHERE id = ?')
      db.exec('BEGIN IMMEDIATE')
      try {
        for (const row of rows) upsert.run(...row.params)
        for (const item of corrupt) {
          removeRow.run(item.id)
          corruptUpsert.run(item.id, item.stat.size, item.stat.mtimeMs)
        }
        db.exec('COMMIT')
      } catch (error) {
        try {
          db.exec('ROLLBACK')
        } catch {
          // the failure path below is the report
        }
        throw error
      }
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error)
      this.flushFailures++
      if (this.flushFailures < 3) this.scheduleFlush()
      return 0
    }
    this.flushFailures = 0
    const settled = new Set<string>([
      ...rows.map((r) => r.id),
      ...corrupt.map((c) => c.id)
    ])
    for (const [id, entry] of snapshot) {
      if (settled.has(id) && this.dirty.get(id)?.seq === entry.seq) {
        this.dirty.delete(id)
      }
    }
    if (indeterminate) {
      this.sealed = false
      this.tainted = true
    }
    return settled.size
  }

  removeRecord(id: string): void {
    this.dirty.delete(id)
    if (!this.db) return
    try {
      this.db.prepare('DELETE FROM dispatches WHERE id = ?').run(id)
      this.db
        .prepare('DELETE FROM corrupt_dispatches WHERE id = ?')
        .run(id)
    } catch {
      // The next refresh reconciles removals from the directory.
    }
  }

  // --- serving -------------------------------------------------------

  /** Whether read paths may serve from the index: a sealed
   * generation exists, no operation is mid-apply, nothing tainted
   * it, and no write awaits its flush. Freshness against external
   * edits is `verifySnapshotSync` on top of this. */
  serveReady(): boolean {
    return this.servable() && this.dirty.size === 0
  }

  wasBuilt(): boolean {
    return this.sealed
  }

  foreignCountAtBuild(): number {
    return this.cachedForeignCount
  }

  /**
   * Synchronous equivalence proof for decision-grade read paths:
   * every regular *.json file in the folder is indexed (or tracked
   * corrupt) with matching size+mtime, no foreign records were
   * skipped at build time, and nothing is dirty or mid-apply. Any
   * doubt returns false and the caller uses the JSON scan.
   * Directory mtime is deliberately not used — it does not move
   * when an existing file is overwritten in place.
   */
  verifySnapshotSync(): boolean {
    if (!this.serveReady() || !this.db) return false
    if (this.cachedForeignCount > 0) return false
    let indexed: Map<string, SourceStat>
    try {
      indexed = this.indexedSources()
    } catch {
      return false
    }
    let names: string[]
    try {
      names = readdirSync(this.scope.dispatchesDir, { withFileTypes: true })
        .filter((e) => e.isFile() && e.name.endsWith('.json'))
        .map((e) => e.name.slice(0, -'.json'.length))
    } catch {
      return false
    }
    if (names.length !== indexed.size) return false
    for (const id of names) {
      const rec = indexed.get(id)
      if (!rec) return false
      let st
      try {
        st = statSync(join(this.scope.dispatchesDir, `${id}.json`))
      } catch {
        return false
      }
      if (st.size !== rec.size || st.mtimeMs !== rec.mtimeMs) return false
    }
    return true
  }

  private botClause(): { sql: string; params: unknown[] } {
    if (this.scope.botId !== null) {
      return {
        sql: "(bot_id = ? OR (bot_id = '' AND bot_name = ?))",
        params: [this.scope.botId, this.scope.botName]
      }
    }
    return {
      sql: "(bot_id = '' AND bot_name = ?)",
      params: [this.scope.botName]
    }
  }

  private servable(): boolean {
    return (
      this.db !== null &&
      this.sealed &&
      !this.tainted &&
      this.activeOps === 0 &&
      this.state !== 'unavailable'
    )
  }

  private queryRows(
    extraWhere: string,
    params: unknown[],
    limit: number,
    offset: number
  ): Record<string, unknown>[] | null {
    if (!this.servable() || !this.db) return null
    try {
      const bot = this.botClause()
      const where = extraWhere
        ? `WHERE ${bot.sql} AND ${extraWhere}`
        : `WHERE ${bot.sql}`
      return this.db
        .prepare(
          `SELECT ${ROW_COLUMNS} FROM dispatches ${where}
           ORDER BY created_at ASC, id ASC LIMIT ? OFFSET ?`
        )
        .all(...bot.params, ...params, limit, offset)
    } catch {
      return null
    }
  }

  /** Metadata listing in the same oldest-first order the JSON scan
   * produces, or null when no sealed generation can serve. */
  listMetadata(query: WorkerHistoryListQuery = {}): WorkerHistoryIndexRow[] | null {
    const clauses: string[] = []
    const params: unknown[] = []
    if (query.status) {
      clauses.push('status = ?')
      params.push(query.status)
    }
    if (query.workerId) {
      clauses.push('worker_id = ?')
      params.push(query.workerId)
    }
    const rows = this.queryRows(
      clauses.join(' AND '),
      params,
      query.limit ?? -1,
      Math.max(0, query.offset ?? 0)
    )
    return rows ? rows.map(toRow) : null
  }

  /** Candidate search over indexed heads/names, or null when not
   * servable. Candidates only — verification is the read path's. */
  search(
    term: string,
    query: WorkerHistoryListQuery = {}
  ): WorkerHistoryIndexRow[] | null {
    const trimmed = term.trim()
    if (!trimmed) return []
    if (!this.servable()) return null
    const pattern = `%${escapeLike(trimmed)}%`
    const clauses = [
      "(task_head LIKE ? ESCAPE '\\' OR worker_name LIKE ? ESCAPE '\\' OR error_head LIKE ? ESCAPE '\\' OR id = ?)"
    ]
    const params: unknown[] = [pattern, pattern, pattern, trimmed]
    if (query.status) {
      clauses.push('status = ?')
      params.push(query.status)
    }
    if (query.workerId) {
      clauses.push('worker_id = ?')
      params.push(query.workerId)
    }
    const rows = this.queryRows(
      clauses.join(' AND '),
      params,
      query.limit ?? -1,
      Math.max(0, query.offset ?? 0)
    )
    return rows ? rows.map(toRow) : null
  }

  retryOfValues(): string[] | null {
    if (!this.servable() || !this.db) return null
    try {
      const bot = this.botClause()
      return this.db
        .prepare(
          `SELECT retry_of FROM dispatches WHERE ${bot.sql} AND retry_of IS NOT NULL`
        )
        .all(...bot.params)
        .map((row) => String(row['retry_of']))
    } catch {
      return null
    }
  }

  corruptIds(): string[] | null {
    if (!this.servable() || !this.db) return null
    try {
      return this.db
        .prepare('SELECT id FROM corrupt_dispatches ORDER BY id ASC')
        .all()
        .map((row) => String(row['id']))
    } catch {
      return null
    }
  }

  count(): number | null {
    if (!this.servable() || !this.db) return null
    try {
      const bot = this.botClause()
      const row = this.db
        .prepare(`SELECT COUNT(*) AS n FROM dispatches WHERE ${bot.sql}`)
        .get(...bot.params)
      return Number(row?.['n'] ?? 0)
    } catch {
      return null
    }
  }

  close(): void {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer)
      this.flushTimer = null
    }
    if (!this.db) return
    try {
      this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
    } catch {
      // Close below still releases the file.
    }
    try {
      this.db.close()
    } catch {
      // already closed
    }
    this.db = null
    this.sealed = false
  }
}

// --- registry and maintenance entry points -------------------------

const registry = new Map<string, WorkerHistoryIndex>()
const refreshTimers = new Map<string, ReturnType<typeof setTimeout>>()
const lastRefreshAt = new Map<string, number>()
/** Minimum spacing between background refreshes per bot. Record
 * writes mark dirty synchronously (flushed async), so throttling
 * only delays reconciliation of outside changes. */
const REFRESH_THROTTLE_MS = 30_000

function scopeMatches(
  index: WorkerHistoryIndex,
  scope: WorkerHistoryIndexScope
): boolean {
  return (
    index.scope.botName === scope.botName &&
    index.scope.botId === scope.botId &&
    index.scope.dispatchesDir === scope.dispatchesDir &&
    index.scope.indexPath === scope.indexPath
  )
}

export function getWorkerHistoryIndex(
  scope: WorkerHistoryIndexScope,
  opts: WorkerHistoryIndexOptions = {}
): WorkerHistoryIndex {
  const existing = registry.get(scope.indexPath)
  if (existing) {
    if (
      !scopeMatches(existing, scope) ||
      (existing.status() === 'unavailable' &&
        !existing.isForceUnavailable() &&
        isWorkerHistorySqliteAvailable())
    ) {
      forgetWorkerHistoryIndex(scope.indexPath)
    } else {
      return existing
    }
  }
  const index = new WorkerHistoryIndex(scope, opts)
  registry.set(scope.indexPath, index)
  return index
}

/** Look up without creating: read paths peek so that a bot with no
 * index activity yet costs nothing and simply falls back. */
export function peekWorkerHistoryIndex(
  scope: WorkerHistoryIndexScope
): WorkerHistoryIndex | undefined {
  const existing = registry.get(scope.indexPath)
  return existing && scopeMatches(existing, scope) ? existing : undefined
}

/** Test/shutdown hygiene: forget one bot's index (closes the DB). */
export function forgetWorkerHistoryIndex(indexPath: string): void {
  registry.get(indexPath)?.close()
  registry.delete(indexPath)
  const timer = refreshTimers.get(indexPath)
  if (timer) clearTimeout(timer)
  refreshTimers.delete(indexPath)
  lastRefreshAt.delete(indexPath)
}

/**
 * The write-hook entry point used by the record writers: mark the
 * record dirty for the async flush. Never throws and never touches
 * the database.
 */
export function noteDispatchRecordWritten(
  scope: WorkerHistoryIndexScope,
  record: WorkerHistoryRecordLike
): boolean {
  try {
    return getWorkerHistoryIndex(scope).noteRecordWritten(record)
  } catch {
    return false
  }
}

/**
 * Schedule a background import/refresh for one bot, debounced.
 * Fire-and-forget by design: the caller is a listing path that must
 * not wait on index maintenance.
 */
export function scheduleWorkerHistoryIndexRefresh(
  scope: WorkerHistoryIndexScope
): void {
  const pending = refreshTimers.get(scope.indexPath)
  if (pending) return
  const last = lastRefreshAt.get(scope.indexPath) ?? 0
  if (Date.now() - last < REFRESH_THROTTLE_MS) return
  const timer = setTimeout(() => {
    refreshTimers.delete(scope.indexPath)
    lastRefreshAt.set(scope.indexPath, Date.now())
    try {
      const index = getWorkerHistoryIndex(scope)
      if (index.status() !== 'unavailable') {
        void index.ensureBuilt().then((stats) => {
          // A failed run must not look like a completed refresh.
          if (!stats.ok) lastRefreshAt.delete(scope.indexPath)
          if (index.pendingDirtyCount() > 0) {
            void index.flushDirty().catch(() => {})
          }
        })
      }
    } catch {
      // Maintenance must never surface into a listing.
    }
  }, 250)
  timer.unref?.()
  refreshTimers.set(scope.indexPath, timer)
}
