import { canMigrateGoTools } from './opencode-workspace'
import { goRecordMode } from './opencode-permission'
import {
  GO_REVIEW_CONSENT_VERSION,
  isMalformedGoAiReviewInput,
  normalizeGoAiReview,
  sameGoAiReview,
  type GoAiReview,
  type GoAiReviewInput
} from './opencode-review'
import { hasBundledBotGuide, skillRoots, syncBundledSkills } from './bundled-skills'
import { GO_CREATE, GO_SYSTEM } from '../shared/opencode-account'
import { validModelId } from '../shared/model-id'
import { BOT_MASCOT_IDS } from '../shared/bot-mascots'
import { validWorkerLimit, type WorkerLimit } from '../shared/worker-limits'
import { selectedWorker } from '../shared/worker-default'
import { isGoModel } from './opencode-go'
import { createHash, randomUUID } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmdirSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'
import { spawnPath } from './agents'
import {
  accountDir,
  accountEnv,
  accountExists,
  canUseAccount,
  createAccount,
  createAutoAccount,
  isValidAccountName,
  MAX_NAME_LENGTH,
  writeJsonFileAtomic
} from './accounts'
import type { AccountIdentity, LoginStatus } from './auth'

export type AgentKind = 'claude-code' | 'codex' | 'antigravity' | 'opencode-go'

/**
 * The permission model lives in permission-modes.ts (Orca's four
 * modes plus the 'own' choice); it is re-exported here because bot
 * and worker records are where the rest of the app has always read
 * the types from.
 */
import type { PermissionChoice, PermissionMode } from './permission-modes'
export type { PermissionChoice, PermissionMode }
import { normalizeMcpServer, type McpServerConfig } from './mcp'
export type { McpServerConfig }
import { getProject, type ProjectRef } from './projects'
export type { ProjectKind, ProjectRef } from './projects'
import {
  isPermissionChoice,
  migrateLegacyPermissionMode
} from './permission-modes'
import { t } from './i18n'
import { stripBom, truncateGraphemes } from '../shared/text-truncate'
import { normalizeSkillProjects } from '../shared/bot-skill-projects'
import {
  LOOK_AROUND_EVERY_CHOICES,
  LOOK_AROUND_FOCUS_MAX_LENGTH,
  botLookAround as resolveLookAround,
  patchLookAround,
  type BotLookAround,
  type LookAroundEvery
} from '../shared/look-around'

/**
 * Per-bot desktop-notification opt-ins, Orca's BotNotifications
 * (shared/bots/bot-record-schemas.ts): which news about this bot may
 * raise a native notification. Quiet by default (the docs sweep's
 * S6): every toggle starts OFF and the owner enables the ones they
 * want per bot; the dock badge is the always-on quiet signal. A
 * toggle off silences that news entirely — no banner, no badge
 * contribution beyond the standing attention state, no sound.
 */
export interface BotNotifications {
  /** The bot — or one of its workers — needs the owner's approval or answer. */
  needsPermission: boolean
  /** A thread, automation run or worker task finished. */
  taskComplete: boolean
  /** An automation run, worker task or turn could not finish. */
  couldNotFinish: boolean
}

/** Every notification toggle off: the quiet default a new bot starts with. */
export const DEFAULT_BOT_NOTIFICATIONS: BotNotifications = {
  needsPermission: false,
  taskComplete: false,
  couldNotFinish: false
}

/**
 * Projects live in the host registry (projects.ts, batch BT): a bot
 * record carries its one bound project's registry slug only, and
 * consumers resolve it through resolveBoundProject. ProjectKind /
 * ProjectRef are defined there and re-exported here for the import
 * sites that always took them from this module.
 */

/**
 * Where a worker runs, chosen per worker definition (DESIGN.md §7,
 * following Orca's worker-start --worktree):
 * - `current`: the place itself. In Manta this takes effect for plain
 *   folders (and the bot home class of work); repository work always
 *   cuts a worktree, so for a git project `current` resolves to
 *   `new-top-level` and the dispatch record keeps both values.
 * - `new-child`: a fresh worktree under the dispatching bot's home.
 * - `new-top-level`: a fresh worktree under the host's worktree area
 *   (<MANTA_HOME>/worktrees/<bot>/<dispatch>), parentless.
 */
export type WorkerPlacement = 'current' | 'new-child' | 'new-top-level'

export interface WorkerDefinition {
  name: string
  agent: AgentKind
  /**
   * Name of the account (under this worker's provider) the worker runs
   * on. May differ from the bot's own account — that is the point of a
   * worker (DESIGN.md §7). Physically separated the same way: the
   * account's env pins the worker process to the account folder.
   */
  account: string
  /** The model id the worker runs on, or null for the agent's default. */
  model: string | null
  /**
   * The worker's own permission mode (a concrete mode; a worker has
   * no conversation to inherit from, so 'own' is not offered here).
   * Ask-mode workers route their approval and question requests to
   * the owner through the owning bot (see workers.ts); `auto` uses
   * the provider's own approval reviewer.
   */
  permissionMode: PermissionMode
  goFullAccess?: boolean
  goWorkspaceAccess?: boolean
  /**
   * The optional AI reviewer for this worker's Ask-mode approvals
   * (issue #167, opencode-review.ts): present only when the owner
   * explicitly enabled it for exactly this reviewer (provider,
   * account, model) with consent. Absent — the default for every
   * new, unset, or malformed record — means no AI review: approvals
   * park with the owner as they always have. Only meaningful for
   * an OpenCode Go worker resolved to Ask; other modes never use it
   * (and a changed-row save drops it).
   */
  aiReview?: GoAiReview
  placement: WorkerPlacement
}

/** The apps a bot can be imported from (Orca's BOT_IMPORT_APPS, minus its export-folder kind). */
export type BotImportApp = 'openclaw' | 'hermes' | 'openbot'

/**
 * Where an imported bot came from (batch I, D3 — Orca's
 * BotImportedFrom): the other app, the old bot's id in it, and its
 * folder on this computer (absolute — the importing bot reads the
 * old bot's files from it through the guarded import read). Kept on
 * the record permanently: it is the bot's provenance, and what a
 * later import Update re-reads.
 */
export interface BotImportedFrom {
  app: BotImportApp
  /** The old bot's id in its app (an OpenClaw agent id, a Hermes profile name). */
  agent?: string
  /** The old bot's folder, absolute. */
  path: string
  /** The old bot's name in its app. */
  name?: string
}

