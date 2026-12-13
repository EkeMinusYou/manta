// A pre-existing full-access string was ignored by Go. Only the combination
// written by the explicit Go controls can grant access after an upgrade.
export function goFullAccess(mode: unknown, explicit: unknown): boolean {
  return mode === 'full-access' && explicit === true
}

export type GoPermissionMode = 'ask' | 'workspace' | 'full-access'

/**
 * The one record-to-mode rule for OpenCode Go (issue #96): every
 * surface that reads a stored bot or worker definition — creation,
 * settings, session launch and resume, worker dispatch — resolves
 * the mode through here, so a mode string on its own never grants
 * anything. Workspace requires the explicit goWorkspaceAccess flag
 * (and no goFullAccess), Full requires the explicit goFullAccess
 * flag (and no goWorkspaceAccess); every other combination — legacy
 * strings, conflicting or malformed flags, 'own', accept-edits/auto
 * — reads as 'ask'. The explicit choice a user makes in the home
 * composer's picker is not a stored record and does not pass
 * through this rule; scoped conversations never reach it either
 * (they are forced to 'ask' at the session layer).
 */
export function goRecordMode(record: {
  permissionMode?: unknown
  goFullAccess?: unknown
  goWorkspaceAccess?: unknown
}): GoPermissionMode {
  if (
    record.permissionMode === 'workspace' &&
    record.goWorkspaceAccess === true &&
    record.goFullAccess === undefined
  ) {
    return 'workspace'
  }
  if (
    goFullAccess(record.permissionMode, record.goFullAccess) &&
    record.goWorkspaceAccess === undefined
  ) {
    return 'full-access'
  }
  return 'ask'
}

/**
 * The dedicated workspace MCP tools, in the order
 * opencode-workspace.ts grants them in the CLI's settings
 * (`workspace_<name>` allow rules). This list is the single source
 * for both the settings grant and the host-side permission answer
 * below: a tool name is a dedicated workspace tool only on an
 * exact match against `workspace_<name>` for one of these names.
 */
export const GO_WORKSPACE_TOOLS = [
  'read',
  'list',
  'grep',
  'glob',
  'write',
  'edit',
  'shell',
  'diff',
  'headless_check',
  'headless_usage_check',
  // #105: forwarding this tool to the host endpoint needs no second
  // prompt of its own — the host applies the explicit-request rule
  // (owner's brief) or parks the normal approval card inside the
  // endpoint handler, after the local host commit and before
  // anything is pushed, then re-verifies sha/branch/repo.
  'pull_request_create',
  'headless_run'
] as const

const GO_WORKSPACE_TOOL_NAMES: ReadonlySet<string> = new Set(
  GO_WORKSPACE_TOOLS.map((name) => 'workspace_' + name)
)

// Like Orca's acp-structured-permission-handler, answer only the active
// prompt's ordinary permission request, and never create a standing grant.
// Form elicitation and Manta host operations have separate handlers.
export function goToolOnce(
  sessionId: string | null,
  request: Record<string, unknown>,
  tool: Record<string, unknown>,
  options: readonly { kind: string; optionId: string }[]
): string | undefined {
  if (!sessionId || request.sessionId !== sessionId ||
      typeof tool.toolCallId !== 'string' || !tool.toolCallId.trim() ||
      tool.toolCallId.startsWith('interaction_') ||
      typeof tool.name !== 'string' || !tool.name.trim() ||
      tool.name === 'question' || tool.kind === 'question') return
  const once = options.filter(option => option.kind === 'allow_once')
  if (once.length === 1 && options.filter(o => o.optionId === once[0].optionId).length === 1) {
    return once[0].optionId
  }
}

/**
 * The Workspace-access answer for a permission request that
 * reaches the host (issue #96 review): allow-once only when the
 * tool name exactly matches a registered dedicated workspace tool
 * (`workspace_read`, `workspace_shell`, …) — never a prefix or
 * similar name — and only through goToolOnce's own guards (active
 * session, ordinary tool, one unambiguous allow_once option).
 * Everything else returns undefined and the caller cancels the
 * request: unregistered tools stay unapproved, questions are
 * never auto-answered here, and builtin tools keep their deny.
 */
export function goWorkspaceToolOnce(
  sessionId: string | null,
  request: Record<string, unknown>,
  tool: Record<string, unknown>,
  options: readonly { kind: string; optionId: string }[]
): string | undefined {
  if (typeof tool.name !== 'string' || !GO_WORKSPACE_TOOL_NAMES.has(tool.name)) return
  return goToolOnce(sessionId, request, tool, options)
}
