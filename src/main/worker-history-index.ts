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
 * Bot isolation is physical first: one index file per bot folder, so
 * rows for two bots cannot mix even if a caller passes the wrong
 * scope. The record's own `botId`/`botName` are still checked at
 * import time (the same matching `listDispatches` applies), so a
 * record filed under the wrong bot is skipped, never indexed under
 * the folder it happens to sit in.
 *
 * What the index stores is deliberately less than the record: the
 * fields listing and search filter on (identity, worker, status,
 * timestamps, origin, discarded), lengths instead of bodies, short
 * heads of the task and error text for candidate search, and the
 * source file's size/mtime/hash for change detection. Provider
 * session handles, account names, the full task brief, and the full
 * result text are NOT copied into the index — the JSON records and
 * their `.result.md` files already hold those, under the bot
 * folder's existing protections. Search therefore returns
 * candidates; exact verification against the source record belongs
 * to the read path.
 *
 * Read-path status: this module maintains the index (initial import
 * in yielded chunks, incremental refresh by stat comparison,
 * per-record upserts from the record write hooks, quarantine +
 * rebuild on damage) but does not yet serve `listDispatches`. The
 * current synchronous JSON scan stays authoritative until the
 * follow-up that converts the listing to the async bulk-read path
 * (#154) switches reads over. If node:sqlite is unavailable in the
 * packaged runtime, every entry point degrades to a no-op and the
 * old path carries on unchanged.
 */
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, renameSync, statSync } from 'node:fs'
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
  scanned: number
  added: number
  updated: number
  removed: number
  corrupt: number
  skippedForeign: number
}

export type WorkerHistoryIndexStatus = 'ready' | 'building' | 'unavailable' | 'failed'

export interface WorkerHistoryListQuery {
  status?: string
  workerId?: string
  limit?: number
  offset?: number
}

/** Heads are candidate-search material, capped so the index never
 * becomes a second copy of the briefs it indexes. */
const HEAD_CAP = 160
/** Files processed per yielded chunk during import/refresh, so an
 * initial build over a long history never holds the main process in
 * one synchronous stretch. */
const CHUNK = 96
/** Apply-batch size for the short write transactions. */
const APPLY_BATCH = 256

// --- node:sqlite access (lazy, Orca's sync-database pattern) ------
// Loaded through process.getBuiltinModule so importing this module
// can never crash a runtime without the builtin, and so the probe is
// a single availability question with one answer everywhere.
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

/** SQLITE_CORRUPT / SQLITE_NOTADB low bytes (T3 Code's damaged-file
 * check): node:sqlite reports extended codes, the primary code is
 * the low byte. */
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

interface IndexedSource {
  size: number
  mtimeMs: number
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
);
CREATE TABLE IF NOT EXISTS index_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);`

const UPSERT_SQL = `INSERT INTO dispatches (
  id, bot_id, bot_name, worker_id, worker_name, agent, status, origin,
  created_at, finished_at, discarded, task_len, task_head, result_len,
  has_result_file, error_head, source_size, source_mtime_ms, source_sha256
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET
  bot_id = excluded.bot_id, bot_name = excluded.bot_name,
  worker_id = excluded.worker_id, worker_name = excluded.worker_name,
  agent = excluded.agent, status = excluded.status, origin = excluded.origin,
  created_at = excluded.created_at, finished_at = excluded.finished_at,
  discarded = excluded.discarded, task_len = excluded.task_len,
  task_head = excluded.task_head, result_len = excluded.result_len,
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
    record.task?.length ?? 0,
    head(record.task),
    // Inline result length only; a resultFile's body already lives in
    // its own .result.md and is never read for the index.
    record.result?.length ?? 0,
    record.resultFile ? 1 : 0,
    head(record.errorMessage),
    source.size,
    source.mtimeMs,
    source.sha256
  ]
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

/**
 * One bot's worker-history index. Construct through
 * `getWorkerHistoryIndex` (registry) or directly in tests.
 */
export class WorkerHistoryIndex {
  readonly scope: WorkerHistoryIndexScope
  private db: SqliteDbLike | null = null
  private state: WorkerHistoryIndexStatus
  private lastError: string | null = null
  private buildPromise: Promise<WorkerHistoryIndexStats> | null = null
  private readonly forceUnavailable: boolean