export interface BotDefinition {
  /**
   * Stable identity, generated at creation and never changed by a
   * rename. Orca splits bot identity, display name and folder slug;
   * Manta keeps the same split here so worktrees and host-side records
   * can key off this value instead of a mutable name.
   */
  id: string
  /** Provenance for a bot made by importing another app's bot; absent otherwise. */
  importedFrom?: BotImportedFrom
  /** Current display/addressing name. Mutable; identity is `id`. */
  name: string
  /**
   * The bot's face, in Orca's bot-avatar vocabulary
   * (shared/bots/bot-avatar.ts): `mascot:<id>` for one of the built-in
   * mascots, `upload:<version>` for an owner-uploaded avatar.png in
   * the bot folder, or null for the plain initial tile.
   */
  avatar: string | null
  /**
   * The one-line statement of what this bot is for, kept on the record
   * (Orca stores purpose on the bot record). It also seeds SOUL.md at
   * creation (see purposeSoulSeed); the record copy is what settings
   * surfaces read back.
   */
  purpose: string | null
  /** The owner's sidebar order for this bot (listBots sorts by it). */
  sortOrder: number
  /**
   * Folder under bots/ that holds this bot's home. It is allocated
   * from the creation name (with -2, -3, ... when taken, following
   * Orca's makeBotsHome) and never moves afterwards.
   */
  folder: string
  agent: AgentKind
  /**
   * The bot's permission choice: the starting permission for its new
   * conversations (Orca's bot permission setting). 'own' means "same
   * as chats" — the conversation inherits the host's chat permission
   * default (settings.ts). A conversation keeps its own mode once
   * the composer picker sets one (per-conversation stickiness, held
   * by SessionManager, not in this record).
   */
  permissionMode: PermissionChoice
  goFullAccess?: boolean
  goWorkspaceAccess?: boolean
  /**
   * Which of this bot's news may raise a desktop notification
   * (opt-in per bot; all off unless the owner enables them).
   */
  notifications: BotNotifications
  /**
   * The memory-upkeep setting (S3; Orca's BotTidyUpSetting on the
   * bot record — `src/shared/bots/bot-tidy-up.ts`): whether the
   * nightly memory tidy-up runs for this bot and at which cadence.
   * Absent reads as on/nightly (Orca's default is on). Older records
   * lack it; readBotFolder normalizes a malformed value back to the
   * default. See botMemoryUpkeep() and memory-upkeep.ts.
   */
  memoryUpkeep?: { on: boolean; every: 'night' | 'week' }
  /**
   * The look-around setting (batch BG; Orca's BotLookAroundSetting on
   * the bot record — `src/shared/bots/bot-look-around.ts`): whether
   * the read-only patrol runs for this bot, its cadence, and the
   * owner's focus text. Absent reads as Orca's defaults (on, every
   * 4 hours, weekdays only — shared/look-around.ts LOOK_AROUND_DEFAULTS);
   * readBotFolder normalizes a malformed value. See botLookAround()
   * and look-around.ts. Only claude-code/codex bots ever run it.
   */
  lookAround?: BotLookAround
  /**
   * This bot's idle-stop override (batch R; Orca's
   * `nativeChatIdleStopMinutes`, which Orca keeps host-wide):
   * minutes a session of this bot may sit idle before the host
   * disposes it. Absent/null = the host default (settings.ts);
   * 0 = never stop this bot's sessions; a positive number is this
   * bot's own limit. Disposal is graceful — the session's state
   * persists and the next message resumes it — and never lands
   * mid-turn or on a session holding a parked prompt or a queue.
   */
  idleStopMinutes?: number | null
  /**
   * Idle compaction of this bot's Claude sessions (batch R; Orca's
   * `nativeChatIdleCompaction`, default on): while on, a Claude
   * session idle past its prompt-cache lifetime is compacted once
   * per idle period through the provider's own /compact, so the
   * next turn resumes from a small context. Absent reads as on.
   * Codex compacts through the same manager verb when its session
   * advertises it; Antigravity only when its session advertises a
   * compact command — the manager's compactConversation already
   * encodes those transports' answers.
   */
  idleCompaction?: boolean
  /**
   * The mascot tile's color (batch R; Orca's per-bot `avatarColor`):
   * a CSS color laid behind the bot's mascot glyph, or null/absent
   * for the mascot's own palette. Applies to the mascot face only;
   * an uploaded picture covers the tile by itself.
   */
  avatarColor?: string | null
  /**
   * Days an untouched bot item may sit before it reads as stale
   * (batch R; Orca's per-bot `itemsStale`): absent reads as Orca's
   * 5-day default (items.ts BOT_ITEM_DEFAULT_STALE_DAYS); 'never'
   * is Orca's other value (batch AH, AE #12) — items never go stale.
   */
  itemsStaleDays?: number | 'never'
  /**
   * The owner's mute for this bot: while true, no desktop notification
   * is raised for it regardless of the toggles above (Orca's bot
   * mute). Mute silences delivery only — the dock badge and the
   * attention state behind it are unaffected.
   */
  notificationsMuted: boolean
  /** Name of the account (under this bot's provider) the bot may use. */
  account: string
  /**
   * The model id the agent runs on, or null for the agent's own default.
   * Passed to the CLI at session start (Claude/Codex `--model`, agy via
   * ACP `session/set_model`); changing it drops the live session, like
   * an account switch (Orca's bot launch model applies from a new chat
   * the same way).
   */
  model: string | null
  /**
   * The reasoning effort the agent runs at, or null for the model's
   * own default (batch M). Carried per provider: Codex on turn/start's
   * `reasoning_effort`, Claude as the SDK query's `effort` (and live
   * flag settings), agy only when its ACP session advertises a
   * thought-level config option. Like the model, it is a per-bot
   * starting choice; the composer may override it per conversation.
   */
  effort: string | null
  /**
   * A paused bot does not answer: sends are refused with a notice until
   * it is resumed. A turn already running is not interrupted. The
   * scheduler and workers will key off this same flag later.
   */
  paused: boolean
  /**
   * True from creation until the owner's first message is handled:
   * the bot is in its first-run setup, gets the first-run preamble
   * rules, and is owed a creation kickoff. Every new bot starts in
   * its first run (Orca's newBotRecord sets firstRun: true for every
   * bot, purpose or not).
   */
  firstRun: boolean
  /** How many times the creation kickoff has been sent (0, 1, or 2). */
  kickoffCount: number
  /**
   * The bot's one bound project (projects.ts; batch BX — Orca's
   * bot.projectId shape): a registry slug, or null when the bot is
   * standalone. The binding is the bot's only project setting: the
   * bound project's env and skills reach the bot's own sessions
   * (bound-project.ts), and workers dispatch to the bound project
   * and nowhere else. BT's reference list was abolished by the
   * owner's 2026-12-12 unification — with a full-access agent the
   * list was a ledger, not a boundary. Resolution happens through
   * resolveBoundProject at the consumer.
   */
  boundProject: string | null
  /**
   * Names of the bound project's declared secrets this bot may
   * receive in its own sessions (batch BX — Orca's
   * projectSecretGrants): the owner's per-bot grant list. Default
   * none; a name here only ever matches a declaration on the bound
   * project, and a granted secret is required at session launch
   * (resolution fails closed). Grants for names the bound project
   * does not declare are inert and stay on the record.
   */
  boundProjectSecretGrants: string[]
  workers: WorkerDefinition[]
  defaultWorker?: string | null
  maxConcurrentWorkers?: number
  maxWorkerDepth?: number
  /**
   * The bot's own MCP servers (batch K, G11 — Orca's bot Tools,
   * `BotToolServer`): servers this bot alone carries, beside whatever
   * its agent's account config already has. Kept in this record and
   * injected at session launch (mcp.ts); Orca keeps them in the bot's
   * home through the agent's per-folder config instead — the same
   * effective tool set, one normalization point (recorded in
   * BENCHMARK §6).
   */
  tools: McpServerConfig[]
  /**
   * The "Your MCP servers" toggle (Orca's bot Tools, off by default):
   * while on, the bot's sessions also launch with the host's MCP
   * server list (mcp.ts's registry, enabled rows only). Turning it
   * off revokes that access — the host drops the bot's live sessions
   * so no running process keeps the revoked servers.
   */
  hostMcpServers: boolean
  /**
   * Skills the owner switched off for this bot (batch K, G11): names
   * hidden from the composer skills picker and — for skills living in
   * the bot's own folders — moved out of the folders the agent scans
   * (skills.ts). Account-folder skills stay the account's own; a name
   * here still filters them from the picker, and the Skills surface
   * says which kind each row is.
   */
  disabledSkills: string[]
  /**
   * Projects linked for their skills (batch BN-4 — Orca's
   * `skillProjects`): paths of host registry projects whose
   * `.agents/skills` / `.claude/skills` folders the bot may use —
   * a manual skills-page link, separate from the project binding
   * (the bound project's skills join the same listing on their own,
   * batch BX). Orca links host repo ids; Manta's list stores paths
   * into registry projects (BENCHMARK §73, §82). Capped at
   * BOT_MAX_SKILL_PROJECTS.
   */
  skillProjects: string[]
  createdAt: string
}

export interface CreateBotInput {
  name: string
  agent: AgentKind
  permissionMode: PermissionChoice
  goFullAccess?: boolean
  goWorkspaceAccess?: boolean
  /**
   * Existing account name to use, or a new name to create on the spot.
   * OpenCode Go defaults to the CLI store. GO_CREATE requests a fresh
   * isolated login. For other agents, omit it for the creation flow's "new login" choice: the app then
   * allocates and creates a fresh account for the provider itself
   * (accounts.ts createAutoAccount), so the owner never has to invent
   * an account name to make a bot.
   */
  account?: string
  /**
   * The model the bot runs on, chosen at creation (G14). Omit or
   * null for the agent's own default — the same record field the
   * settings model picker writes later (updateBotModel).
   */
  model?: string | null
  /**
   * The reasoning effort the bot starts at (batch M). Omit or null
   * for the model's own default — the same record field the settings
   * effort picker writes later (updateBotEffort).
   */
  effort?: string | null
  /**
   * Optional one-line statement of what this bot is for. When given, it
   * seeds SOUL.md in Orca's proposalSoul shape (the purpose under the
   * name, then the How I work / Never section skeleton).
   */
  purpose?: string
  /**
   * The bot's face at creation, in the avatar vocabulary above. Omit
   * it and creation assigns a mascot deterministically from the new
   * bot's id (Orca gives every bot a face).
   */
  avatar?: string
  /**
   * Set when this creation is an import: the new bot's first turn is
   * the import itself (it reads the old bot's files and brings them
   * over), not the usual first-run setup. See bot-import.ts.
   */
  importedFrom?: BotImportedFrom
}

/** Validate an import provenance record; returns it normalized, or null. */
export function normalizeImportedFrom(raw: unknown): BotImportedFrom | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const value = raw as Record<string, unknown>
  const app = value['app']
  if (app !== 'openclaw' && app !== 'hermes' && app !== 'openbot') return null
  const path = value['path']
  if (typeof path !== 'string' || !path || path.length > 1024) return null
  const agent = value['agent']
  const name = value['name']
  return {
    app,
    path,
    ...(typeof agent === 'string' && agent ? { agent } : {}),
    ...(typeof name === 'string' && name ? { name } : {})
  }
}

/** A bot definition plus its current login state, as shown in the UI. */
export interface BotSummary
  extends Omit<BotDefinition, 'boundProject'> {
  goHomeOverride?: PermissionChoice
  /**
   * The bot's bound project, resolved through the registry (batch
   * BX): the record stores the slug (and keeps it on the summary as
   * `boundProjectRef` for pickers); every surface consumes the
   * resolved shape here, or null when the bot is standalone.
   */
  boundProject: ProjectRef | null
  /** The bound project's registry slug, or null. */
  boundProjectRef: string | null
  /** The bot's absolute home folder path (Orca's row menu copies home.folderPath). */
  homePath: string
  loginStatus: LoginStatus
  /** Who the bot's account is signed in as, when its files say (display only). */
  identity: AccountIdentity | null
  /**
   * Batch AK: the bot's newest assistant line across its journals
   * (main-process dressed from journal.ts's latestAssistantLine) —
   * the sidebar row's subtitle, Orca's shape. `at` is epoch ms.
   */
  latestLine: { text: string; at: number } | null
}

export function mantaHome(): string {
  return process.env['MANTA_HOME'] ?? join(homedir(), '.manta')
}

export function botsDir(): string {
  return join(mantaHome(), 'bots')
}

/**
 * Where deleted bots' folders are archived. Deleting a bot in Manta
 * never destroys its home in v1: the folder moves here (named
 * `<name>--<timestamp>`), out of the bot list, and the owner can pull
 * anything back out of it by hand. (Orca's basic delete likewise keeps
 * the folder on disk with its soul and memory; Manta has no separate
 * record store — the folder IS the record — so the folder itself has
 * to move out of bots/ for the bot to stop being listed.)
 */
export function trashDir(): string {
  return join(mantaHome(), 'trash')
}

let folderByName: Map<string, string> | null = null

function invalidateBotRegistry(): void {
  folderByName = null
}

function botFolderPath(folder: string): string {
  return join(botsDir(), folder)
}

/**
 * Resolve a bot's current name to its immutable folder. The scan reads
 * only bot.json's identity fields; full definitions are loaded by
 * readBotFolder. Unknown names fall back to the name itself so path
 * helpers retain their old behaviour for diagnostics and fixtures that
 * address a folder directly.
 */
export function resolveBotFolder(name: string): string | null {
  if (folderByName?.has(name)) return folderByName.get(name) ?? null
  const dir = botsDir()
  if (!existsSync(dir)) return null
  const map = new Map<string, string>()
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    try {
      const parsed = JSON.parse(
        stripBom(readFileSync(join(dir, entry.name, 'bot.json'), 'utf8'))
      ) as Partial<BotDefinition>
      if (typeof parsed.name === 'string' && parsed.name) {
        map.set(parsed.name, entry.name)
      }
    } catch {
      // A malformed folder is not addressable by name.
    }
  }
  folderByName = map
  return map.get(name) ?? null
}

export function botDir(name: string): string {
  return botFolderPath(resolveBotFolder(name) ?? name)
}

/**
 * The pre-accounts layout kept the agent's config home inside the bot
 * folder. Only the legacy migration reads this path now; accounts live
 * under ~/.manta/accounts/ (see accounts.ts).
 */
export function legacyBotAccountDir(name: string): string {
  return join(botDir(name), 'account')
}

/** The bot's memory folder: topic files live here. */
export function botMemoryDir(name: string): string {
  return join(botDir(name), 'memory')
}

/**
 * The generated pointer file at the root of the bot home (Orca writes the
 * same shape). It tells the agent — which runs with the home as its working
 * directory — where its own files are and which of them are Manta's. It
 * never names the account folder: credentials live outside the home and
 * stay out of the bot's working set.
 */
