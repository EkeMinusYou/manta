/**
 * The bot tool editor's draft model (batch BN-4): a port of Orca's
 * `shared/bots/bot-tool-draft.ts` + the validation grammar of
 * `shared/bot-tools.ts` (botToolInputError, freeBotToolName, the name /
 * header / env patterns), adapted to Manta's McpServerConfig.
 *
 * One deliberate difference from Orca: Orca's host withholds saved
 * secret values from the editor ({key, configured} rows, blank =
 * keep), because its details read crosses a trust boundary. Manta's
 * bot record already carries the tool values to the renderer (the
 * BotSummary IS the BotDefinition), so the draft holds the real
 * values and there is no keep-on-blank semantics — the rows edit what
 * is actually stored (BENCHMARK §73).
 */

export const BOT_TOOL_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/
export const BOT_TOOL_HEADER_NAME_PATTERN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/
export const BOT_TOOL_ENV_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/

/** The structural shape both sides of the IPC agree on (main/mcp.ts). */
export interface McpServerShape {
  name: string
  url?: string
  headers?: Record<string, string>
  command?: string
  args?: string[]
  env?: Record<string, string>
}

export interface ToolSecretRow {
  id: string
  key: string
  value: string
}

export interface ToolArgRow {
  id: string
  value: string
}

export interface BotToolDraft {
  name: string
  mode: 'url' | 'command'
  url: string
  command: string
  args: ToolArgRow[]
  headers: ToolSecretRow[]
  env: ToolSecretRow[]
}

let rowSeq = 0
function rowId(): string {
  rowSeq += 1
  return `row-${rowSeq}-${Math.random().toString(36).slice(2, 8)}`
}

export function emptyBotToolDraft(): BotToolDraft {
  return { name: '', mode: 'url', url: '', command: '', args: [], headers: [], env: [] }
}

function secretRows(record: Record<string, string> | undefined): ToolSecretRow[] {
  return Object.entries(record ?? {}).map(([key, value]) => ({ id: rowId(), key, value }))
}

export function draftFromMcpServer(server: McpServerShape): BotToolDraft {
  const draft: BotToolDraft = { ...emptyBotToolDraft(), name: server.name }
  if (typeof server.url === 'string') {
    return { ...draft, mode: 'url', url: server.url, headers: secretRows(server.headers) }
  }
  return {
    ...draft,
    mode: 'command',
    command: server.command ?? '',
    args: (server.args ?? []).map((value) => ({ id: rowId(), value })),
    env: secretRows(server.env)
  }
}

function rowsToRecord(rows: ToolSecretRow[]): Record<string, string> | undefined {
  const out: Record<string, string> = {}
  for (const row of rows) {
    if (row.key === '' && row.value === '') continue
    out[row.key] = row.value
  }
  return Object.keys(out).length > 0 ? out : undefined
}

/** The server a valid draft saves as (call only once the error is null). */
export function mcpServerFromDraft(draft: BotToolDraft): McpServerShape {
  if (draft.mode === 'url') {
    const headers = rowsToRecord(draft.headers)
    return { name: draft.name, url: draft.url, ...(headers ? { headers } : {}) }
  }
  const env = rowsToRecord(draft.env)
  return {
    name: draft.name,
    command: draft.command,
    args: draft.args.map((arg) => arg.value),
    ...(env ? { env } : {})
  }
}

function secretRowError(rows: ToolSecretRow[], kind: 'header' | 'variable'): boolean {
  const pattern = kind === 'header' ? BOT_TOOL_HEADER_NAME_PATTERN : BOT_TOOL_ENV_NAME_PATTERN
  const seen = new Set<string>()
  for (const row of rows) {
    if (row.key === '' && row.value === '') continue
    if (!pattern.test(row.key)) return true
    if (row.value === '' || row.value.length > 4096 || row.value.includes('\0')) return true
    if (kind === 'header' && /[\r\n]/.test(row.value)) return true
    const folded = kind === 'header' ? row.key.toLowerCase() : row.key
    if (seen.has(folded)) return true
    seen.add(folded)
  }
  return false
}

function duplicateSecretName(rows: ToolSecretRow[], kind: 'header' | 'variable'): boolean {
  const seen = new Set<string>()
  for (const row of rows) {
    if (row.key === '') continue
    const folded = kind === 'header' ? row.key.toLowerCase() : row.key
    if (seen.has(folded)) return true
    seen.add(folded)
  }
  return false
}

/**
 * Why the draft can't be saved, as a catalog key; null when it can.
 * Mirrors Orca's order: the general shape first, then repeated names,
 * then row-level problems.
 */
export function botToolDraftErrorKey(
  draft: BotToolDraft
): 'invalid' | 'namesRepeat' | 'rowInvalid' | null {
  if (!BOT_TOOL_NAME_PATTERN.test(draft.name)) return 'invalid'
  if (draft.mode === 'url') {
    let parsed: URL | null = null
    try {
      parsed = new URL(draft.url)
    } catch {
      parsed = null
    }
    if (
      !parsed ||
      (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
      parsed.username !== '' ||
      parsed.password !== '' ||
      draft.url.length > 2048
    ) {
      return 'invalid'
    }
  } else {
    if (
      !draft.command ||
      draft.command.trim() !== draft.command ||
      /[\r\n\0]/.test(draft.command) ||
      draft.command.length > 1024
    ) {
      return 'invalid'
    }
    if (draft.args.length > 64) return 'invalid'
    for (const arg of draft.args) {
      if (arg.value.length > 4096 || arg.value.includes('\0')) return 'invalid'
    }
  }
  const rows = draft.mode === 'url' ? draft.headers : draft.env
  const kind = draft.mode === 'url' ? 'header' : 'variable'
  if (duplicateSecretName(rows, kind)) return 'namesRepeat'
  if (secretRowError(rows, kind)) return 'rowInvalid'
  return null
}

/** Orca's freeBotToolName: the name, or name-2, name-3, … (64-char cap kept). */
export function freeBotToolName(name: string, taken: ReadonlySet<string>): string {
  if (!taken.has(name)) return name
  for (let n = 2; ; n += 1) {
    const candidate = `${name.slice(0, 64 - `-${n}`.length)}-${n}`
    if (!taken.has(candidate)) return candidate
  }
}

/** The one-line summary a pasted-servers list shows for one server. */
export function pastedServerLine(server: McpServerShape): string {
  return typeof server.url === 'string'
    ? server.url.replace(/^https?:\/\//i, '').replace(/\/$/, '')
    : [server.command ?? '', ...(server.args ?? [])].join(' ')
}
