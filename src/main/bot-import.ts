/**
 * Importing a bot from another app (batch I, D3) — a port of Orca's
 * model (main/bots/bot-import-sources.ts, cli/bots/bot-import.ts,
 * cli/bots/bot-import-read-refusal.ts, shared/bots/bot-import.ts and
 * bot-import-cards.ts; MIT), translated to Manta's file-based homes.
 *
 * The shape, as in Orca:
 *  - DISCOVERY is the host's, and it reads almost nothing: folder
 *    names under the other apps' roots, plus an OpenClaw workspace's
 *    IDENTITY.md name line. Config, keys and databases are never
 *    opened. Nothing found = an honest empty list, never an invented
 *    candidate.
 *  - CREATION is the owner's: picking a candidate in the New bot
 *    dialog creates a normal bot whose record carries where it came
 *    from (BotImportedFrom in bots.ts).
 *  - THE IMPORT ITSELF is the new bot's work, in its first turn: it
 *    reads the old bot's files itself through the guarded read below
 *    (never-read names/folders refused, secret-looking lines left
 *    out), posts a plan (Comes over / Changes / Already here / Stays
 *    behind), waits for the owner's answer in chat, then sets up —
 *    automations arriving paused, through the same automation CLI
 *    every bot has — and posts the done card. The plan and done
 *    records live in the bot's home under import/, and are what the
 *    host's cards and a later Update read back.
 *
 * Manta translations, recorded: discovery and the read guard are
 * synchronous (Manta's main-process stores are); the cards are
 * journaled host lines in the bot's chat (Manta has no card
 * presentation layer — the text is Orca's botImportPlanText /
 * botImportDoneText shape verbatim); the redaction cross-check
 * against Orca's observability redactor (redactString) is not
 * ported — Manta has no log redactor — so the guard is Orca's
 * line/shape/URL/key-block rules exactly (see redactBotText).
 */
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync
} from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { writeJsonFileAtomic } from './accounts'
import { botDir, listBots, type BotDefinition, type BotImportApp } from './bots'
import { stripBom } from '../shared/text-truncate'

// ---------------------------------------------------------------------------
// Discovery (port of Orca's bot-import-sources.ts)
// ---------------------------------------------------------------------------

export interface BotImportCandidate {
  /** The old bot's id in its app (an OpenClaw agent id, a Hermes profile name). */
  agent: string
  name: string
  /** Its folder, with the home folder as `~` (display). */
  path: string
  /** The folder as the host reads it. */
  absolutePath: string
  /** The Manta bot an earlier import made from it, while that bot still exists. */
  importedAs?: { botId: string; name: string }
}

export interface BotImportSource {
  app: BotImportApp
  /** The app's folder, with the home folder as `~` (display). */
  home: string
  bots: BotImportCandidate[]
}

export const BOT_IMPORT_APP_LABELS: Record<BotImportApp, string> = {
  openclaw: 'OpenClaw',
  hermes: 'Hermes',
  openbot: 'OpenBot'
}

const MAX_BOTS_PER_APP = 24

export interface BotImportSourcesEnv {
  home: string
  platform: NodeJS.Platform
  env: Readonly<Record<string, string | undefined>>
}

