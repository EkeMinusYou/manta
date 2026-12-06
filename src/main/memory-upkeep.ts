import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { writeJsonFileAtomic } from './accounts'
import {
  listBotMemoryHistory,
  tidyBotMemory,
  type BotMemoryChange
} from './bot-memory'
import { botMemoryUpkeep, mantaHome, updateBotMemoryUpkeep, type BotDefinition } from './bots'

/**
 * Memory upkeep (docs item S3): Orca's per-bot tidy-up job, landed on
 * Manta's existing memory machinery rather than a new engine
 * (src/shared/bots/bot-tidy-up.ts and the Settings → Bots tidy-up
 * section are the shape; Orca's doc: "Tidy-up runs overnight and
 * keeps MEMORY.md useful: it merges repeats, files details into
 * topic files, and moves old lines to an archive. Turn it off, or
 * set how often it runs.").
 *
 * The setting lives on the bot record (bots.ts memoryUpkeep,
 * default on/nightly). The run is bot-memory.ts's tidyBotMemory —
 * the deterministic part of Orca's brief: merge repeat facts and
 * archive dated facts older than 90 days, recorded as ONE history
 * row (author `upkeep`) so the review surface's Undo reverts it
 * through the ordinary undo machinery. What Orca's run also does —
 * marking facts that changed (which needs the agent's judgement)
 * and filing details into topic files (same) — is NOT ported; the
 * topics list is surfaced read-only (bot-memory.ts
 * listBotMemoryTopics). Look-around, Orca's other settings-bearing
 * job, is scope-excluded: its inputs are connector feeds (Slack,
 * Linear, GitHub) and workspace awareness, and Manta has neither by
 * invariant (no relay, bots don't sit in projects).
 *
 * Due judgement (Orca's, adapted): the job runs after 3 AM local,
 * only on nights after new memory activity, and a night missed
 * while the app was closed catches up once on the next tick/boot.
 * The scheduler lends its 15-second tick (schedules.ts
 * onUpkeepDue); this module owns the state file and the judgement.
 * After 10 consecutive failures the job turns itself off, as
 * Orca's does, rather than failing nightly forever.
 */

/** The local hour the nightly slot opens (Orca's TIDY_UP_HOURS start). */
export const UPKEEP_SLOT_HOUR = 3
/** Consecutive failures after which upkeep turns itself off (Orca's cap). */
const UPKEEP_MAX_CONSECUTIVE_FAILURES = 10
const WEEK_MS = 7 * 24 * 60 * 60 * 1000

export interface MemoryUpkeepLastRun {
  at: string
  /** The history row the run recorded; the review surface undoes by it. */
  rowId: string | null
  merged: number
  moved: number
}

export interface MemoryUpkeepState {
  /** ISO of the last completed run (a no-op pass counts once judged due). */
  lastRunAt: string | null
  last: MemoryUpkeepLastRun | null
  lastError: string | null
  consecutiveFailures: number
}

export interface MemoryUpkeepView {
  setting: { on: boolean; every: 'night' | 'week' }
  lastRunAt: string | null
  last: MemoryUpkeepLastRun | null
  lastError: string | null
}

function upkeepDir(): string {
  return join(mantaHome(), 'memory-upkeep')
}

function upkeepStatePath(botId: string): string {
  return join(upkeepDir(), `${botId}.json`)
}

export function readMemoryUpkeepState(botId: string): MemoryUpkeepState {
  const path = upkeepStatePath(botId)
  if (existsSync(path)) {
    try {
      const parsed = JSON.parse(readFileSync(path, 'utf8')) as Partial<MemoryUpkeepState>
      return {
        lastRunAt: typeof parsed.lastRunAt === 'string' ? parsed.lastRunAt : null,
        last:
          typeof parsed.last === 'object' && parsed.last !== null
            ? (parsed.last as MemoryUpkeepLastRun)
            : null,
        lastError: typeof parsed.lastError === 'string' ? parsed.lastError : null,
        consecutiveFailures:
          typeof parsed.consecutiveFailures === 'number' && parsed.consecutiveFailures >= 0
            ? parsed.consecutiveFailures
            : 0
      }
    } catch {
      // A damaged state file reads as a fresh one; the next run rewrites it.
    }
  }
  return { lastRunAt: null, last: null, lastError: null, consecutiveFailures: 0 }
}

