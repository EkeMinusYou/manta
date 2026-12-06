import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmdirSync,
  writeFileSync
} from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  accountDir,
  accountEnv,
  accountExists,
  createAccount,
  isValidAccountName,
  MAX_NAME_LENGTH,
  writeJsonFileAtomic
} from './accounts'
import type { LoginStatus } from './auth'

export type AgentKind = 'claude-code' | 'codex' | 'antigravity'
export type PermissionMode = 'ask' | 'full'

export interface ProjectRef {
  path: string
}

export interface WorkerDefinition {
  name: string
  agent: AgentKind
}

export interface BotDefinition {
  name: string
  agent: AgentKind
  permissionMode: PermissionMode
  /** Name of the account (under this bot's provider) the bot may use. */
  account: string
  projects: ProjectRef[]
  defaultProject: string | null
  workers: WorkerDefinition[]
  createdAt: string
}

export interface CreateBotInput {
  name: string
  agent: AgentKind
  permissionMode: PermissionMode
  /** Existing account name to use, or a new name to create on the spot. */
  account: string
}

/** A bot definition plus its current login state, as shown in the UI. */
export interface BotSummary extends BotDefinition {
  loginStatus: LoginStatus
}

export function mantaHome(): string {
  return process.env['MANTA_HOME'] ?? join(homedir(), '.manta')
}

export function botsDir(): string {
  return join(mantaHome(), 'bots')
}

export function botDir(name: string): string {
  return join(botsDir(), name)
}

/**
 * The pre-accounts layout kept the agent's config home inside the bot
 * folder. Only the legacy migration reads this path now; accounts live
 * under ~/.manta/accounts/ (see accounts.ts).
 */
export function legacyBotAccountDir(name: string): string {
  return join(botDir(name), 'account')
}

/** Where the bot's own agent process runs. Bots never run inside projects. */
export function botWorkspaceDir(name: string): string {
  return join(botDir(name), 'workspace')
}

/** The bot's memory folder: topic files and daily notes live here. */
export function botMemoryDir(name: string): string {
  return join(botDir(name), 'memory')
}

/** Local date as YYYY-MM-DD (the shape memory file names use). */
export function botMemoryDate(date: Date): string {
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** The bot's running notes file for a day: memory/YYYY-MM-DD.md. */
export function dailyMemoryPath(name: string, date: Date = new Date()): string {
  return join(botMemoryDir(name), `${botMemoryDate(date)}.md`)
}

/**
 * Make sure the memory folder and today's daily notes file exist, and
 * return today's daily file path. An existing daily file is never touched:
 * it is the bot's to append to.
 */
export function ensureBotMemoryFiles(bot: BotDefinition, date: Date = new Date()): string {
  mkdirSync(botMemoryDir(bot.name), { recursive: true })
  const daily = dailyMemoryPath(bot.name, date)
  if (!existsSync(daily)) {
    writeFileSync(daily, `# ${botMemoryDate(date)}\n`)
  }
  return daily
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
    "- MEMORY.md is your memory: one line per fact, newest first, each new line dated. Details go in memory/<topic>.md; the day's running notes go in memory/YYYY-MM-DD.md (today's file is named in your session instructions).",
    '- Keep memory current, and never store secrets in it.',
    '- workspace/ is scratch space for work in progress.',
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

const NAME_RE = /^[a-z0-9][a-z0-9-]*$/

export function isValidBotName(name: string): boolean {
  return name.length <= MAX_NAME_LENGTH && NAME_RE.test(name)
}

/** Environment overrides that pin an agent process to the bot's account folder. */
export function agentEnv(bot: BotDefinition): Record<string, string> {
  return accountEnv(bot.agent, bot.account)
}

function writeBot(bot: BotDefinition): void {
  writeJsonFileAtomic(join(botDir(bot.name), 'bot.json'), bot)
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
  const accountName = bot.name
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
  bot.account = accountName
  writeBot(bot)
}

function readBot(name: string): BotDefinition | null {
  const file = join(botDir(name), 'bot.json')
  if (!existsSync(file)) return null
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as BotDefinition
    if (parsed.name !== name) return null
    // A field an older or hand-edited bot.json got wrong reads as its
    // default instead of losing the whole bot (the way Orca's record
    // schema defaults malformed fields). Only the identity fields — the
    // name above and the agent kind here — are non-negotiable.
    if (
      parsed.agent !== 'claude-code' &&
      parsed.agent !== 'codex' &&
      parsed.agent !== 'antigravity'
    ) {
      return null
    }
    if (parsed.permissionMode !== 'ask' && parsed.permissionMode !== 'full') {
      parsed.permissionMode = 'ask'
    }
    if (!Array.isArray(parsed.projects)) parsed.projects = []
    if (!Array.isArray(parsed.workers)) parsed.workers = []
    if (typeof parsed.defaultProject !== 'string') parsed.defaultProject = null
    if (typeof parsed.createdAt !== 'string') parsed.createdAt = ''
    if (typeof parsed.account !== 'string' || parsed.account === '') {
      migrateLegacyAccount(parsed)
    }
    return parsed
  } catch {
    return null
  }
}

export function listBots(): BotDefinition[] {
  const dir = botsDir()
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => readBot(entry.name))
    .filter((bot): bot is BotDefinition => bot !== null)
    .sort((a, b) => a.name.localeCompare(b.name))
}

