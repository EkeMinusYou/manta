import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeJsonFileAtomic } from './accounts'
import { mantaHome, type BotDefinition } from './bots'
import type { ClaudeSdkMcpServerConfig } from './claude-sdk'

/**
 * MCP servers: the host registry and the per-bot tool set (batch K,
 * G11 widened — Orca's MCP subsystem, `docs/agents/mcp-servers` and
 * `src/shared/bot-tools.ts`).
 *
 * Orca's model: one list per host in Settings → MCP servers; a bot
 * reaches that list only through the "Your MCP servers" toggle in its
 * Tools (off by default, turning it off revokes access immediately),
 * beside the tools the bot itself owns. A chat picks changes up on its
 * next turn.
 *
 * Manta's translation keeps the model and changes the storage: Orca
 * keeps a bot's own servers in the bot's home through the agent's own
 * per-folder config mechanism and mirrors host servers into agent
 * config files; Manta keeps both lists as data (the registry in
 * <MANTA_HOME>/mcp-servers.json, a bot's own in its bot.json) and
 * injects the effective set at session launch — Claude through the
 * Agent SDK's `mcpServers` option, Codex through the app-server
 * thread config's flat `mcp_servers.<name>.*` keys (the shape Orca's
 * own Codex launch reads back), Antigravity through the ACP
 * session/new|load `mcpServers` parameter. One normalization point,
 * no edits to files the agent also writes, and nothing leaks between
 * bots that share an account (an account-config mirror would).
 * Revocation: a change to a bot's effective set drops its live
 * sessions (sessions.ts refreshSessions), so the revoked server is
 * gone from the next turn and the process that held it is dead —
 * the immediate half of Orca's contract.
 */

/** Orca's bot-tool name rule (BOT_TOOL_NAME_PATTERN). */
export const MCP_SERVER_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/

/**
 * One MCP server, Orca's BotToolServer shape: a remote (http) server
 * by URL with optional headers, or a stdio server by command with
 * args and env. Values are bounded the way Orca bounds them.
 */
export type McpServerConfig =
  | {
      name: string
      url: string
      headers?: Record<string, string>
    }
  | {
      name: string
      command: string
      args: string[]
      env?: Record<string, string>
    }

/** A registry row: a server plus its host-list identity and switch. */
export type HostMcpServer = McpServerConfig & {
  id: string
  enabled: boolean
}

export function isHttpServer(server: McpServerConfig): server is Extract<McpServerConfig, { url: string }> {
  return 'url' in server
}

const TEXT_MAX = 4096

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function cleanText(value: unknown, max = TEXT_MAX): string | null {
  if (typeof value !== 'string' || !value || value.length > max || value.includes('\0')) {
    return null
  }
  return value
}

function cleanStringRecord(value: unknown): Record<string, string> | undefined {
  if (!isRecord(value)) return undefined
  const out: Record<string, string> = {}
  for (const [key, entry] of Object.entries(value)) {
    const text = cleanText(entry)
    if (text === null || !key || key.length > 256) return undefined
    out[key] = text
  }
  return Object.keys(out).length > 0 ? out : undefined
}

/**
 * Validate and normalize one server entry (a registry write, a bot
 * tool write, a paste result). Returns null when the entry is not a
 * server Manta can honestly launch.
 */
export function normalizeMcpServer(raw: unknown): McpServerConfig | null {
  if (!isRecord(raw)) return null
  const name = raw['name']
  if (typeof name !== 'string' || !MCP_SERVER_NAME_PATTERN.test(name)) return null
  const url = raw['url']
  if (typeof url === 'string' && url) {
    let parsed: URL
    try {
      parsed = new URL(url)
    } catch {
      return null
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    if (parsed.username || parsed.password) return null
    if (url.length > 2048) return null
    const headers = cleanStringRecord(raw['headers'])
    return { name, url, ...(headers ? { headers } : {}) }
  }
  const command = cleanText(raw['command'], 1024)
  if (command === null || command.trim() !== command || /[\r\n]/.test(command)) return null
  const rawArgs = Array.isArray(raw['args']) ? raw['args'] : []
  if (rawArgs.length > 64) return null
  const args: string[] = []
  for (const entry of rawArgs) {
    // One exact argument per row (Orca's grammar, batch BN-4): spaces
    // and EMPTY arguments are preserved, so an arg is any NUL-free
    // string within the text bound — cleanText's non-empty rule does
    // not apply here.
    if (typeof entry !== 'string' || entry.length > TEXT_MAX || entry.includes('\0')) {
      return null
    }
    args.push(entry)
  }
  const env = cleanStringRecord(raw['env'])
  return { name, command, args, ...(env ? { env } : {}) }
}

// ---------------------------------------------------------------------------
// The host registry (<MANTA_HOME>/mcp-servers.json)
// ---------------------------------------------------------------------------

interface HostMcpFile {
  servers: HostMcpServer[]
}

function registryPath(): string {
  return join(mantaHome(), 'mcp-servers.json')
}

/** The host's MCP server list (Settings → MCP servers). */
export function listHostMcpServers(): HostMcpServer[] {
  const file = registryPath()
  if (!existsSync(file)) return []
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<HostMcpFile>
    if (!Array.isArray(parsed.servers)) return []
    const out: HostMcpServer[] = []
    const seen = new Set<string>()
    for (const raw of parsed.servers) {
      if (!isRecord(raw)) continue
      const server = normalizeMcpServer(raw)
      const id = raw['id']
      if (!server || typeof id !== 'string' || !id || seen.has(server.name)) continue
      seen.add(server.name)
      out.push({ ...server, id, enabled: raw['enabled'] !== false })
    }
    return out
  } catch {
    return []
  }
}