function defaultSourcesEnv(): BotImportSourcesEnv {
  return { home: homedir(), platform: process.platform, env: process.env }
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

function childFolders(path: string): string[] {
  try {
    return readdirSync(path, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
      .map((entry) => entry.name)
      .sort()
  } catch {
    return []
  }
}

function tilde(path: string, home: string): string {
  return path === home
    ? '~'
    : path.startsWith(`${home}${sep}`)
      ? `~${path.slice(home.length)}`
      : path
}

/** "research-desk" → "Research desk" (Orca's botNameFromId). */
export function botNameFromId(id: string): string {
  const words = id.replace(/[_-]+/g, ' ').trim()
  return words ? (words[0]?.toUpperCase() ?? '') + words.slice(1) : id
}

/** The name OpenClaw's IDENTITY.md gives the agent ("- **Name:** Molty"), if it has one. */
function identityName(workspace: string): string | null {
  let text: string
  try {
    text = readFileSync(join(workspace, 'IDENTITY.md'), 'utf8')
  } catch {
    return null
  }
  const match = text.match(/^[\s*-]*\**name\**\s*:\s*\**\s*(.+?)\s*$/im)
  const name = match?.[1]?.replace(/\*+$/, '').trim()
  return name && name.length <= 120 && !name.startsWith('(') ? name : null
}

function openClawSource(input: BotImportSourcesEnv): BotImportSource | null {
  // Earlier names of the same app; the first that exists is the one in use.
  const roots = [
    input.env['OPENCLAW_STATE_DIR'],
    ...['.openclaw', '.clawdbot', '.moltbot'].map((name) => join(input.home, name))
  ].filter((path): path is string => Boolean(path))
  let root: string | null = null
  for (const candidate of roots) {
    if (isDirectory(candidate)) {
      root = candidate
      break
    }
  }
  if (!root) return null
  const ids = childFolders(join(root, 'agents'))
  const agents = ids.length ? ids : isDirectory(join(root, 'workspace')) ? ['main'] : []
  const bots: BotImportCandidate[] = []
  for (const agent of agents.slice(0, MAX_BOTS_PER_APP)) {
    const places = [
      ...(agent === 'main' ? [join(root, 'workspace')] : []),
      join(root, `workspace-${agent}`),
      join(root, 'workspace', agent)
    ]
    let workspace: string | null = null
    for (const place of places) {
      if (isDirectory(place)) {
        workspace = place
        break
      }
    }
    // An agent without a workspace Manta can see is still listed; its bot finds the folder.
    const folder = workspace ?? join(root, 'agents', agent)
    bots.push({
      agent,
      name: (workspace && identityName(workspace)) ?? botNameFromId(agent),
      path: tilde(folder, input.home),
      absolutePath: folder
    })
  }
  return { app: 'openclaw', home: tilde(root, input.home), bots }
}

function isHermesProfile(folder: string): boolean {
  return existsSync(join(folder, 'SOUL.md')) || existsSync(join(folder, 'config.yaml'))
}

function hermesSource(input: BotImportSourcesEnv): BotImportSource | null {
  // A HERMES_HOME that names a profile points two levels below the Hermes folder.
  const set = input.env['HERMES_HOME']?.replace(/[\\/]profiles[\\/][^\\/]+[\\/]?$/, '')
  const root = set || join(input.home, '.hermes')
  if (!isDirectory(root)) return null
  const bots: BotImportCandidate[] = []
  if (isHermesProfile(root)) {
    bots.push({
      agent: 'default',
      name: 'Hermes',
      path: tilde(root, input.home),
      absolutePath: root
    })
  }
  for (const profile of childFolders(join(root, 'profiles'))) {
    const folder = join(root, 'profiles', profile)
    if (bots.length < MAX_BOTS_PER_APP && isHermesProfile(folder)) {
      bots.push({
        agent: profile,
        name: botNameFromId(profile),
        path: tilde(folder, input.home),
        absolutePath: folder
      })
    }
  }
  return { app: 'hermes', home: tilde(root, input.home), bots }
}

function openBotDataFolder(input: BotImportSourcesEnv): string {
  return input.platform === 'darwin'
    ? join(input.home, 'Library', 'Application Support', 'OpenBot')
    : input.platform === 'win32'
      ? join(input.env['APPDATA'] ?? join(input.home, 'AppData', 'Roaming'), 'OpenBot')
      : join(input.env['XDG_CONFIG_HOME'] ?? join(input.home, '.config'), 'OpenBot')
}

function openBotSource(input: BotImportSourcesEnv): BotImportSource | null {
  const data = openBotDataFolder(input)
  const agentsRoot = join(input.home, 'OpenBot', 'Agents')
  if (!isDirectory(data) && !isDirectory(agentsRoot)) return null
  const bots = childFolders(agentsRoot)
    .slice(0, MAX_BOTS_PER_APP)
    .map((agent) => {
      const id = agent.replace(/^(agent|bot)-/, '')
      // Older agents are named by a random id; their bot reads the real name from OpenBot.
      const named = !/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(id)
      const folder = join(agentsRoot, agent)
      return {
        agent,
        name: named ? botNameFromId(id) : 'OpenBot agent',
        path: tilde(folder, input.home),
        absolutePath: folder
      }
    })
  return { app: 'openbot', home: tilde(data, input.home), bots }
}

/** The apps found on this computer, each with its bots and any earlier import of each. */
export function findBotImportSources(
  input: BotImportSourcesEnv = defaultSourcesEnv()
): BotImportSource[] {
  const bots = listBots()
  const found = [openClawSource(input), hermesSource(input), openBotSource(input)]
  return found
    .filter((source): source is BotImportSource => source !== null)
    .map((source) => ({
      ...source,
      bots: source.bots.map((candidate) => {
        const earlier = bots.find(
          (bot) =>
            bot.importedFrom?.app === source.app &&
            bot.importedFrom.path === candidate.absolutePath
        )
        return earlier
          ? { ...candidate, importedAs: { botId: earlier.id, name: earlier.name } }
          : candidate
      })
    }))
}

// ---------------------------------------------------------------------------
// The guarded read (port of Orca's bot-import-read-refusal.ts and the
// redactBotText half of shared/bots/bot-text-scan.ts)
// ---------------------------------------------------------------------------

/** Files and folders that hold keys, logins or chat history in OpenClaw, Hermes and OpenBot. */
const NEVER_READ_NAME =
  /^(\.env.*|auth\.json|(openclaw|clawdbot|moltbot)\.json|config\.ya?ml|auth-profiles.*|.*\.(pem|key|p12|keychain|keychain-db|sqlite|db|db-wal|db-shm)|.*(secret|token|credential|password).*)$/i
const NEVER_READ_FOLDER =
  /^(credentials|devices|identity|sessions|vault|mcp-tokens|logs|sandboxes|codex-home|\.git|node_modules)$/i

/** Why a path may not be read, or null when it may. */
export function botImportReadRefusal(path: string): string | null {
  const parts = path.split(/[\\/]+/).filter(Boolean)
  const name = parts.at(-1) ?? ''
  if (
    parts.slice(0, -1).some((part) => NEVER_READ_FOLDER.test(part)) ||
    NEVER_READ_FOLDER.test(name)
  ) {
    return 'it is in a folder that holds keys, logins or chat history'
  }
  if (NEVER_READ_NAME.test(name)) {
    return 'it may hold keys or logins; read only the filtered commands for it'
  }
  return null
}

export const BOT_TEXT_LEFT_OUT = '[line left out: it looked like it held a secret]'

// "password: x", "API key is x", "Authorization: Bearer …": a secret word, then a value. Matched against
// the line with camelCase and snake_case split, so accessToken and DATABASE_PASSWORD read as words.
const SECRET_LINE =
  /\b(passwords?|passwd|passcodes?|pins?|api ?keys?|secrets?|tokens?|private ?keys?|cookies?|credentials?|authorization)\b.*?(:|=|\bis\b)\s*\S|\bbearer\s+\S/i
// Shapes keys have even where no word names them.
const SECRET_SHAPE =
  /\b(sk-[\w-]{8,}|sk-ant-[\w-]{8,}|xox[abprse]-[\w-]{8,}|xapp-[\w-]{8,}|gh[opsu]_[\w]{8,}|github_pat_\w{8,}|AKIA[0-9A-Z]{12,}|AIza[\w-]{20,}|tvly-[\w-]{8,}|eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{5,})/
// A URL's query and sign-in part (user:pass@) often carry its key, as MCP addresses do.
const URL_QUERY = /\b([a-z][a-z0-9+.-]*:\/\/)(?:[^\s/@\"'`<>]+@)?([^\s?#\"'`<>]*)\?[^\s#\"'`<>]*/gi
const KEY_BLOCK_START = /-----BEGIN [A-Z0-9 ]+-----/
const KEY_BLOCK_END = /-----END [A-Z0-9 ]+-----/

function wordsOf(line: string): string {
  return line.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]/g, ' ')
}

function looksSecret(line: string): boolean {
  return SECRET_LINE.test(wordsOf(line)) || SECRET_SHAPE.test(line)
}

type SecretRead = {
  line: string
  secret: 'block-start' | 'block' | 'line' | null
}

function keyBlockLines(lines: readonly string[]): ('block-start' | 'block' | null)[] {
  let inKeyBlock = false
  return lines.map((raw) => {
    const blockStarts = !inKeyBlock && KEY_BLOCK_START.test(raw)
    if (!inKeyBlock && !blockStarts) {
      return null
    }
    inKeyBlock = !KEY_BLOCK_END.test(blockStarts ? raw.replace(KEY_BLOCK_START, '') : raw)
    return blockStarts ? 'block-start' : 'block'
  })
}

function readSecrets(lines: readonly string[]): SecretRead[] {
  const blocks = keyBlockLines(lines)
  return lines.map((raw, index) => {
    const block = blocks[index]
    if (block) {
      return { line: raw, secret: block }
    }
    const line = raw.replace(URL_QUERY, '$1$2?…')
    return { line, secret: looksSecret(line) ? ('line' as const) : null }
  })
}

/**
 * The text with each line that looks like it holds a secret replaced,
 * and how many were. URLs lose their query; a key block (BEGIN …
 * END) is left out whole, to the end if it never ends. Ported from
 * Orca's redactBotText; Orca's extra cross-check against its log
 * redactor is not ported (Manta has no redactor — see the header).
 */
export function redactBotText(text: string): { text: string; leftOut: number } {
  let leftOut = 0
  const lines: string[] = []
  for (const { line, secret } of readSecrets(text.split('\n'))) {
    if (secret === 'block') {
      continue
    }
    if (secret) {
      leftOut++
      lines.push(BOT_TEXT_LEFT_OUT)
    } else {
      lines.push(line)
    }
  }
  return { text: lines.join('\n'), leftOut }
}

const READ_MAX_BYTES = 512 * 1024

/** Why a path may not be read, checking where a link leads as well as its own name. */
function readRefusal(path: string): string | null {
  let real = path
  try {
    real = realpathSync(path)
  } catch {
    // A path that does not exist reports itself below.
  }
  return botImportReadRefusal(path) ?? botImportReadRefusal(real)
}

function listFolderForImport(path: string): string {
  const entries = readdirSync(path, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name)
  )
  return entries
    .map((entry) => {
      const shown = entry.isDirectory() ? `${entry.name}/` : entry.name
      const refusal = readRefusal(join(path, entry.name))
      return refusal ? `${shown}  (never read: ${refusal})` : shown
    })
    .join('\n')
}

/**
 * What an importing bot reads of the old app: a folder reads as its
 * listing (names only, each marked when it may not be read), a file
 * reads as its text with secret-looking lines left out. Refused
 * paths, missing paths and oversize files throw with the reason.
 */
export function readForImport(path: string): string {
  const absolute = resolve(path)
  const refusal = readRefusal(absolute)
  if (refusal) throw new Error(`Not read: ${refusal}.`)
  let info
  try {
    info = statSync(absolute)
  } catch {
    throw new Error(`${path} does not exist.`)
  }
  if (info.isDirectory()) {
    return listFolderForImport(absolute)
  }
  if (info.size > READ_MAX_BYTES) {
    throw new Error(`${path} is too large to read.`)
  }
  const text = readFileSync(absolute, 'utf8')
  const { text: safe, leftOut } = redactBotText(text)
  return leftOut
    ? `${safe}\n(${leftOut} line${leftOut === 1 ? '' : 's'} left out; each is marked ${BOT_TEXT_LEFT_OUT})`
    : safe
}

// ---------------------------------------------------------------------------
// Plan / done cards (port of Orca's bot-import-cards.ts shapes)
// ---------------------------------------------------------------------------

export const BOT_IMPORT_PLAN_GROUPS = ['comes', 'changed', 'already', 'stays'] as const
export type BotImportPlanGroup = (typeof BOT_IMPORT_PLAN_GROUPS)[number]
export const BOT_IMPORT_PLAN_MAX_ITEMS = 40

export interface BotImportPlanItem {
  group: BotImportPlanGroup
  /** What it is, in the owner's words: "3 schedules", "Who Molty is". */
  what: string
  /** Where it goes here: "Soul", "paused automations". */
  to?: string
  /** One line on why, or what changes. */
  why: string
}

export interface BotImportPlan {
  /** The old app, as the owner knows it: "OpenClaw". */
  app: string
  /** The old bot's name. */
  name: string
  /** True when this bot was imported from it before, so the plan only brings what's new. */
  again?: boolean
  items: BotImportPlanItem[]
}

export const BOT_IMPORT_DONE_KINDS = [
  'soul',
  'memory',
  'abilities',
  'automations',
  'tools',
  'other'
] as const
export type BotImportDoneKind = (typeof BOT_IMPORT_DONE_KINDS)[number]

export interface BotImportDone {
  app: string
  name: string
  created: { kind: BotImportDoneKind; what: string; detail?: string }[]
  /** What stayed in the old app, each in a few words. */
  stayed: string[]
  /** Schedules that came over paused. */
  paused: number
}

function cardLine(value: unknown, field: string, max: number): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`Import card field "${field}" must be a non-empty string`)
  }
  const trimmed = value.trim()
  if (trimmed.length > max) {
    throw new Error(`Import card field "${field}" is too long (up to ${max} characters)`)
  }
  return trimmed
}