export function createBot(input: CreateBotInput): BotDefinition {
  if (!isValidBotName(input.name)) {
    throw new Error(
      `Invalid bot name: ${input.name} (use lowercase letters, digits, hyphens; up to ${MAX_NAME_LENGTH} characters)`
    )
  }
  // The account is always an explicit choice: an existing account of this
  // bot's provider, or a new name the owner typed. A bot is never created
  // with a silently invented account.
  if (!input.account || !isValidAccountName(input.account)) {
    throw new Error(
      'Choose an account for this bot: an existing account name, or a new name to create one'
    )
  }
  const dir = botDir(input.name)
  if (existsSync(dir)) {
    throw new Error(`Bot already exists: ${input.name}`)
  }
  if (!accountExists(input.agent, input.account)) {
    createAccount({ provider: input.agent, name: input.account })
  }

  const bot: BotDefinition = {
    name: input.name,
    agent: input.agent,
    permissionMode: input.permissionMode,
    account: input.account,
    projects: [],
    defaultProject: null,
    workers: [],
    createdAt: new Date().toISOString()
  }

  mkdirSync(join(dir, 'memory'), { recursive: true })
  mkdirSync(botWorkspaceDir(input.name), { recursive: true })
  writeBot(bot)
  // Seed wording follows Orca's bot home seeds: the soul seed tells the
  // owner what to write, the memory seed states the one-fact-per-line
  // format the loader expects.
  writeFileSync(
    join(dir, 'SOUL.md'),
    `# ${input.name}\n\nDescribe ${input.name} here: what it is for, how it talks, and what it must never do.\n`
  )
  writeFileSync(
    join(dir, 'MEMORY.md'),
    `# Memory\n\nOne line per fact, newest first. Longer notes go in memory/<topic>.md.\n`
  )
  // The home is complete from the start: today's daily notes file exists,
  // and the generated pointer files are in place (for a Codex bot the
  // session later replaces AGENTS.md with its full instructions; an
  // Antigravity bot's session writes its GEMINI.md the same way).
  ensureBotMemoryFiles(bot)
  writeBotHomePointers(bot)
  if (bot.agent === 'codex' || bot.agent === 'antigravity') {
    writeFileSync(join(dir, 'AGENTS.md'), botAgentsPointer(bot))
  }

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
  if (!accountExists(bot.agent, accountName)) {
    throw new Error(`Unknown account: ${bot.agent}/${accountName}`)
  }
  bot.account = accountName
  writeBot(bot)
  return bot
}