export function botAgentsPointer(bot: BotDefinition): string {
  return [
    `# ${bot.name}`,
    '',
    `You are ${bot.name}, a bot that runs in Manta. This folder is your home.`,
    '',
    '- SOUL.md says who you are and how you work. Change it only when your owner asks.',
    '- MEMORY.md is your memory: one line per fact, newest first, each new line dated. Details go in memory/<topic>.md.',
    '- Manta records MEMORY.md changes after each conversation with their source. A fact line removed during a conversation is put back; ask your owner when a fact should be retired.',
    '- Keep memory current, and never store secrets in it.',
    '- Delegate work with `manta orchestration worker-start`. See "Delegating work" in your session instructions.',
    '- List your work items with `manta orchestration item-list`. Your owner sees this board in the app.',
    '- List your automations with `manta orchestration automation-list`. To propose a second bot, use `manta bot propose`.',
    '- bot.json, conversation.jsonl and session.json are Manta\u2019s own files; edits to them are replaced or ignored.',
    '',
    'Manta writes this file and CLAUDE.md; edits to them are replaced.',
    ''
  ].join('\n')
}

/**
 * Write the generated home files (AGENTS.md pointer, and CLAUDE.md as an
 * `@AGENTS.md` import for Claude Code) when they differ, the way Orca
 * rewrites its generated home files. Seeded files (SOUL.md / MEMORY.md)
 * are the bot's own and are never written here. Codex bots are skipped:
 * their AGENTS.md carries the full instructions and is owned by the Codex
 * session (see sessions.ts).
 */
export function writeBotHomePointers(bot: BotDefinition): void {
  if (bot.agent !== 'claude-code') return
  const agentsPath = join(botDir(bot.name), 'AGENTS.md')
  const pointer = botAgentsPointer(bot)
  if (!existsSync(agentsPath) || readFileSync(agentsPath, 'utf8') !== pointer) {
    writeFileSync(agentsPath, pointer)
  }
  const claudePath = join(botDir(bot.name), 'CLAUDE.md')
  if (!existsSync(claudePath) || readFileSync(claudePath, 'utf8') !== '@AGENTS.md\n') {
    writeFileSync(claudePath, '@AGENTS.md\n')
  }
}

// ---------------------------------------------------------------------------
// The bot-facing CLI launcher (`./manta` in the bot's home)
// ---------------------------------------------------------------------------

export interface CliRuntime {
  /** The executable that runs the CLI script (the app binary, via ELECTRON_RUN_AS_NODE). */
  execPath: string
  /** The CLI script (cli/manta.mjs): the dev tree's, or the packaged resources'. */
  scriptPath: string
}

let cliRuntime: CliRuntime | null = null

/**
 * Point the generated `./manta` launchers at the CLI script. Called
 * once by the app at startup (index.ts) with the packaged or dev path;
 * drivers set their own. Until then, launchers are written with the
 * development defaults: this process's executable and the repo tree's
 * cli/manta.mjs (the built main sits in out/main, the tree root two
 * levels up).
 */
export function setCliRuntime(runtime: CliRuntime): void {
  cliRuntime = runtime
}

function currentCliRuntime(): CliRuntime {
  return (
    cliRuntime ?? {
      execPath: process.execPath,
      scriptPath: join(__dirname, '..', '..', 'cli', 'manta.mjs')
    }
  )
}