  constructor(
    scope: WorkerHistoryIndexScope,
    opts: { sqliteAvailable?: boolean } = {}
  ) {
    this.scope = scope
    this.forceUnavailable = opts.sqliteAvailable === false
    this.state =
      this.forceUnavailable || !isWorkerHistorySqliteAvailable()
        ? 'unavailable'
        : 'building'
    if (this.state !== 'unavailable') {
      try {
        this.open()
        this.state = 'ready'
      } catch (error) {
        this.lastError = error instanceof Error ? error.message : String(error)
        this.state = isDamagedError(error) ? 'failed' : 'unavailable'
        this.db = null
      }
    }
  }

  status(): WorkerHistoryIndexStatus {
    return this.state
  }

  /** True when this instance was forced off by the caller (tests),
   * as opposed to a runtime that lacks node:sqlite or a transient
   * open failure — the registry re-creates the latter. */
  isForceUnavailable(): boolean {
    return this.forceUnavailable
  }

  lastErrorMessage(): string | null {
    return this.lastError
  }

  /** The index DB lives inside the bot folder, beside the records. */
  static indexPathForBotDir(botDirPath: string): string {
    return join(botDirPath, 'worker-history-index.sqlite3')
  }

  private open(): void {
    const Ctor = loadDatabaseSync()
    if (!Ctor) throw new Error('node:sqlite unavailable')
    const db = new Ctor(this.scope.indexPath, { timeout: 5000 })
    try {
      db.exec(`
        PRAGMA busy_timeout = 5000;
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
      db.exec(SCHEMA)
    } catch (error) {
      try {
        db.close()
      } catch {
        // A failed close must not mask the original damage.
      }
      if (!isDamagedError(error)) throw error
      this.quarantineDamagedFile()
      const fresh = new Ctor(this.scope.indexPath, { timeout: 5000 })
      fresh.exec(`
        PRAGMA busy_timeout = 5000;
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = NORMAL;
        PRAGMA temp_store = MEMORY;`)
      fresh.exec(SCHEMA)
      this.db = fresh
      this.chmodIndexFile()
      return
    }
    this.db = db
    this.chmodIndexFile()
  }

  /** A damaged index is derived data: move it aside (never deleted
   * silently — it may be the only copy of a hand-edited file) and
   * let the next build recreate it from the JSON records. */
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
        // Best effort: the rebuild below still opens a fresh file at
        // indexPath if the rename failed, and the source records are
        // untouched either way.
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

  private metaGet(key: string): string | undefined {
    if (!this.db) return undefined
    const row = this.db
      .prepare('SELECT value FROM index_meta WHERE key = ?')
      .get(key)
    return row ? String(row['value']) : undefined
  }

  private metaSet(key: string, value: string): void {
    this.db
      ?.prepare(
        'INSERT INTO index_meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
      )
      .run(key, value)
  }

  private indexedSources(): Map<string, IndexedSource> {
    const out = new Map<string, IndexedSource>()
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

  /**
   * Build if never built, otherwise reconcile against the records
   * folder. Concurrent calls share one run. Never throws: a failed
   * build leaves the previous index (or the old read path) serving.
   */
  ensureBuilt(): Promise<WorkerHistoryIndexStats> {
    if (this.state === 'unavailable' || !this.db) {
      return Promise.resolve({
        scanned: 0,
        added: 0,
        updated: 0,
        removed: 0,
        corrupt: 0,
        skippedForeign: 0
      })
    }
    this.buildPromise ??= this.runBuild().finally(() => {
      this.buildPromise = null
    })
    return this.buildPromise
  }

  /** Refresh-only alias for callers that schedule maintenance. */
  refresh(): Promise<WorkerHistoryIndexStats> {
    return this.ensureBuilt()
  }

  private async runBuild(): Promise<WorkerHistoryIndexStats> {
    const stats: WorkerHistoryIndexStats = {
      scanned: 0,
      added: 0,
      updated: 0,
      removed: 0,
      corrupt: 0,
      skippedForeign: 0
    }
    this.state = 'building'
    try {
      const dir = this.scope.dispatchesDir
      const names = (await readdir(dir).catch(() => [] as string[])).filter(
        (name) => name.endsWith('.json')
      )
      const known = this.indexedSources()
      const present = new Set<string>()
      const toRead: { id: string; path: string; stat: SourceStat }[] = []

      // Phase A: stat-only comparison, chunked with yields. Files
      // whose size+mtime still match the index are trusted without
      // being re-read; that is what makes a restart-time refresh
      // cheap over a long history.
      for (let i = 0; i < names.length; i += CHUNK) {
        const slice = names.slice(i, i + CHUNK)
        for (const name of slice) {
          const id = name.slice(0, -'.json'.length)
          present.add(id)
          const path = join(dir, name)
          const st = await stat(path).catch(() => null)
          if (!st) continue
          stats.scanned++
          const prev = known.get(id)
          if (
            prev &&
            prev.size === st.size &&
            prev.mtimeMs === st.mtimeMs
          ) {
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

      // Phase B: read and parse only the changed/new files, still
      // chunked. Bodies never enter the index (see rowParams).
      interface Parsed {
        id: string
        stat: SourceStat
        sha256: string
        record: WorkerHistoryRecordLike | null
      }
      const parsed: Parsed[] = []
      for (let i = 0; i < toRead.length; i += CHUNK) {
        for (const item of toRead.slice(i, i + CHUNK)) {
          const bytes = await readFile(item.path).catch(() => null)
          if (!bytes) continue
          let record: WorkerHistoryRecordLike | null = null
          try {
            const value: unknown = JSON.parse(bytes.toString('utf8'))
            if (
              typeof value === 'object' &&
              value !== null &&
              typeof (value as { id?: unknown }).id === 'string' &&
              typeof (value as { createdAt?: unknown }).createdAt === 'string'
            ) {
              record = value as WorkerHistoryRecordLike
            }
          } catch {
            record = null
          }
          parsed.push({
            id: item.id,
            stat: item.stat,
            sha256: sha256Hex(bytes),
            record
          })
        }
        await new Promise((resolve) => setImmediate(resolve))
      }

      // Phase C: short sync transactions, batched so no single tick
      // holds the main process long.
      const db = this.db
      if (!db) throw new Error('index closed during build')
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
      for (let i = 0; i < parsed.length; i += APPLY_BATCH) {
        const slice = parsed.slice(i, i + APPLY_BATCH)
        db.exec('BEGIN IMMEDIATE')
        try {
          for (const item of slice) {
            if (!item.record || !this.matchesBot(item.record)) {
              if (item.record) {
                stats.skippedForeign++
                continue
              }
              stats.corrupt++
              removeRow.run(item.id)
              corruptUpsert.run(item.id, item.stat.size, item.stat.mtimeMs)
              continue
            }
            const existed = known.has(item.id)
            removeCorrupt.run(item.id)
            upsert.run(
              ...rowParams(item.record, { ...item.stat, sha256: item.sha256 })
            )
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
        await new Promise((resolve) => setImmediate(resolve))
      }

      // Records deleted from disk (bot archive, hand cleanup) leave
      // the index on the next refresh — never the reverse.
      const removedIds = [...known.keys()].filter((id) => !present.has(id))
      if (removedIds.length && db) {
        db.exec('BEGIN IMMEDIATE')
        try {
          for (const id of removedIds) {
            removeRow.run(id)
            removeCorrupt.run(id)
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

      this.metaSet('built_at', new Date().toISOString())
      this.state = 'ready'
      this.lastError = null
    } catch (error) {
      this.state = 'failed'
      this.lastError =
        error instanceof Error ? error.message : String(error)
    }
    return stats
  }

  /**
   * Reflect one just-written record. Synchronous single-row upsert
   * (sub-millisecond); the caller is the record write hook. Returns
   * false when the index is unavailable or the record is not this
   * bot's — the JSON write has already succeeded either way, and
   * the next refresh reconciles this record from disk regardless.
   */
  noteRecordWritten(record: WorkerHistoryRecordLike): boolean {
    if (!this.db || this.state === 'unavailable') return false
    if (!this.matchesBot(record)) return false
    let source: SourceStat = { size: -1, mtimeMs: 0 }
    try {
      const st = statSync(join(this.scope.dispatchesDir, `${record.id}.json`))
      source = { size: st.size, mtimeMs: st.mtimeMs }
    } catch {
      // Hook ran before the file landed (or it was renamed): size -1
      // forces the next refresh to re-read this one record.
    }
    try {
      this.db.exec('BEGIN IMMEDIATE')
      try {
        this.db
          .prepare('DELETE FROM corrupt_dispatches WHERE id = ?')
          .run(record.id)
        this.db.prepare(UPSERT_SQL).run(...rowParams(record, { ...source, sha256: '' }))
        this.db.exec('COMMIT')
      } catch (error) {
        try {
          this.db.exec('ROLLBACK')
        } catch {
          // the false below is the report
        }
        throw error
      }
      return true
    } catch {
      return false
    }
  }

  /** Drop one dispatch from the index (record file deleted). */
  removeRecord(id: string): void {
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

  private queryRows(where: string, params: unknown[]): Record<string, unknown>[] {
    if (!this.db || this.state === 'unavailable') return []
    try {
      return this.db
        .prepare(
          `SELECT ${ROW_COLUMNS} FROM dispatches ${where}
           ORDER BY created_at ASC, id ASC`
        )
        .all(...params)
    } catch {
      return []
    }
  }

  /** Metadata listing in the same oldest-first order the JSON scan
   * produces. Empty while unavailable or not yet built. */
  listMetadata(query: WorkerHistoryListQuery = {}): WorkerHistoryIndexRow[] {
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
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''
    let rows = this.queryRows(where, params)
    const offset = Math.max(0, query.offset ?? 0)
    if (offset > 0) rows = rows.slice(offset)
    if (query.limit !== undefined) {
      rows = rows.slice(0, Math.max(0, query.limit))
    }
    return rows.map(toRow)
  }

  /**
   * Candidate search over the indexed heads and names. Returns
   * candidates only: a term past the head cap, or inside the result
   * body, matches nothing here and must be verified (or missed) by
   * the read path against the source record. ASCII-case-insensitive
   * per SQLite LIKE — same limits documented for the follow-up.
   */
  search(term: string, query: WorkerHistoryListQuery = {}): WorkerHistoryIndexRow[] {
    const trimmed = term.trim()
    if (!trimmed) return []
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
    let rows = this.queryRows(`WHERE ${clauses.join(' AND ')}`, params)
    const offset = Math.max(0, query.offset ?? 0)
    if (offset > 0) rows = rows.slice(offset)
    if (query.limit !== undefined) {
      rows = rows.slice(0, Math.max(0, query.limit))
    }
    return rows.map(toRow)
  }

  /** Ids whose record files exist but do not parse — the set the
   * listing surfaces as corrupt markers. Still read from disk by
   * the current path; the index only tracks that they exist. */
  corruptIds(): string[] {
    if (!this.db) return []
    try {
      return this.db
        .prepare('SELECT id FROM corrupt_dispatches ORDER BY id ASC')
        .all()
        .map((row) => String(row['id']))
    } catch {
      return []
    }
  }

  count(): number {
    if (!this.db || this.state === 'unavailable') return 0
    try {
      const row = this.db.prepare('SELECT COUNT(*) AS n FROM dispatches').get()
      return Number(row?.['n'] ?? 0)
    } catch {
      return 0
    }
  }

  wasBuilt(): boolean {
    return this.metaGet('built_at') !== undefined
  }

  close(): void {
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
  }
}

// --- registry and maintenance entry points -------------------------

const registry = new Map<string, WorkerHistoryIndex>()
const refreshTimers = new Map<string, ReturnType<typeof setTimeout>>()
const lastRefreshAt = new Map<string, number>()
/** Minimum spacing between background refreshes per bot: listings
 * can be frequent, and a stat-only reconcile over a long history is
 * cheap but not free. Record writes still upsert synchronously via
 * noteRecordWritten, so throttling only delays reconciliation of
 * changes made outside noteRecordWritten (hand edits, crashed
 * writes) by at most this much. */
const REFRESH_THROTTLE_MS = 30_000

export function getWorkerHistoryIndex(
  scope: WorkerHistoryIndexScope,
  opts: { sqliteAvailable?: boolean } = {}
): WorkerHistoryIndex {
  const existing = registry.get(scope.indexPath)
  if (existing) {
    // A transient open failure (e.g. the bot folder did not exist
    // yet) must not pin the bot to "unavailable" for the process
    // lifetime; a caller-forced instance stays as constructed.
    if (
      existing.status() === 'unavailable' &&
      !existing.isForceUnavailable() &&
      isWorkerHistorySqliteAvailable()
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
 * The write-hook entry point used by the record writers: upsert the
 * record just written, if this bot's index is usable. Never throws —
 * a failed index update is reconciled by the next refresh and must
 * never fail the record write that legitimately succeeded.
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
 * not wait on index maintenance. The first schedule after a restart
 * is what builds the index; later schedules are stat-only no-ops
 * when nothing changed.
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
        void index.ensureBuilt().catch(() => {
          // ensureBuilt already records failures in its status.
        })
      }
    } catch {
      // Maintenance must never surface into a listing.
    }
  }, 250)
  timer.unref?.()
  refreshTimers.set(scope.indexPath, timer)
}
