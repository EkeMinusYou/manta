/**
 * A bot's resolved default permission (batch BD; Orca's
 * shared/agent-launch/permissions/agent-chat-permission-mode.ts
 * `resolveNewChatPermissionForSettings` + agent-chat-permission-support.ts
 * `savedChatPermissionMode`, MIT): what a bot's new sessions actually
 * start in when the bot itself pins nothing.
 *
 * The chain is the one the main process already applies at launch
 * (main/permission-modes.ts `resolvePermissionChoice` +
 * `effectivePermissionMode`): a bot 'own' inherits the host chat
 * default, which may itself be 'own' (the agent's own settings decide
 * at launch, so the choice stays 'own'); a concrete mode the agent
 * does not offer falls back to 'ask' — anything else asks, never
 * grants more access than the agent can express. The fallback source
 * is kept, so settings can say why the bot starts in 'ask' instead
 * of the configured mode.
 *
 * This module is the renderer's copy of that rule, kept beside the
 * launch rule on purpose: the renderer cannot import main, and the
 * two must agree — the driver pins the shared cases for both.
 */
export type BotPermissionMode = 'ask' | 'accept-edits' | 'auto' | 'workspace' | 'full-access'

/** A permission choice: one of the four modes, or 'own' (inherit / the agent's own). */
export type BotPermissionChoice = BotPermissionMode | 'own'

export type ResolvedBotDefaultPermission = {
  /** The mode new sessions start in; 'own' means the agent's own settings decide at launch. */
  choice: BotPermissionChoice
  /** The configured mode when this agent doesn't offer it and falls back to `ask`. */
  fellBackFrom: BotPermissionMode | null
}

/**
 * Resolves the agent's starting permission for a bot: a pinned mode
 * applies as-is when the agent offers it, else falls back to 'ask';
 * 'own' inherits the host chat default (which may itself be 'own').
 */
export function resolveBotDefaultPermission(
  supportedModes: readonly BotPermissionMode[],
  botChoice: BotPermissionChoice,
  chatDefault: BotPermissionChoice
): ResolvedBotDefaultPermission {
  const configured = botChoice === 'own' ? chatDefault : botChoice
  if (configured === 'own') return { choice: 'own', fellBackFrom: null }
  if (supportedModes.includes(configured)) {
    return { choice: configured, fellBackFrom: null }
  }
  return { choice: 'ask', fellBackFrom: configured }
}