/** The launcher's path inside a bot home. */
export function cliLauncherPath(bot: BotDefinition): string {
  return join(botDir(bot.name), 'manta')
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

/** The launcher script for one bot: its home, its id, the app's runtime. */
export function cliLauncherScript(bot: BotDefinition): string {
  const runtime = currentCliRuntime()
  return [
    '#!/bin/sh',
    '# Generated by Manta — the worker-delegation CLI for this bot.',
    '# Talks to the running Manta app; see the "Delegating work" section',
    '# of your session instructions. Manta rewrites this file.',
    `MANTA_HOME=${shellQuote(resolve(mantaHome()))} MANTA_BOT_ID=${shellQuote(bot.id)} ELECTRON_RUN_AS_NODE=1 exec ${shellQuote(runtime.execPath)} ${shellQuote(runtime.scriptPath)} "$@"`,
    ''
  ].join('\n')
}

// Only the generated command goes on PATH. A bot home can contain arbitrary
// executables, and a shared launcher would change identity as bots start.
function ensureCliBin(bot: BotDefinition): string {
  const key = createHash('sha256').update(bot.id).digest('hex')
  const bin = resolve(mantaHome(), 'cli', key, 'bin')
  mkdirSync(bin, { recursive: true, mode: 0o700 })
  writeLauncher(join(bin, 'manta'), cliLauncherScript(bot))
  return bin
}

function writeLauncher(path: string, script: string): void {
  if (!existsSync(path) || readFileSync(path, 'utf8') !== script) {
    const tmp = `${path}.${randomUUID()}`
    writeFileSync(tmp, script, { mode: 0o755, flag: 'wx' })
    renameSync(tmp, path)
  }
  chmodSync(path, 0o755)
}

// Compact only the optional reference material. A missing guide, collision,
// disabled stub or unsupported agent keeps the full in-session instructions.
export function hasBotGuide(bot: BotDefinition): boolean {
  const name = 'manta-cli'
  if (bot.disabledSkills?.includes(name) || !bot.account) return false
  const home = botDir(bot.name)
  const root = skillRoots(bot.agent, accountDir(bot.agent, bot.account), home).at(-1)
  return !!root && hasBundledBotGuide(currentCliRuntime().scriptPath, root, name)
}

export function refreshBotSkills(bot: BotDefinition): void {
  try {
    const home = botDir(bot.name)
    const roots = skillRoots(bot.agent, accountDir(bot.agent, bot.account), home)
    syncBundledSkills(currentCliRuntime().scriptPath, home, roots, bot.disabledSkills ?? [])
  } catch {
    // Skills are optional. A missing bundle or unreadable root cannot block launch.
  }
}

export function ensureCliLauncher(bot: BotDefinition): void {
  refreshBotSkills(bot)
  ensureCliBin(bot)
  writeLauncher(cliLauncherPath(bot), cliLauncherScript(bot)) // Existing ./manta scripts.
}

export function botCliEnv(bot: BotDefinition): Record<string, string> {
  // Refresh before launch too, so a missing shim cannot select a global manta.
  const bin = ensureCliBin(bot)
  if (bin.includes(delimiter)) throw new Error('Manta CLI directory cannot contain a PATH separator')
  const cliRoot = resolve(mantaHome(), 'cli') + '/'
  const inherited = spawnPath().split(delimiter).filter(entry => entry && !entry.startsWith(cliRoot))
  return {
    PATH: [bin, ...inherited].join(delimiter),
    MANTA_SESSION_BOT_ID: bot.id,
    // A host started from a worker shell must not pass its dispatch identity
    // to another session. Callers fill in only their own scope after this.
    MANTA_CHAT: '',
    MANTA_LOOK_RUN: '',
    MANTA_COORDINATOR: '',
    MANTA_WORKER_ID: '',
    MANTA_TASK_ID: ''
  }
}

/**
 * Bot DISPLAY names are free-form (batch V): capitals, Japanese,
 * spaces and punctuation are all fine. The name is a display and
 * addressing string only — identity is the stable `id`, the folder is
 * a derived slug (botFolderSlug below) — so the rule is only what a
 * display name cannot be: empty once trimmed, longer than
 * MAX_NAME_LENGTH, or carrying a path separator or a control
 * character (either would make the name unusable in the surfaces
 * that print it into files and prompts). The shape — trimmed,
 * ≤64, no control characters (\p{Cc} range) — is Orca's BotNameText
 * (bot-record-schemas.ts); the separator ban is the one addition,
 * for the surfaces here that also address bots by name. Uniqueness is an EXACT,
 * case-sensitive match on the stored (trimmed) name: every lookup
 * (resolveBotFolder, getBot, the CLI's name resolution) is already
 * an exact match, so "Test" and "test" are two different bots.
 * Creation, rename and proposals all store the trimmed name.
 */
const NAME_FORBIDDEN_RE = /[/\\\p{Cc}]/u

export function isValidBotName(name: string): boolean {
  if (typeof name !== 'string') return false
  const trimmed = name.trim()
  return (
    trimmed.length > 0 &&
    trimmed.length <= MAX_NAME_LENGTH &&
    !NAME_FORBIDDEN_RE.test(trimmed)
  )
}

const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/

/**
 * Worker names keep the slug rule bot names used to have: a worker
 * name is an addressing token the bot itself types into shell
 * commands (`manta orchestration worker-start --worker <name>`),
 * the same class of identifier as an account name — not a display
 * string. Definition names stay short lowercase slugs.
 */
export function isValidWorkerName(name: string): boolean {
  return typeof name === 'string' && name.length <= MAX_NAME_LENGTH && SLUG_RE.test(name)
}

/**
 * The folder slug a display name allocates at creation (batch V):
 * lowercase, every run of characters outside [a-z0-9-] collapses to
 * a single '-', hyphens are trimmed from both ends. A name with no
 * slug characters at all (a purely Japanese name, say) falls back
 * to a slug from the bot's stable id. On a name that already is a
 * slug this is the identity, so a slug-named bot's folder is its
 * name exactly as before; createBot's numeric-suffix loop then
 * resolves collisions between different display names that derive
 * the same slug, deterministically, in creation order.
 */
export function botFolderSlug(name: string, id: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return slug || `bot-${id.slice(0, 8)}`
}

/** The invalid-display-name refusal, shared by create / rename / propose. */
export function invalidBotNameError(name: string): Error {
  return new Error(
    t('Bot 名が無効です：{name}（空でなく、{max}文字以内で、スラッシュと制御文字を含まない名前を使ってください）', {
      name,
      max: MAX_NAME_LENGTH
    })
  )
}

/** Environment overrides that pin an agent process to the bot's account folder. */
export function agentEnv(bot: BotDefinition): Record<string, string> {
  return accountEnv(bot.agent, bot.account)
}

function writeBot(bot: BotDefinition): void {
  writeJsonFileAtomic(join(botFolderPath(bot.folder), 'bot.json'), bot)
  invalidateBotRegistry()
}

/** Only the desktop settings IPC can change these. Patch one field so
 * resetting depth cannot replace a concurrent edit to the other limit. */
export function updateBotWorkerLimit(id: string, key: WorkerLimit, value: number | null): BotDefinition {
  if (key !== 'maxConcurrentWorkers' && key !== 'maxWorkerDepth') throw new Error('Unknown worker limit')
  const bot = getBotById(id)
  if (!bot) throw new Error('Unknown bot')
  if (value === null) delete bot[key]
  else {
    if (!validWorkerLimit(key, value)) throw new Error('Invalid worker limit')
    bot[key] = value
  }
  writeBot(bot)
  return bot
}

/**
 * One-time migration for bots created before accounts became first-class:
 * a bot without an `account` field gets an account named after itself under
 * its provider, the contents of its legacy in-bot account folder are moved
 * into that account (entries already present in the account win; anything
 * that cannot move stays behind untouched), and bot.json is rewritten with
 * the reference. Idempotent: once bot.json names an account, this never
 * runs again, and no credential file is ever overwritten or deleted here.
 */
function migrateLegacyAccount(bot: BotDefinition): void {
  // The account this migration creates is named after the bot. A
  // legacy bot's name is a slug from the slug-only era, so it is used
  // verbatim whenever it is already a valid account name (the real
  // legacy fleet — byte-identical behavior); a hand-edited record
  // whose name could never be an account name derives the folder
  // slug instead, so the migration cannot mint an invalid account.
  const accountName = isValidAccountName(bot.name)
    ? bot.name
    : botFolderSlug(bot.name, bot.id)
  if (!accountExists(bot.agent, accountName)) {
    createAccount({ provider: bot.agent, name: accountName })
  }
  const legacyDir = legacyBotAccountDir(bot.name)
  const targetDir = accountDir(bot.agent, accountName)
  if (existsSync(legacyDir)) {
    for (const entry of readdirSync(legacyDir, { withFileTypes: true })) {
      const from = join(legacyDir, entry.name)
      const to = join(targetDir, entry.name)
      if (!existsSync(to)) renameSync(from, to)
    }
    try {
      rmdirSync(legacyDir)
    } catch {
      // Leftovers that stayed behind keep the folder; it is inert now.
    }
  }
  if (bot.agent === 'opencode-go' && bot.account !== accountName) {
    bot.permissionMode = 'ask'
    delete bot.goFullAccess
    delete bot.goWorkspaceAccess
  }
  bot.account = accountName
  writeBot(bot)
}

function readBotFolder(folder: string): BotDefinition | null {
  const file = join(botFolderPath(folder), 'bot.json')
  if (!existsSync(file)) return null
  try {
    const parsed = JSON.parse(stripBom(readFileSync(file, 'utf8'))) as BotDefinition
    if (typeof parsed.name !== 'string' || !isValidBotName(parsed.name)) return null
    let migrated = false
    if (typeof parsed.id !== 'string' || !parsed.id) {
      parsed.id = randomUUID()
      migrated = true
    }
    if (parsed.folder !== folder) {
      parsed.folder = folder
      migrated = true
    }
    // A field an older or hand-edited bot.json got wrong reads as its
    // default instead of losing the whole bot (the way Orca's record
    // schema defaults malformed fields). Only the identity fields — the
    // name above and the agent kind here — are non-negotiable.
    if (
      parsed.agent !== 'claude-code' &&
      parsed.agent !== 'codex' &&
      parsed.agent !== 'antigravity' && parsed.agent !== 'opencode-go'
    ) {
      return null
    }
    // The permission choice: a current choice stands; a two-mode-era
    // value migrates ('full' → 'full-access'); anything unusable
    // reads as 'own' — Orca's bot default, "same as chats" — rather
    // than inventing a grant the record never named.
    // Issue #96: the stored Go record resolves through the one
    // record rule (goRecordMode) — Workspace/Full survive only with
    // their exact explicit flag combination; everything else,
    // including a flagless or conflicting grant, reads as 'ask'
    // with the flags dropped.
    const goMode = parsed.agent === 'opencode-go' ? goRecordMode(parsed) : null
    const workspace = goMode === 'workspace'
    if (parsed.agent === 'opencode-go' && goMode !== 'workspace' && goMode !== 'full-access') {
      parsed.permissionMode = 'ask'
      delete parsed.goFullAccess
      delete parsed.goWorkspaceAccess
    }
    if (!workspace && !isPermissionChoice(parsed.permissionMode)) {
      parsed.permissionMode = migrateLegacyPermissionMode(parsed.permissionMode) ?? 'own'
    }
    if (!validWorkerLimit('maxConcurrentWorkers', parsed.maxConcurrentWorkers)) delete parsed.maxConcurrentWorkers
    if (!validWorkerLimit('maxWorkerDepth', parsed.maxWorkerDepth)) delete parsed.maxWorkerDepth
    if (!isBotAvatarValue(parsed.avatar)) parsed.avatar = null
    if (typeof parsed.purpose !== 'string' || !parsed.purpose) parsed.purpose = null
    if (typeof parsed.sortOrder !== 'number' || !Number.isFinite(parsed.sortOrder)) {
      parsed.sortOrder = 0
    }
    if (parsed.notificationsMuted !== true) parsed.notificationsMuted = false
    parsed.notifications = normalizeNotifications(parsed.notifications)
    // The upkeep setting: an absent field is Orca's default-on/nightly
    // and stays absent (the default is resolved at read time by
    // botMemoryUpkeep); a present-but-malformed one falls back to the
    // same default rather than losing the record.
    if (parsed.memoryUpkeep !== undefined) {
      const upkeep = parsed.memoryUpkeep as { on?: unknown; every?: unknown } | null
      parsed.memoryUpkeep =
        typeof upkeep === 'object' && upkeep !== null
          ? { on: upkeep.on !== false, every: upkeep.every === 'week' ? 'week' : 'night' }
          : { on: true, every: 'night' }
    }
    // The look-around setting (batch BG): absent stays absent (the
    // defaults resolve at read time in shared/look-around.ts); a
    // present-but-malformed one is rebuilt field by field, with the
    // focus clamped to the prompt's budget.
    if (parsed.lookAround !== undefined) {
      const look = parsed.lookAround as Partial<BotLookAround> | null
      parsed.lookAround =
        typeof look === 'object' && look !== null
          ? {
              on: look.on !== false,
              every: LOOK_AROUND_EVERY_CHOICES.includes(look.every as LookAroundEvery)
                ? (look.every as LookAroundEvery)
                : 'every-4h',
              weekdaysOnly: look.weekdaysOnly !== false,
              focus:
                typeof look.focus === 'string'
                  ? look.focus.slice(0, LOOK_AROUND_FOCUS_MAX_LENGTH)
                  : '',
              ...(typeof look.since === 'number' && Number.isFinite(look.since)
                ? { since: look.since }
                : {})
            }
          : { ...resolveLookAround({}) }
    }
    // The batch-R per-bot rows: a malformed value reads as its
    // default (absent), never as a lost record.
    if (parsed.idleStopMinutes !== undefined && parsed.idleStopMinutes !== null) {
      const minutes = parsed.idleStopMinutes
      parsed.idleStopMinutes =
        typeof minutes === 'number' && Number.isFinite(minutes) && minutes >= 0
          ? Math.min(1440, Math.floor(minutes))
          : null
    }
    if (parsed.idleCompaction !== undefined && parsed.idleCompaction !== true) {
      parsed.idleCompaction = false
    }
    if (typeof parsed.avatarColor !== 'string' || !parsed.avatarColor) {
      parsed.avatarColor = null
    }
    if (parsed.itemsStaleDays !== undefined) {
      const days = parsed.itemsStaleDays
      if (days === 'never') {
        // Orca's 'never' (batch AH): kept as written.
      } else if (typeof days !== 'number' || !Number.isFinite(days) || days < 1) {
        delete parsed.itemsStaleDays
      } else {
        parsed.itemsStaleDays = Math.min(90, Math.floor(days))
      }
    }
    if (!Array.isArray(parsed.workers)) parsed.workers = []
    if (typeof parsed.boundProject !== 'string' || !parsed.boundProject) {
      parsed.boundProject = null
    }
    if (typeof parsed.createdAt !== 'string') parsed.createdAt = ''
    if (typeof parsed.model !== 'string' || !parsed.model) parsed.model = null
    if (typeof parsed.effort !== 'string' || !parsed.effort) parsed.effort = null
    if (parsed.paused !== true) parsed.paused = false
    if (parsed.firstRun !== true) parsed.firstRun = false
    if (typeof parsed.kickoffCount !== 'number' || !(parsed.kickoffCount >= 0)) {
      parsed.kickoffCount = 0
    }
    // Import provenance: a well-formed record stands; a malformed
    // one is dropped (the bot stays a plain bot) rather than losing
    // the whole record over provenance.
    if (parsed.importedFrom !== undefined) {
      const importedFrom = normalizeImportedFrom(parsed.importedFrom)
      if (importedFrom) parsed.importedFrom = importedFrom
      else delete parsed.importedFrom
    }
    if (typeof parsed.account !== 'string' || parsed.account === '') {
      migrateLegacyAccount(parsed)
    }
    // The bot's own MCP tools and its host-list toggle (batch K):
    // malformed rows drop out one by one, the toggle reads as off —
    // a hand-edited record never loses the bot over its tool list.
    parsed.tools = Array.isArray(parsed.tools)
      ? parsed.tools
          .map((raw) => normalizeMcpServer(raw))
          .filter((server): server is McpServerConfig => server !== null)
          .filter(
            (server, index, all) =>
              all.findIndex((other) => other.name === server.name) === index
          )
      : []
    if (parsed.hostMcpServers !== true) parsed.hostMcpServers = false
    parsed.disabledSkills = Array.isArray(parsed.disabledSkills)
      ? [
          ...new Set(
            parsed.disabledSkills.filter(
              (name): name is string => typeof name === 'string' && name.length > 0
            )
          )
        ]
      : []
    parsed.skillProjects = normalizeSkillProjects(parsed.skillProjects)
    parsed.boundProjectSecretGrants = normalizeStringList(
      parsed.boundProjectSecretGrants
    )
    // The abolished reference list (batch BX): a record the boot
    // migration has not rewritten yet (a hand-restored backup, say)
    // must not leak its list fields back into bot.json on the next
    // write — the migration owns the binding derivation, reads here
    // simply drop the dead fields.
    const rawRecord = parsed as unknown as Record<string, unknown>
    delete rawRecord['projects']
    delete rawRecord['defaultProject']
    parsed.workers = normalizeWorkers(parsed, parsed.workers)
    parsed.defaultWorker = selectedWorker(parsed)
    if (migrated) writeBot(parsed)
    return parsed
  } catch {
    return null
  }
}

function readBot(name: string): BotDefinition | null {
  const folder = resolveBotFolder(name)
  return folder ? readBotFolder(folder) : null
}

/** Read one bot by its stable UUID (null when there is no such bot). */
export function getBotById(id: string): BotDefinition | null {
  return listBots().find((bot) => bot.id === id) ?? null
}

export function listBots(): BotDefinition[] {
  const dir = botsDir()
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => readBotFolder(entry.name))
    .filter((bot): bot is BotDefinition => bot !== null)
    .sort(
      (a, b) =>
        a.sortOrder - b.sortOrder ||
        a.createdAt.localeCompare(b.createdAt) ||
        a.name.localeCompare(b.name)
    )
}

/**
 * Whether a value is a usable bot avatar: null (the initial tile),
 * `mascot:<id>` for a pickable mascot or the retired S2, or
 * `upload:<version>` with a non-empty version.
 */
export function isBotAvatarValue(value: unknown): value is string | null {
  if (value === null) return true
  if (typeof value !== 'string') return false
  if (value.startsWith('mascot:')) {
    const id = value.slice('mascot:'.length)
    return BOT_MASCOT_IDS.some((candidate) => candidate === id) || id === 'S2'
  }
  if (value.startsWith('upload:')) return value.length > 'upload:'.length
  return false
}

