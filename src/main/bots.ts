import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { LoginStatus } from './auth'

export type AgentKind = 'claude-code' | 'codex'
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
  projects: ProjectRef[]
  defaultProject: string | null
  workers: WorkerDefinition[]
  createdAt: string
}

export interface CreateBotInput {
  name: string
  agent: AgentKind
  permissionMode: PermissionMode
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

/** The agent's config home for this bot (CLAUDE_CONFIG_DIR / CODEX_HOME target). */
export function botAccountDir(name: string): string {
  return join(botDir(name), 'account')
}

/** Where the bot's own agent process runs. Bots never run inside projects. */
export function botWorkspaceDir(name: string): string {
  return join(botDir(name), 'workspace')
}

const NAME_RE = /^[a-z0-9][a-z0-9-]*$/

export function isValidBotName(name: string): boolean {
  return NAME_RE.test(name)
}

/** Environment overrides that pin an agent process to this bot's account folder. */
export function agentEnv(bot: BotDefinition): Record<string, string> {
  const account = botAccountDir(bot.name)
  switch (bot.agent) {
    case 'claude-code':
      return { CLAUDE_CONFIG_DIR: account }
    case 'codex':
      return { CODEX_HOME: account }
  }
}

function readBot(name: string): BotDefinition | null {
  const file = join(botDir(name), 'bot.json')
  if (!existsSync(file)) return null
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as BotDefinition
    if (parsed.name !== name) return null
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
    throw new Error(`Invalid bot name: ${input.name} (use lowercase letters, digits, hyphens)`)
  }
  const dir = botDir(input.name)
  if (existsSync(dir)) {
    throw new Error(`Bot already exists: ${input.name}`)
  }

  const bot: BotDefinition = {
    name: input.name,
    agent: input.agent,
    permissionMode: input.permissionMode,
    projects: [],
    defaultProject: null,
    workers: [],
    createdAt: new Date().toISOString()
  }

  mkdirSync(join(dir, 'memory'), { recursive: true })
  mkdirSync(botAccountDir(input.name), { recursive: true })
  mkdirSync(botWorkspaceDir(input.name), { recursive: true })
  writeFileSync(join(dir, 'bot.json'), JSON.stringify(bot, null, 2) + '\n')
  writeFileSync(join(dir, 'SOUL.md'), `# ${input.name}\n\nPersona and tone for this bot.\n`)
  writeFileSync(join(dir, 'MEMORY.md'), `# Memory\n\nDurable facts this bot should remember.\n`)

  return bot
}
