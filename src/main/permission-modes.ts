import type { AgentKind } from './bots'

/**
 * The permission model, ported from Orca's agent-launch permissions
 * (shared/agent-launch/permissions/agent-chat-permission-mode.ts and
 * agent-chat-permission-support.ts, MIT): four modes, ordered least to
 * most access, plus the bot-level choice 'own'.
 *
 * A bot's stored choice is the STARTING permission for its new
 * conversations (Orca's BotPermissionSettings: "The starting
 * permission for new sessions. Anything beyond it asks in the
 * session."). 'own' on a bot means "same as chats": the conversation
 * inherits the host's chat permission setting (settings.ts). A chat
 * permission setting of 'own' means the agent's own settings decide —
 * each provider launch then defers to the CLI's own default, the way
 * Orca's per-provider launch functions map the choice.
 */
export type PermissionMode = 'ask' | 'accept-edits' | 'auto' | 'workspace' | 'full-access'

/** Workspace is provider-specific and requires an explicit Go grant. */
export type PermissionChoice = PermissionMode | 'own'

/** The four modes in picker order, least to most access (Orca's order). */
export const PERMISSION_MODES: readonly PermissionMode[] = [
  'ask',
  'accept-edits',
  'auto',
  'full-access'
]

// Generic defaults and migrations deliberately exclude Go-only Workspace.
export function isPermissionMode(value: unknown): value is PermissionMode {
  return (
    value === 'ask' ||
    value === 'accept-edits' ||
    value === 'auto' ||
    value === 'full-access'
  )
}

export function isPermissionChoice(value: unknown): value is PermissionChoice {
  return value === 'own' || isPermissionMode(value)
}

/**
 * The modes one agent's chats offer (Orca's support table): Claude
 * Code offers all four; Codex has no edits-only mode; Antigravity
 * offers all four through its ACP permission config (its launch spec
 * carries values for every mode).
 */
export function supportedPermissionModes(agent: AgentKind): readonly PermissionMode[] {
  switch (agent) {
    case 'claude-code':
      return PERMISSION_MODES
    case 'codex':
      return ['ask', 'auto', 'full-access']
    case 'opencode-go':
      return ['ask', 'workspace', 'full-access']
    case 'antigravity':
      return PERMISSION_MODES
  }
}

/**
 * Migrate a stored mode value from before the four-mode model: the
 * two-mode era wrote 'ask' | 'full'; 'full' is today's 'full-access'.
 * Anything unrecognized reads as null (the caller picks the default).
 */
export function migrateLegacyPermissionMode(value: unknown): PermissionMode | null {
  if (value === 'full') return 'full-access'
  return isPermissionMode(value) ? value : null
}

/**
 * Resolve a bot's stored choice through the host chat default: a bot
 * 'own' inherits the chat permission choice, which may itself be
 * 'own' (the agent's own settings decide at launch).
 */
export function resolvePermissionChoice(
  choice: PermissionChoice,
  chatDefault: PermissionChoice
): PermissionChoice {
  return choice === 'own' ? chatDefault : choice
}

/**
 * The mode a provider launch actually applies for a resolved choice:
 * 'own' stays 'own' (the provider defers to the agent's own settings);
 * a concrete mode the agent does not offer falls back to 'ask' —
 * Orca's savedChatPermissionMode rule: anything else asks, never
 * grants more access than the agent can express.
 */
export function effectivePermissionMode(
  agent: AgentKind,
  resolved: PermissionChoice
): PermissionMode | 'own' {
  if (resolved === 'own') return 'own'
  return supportedPermissionModes(agent).includes(resolved) ? resolved : 'ask'
}