/**
 * The mascot a new bot wears when creation names none: picked
 * deterministically from the bot's id, so the same id always yields
 * the same face (fixtures stay stable) while bots spread across the
 * set.
 */
function defaultAvatarFor(id: string): string {
  const digest = createHash('sha256').update(id).digest()
  const index = digest.readUInt32BE(0) % BOT_MASCOT_IDS.length
  return `mascot:${BOT_MASCOT_IDS[index] ?? BOT_MASCOT_IDS[0]}`
}

/** Orca's BOT_PURPOSE_MAX_LENGTH: a purpose is one statement, not an essay. */
export const PURPOSE_MAX_LENGTH = 1000

/**
 * Normalize the owner's purpose text for seeding: one line, trimmed,
 * capped. Returns null when nothing usable was given — an empty purpose
 * means creation behaves exactly as it did before purposes existed.
 */
export function normalizePurpose(purpose: string | undefined): string | null {
  if (typeof purpose !== 'string') return null
  const oneLine = purpose.replace(/\s+/g, ' ').trim()
  if (!oneLine) return null
  return truncateGraphemes(oneLine, PURPOSE_MAX_LENGTH)
}

/**
 * Orca's read-only start (bot-proposal.ts's READ_ONLY_START): the one
 * fixed line of every purpose-seeded SOUL.md's Never section. A new
 * bot reads and reports until its owner widens its mandate.
 */
const READ_ONLY_START =
  'Change anything (comments, labels, pull requests, posts anywhere but here) until my owner says I can. I start by reading and reporting only.'

/**
 * SOUL.md seeded from a purpose, in Orca's proposalSoul shape: the
 * name, the purpose as one line, a "How I work" section, and a
 * "Never" section holding the read-only start. Orca's seed fills
 * Watches / Does / Reports from structured proposal fields; Manta's
 * creation form takes only the one-line purpose, so those bullets
 * are left as fill-in lines the bot completes during its first run
 * (the first-run rules in sessions.ts name the same sections) — the
 * skeleton and the Never line are Orca's, the fill-ins are the
 * recorded adaptation.
 */
export function purposeSoulSeed(name: string, purpose: string): string {
  return [
    `# ${name}`,
    '',
    purpose,
    '',
    '## How I work',
    '',
    '- Watches: (to be filled in during the first run)',
    '- Does: (to be filled in during the first run)',
    '- Reports: (to be filled in during the first run)',
    '',
    '## Never',
    '',
    `- ${READ_ONLY_START}`,
    ''
  ].join('\n')
}

export function createBot(input: CreateBotInput): BotDefinition {
  if (!isValidBotName(input.name)) {
    throw invalidBotNameError(typeof input.name === 'string' ? input.name : '')
  }
  // The stored name is the trimmed display name (batch V); every use
  // below — the record, the duplicate check, the seeds — is of it.
  const name = input.name.trim()
  // The account is an explicit choice when one is named: an existing
  // account of this bot's provider, or a new name to create on the
  // spot. When the creation flow's "new login" choice leaves it
  // unnamed, the app allocates the name itself (createAutoAccount) —
  // Orca's bot creation has no account-name form at all, and asking
  // the owner to invent one here was Manta's own addition, removed
  // after the owner hit it as a dead end (2026-12-07). The account
  // record is still created explicitly, here, before the bot that
  // references it; only the naming moved from the owner to the app.
  const model = validateModelId(input.model, input.agent)
  const go = input.agent === 'opencode-go'
  let accountName = go ? (input.account ?? GO_SYSTEM) : input.account
  if (go && accountName === GO_CREATE) accountName = undefined
  const unmanaged = go && accountName === GO_SYSTEM
  if (!unmanaged && accountName !== undefined && !isValidAccountName(accountName)) {
    throw new Error(
      'Choose an account for this bot: an existing account name, or a new name to create one'
    )
  }
  if (getBot(name)) {
    throw new Error(`Bot already exists: ${name}`)
  }
  if (accountName === undefined) {
    accountName = createAutoAccount(input.agent).name
  }

  const purpose = normalizePurpose(input.purpose)

  const id = randomUUID()
  // Orca's allocateBotHome shape, on the derived slug (batch V): the
  // display name's folder slug is the preferred folder, and a folder
  // already taken — by a renamed bot that retained it, or by another
  // display name that derives the same slug — gets the next numeric
  // suffix. The chosen folder never changes afterwards.
  const slug = botFolderSlug(name, id)
  let folder = slug
  for (let suffix = 2; existsSync(botFolderPath(folder)); suffix++) {
    folder = `${slug}-${suffix}`
  }
  const dir = botFolderPath(folder)
  if (!unmanaged && !accountExists(input.agent, accountName)) {
    createAccount({ provider: input.agent, name: accountName })
  }
  const existing = listBots()
  const sortOrder =
    existing.length > 0 ? Math.max(...existing.map((bot) => bot.sortOrder)) + 1 : 0
  const avatar =
    typeof input.avatar === 'string' && isBotAvatarValue(input.avatar)
      ? input.avatar
      : defaultAvatarFor(id)

  const importedFrom = input.importedFrom
    ? (normalizeImportedFrom(input.importedFrom) ?? undefined)
    : undefined
  if (input.importedFrom && !importedFrom) {
    throw new Error('Invalid import source for this bot')
  }

  const goMode = go ? goRecordMode(input) : 'ask'
  const bot: BotDefinition = {
    id,
    name,
    avatar,
    purpose,
    sortOrder,
    folder,
    agent: input.agent,
    ...(importedFrom ? { importedFrom } : {}),
    ...(go
      ? {
          permissionMode: goMode,
          ...(goMode === 'workspace' ? { goWorkspaceAccess: true } : {}),
          ...(goMode === 'full-access' ? { goFullAccess: true } : {})
        }
      : { permissionMode: isPermissionChoice(input.permissionMode) ? input.permissionMode : 'own' }),
    notifications: { ...DEFAULT_BOT_NOTIFICATIONS },
    notificationsMuted: false,
    account: accountName,
    // The creation dialog's model choice (G14); absent/null keeps
    // the agent's own default, as Orca's creation does.
    model,
    // The record's starting effort (batch M); absent/null keeps the
    // model's own default effort.
    effort: validateEffortId(input.effort),
    paused: false,
    // Every new bot starts in its first run (Orca's newBotRecord):
    // it gets the kickoff and the first-run preamble rules, whether
    // or not a purpose was given.
    firstRun: true,
    kickoffCount: 0,
    boundProject: null,
    boundProjectSecretGrants: [],
    workers: [],
    defaultWorker: null,
    tools: [],
    hostMcpServers: false,
    disabledSkills: [],
    skillProjects: [],
    createdAt: new Date().toISOString()
  }

  mkdirSync(join(dir, 'memory'), { recursive: true })
  writeBot(bot)
  // Seed wording follows Orca's bot home seeds: the soul seed tells the
  // owner what to write, the memory seed states the one-fact-per-line
  // format the loader expects. A purpose, when given, seeds SOUL.md in
  // Orca's proposalSoul shape (see purposeSoulSeed below).
  writeFileSync(
    join(dir, 'SOUL.md'),
    purpose
      ? purposeSoulSeed(name, purpose)
      : `# ${name}\n\nDescribe ${name} here: what it is for, how it talks, and what it must never do.\n`
  )
  writeFileSync(
    join(dir, 'MEMORY.md'),
    `# Memory\n\nOne line per fact, newest first. Longer notes go in memory/<topic>.md.\n`
  )
  // The home is complete from the start: the generated pointer files
  // are in place (for a Codex bot the session later replaces
  // AGENTS.md with its full instructions; an Antigravity bot's
  // session writes its GEMINI.md the same way). There is no
  // workspace/ subfolder: the home itself is the bot's workspace
  // (Orca has no such folder either), and no daily notes file is
  // pre-created — the model-written memory/YYYY-MM-DD.md convention
  // was dropped in favour of Orca's shape, where the dated artefact
  // is host-written (Manta's conversation journal and schedule run
  // history play that role). Daily files a bot already wrote stay
  // where they are; they are the bot's own notes.
  writeBotHomePointers(bot)
  if (bot.agent !== 'claude-code') {
    writeFileSync(join(dir, 'AGENTS.md'), botAgentsPointer(bot))
  }
  ensureCliLauncher(bot)

  return bot
}

/**
 * Point an existing bot at a different account of the same provider. The
 * account must already exist (creating accounts is a separate, explicit
 * act). Callers should drop the bot's live session afterwards so the next
 * message respawns the agent with the new account's environment.
 */
export function updateBotAccount(name: string, accountName: string): BotDefinition {
  const bot = readBot(name)
  if (!bot) throw new Error(`Unknown bot: ${name}`)
  if (!canUseAccount(bot.agent, accountName)) {
    throw new Error(`Unknown account: ${bot.agent}/${accountName}`)
  }
  if (bot.agent === 'opencode-go' && bot.account !== accountName) {
    bot.permissionMode = 'ask'
    delete bot.goFullAccess
    delete bot.goWorkspaceAccess
  }
  bot.account = accountName
  writeBot(bot)
  return bot
}

/** Read one bot by name (null when there is no such bot). */
export function getBot(name: string): BotDefinition | null {
  return readBot(name)
}

function isRecordValue(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Notification toggles read back field by field: a toggle is on only
 * when the record says `true` — a bot written before the field
 * existed, or a hand-edited record, keeps the quiet default (off).
 */
function normalizeNotifications(raw: unknown): BotNotifications {
  if (!isRecordValue(raw)) return { ...DEFAULT_BOT_NOTIFICATIONS }
  return {
    needsPermission: raw['needsPermission'] === true,
    taskComplete: raw['taskComplete'] === true,
    couldNotFinish: raw['couldNotFinish'] === true
  }
}

/** A stored string list read back: strings only, deduped, order kept. */
function normalizeStringList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  for (const entry of raw) {
    if (typeof entry !== 'string' || !entry) continue
    if (out.includes(entry)) continue
    out.push(entry)
  }
  return out
}

// Only the persisted pre-Workspace worker format used Ask plus goAutoTools.
// Never accept that combination as a grant from a new settings submission.
function goWorkerGrants(entry: WorkerDefinitionInput | Record<string, unknown>, stored = false) {
  const { agent, account, permissionMode, goFullAccess: full, goWorkspaceAccess: workspace } = entry
  if (agent !== 'opencode-go' || typeof account !== 'string' || !account.trim()) return {}
  if ('goWorktreeRead' in entry) return {} // Read-only must never acquire edit or shell.
  if ('goAutoTools' in entry) {
    if (!stored || entry.goAutoTools !== true || permissionMode !== 'ask' ||
        workspace !== undefined || full !== undefined || !canUseAccount(agent, account) ||
        !canMigrateGoTools()) return {}
    return { permissionMode: 'workspace' as const, goWorkspaceAccess: true }
  }
  const mode = goRecordMode(entry)
  if (mode === 'workspace') {
    return { permissionMode: 'workspace' as const, goWorkspaceAccess: true }
  }
  if (mode === 'full-access') {
    return { permissionMode: 'full-access' as const, goFullAccess: true }
  }
  return {}
}