/** Validate a plan the bot wrote; throws naming the field, as Orca's CLI does. */
export function validateBotImportPlan(raw: unknown): BotImportPlan {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error('Import plan must be a JSON object')
  }
  const value = raw as Record<string, unknown>
  const app = cardLine(value['app'], 'app', 60)
  const name = cardLine(value['name'], 'name', 120)
  const rawItems = value['items']
  if (!Array.isArray(rawItems) || rawItems.length < 1 || rawItems.length > BOT_IMPORT_PLAN_MAX_ITEMS) {
    throw new Error(`Import plan "items" must hold 1–${BOT_IMPORT_PLAN_MAX_ITEMS} entries`)
  }
  const items = rawItems.map((rawItem, index) => {
    if (typeof rawItem !== 'object' || rawItem === null || Array.isArray(rawItem)) {
      throw new Error(`Import plan items[${index}] must be an object`)
    }
    const item = rawItem as Record<string, unknown>
    const group = item['group']
    if (!(BOT_IMPORT_PLAN_GROUPS as readonly string[]).includes(group as string)) {
      throw new Error(
        `Import plan items[${index}].group must be one of ${BOT_IMPORT_PLAN_GROUPS.join(', ')}`
      )
    }
    return {
      group: group as BotImportPlanGroup,
      what: cardLine(item['what'], `items[${index}].what`, 120),
      ...(item['to'] !== undefined
        ? { to: cardLine(item['to'], `items[${index}].to`, 80) }
        : {}),
      why: cardLine(item['why'], `items[${index}].why`, 240)
    }
  })
  return {
    app,
    name,
    ...(value['again'] === true ? { again: true } : {}),
    items
  }
}