function writeRegistry(servers: HostMcpServer[]): HostMcpServer[] {
  writeJsonFileAtomic(registryPath(), { servers } satisfies HostMcpFile)
  return servers
}

/** Add a server to the host list; names are unique per list. */
export function addHostMcpServer(input: McpServerConfig): HostMcpServer[] {
  const servers = listHostMcpServers()
  if (servers.some((server) => server.name === input.name)) {
    throw new Error(`An MCP server named "${input.name}" is already in the host list.`)
  }
  const row: HostMcpServer = {
    ...input,
    id: `mcp-${Math.random().toString(36).slice(2, 10)}`,
    enabled: true
  }
  return writeRegistry([...servers, row])
}

/** Replace one registry row's server definition (its id and switch stay). */
export function updateHostMcpServer(id: string, input: McpServerConfig): HostMcpServer[] {
  const servers = listHostMcpServers()
  const index = servers.findIndex((server) => server.id === id)
  if (index < 0) throw new Error(`Unknown MCP server: ${id}`)
  if (servers.some((server) => server.id !== id && server.name === input.name)) {
    throw new Error(`An MCP server named "${input.name}" is already in the host list.`)
  }
  const next = [...servers]
  next[index] = { ...input, id, enabled: servers[index]!.enabled }
  return writeRegistry(next)
}

/** Flip one registry row's switch. */
export function setHostMcpServerEnabled(id: string, enabled: boolean): HostMcpServer[] {
  const servers = listHostMcpServers()
  const index = servers.findIndex((server) => server.id === id)
  if (index < 0) throw new Error(`Unknown MCP server: ${id}`)
  const next = [...servers]
  next[index] = { ...servers[index]!, enabled }
  return writeRegistry(next)
}

/** Remove one server from the host list. */
export function removeHostMcpServer(id: string): HostMcpServer[] {
  const servers = listHostMcpServers()
  if (!servers.some((server) => server.id === id)) {
    throw new Error(`Unknown MCP server: ${id}`)
  }
  return writeRegistry(servers.filter((server) => server.id !== id))
}

// ---------------------------------------------------------------------------
// The effective set and the provider shapes
// ---------------------------------------------------------------------------

/**
 * The servers one bot's sessions launch with: its own tools first,
 * then — only when the bot's "Your MCP servers" toggle is on — the
 * host list's enabled servers. A name the bot owns shadows the host
 * list's same-named server (Orca's rule: the agent's own runs instead).
 */
export function effectiveMcpServers(bot: BotDefinition): McpServerConfig[] {
  const out: McpServerConfig[] = [...(bot.tools ?? [])]
  if (bot.hostMcpServers) {
    const own = new Set(out.map((server) => server.name))
    for (const server of listHostMcpServers()) {
      if (!server.enabled || own.has(server.name)) continue
      const { id: _id, enabled: _enabled, ...config } = server
      out.push(config)
    }
  }
  return out
}

/** A stable fingerprint of a bot's effective set (change detection). */
export function mcpSetFingerprint(bot: BotDefinition): string {
  return JSON.stringify(effectiveMcpServers(bot))
}

/** Claude Agent SDK `mcpServers` option value. */
export function toClaudeSdkMcpServers(
  servers: McpServerConfig[]
): Record<string, ClaudeSdkMcpServerConfig> {
  const out: Record<string, ClaudeSdkMcpServerConfig> = {}
  for (const server of servers) {
    out[server.name] = isHttpServer(server)
      ? {
          type: 'http',
          url: server.url,
          ...(server.headers ? { headers: server.headers } : {})
        }
      : {
          type: 'stdio',
          command: server.command,
          args: server.args,
          ...(server.env ? { env: server.env } : {})
        }
  }
  return out
}

/**
 * Codex app-server thread config: Orca's Codex launch passes MCP
 * servers as flat dotted keys (`mcp_servers.<name>.command`, `.args`,
 * `.env`, `.url`, `.http_headers`) in the thread config — the shape
 * its relay reads back (codexLaunchToolsKey).
 */