function writeMemoryUpkeepState(botId: string, state: MemoryUpkeepState): void {
  mkdirSync(upkeepDir(), { recursive: true })
  writeJsonFileAtomic(upkeepStatePath(botId), state)
}

export function memoryUpkeepView(bot: BotDefinition): MemoryUpkeepView {
  const state = readMemoryUpkeepState(bot.id)
  return {
    setting: botMemoryUpkeep(bot),
    lastRunAt: state.lastRunAt,
    last: state.last,
    lastError: state.lastError
  }
}

/** The start of today's upkeep slot (local 3 AM), or yesterday's before it. */
function slotStart(now: Date): Date {
  const slot = new Date(now)
  slot.setHours(UPKEEP_SLOT_HOUR, 0, 0, 0)
  if (now.getTime() < slot.getTime()) slot.setDate(slot.getDate() - 1)
  return slot
}

/**
 * Whether new memory activity landed since the last run: a history
 * row newer than the last run, or — before the first run — any
 * history at all / a MEMORY.md on disk. Orca gates on "nights with
 * new chats"; Manta's history rows are the memory-side record of
 * exactly that activity.
 */
function hasNewMemoryActivity(bot: BotDefinition, lastRunAt: string | null): boolean {
  const since = lastRunAt ? Date.parse(lastRunAt) : 0
  const rows = listBotMemoryHistory(bot.id)
  if (rows.some((row) => row.at > since)) return true
  if (lastRunAt === null) {
    try {
      return statSync(join(mantaHome(), 'bots', bot.folder, 'MEMORY.md')).isFile()
    } catch {
      return false
    }
  }
  return false
}

/**
 * Judge one bot's upkeep due-ness at `now`; when due, run it.
 * Returns the change that landed (for the caller's session note),
 * or null when not due / nothing to tidy / failed (the failure is
 * recorded in the state file either way).
 */
export function maybeRunMemoryUpkeep(
  bot: BotDefinition,
  now: Date
): { change: BotMemoryChange; rowId: string | null } | null {
  const setting = botMemoryUpkeep(bot)
  if (!setting.on || bot.paused) return null
  const state = readMemoryUpkeepState(bot.id)
  const slot = slotStart(now)
  const lastRunMs = state.lastRunAt ? Date.parse(state.lastRunAt) : 0
  if (lastRunMs >= slot.getTime()) return null
  if (setting.every === 'week' && lastRunMs > 0 && now.getTime() - lastRunMs < WEEK_MS) {
    return null
  }
  if (!hasNewMemoryActivity(bot, state.lastRunAt)) {
    // Nothing new to tidy: the night still counts as judged, so the
    // pass does not re-check every tick until 3 AM passes again.
    writeMemoryUpkeepState(bot.id, { ...state, lastRunAt: now.toISOString() })
    return null
  }
  return runMemoryUpkeep(bot, now)
}

/**
 * Run the upkeep pass now (the scheduler's due pass and the
 * Settings "tidy now" button share this). A paused bot is refused
 * by the caller for the manual path; the scheduled path checks
 * paused in maybeRunMemoryUpkeep.
 */
export function runMemoryUpkeep(
  bot: BotDefinition,
  now: Date
): { change: BotMemoryChange; rowId: string | null } | null {
  const state = readMemoryUpkeepState(bot.id)
  try {
    const result = tidyBotMemory(bot, now)
    const last: MemoryUpkeepLastRun = {
      at: now.toISOString(),
      rowId: result?.rowId ?? null,
      merged: result?.merged ?? 0,
      moved: result?.moved.length ?? 0
    }
    writeMemoryUpkeepState(bot.id, {
      lastRunAt: now.toISOString(),
      last,
      lastError: null,
      consecutiveFailures: 0
    })
    return result ? { change: result.change, rowId: result.rowId } : null
  } catch (error) {
    const failures = state.consecutiveFailures + 1
    writeMemoryUpkeepState(bot.id, {
      ...state,
      lastRunAt: now.toISOString(),
      lastError: error instanceof Error ? error.message : String(error),
      consecutiveFailures: failures
    })
    if (failures >= UPKEEP_MAX_CONSECUTIVE_FAILURES) {
      // Orca turns a repeatedly failing tidy-up off; the surface
      // shows the error, and the owner can turn it back on.
      updateBotMemoryUpkeep(bot.name, { on: false })
    }
    console.warn(`[memory-upkeep] run failed for ${bot.name}`, error)
    return null
  }
}