/** Validate a done card the bot wrote; throws naming the field. */
export function validateBotImportDone(raw: unknown): BotImportDone {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error('Import done card must be a JSON object')
  }
  const value = raw as Record<string, unknown>
  const app = cardLine(value['app'], 'app', 60)
  const name = cardLine(value['name'], 'name', 120)
  const rawCreated = value['created'] ?? []
  if (!Array.isArray(rawCreated) || rawCreated.length > 12) {
    throw new Error('Import done "created" must hold at most 12 entries')
  }
  const created = rawCreated.map((rawEntry, index) => {
    if (typeof rawEntry !== 'object' || rawEntry === null || Array.isArray(rawEntry)) {
      throw new Error(`Import done created[${index}] must be an object`)
    }
    const entry = rawEntry as Record<string, unknown>
    const kind = entry['kind']
    if (!(BOT_IMPORT_DONE_KINDS as readonly string[]).includes(kind as string)) {
      throw new Error(
        `Import done created[${index}].kind must be one of ${BOT_IMPORT_DONE_KINDS.join(', ')}`
      )
    }
    return {
      kind: kind as BotImportDoneKind,
      what: cardLine(entry['what'], `created[${index}].what`, 80),
      ...(entry['detail'] !== undefined
        ? { detail: cardLine(entry['detail'], `created[${index}].detail`, 200) }
        : {})
    }
  })
  const rawStayed = value['stayed'] ?? []
  if (!Array.isArray(rawStayed) || rawStayed.length > 12) {
    throw new Error('Import done "stayed" must hold at most 12 entries')
  }
  const stayed = rawStayed.map((entry, index) => cardLine(entry, `stayed[${index}]`, 80))
  const paused = value['paused']
  if (typeof paused !== 'number' || !Number.isInteger(paused) || paused < 0 || paused > 500) {
    throw new Error('Import done "paused" must be a whole number, 0–500')
  }
  return { app, name, created, stayed, paused }
}