export function toCodexThreadConfig(servers: McpServerConfig[]): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const server of servers) {
    const base = `mcp_servers.${server.name}`
    if (isHttpServer(server)) {
      out[`${base}.url`] = server.url
      if (server.headers) out[`${base}.http_headers`] = server.headers
    } else {
      out[`${base}.command`] = server.command
      out[`${base}.args`] = server.args
      if (server.env) out[`${base}.env`] = server.env
    }
  }
  return out
}

/** ACP `mcpServers` parameter entries (session/new, session/load). */
export function toAcpMcpServers(servers: McpServerConfig[]): Record<string, unknown>[] {
  return servers.map((server) =>
    isHttpServer(server)
      ? {
          type: 'http',
          name: server.name,
          url: server.url,
          headers: Object.entries(server.headers ?? {}).map(([name, value]) => ({
            name,
            value
          }))
        }
      : {
          name: server.name,
          command: server.command,
          args: server.args,
          env: Object.entries(server.env ?? {}).map(([name, value]) => ({ name, value }))
        }
  )
}

// ---------------------------------------------------------------------------
// Paste-any-format add (Orca's custom-server paste)
// ---------------------------------------------------------------------------

/**
 * Split a command line the way a shell would for the simple shapes a
 * paste carries (single/double quotes, no expansions): enough for
 * `npx -y @scope/server --flag "a b"` pastes.
 */
export function splitCommandLine(line: string): string[] {
  const out: string[] = []
  let current = ''
  let quote: string | null = null
  let started = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!
    if (quote) {
      if (ch === quote) quote = null
      else current += ch
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      started = true
      continue
    }
    if (/\s/.test(ch)) {
      if (started || current) {
        out.push(current)
        current = ''
        started = false
      }
      continue
    }
    current += ch
  }
  if (started || current) out.push(current)
  return out
}

/** A server name derived from a command or URL (the paste's default). */
function deriveName(server: McpServerConfig): string {
  const raw = isHttpServer(server)
    ? (new URL(server.url).hostname.split('.')[0] ?? 'server')
    : (server.args.find((arg) => arg.startsWith('@')) ??
      server.args[server.args.length - 1] ??
      server.command)
  const cleaned = raw
    .replace(/^@/, '')
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
  return MCP_SERVER_NAME_PATTERN.test(cleaned) ? cleaned : 'server'
}

/**
 * Parse a pasted MCP server definition in any of the shapes Orca's
 * custom-server paste accepts: a bare URL, a bare command line, an
 * `mcpServers` JSON block (one or several servers), a whole config
 * file's JSON, or `claude mcp add …` / `codex mcp add …` lines.
 * Returns every server found (the caller lists them for the owner to
 * confirm); an empty array when the paste names nothing launchable.
 */
export function parseMcpPaste(text: string): McpServerConfig[] {
  const trimmed = text.trim()
  if (!trimmed) return []

  // JSON shapes: an mcpServers block, or a single server object.
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown
      if (isRecord(parsed)) {
        const block = isRecord(parsed['mcpServers']) ? parsed['mcpServers'] : null
        if (block) {
          const out: McpServerConfig[] = []
          for (const [name, raw] of Object.entries(block)) {
            const server = normalizeMcpServer({ ...(isRecord(raw) ? raw : {}), name })
            if (server) out.push(server)
          }
          return out
        }
        const single = normalizeMcpServer(parsed)
        return single ? [single] : []
      }
    } catch {
      // Not JSON after all — fall through to the line shapes.
    }
  }

  // `claude mcp add <name> <url>` / `claude mcp add <name> -- <cmd> …`
  // and the codex spelling of the same.
  const addMatch = /^(?:claude|codex)\s+mcp\s+add\s+(\S+)\s+([\s\S]+)$/.exec(trimmed)
  if (addMatch) {
    const name = addMatch[1]!
    const rest = addMatch[2]!.trim().replace(/^--\s+/, '')
    if (/^https?:\/\//.test(rest)) {
      const server = normalizeMcpServer({ name, url: rest.split(/\s+/)[0] })
      return server ? [server] : []
    }
    const parts = splitCommandLine(rest)
    if (parts.length > 0) {
      const server = normalizeMcpServer({ name, command: parts[0], args: parts.slice(1) })
      return server ? [server] : []
    }
    return []
  }

  // A bare URL.
  if (/^https?:\/\/\S+$/.test(trimmed)) {
    const server = normalizeMcpServer({ name: 'server', url: trimmed })
    return server ? [{ ...server, name: deriveName(server) }] : []
  }

  // A bare command line.
  const parts = splitCommandLine(trimmed)
  if (parts.length > 0 && !trimmed.includes('\n')) {
    const server = normalizeMcpServer({
      name: 'server',
      command: parts[0],
      args: parts.slice(1)
    })
    return server ? [{ ...server, name: deriveName(server) }] : []
  }
  return []
}