/**
 * Worker entries read back with defaults, the way the other bot fields
 * are read: a worker written before accounts were part of the shape
 * runs on the bot's own account, `ask` is the permission default, and
 * `new-top-level` the placement default. Entries whose identity (name
 * or agent) is unusable are dropped — a worker that cannot be named
 * cannot be dispatched to.
 */
function normalizeWorkers(bot: BotDefinition, raw: unknown): WorkerDefinition[] {
  if (!Array.isArray(raw)) return []
  const workers: WorkerDefinition[] = []
  for (const entry of raw) {
    if (!isRecordValue(entry)) continue
    const name = entry['name']
    const agent = entry['agent']
    if (typeof name !== 'string' || !isValidWorkerName(name)) continue
    if (agent !== 'claude-code' && agent !== 'codex' && agent !== 'antigravity' && agent !== 'opencode-go') continue
    if (workers.some((worker) => worker.name === name)) continue
    const account = entry['account']
    const model = entry['model']
    const placement = entry['placement']
    // The AI reviewer (issue #167): a stored config survives only
    // whole — valid reviewer, usable account, valid model, explicit
    // consent — and only on an OpenCode Go definition. Anything else
    // reads as off and is dropped, never repaired into a default.
    const aiReview =
      agent === 'opencode-go' ? normalizeGoAiReview(entry['aiReview']) : undefined
    workers.push({
      name,
      agent,
      account: typeof account === 'string' && account ? account : bot.account,
      model: typeof model === 'string' && model ? model : null,
      permissionMode: agent === 'opencode-go' ? 'ask' : migrateLegacyPermissionMode(entry['permissionMode']) ?? 'ask',
      ...goWorkerGrants(entry, true),
      ...(aiReview ? { aiReview } : {}),
      placement:
        placement === 'current' || placement === 'new-child' || placement === 'new-top-level'
          ? placement
          : 'new-top-level'
    })
  }
  return workers
}

/**
 * Set (or clear) a bot's bound project (batch BX). The slug must
 * name a registry project — a bot can only ever bind to a project
 * the host has registered (projects.ts). Registration itself
 * (paths, env, secrets) is edited on the registry, never here.
 * As in Orca's BotProjectBindingGroup, permissions for one project's
 * secrets must not authorize identically named secrets in another.
 * Drop live sessions afterwards so the next turn picks up the
 * new environment and skills.
 */
export function updateBotBoundProject(
  name: string,
  ref: string | null
): BotDefinition {
  const bot = readBot(name)
  if (!bot) throw new Error(`Unknown bot: ${name}`)
  if (ref !== null && !getProject(ref)) {
    throw new Error(`Unknown project: ${ref}`)
  }
  if (bot.boundProject !== ref) bot.boundProjectSecretGrants = []
  bot.boundProject = ref
  writeBot(bot)
  return bot
}

/**
 * Replace a bot's bound-project secret grants (batch BX). Every
 * granted name must be a secret the bound project declares — a
 * grant for an undeclared name could never resolve, so it is
 * refused here instead of failing a later launch. With no bound
 * project there is nothing to grant.
 */
export function updateBotBoundProjectGrants(
  name: string,
  grants: string[]
): BotDefinition {
  const bot = readBot(name)
  if (!bot) throw new Error(`Unknown bot: ${name}`)
  const next = normalizeStringList(grants)
  if (next.length > 0) {
    if (!bot.boundProject) {
      throw new Error('This bot has no bound project to grant secrets from.')
    }
    const project = getProject(bot.boundProject)
    const declared = new Set((project?.secrets ?? []).map((secret) => secret.name))
    for (const grant of next) {
      if (!declared.has(grant)) {
        throw new Error(
          `The bound project does not declare a secret named ${grant}.`
        )
      }
    }
  }
  bot.boundProjectSecretGrants = next
  writeBot(bot)
  return bot
}

/** Validate a model id the way bot models are validated; null means default. */
export function validateModelId(model: string | null | undefined, agent?: AgentKind): string | null {
  const trimmed = typeof model === 'string' ? model.trim() : ''
  if (agent === 'opencode-go' && trimmed && !isGoModel(trimmed)) {
    throw new Error('OpenCode Go requires opencode-go/<model-id>')
  }
  if (trimmed && !validModelId(trimmed)) {
    throw new Error(
      'Invalid model id: use the id exactly as the provider names it (no spaces, up to 200 characters), or leave it empty for the default'
    )
  }
  return trimmed || null
}

export interface WorkerDefinitionInput {
  name: string
  agent: AgentKind
  account: string
  model?: string | null
  permissionMode?: PermissionMode
  goFullAccess?: boolean
  goWorkspaceAccess?: boolean
  /**
   * The AI reviewer submission (issue #167): present means the
   * settings form asks to store this reviewer. It is stored only
   * when the shape is valid AND `consented` is true for exactly
   * this reviewer — enabling, and any reviewer change, needs that
   * fresh consent in this submission; a consent-less submission
   * reads as off. Absent means off.
   */
  aiReview?: GoAiReviewInput
  placement?: WorkerPlacement
}

/**
 * The AI reviewer a workers save stores for one definition (issue
 * #167): the persistence-boundary decision, exported so the
 * save → store → reload → revoke cycle can be tested against a fake
 * store instead of the real bot record file. Stored only as a whole,
 * only when `allowsReview` (an OpenCode Go worker resolved to Ask),
 * and only with this submission's explicit consent for exactly this
 * reviewer — enabling needs it, changing the reviewer needs it
 * again. A malformed reviewer identity throws (the settings form
 * stays open); a merely unconsented or absent one reads as off.
 */
export function goAiReviewForWorkerSave(args: {
  previous: GoAiReview | undefined
  input: GoAiReviewInput | undefined
  workerName: string
  allowsReview: boolean
}): GoAiReview | undefined {
  if (!args.allowsReview || args.input === undefined) return undefined
  if (isMalformedGoAiReviewInput(args.input)) {
    throw new Error(
      `Invalid AI review setting for worker ${args.workerName}: choose a reviewer account and model, or turn AI review off`
    )
  }
  // A consented submission is stored under the CURRENT consent
  // scope (issue #167 follow-up): the settings save is where the
  // owner consents, so the version is stamped here rather than
  // trusted from the submission. A stored config from an earlier
  // scope has no version, reads as off on the read path, and lands
  // here only through a fresh consent under the new explanation.
  const candidate: GoAiReviewInput =
    args.input.consented === true
      ? { ...args.input, consentVersion: GO_REVIEW_CONSENT_VERSION }
      : args.input
  const normalized = normalizeGoAiReview(candidate)
  const reviewerChanged =
    !!args.previous && !!normalized && !sameGoAiReview(normalized, args.previous)
  if (normalized && !(reviewerChanged && args.input.consented !== true)) {
    return normalized
  }
  return undefined
}

export function setBotDefaultWorker(id: string, name: string | null): void {
  const bot = getBotById(id)
  if (!bot) throw new Error(`Unknown bot: ${id}`)
  if (name !== null && !bot.workers.some(worker => worker.name === name)) {
    throw new Error(`Unknown worker: ${name}`)
  }
  bot.defaultWorker = name
  writeBot(bot)
}

/**
 * Replace a bot's worker definitions. A worker names its own agent and
 * account — the account must already exist under the worker's provider
 * (creating accounts is a separate, explicit act, as with bots).
 */
export function updateBotWorkers(
  name: string,
  input: WorkerDefinitionInput[]
): BotDefinition {
  const bot = readBot(name)
  if (!bot) throw new Error(`Unknown bot: ${name}`)
  const workers: WorkerDefinition[] = []
  for (const entry of input) {
    if (!entry || !isValidWorkerName(entry.name ?? '')) {
      throw new Error(
        `Invalid worker name: ${entry?.name ?? ''} (use lowercase letters, digits, hyphens; up to ${MAX_NAME_LENGTH} characters)`
      )
    }
    if (workers.some((worker) => worker.name === entry.name)) {
      throw new Error(`Duplicate worker name: ${entry.name}`)
    }
    if (
      entry.agent !== 'claude-code' &&
      entry.agent !== 'codex' &&
      entry.agent !== 'antigravity' && entry.agent !== 'opencode-go'
    ) {
      throw new Error(`Unknown agent for worker ${entry.name}: ${String(entry.agent)}`)
    }
    if (!entry.account || !canUseAccount(entry.agent, entry.account)) {
      throw new Error(`Unknown account: ${entry.agent}/${entry.account ?? ''}`)
    }
    // The settings form resubmits every row on add/remove. Preserve a
    // legacy value only for the same stored definition, never a new grant.
    const previous = bot.workers.find(worker => worker.name === entry.name)
    const unchanged = previous && previous.agent === entry.agent &&
      previous.account === entry.account && previous.model === entry.model &&
      previous.permissionMode === entry.permissionMode && previous.placement === entry.placement &&
      !('goWorktreeRead' in entry) && !('goAutoTools' in entry) &&
      previous.goFullAccess === entry.goFullAccess && previous.goWorkspaceAccess === entry.goWorkspaceAccess &&
      sameGoAiReview(
        previous.aiReview,
        entry.aiReview !== undefined ? normalizeGoAiReview(entry.aiReview) : undefined
      )
    if (unchanged) {
      workers.push(previous)
      continue
    }
    const grants = goWorkerGrants(entry)
    // The AI reviewer (issue #167): see goAiReviewForWorkerSave.
    const aiReview = goAiReviewForWorkerSave({
      previous: previous?.aiReview,
      input: entry.agent === 'opencode-go' ? entry.aiReview : undefined,
      workerName: entry.name,
      allowsReview: entry.agent === 'opencode-go' && grants.permissionMode === undefined
    })
    workers.push({
      name: entry.name,
      agent: entry.agent,
      account: entry.account,
      model: validateModelId(entry.model, entry.agent),
      permissionMode: entry.agent === 'opencode-go' ? 'ask' : migrateLegacyPermissionMode(entry.permissionMode) ?? 'ask',
      ...grants,
      ...(aiReview ? { aiReview } : {}),
      placement:
        entry.placement === 'current' ||
        entry.placement === 'new-child' ||
        entry.placement === 'new-top-level'
          ? entry.placement
          : 'new-top-level'
    })
  }
  bot.workers = workers
  bot.defaultWorker = selectedWorker(bot)
  writeBot(bot)
  return bot
}

/**
 * Replace the bot's own MCP tool list (batch K, G11). Every entry is
 * validated through the one normalizer (mcp.ts); names must be unique
 * within the list. Callers should refresh the bot's live sessions
 * afterwards: the tool set is a launch-time fact, so the next turn
 * must relaunch to pick the change up (and a removal is a revocation).
 */