/** The plan as lines (Orca's botImportPlanText, verbatim shape). */
export function botImportPlanText(plan: BotImportPlan): string {
  const items = (group: BotImportPlanGroup) =>
    plan.items
      .filter((item) => item.group === group)
      .map((item) => `- ${item.what}${item.to ? ` → ${item.to}` : ''}: ${item.why}`)
  const section = (title: string, group: BotImportPlanGroup) => {
    const lines = items(group)
    return lines.length ? [title, ...lines] : []
  }
  return [
    `Import plan: ${plan.name} from ${plan.app}`,
    ...section('Comes over:', 'comes'),
    ...section('Comes over with changes:', 'changed'),
    ...section('Already here:', 'already'),
    ...section(`Stays in ${plan.app}:`, 'stays'),
    'Answer in this chat: import, or what to leave out.'
  ].join('\n')
}

/** The done card as lines (Orca's botImportDoneText, verbatim shape). */
export function botImportDoneText(done: BotImportDone): string {
  return [
    `${done.name} came over from ${done.app}.`,
    ...done.created.map((entry) => `- ${entry.what}${entry.detail ? `: ${entry.detail}` : ''}`),
    ...(done.stayed.length ? [`Stayed in ${done.app}: ${done.stayed.join(', ')}.`] : []),
    ...(done.paused
      ? [`Turn the automations on once the old bot is switched off in ${done.app}.`]
      : [])
  ].join('\n')
}