export function updateBotTools(
  name: string,
  input: McpServerConfig[]
): BotDefinition {
  const bot = readBot(name)
  if (!bot) throw new Error(`Unknown bot: ${name}`)
  const tools: McpServerConfig[] = []
  for (const entry of input) {
    const server = normalizeMcpServer(entry)
    if (!server) {
      throw new Error(
        `Invalid MCP server entry: ${JSON.stringify(entry)?.slice(0, 120) ?? ''}`
      )
    }
    if (tools.some((tool) => tool.name === server.name)) {
      throw new Error(`Duplicate MCP server name: ${server.name}`)
    }
    tools.push(server)
  }
  bot.tools = tools
  writeBot(bot)
  return bot
}

/**
 * Set the bot's "Your MCP servers" toggle (batch K, G11 widened).
 * Callers refresh the bot's live sessions afterwards, like a tool
 * change: turning it off is a revocation and must not leave a running
 * process holding the host list's servers.
 */
export function updateBotHostMcpServers(
  name: string,
  enabled: boolean
): BotDefinition {
  const bot = readBot(name)
  if (!bot) throw new Error(`Unknown bot: ${name}`)
  bot.hostMcpServers = enabled === true
  writeBot(bot)
  return bot
}

/** Set the bot's linked skill projects (batch BN-4; see skills.ts). */
export function updateBotSkillProjects(
  name: string,
  projects: string[]
): BotDefinition {
  const bot = readBot(name)
  if (!bot) throw new Error(`Unknown bot: ${name}`)
  bot.skillProjects = normalizeSkillProjects(projects)
  writeBot(bot)
  return bot
}

/** Set the bot's disabled-skill names (batch K, G11; see skills.ts). */
export function updateBotDisabledSkills(
  name: string,
  disabled: string[]
): BotDefinition {
  const bot = readBot(name)
  if (!bot) throw new Error(`Unknown bot: ${name}`)
  bot.disabledSkills = [
    ...new Set(disabled.filter((entry) => typeof entry === 'string' && entry.length > 0))
  ]
  writeBot(bot)
  return bot
}

/**
 * Set the bot's model (null = the agent's own default). Callers should
 * drop the bot's live session afterwards: the model is a launch-time
 * choice for Claude/Codex and a session-open choice for agy, so the
 * next message must start the agent over with it.
 */
export function updateBotModel(name: string, model: string | null): BotDefinition {
  const bot = readBot(name)
  if (!bot) throw new Error(`Unknown bot: ${name}`)
  bot.model = validateModelId(model, bot.agent)
  writeBot(bot)
  return bot
}

/**
 * Validate an effort id the way bot efforts are validated; null means
 * the model's own default. Effort vocabularies are provider words
 * (low / medium / high / xhigh / max / minimal / ultra), so the shape
 * is a short lowercase token; whether a given model accepts a given
 * level is the transport's business (an unsupported level is clamped
 * to the model default at turn start, never a hard failure).
 */
export function validateEffortId(effort: string | null | undefined): string | null {
  const trimmed = typeof effort === 'string' ? effort.trim().toLowerCase() : ''
  if (trimmed && !/^[a-z][a-z0-9-]{0,31}$/.test(trimmed)) {
    throw new Error(
      'Invalid effort level: use the level exactly as the provider names it (e.g. high), or leave it empty for the model default'
    )
  }
  return trimmed || null
}

/**
 * Set the bot's reasoning effort (null = the model's own default).
 * Like the model, it applies from the next turn at the latest; the
 * SessionManager decides how a conversation follows the record.
 */
export function updateBotEffort(name: string, effort: string | null): BotDefinition {
  const bot = readBot(name)
  if (!bot) throw new Error(`Unknown bot: ${name}`)
  bot.effort = validateEffortId(effort)
  writeBot(bot)
  return bot
}

/** Pause or resume a bot. Pausing never touches a running turn or session. */
export function updateBotPaused(name: string, paused: boolean): BotDefinition {
  const bot = readBot(name)
  if (!bot) throw new Error(`Unknown bot: ${name}`)
  bot.paused = paused === true
  writeBot(bot)
  return bot
}

/**
 * Set the bot's permission choice (the starting permission for new
 * conversations). Like pausing, this never touches a live session:
 * an open conversation keeps the mode it is running under, and the
 * new choice applies from its next turn at the earliest — the
 * SessionManager decides how a conversation follows the record (a
 * conversation whose mode the owner set in the composer keeps that
 * mode; see SessionManager.setPermissionChoice).
 */
export function updateBotPermissionMode(
  name: string,
  choice: PermissionChoice
): BotDefinition {
  const bot = readBot(name)
  if (!bot) throw new Error(`Unknown bot: ${name}`)
  if (bot.agent === 'opencode-go') {
    bot.permissionMode = choice === 'full-access' || choice === 'workspace' ? choice : 'ask'
    if (choice === 'workspace') bot.goWorkspaceAccess = true
    else delete bot.goWorkspaceAccess
    if (choice === 'full-access') bot.goFullAccess = true
    else delete bot.goFullAccess
  } else bot.permissionMode = isPermissionChoice(choice) ? choice : 'own'
  writeBot(bot)
  return bot
}

/**
 * Set the bot's desktop-notification opt-ins (any subset; the rest
 * keep their stored values). Takes effect on the next news event —
 * the notification service reads the record fresh each time.
 */
export function updateBotNotifications(
  name: string,
  patch: Partial<BotNotifications>
): BotDefinition {
  const bot = readBot(name)
  if (!bot) throw new Error(`Unknown bot: ${name}`)
  bot.notifications = {
    needsPermission:
      patch.needsPermission === undefined
        ? bot.notifications.needsPermission
        : patch.needsPermission === true,
    taskComplete:
      patch.taskComplete === undefined
        ? bot.notifications.taskComplete
        : patch.taskComplete === true,
    couldNotFinish:
      patch.couldNotFinish === undefined
        ? bot.notifications.couldNotFinish
        : patch.couldNotFinish === true
  }
  writeBot(bot)
  return bot
}

/**
 * The bot's memory-upkeep setting with Orca's defaults resolved
 * (absent = on, nightly). Orca stamps a `since` when the setting is
 * turned on and gates its runs on it; Manta's upkeep state file
 * carries the equivalent bookkeeping (memory-upkeep.ts), so the
 * record itself only holds the owner's choice.
 */
export function botMemoryUpkeep(bot: BotDefinition): { on: boolean; every: 'night' | 'week' } {
  return {
    on: bot.memoryUpkeep?.on !== false,
    every: bot.memoryUpkeep?.every === 'week' ? 'week' : 'night'
  }
}

/**
 * Set the bot's memory-upkeep setting (the Settings 記憶の整理 group;
 * any subset, the rest keep their stored values).
 */
export function updateBotMemoryUpkeep(
  name: string,
  patch: { on?: boolean; every?: 'night' | 'week' }
): BotDefinition {
  const bot = readBot(name)
  if (!bot) throw new Error(`Unknown bot: ${name}`)
  const current = botMemoryUpkeep(bot)
  bot.memoryUpkeep = {
    on: patch.on === undefined ? current.on : patch.on === true,
    every: patch.every === 'week' || patch.every === 'night' ? patch.every : current.every
  }
  writeBot(bot)
  return bot
}

/** The bot's look-around setting with Orca's defaults resolved (batch BG). */
export function botLookAround(bot: BotDefinition): BotLookAround {
  return resolveLookAround(bot)
}

/**
 * Set the bot's look-around setting (the Settings 見回り page and the
 * panel row's pause/resume; any subset, the rest keep their stored
 * values). Turning it on stamps `since` so no slot from before the
 * switch is ever caught up (shared/look-around.ts patchLookAround).
 */
export function updateBotLookAround(
  name: string,
  patch: Partial<BotLookAround>
): BotDefinition {
  const bot = readBot(name)
  if (!bot) throw new Error(`Unknown bot: ${name}`)
  const clean: Partial<BotLookAround> = {}
  if (patch.on !== undefined) clean.on = patch.on === true
  if (patch.every !== undefined && LOOK_AROUND_EVERY_CHOICES.includes(patch.every)) {
    clean.every = patch.every
  }
  if (patch.weekdaysOnly !== undefined) clean.weekdaysOnly = patch.weekdaysOnly === true
  if (patch.focus !== undefined) {
    clean.focus =
      typeof patch.focus === 'string'
        ? patch.focus.trim().slice(0, LOOK_AROUND_FOCUS_MAX_LENGTH)
        : ''
  }
  bot.lookAround = patchLookAround(resolveLookAround(bot), clean, Date.now())
  writeBot(bot)
  return bot
}

/**
 * Mute or unmute a bot's desktop notifications. Muting silences
 * delivery regardless of the per-news toggles; the badge/attention
 * state is not touched (notifications.ts).
 */
export function updateBotNotificationsMuted(name: string, muted: boolean): BotDefinition {
  const bot = readBot(name)
  if (!bot) throw new Error(`Unknown bot: ${name}`)
  bot.notificationsMuted = muted === true
  writeBot(bot)
  return bot
}

/**
 * Set the bot's avatar (a mascot, an upload reference, or null for the
 * initial tile). An invalid value throws — the picker only ever sends
 * valid ones, so anything else is a bug worth surfacing. Switching
 * away from an upload leaves avatar.png on disk (Orca keeps it too);
 * only the record changes.
 */
export function updateBotAvatar(name: string, avatar: string | null): BotDefinition {
  const bot = readBot(name)
  if (!bot) throw new Error(`Unknown bot: ${name}`)
  if (!isBotAvatarValue(avatar)) {
    throw new Error(`Invalid bot avatar: ${String(avatar)}`)
  }
  bot.avatar = avatar
  writeBot(bot)
  return bot
}

/**
 * Apply the owner's sidebar order: the named bots take sortOrder =
 * their index in the list; bots not named keep their stored order.
 * Unknown names are ignored. Returns the re-sorted definitions.
 */
export function setBotOrder(orderedNames: string[]): BotDefinition[] {
  orderedNames.forEach((name, index) => {
    const bot = readBot(name)
    if (!bot) return
    if (bot.sortOrder !== index) {
      bot.sortOrder = index
      writeBot(bot)
    }
  })
  return listBots()
}

/** Orca's isBotAvatarImage limits for an uploaded bot avatar. */
const AVATAR_UPLOAD_MAX_BYTES = 2 * 1024 * 1024
const AVATAR_UPLOAD_MIN_PX = 512
const AVATAR_UPLOAD_MAX_PX = 2000

/**
 * Read a PNG's pixel dimensions from its IHDR chunk (the 8-byte
 * signature, then the first chunk's length and 'IHDR' tag, then
 * big-endian width and height). Returns null for anything that is
 * not a PNG with an IHDR up front.
 */
function pngDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 24) return null
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  for (let i = 0; i < signature.length; i++) {
    if (bytes[i] !== signature[i]) return null
  }
  // 'IHDR' at bytes 12–15.
  if (bytes[12] !== 0x49 || bytes[13] !== 0x48 || bytes[14] !== 0x44 || bytes[15] !== 0x52) {
    return null
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  return { width: view.getUint32(16), height: view.getUint32(20) }
}

/**
 * Store an owner-uploaded avatar image for a bot, under Orca's
 * isBotAvatarImage rules: PNG only, square, 512–2000 px, at most
 * 2 MB. The image lands at <botDir>/avatar.png and the record's
 * avatar becomes `upload:<version>`, the version being a short hash
 * of the bytes (so a changed image is a changed reference).
 */
export function saveBotAvatarUpload(name: string, bytes: Uint8Array): BotDefinition {
  const bot = readBot(name)
  if (!bot) throw new Error(`Unknown bot: ${name}`)
  if (bytes.length > AVATAR_UPLOAD_MAX_BYTES) {
    throw new Error('Avatar image is too large (max 2 MB)')
  }
  const dimensions = pngDimensions(bytes)
  if (!dimensions) {
    throw new Error('Avatar image must be a PNG')
  }
  if (dimensions.width !== dimensions.height) {
    throw new Error('Avatar image must be square')
  }
  if (
    dimensions.width < AVATAR_UPLOAD_MIN_PX ||
    dimensions.width > AVATAR_UPLOAD_MAX_PX
  ) {
    throw new Error(
      `Avatar image must be between ${AVATAR_UPLOAD_MIN_PX} and ${AVATAR_UPLOAD_MAX_PX} px`
    )
  }
  const version = createHash('sha256').update(bytes).digest('hex').slice(0, 12)
  writeFileSync(join(botFolderPath(bot.folder), 'avatar.png'), bytes)
  bot.avatar = `upload:${version}`
  writeBot(bot)
  return bot
}

/**
 * The uploaded avatar as a data URL, for the renderer to draw. Only
 * an `upload:*` avatar has one; mascots and the initial tile return
 * null (the renderer draws those itself).
 */
export function readBotAvatarDataUrl(name: string): string | null {
  const bot = readBot(name)
  if (!bot) throw new Error(`Unknown bot: ${name}`)
  if (typeof bot.avatar !== 'string' || !bot.avatar.startsWith('upload:')) return null
  const file = join(botFolderPath(bot.folder), 'avatar.png')
  if (!existsSync(file)) return null
  return `data:image/png;base64,${readFileSync(file).toString('base64')}`
}

/**
 * Delete a bot: its folder is archived under the trash dir (see
 * trashDir) and it stops being listed. The account it referenced is a
 * separate first-class entity and is NOT deleted — other bots may share
 * it. Callers dispose the bot's live session first. Returns the archive
 * path so the UI can tell the owner where the folder went.
 */
export function deleteBot(name: string): string {
  const bot = readBot(name)
  if (!bot) throw new Error(`Unknown bot: ${name}`)
  mkdirSync(trashDir(), { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  let target = join(trashDir(), `${bot.folder}--${stamp}`)
  for (let suffix = 2; existsSync(target); suffix++) {
    target = join(trashDir(), `${bot.folder}--${stamp}-${suffix}`)
  }
  renameSync(botFolderPath(bot.folder), target)
  invalidateBotRegistry()
  return target
}

/**
 * Rename a bot. Following Orca's identity split, the stable UUID and
 * folder stay exactly where they were: only bot.json's name and the
 * generated home files that carry the name are rewritten, in place.
 * Everything else in the home (SOUL.md, MEMORY.md, memory/,
 * conversation.jsonl, session.json, schedules, permissions and
 * dispatches) is addressed through the resolved folder, so it keeps
 * resolving under the new name. Worktrees are outside the folder and
 * keyed by bot UUID (or by absolute dispatch-record paths), so a
 * rename cannot orphan them.
 * Callers dispose the live session first; if pointer regeneration
 * fails, the old name is restored in place.
 */
export function renameBot(oldName: string, newName: string): BotDefinition {
  // The stored name is the trimmed display name (batch V), the same
  // normalization creation applies.
  const name = typeof newName === 'string' ? newName.trim() : ''
  if (!isValidBotName(name)) {
    throw invalidBotNameError(name)
  }
  const bot = readBot(oldName)
  if (!bot) throw new Error(`Unknown bot: ${oldName}`)
  if (name === oldName) return bot
  const existing = getBot(name)
  if (existing && existing.id !== bot.id) {
    throw new Error(`Bot already exists: ${name}`)
  }
  const dir = botFolderPath(bot.folder)
  try {
    bot.name = name
    writeBot(bot)
    // The generated home files embed the name; regenerate them the way
    // creation does (an Antigravity bot's GEMINI.md is generated too —
    // the session rewrites it at spawn, so dropping the stale one is
    // enough).
    writeBotHomePointers(bot)
    if (bot.agent !== 'claude-code') {
      writeFileSync(join(dir, 'AGENTS.md'), botAgentsPointer(bot))
    }
    if (bot.agent === 'antigravity') {
      rmSync(join(dir, 'GEMINI.md'), { force: true })
    }
  } catch (error) {
    try {
      bot.name = oldName
      writeBot(bot)
    } catch {
      // Surface the original failure; bot.json remains the record.
    }
    throw error
  }
  return bot
}

/** Record that the creation kickoff was sent once more; returns the bot. */
export function markKickoffSent(name: string): BotDefinition {
  const bot = readBot(name)
  if (!bot) throw new Error(`Unknown bot: ${name}`)
  bot.kickoffCount += 1
  writeBot(bot)
  return bot
}

/** End the bot's first run (its owner's first message has been handled). */
export function clearFirstRun(name: string): BotDefinition {
  const bot = readBot(name)
  if (!bot) throw new Error(`Unknown bot: ${name}`)
  if (bot.firstRun) {
    bot.firstRun = false
    writeBot(bot)
  }
  return bot
}

// ---------------------------------------------------------------------------
// Batch R per-bot rows (settings parity): idle stop / idle compaction,
// the mascot tile color, the items stale window, and the SOUL.md editor.
// ---------------------------------------------------------------------------

/**
 * The idle-stop limit that applies to one bot, in minutes: the bot's
 * own override when it names one (0 = never), else the host default
 * the caller passes in (settings.ts owns that value; bots.ts stays
 * free of the settings import so the resolution happens at the call
 * site — sessions' idle sweep).
 */
export function botIdleStopMinutes(bot: BotDefinition, hostDefault: number): number {
  if (bot.idleStopMinutes === undefined || bot.idleStopMinutes === null) {
    return hostDefault
  }
  return bot.idleStopMinutes
}

/** Whether idle compaction runs for this bot (absent = on, Orca's default). */
export function botIdleCompaction(bot: BotDefinition): boolean {
  return bot.idleCompaction !== false
}

/**
 * The stale window for this bot's items, in days (absent = 5);
 * null for the 'never' setting (Orca's botItemStaleDays).
 */
export function botItemsStaleDays(bot: BotDefinition): number | null {
  return bot.itemsStaleDays === 'never' ? null : (bot.itemsStaleDays ?? 5)
}

/** Set the bot's idle-stop override (null returns it to the host default). */
export function updateBotIdleStop(name: string, minutes: number | null): BotDefinition {
  const bot = readBot(name)
  if (!bot) throw new Error(`Unknown bot: ${name}`)
  bot.idleStopMinutes =
    minutes === null
      ? null
      : Math.min(1440, Math.max(0, Math.floor(minutes)))
  writeBot(bot)
  return bot
}

/** Set the bot's idle-compaction toggle. */
export function updateBotIdleCompaction(name: string, on: boolean): BotDefinition {
  const bot = readBot(name)
  if (!bot) throw new Error(`Unknown bot: ${name}`)
  bot.idleCompaction = on === true
  writeBot(bot)
  return bot
}

/** Set the bot's mascot tile color (null clears it to the mascot's own palette). */
export function updateBotAvatarColor(name: string, color: string | null): BotDefinition {
  const bot = readBot(name)
  if (!bot) throw new Error(`Unknown bot: ${name}`)
  bot.avatarColor = color && color.trim() ? color.trim() : null
  writeBot(bot)
  return bot
}

/** Set the bot's items stale window, in days (1–90) or 'never'. */
export function updateBotItemsStaleDays(name: string, days: number | 'never'): BotDefinition {
  const bot = readBot(name)
  if (!bot) throw new Error(`Unknown bot: ${name}`)
  bot.itemsStaleDays =
    days === 'never' ? 'never' : Math.min(90, Math.max(1, Math.floor(days)))
  writeBot(bot)
  return bot
}

/** The bot's SOUL.md path (the file on disk is the source of truth). */
export function botSoulPath(name: string): string {
  return join(botDir(name), 'SOUL.md')
}

/** The bot's current SOUL.md text ('' when the file does not exist). */
export function readBotSoul(name: string): string {
  const path = botSoulPath(name)
  if (!existsSync(path)) return ''
  return readFileSync(path, 'utf8')
}

/** One recorded SOUL.md revision: when it was replaced, and what it held before. */
export interface BotSoulRevision {
  at: string
  /** The SOUL.md text this revision replaced (the version to undo to). */
  previous: string
}

const SOUL_HISTORY_LIMIT = 20

function soulHistoryPath(name: string): string {
  return join(botDir(name), 'soul-history.json')
}

/** The recorded SOUL.md revisions, newest first. */
export function readBotSoulHistory(name: string): BotSoulRevision[] {
  const path = soulHistoryPath(name)
  if (!existsSync(path)) return []
  try {
    const parsed = JSON.parse(stripBom(readFileSync(path, 'utf8'))) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (row): row is BotSoulRevision =>
        typeof row === 'object' &&
        row !== null &&
        typeof (row as BotSoulRevision).at === 'string' &&
        typeof (row as BotSoulRevision).previous === 'string'
    )
  } catch {
    return []
  }
}

/**
 * Replace the bot's SOUL.md from the settings editor (batch R, A6):
 * the previous text is recorded as a revision first (bounded to the
 * newest SOUL_HISTORY_LIMIT), then the file is written atomically —
 * the file stays the source of truth, the history is the owner's
 * undo trail. Returns the new text.
 */
export function writeBotSoul(name: string, text: string): string {
  const bot = readBot(name)
  if (!bot) throw new Error(`Unknown bot: ${name}`)
  const previous = readBotSoul(name)
  if (previous !== text) {
    const history = [
      { at: new Date().toISOString(), previous },
      ...readBotSoulHistory(name)
    ].slice(0, SOUL_HISTORY_LIMIT)
    writeJsonFileAtomic(soulHistoryPath(name), history)
    writeFileSync(botSoulPath(name), text)
  }
  return text
}