// ---------------------------------------------------------------------------
// The bot's own import record (<bot home>/import/)
// ---------------------------------------------------------------------------

export function botImportDir(botName: string): string {
  return join(botDir(botName), 'import')
}

export interface BotImportState {
  plan: (BotImportPlan & { at: string }) | null
  done: (BotImportDone & { at: string }) | null
}

function readImportJson<T>(botName: string, file: string): T | null {
  const path = join(botImportDir(botName), file)
  if (!existsSync(path)) return null
  try {
    return JSON.parse(stripBom(readFileSync(path, 'utf8'))) as T
  } catch {
    return null
  }
}

/** What this bot has recorded of its import: the latest plan and the done card, if any. */
export function readBotImportState(botName: string): BotImportState {
  return {
    plan: readImportJson(botName, 'plan.json'),
    done: readImportJson(botName, 'done.json')
  }
}

/** Whether this bot's import has completed (a done card is recorded). */
export function botImportIsDone(bot: BotDefinition): boolean {
  if (!bot.importedFrom) return true
  return readBotImportState(bot.name).done !== null
}

export function recordBotImportPlan(botName: string, plan: BotImportPlan): void {
  mkdirSync(botImportDir(botName), { recursive: true })
  writeJsonFileAtomic(join(botImportDir(botName), 'plan.json'), {
    ...plan,
    at: new Date().toISOString()
  })
}

export function recordBotImportDone(botName: string, done: BotImportDone): void {
  mkdirSync(botImportDir(botName), { recursive: true })
  writeJsonFileAtomic(join(botImportDir(botName), 'done.json'), {
    ...done,
    at: new Date().toISOString()
  })
}
