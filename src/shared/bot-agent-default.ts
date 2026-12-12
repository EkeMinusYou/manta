/**
 * A new bot's agent (batch BD; Orca's shared/bots/bot-agent-choices.ts,
 * MIT): which agent a fresh bot starts on.
 *
 * Orca's rule (fix dc751cf7d, #61018): with the host's default agent
 * unset or not ready, New bot picked by priority across every choice,
 * install-first offers included, so a host with only Antigravity
 * installed got a new bot on uninstalled Claude. `readyBotDefaultAgent`
 * now picks by priority among ready agents too, and `newBotAgent`
 * falls back to install-first offers only when nothing is installed.
 *
 * Manta's port keeps that shape and adds one input Orca does not
 * have: the agent of the last bot the owner created (docs-full G5 —
 * Manta has no host-default setting of its own, so the last choice is
 * the default). The order among ready agents is host default, then
 * last choice, then catalog priority. The fallback when nothing is
 * installed keeps Manta's current order (host default, last choice,
 * claude-code) so the install-first offer stays.
 *
 * `BotAgentKind` mirrors main/bots.ts `AgentKind`; keep the two in
 * sync when a kind is added or removed.
 */
export type BotAgentKind = 'claude-code' | 'codex' | 'antigravity' | 'opencode-go'

/** A new bot's automatic agent, by priority (Orca's BOT_NEW_AGENT_PRIORITY, restricted to Manta's kinds). */
export const NEW_BOT_AGENT_PRIORITY: readonly BotAgentKind[] = [
  'claude-code',
  'codex',
  'antigravity',
  'opencode-go'
]

/** A new bot's agent from `choices`: `defaultAgent` when among them, else the highest-priority choice. (Orca's `newBotAgent`.) */
export function newBotAgent(
  choices: readonly BotAgentKind[],
  defaultAgent: BotAgentKind | null | undefined
): BotAgentKind | undefined {
  return (
    choices.find((agent) => agent === defaultAgent) ??
    NEW_BOT_AGENT_PRIORITY.find((agent) => choices.includes(agent))
  )
}

/** A new bot's agent among those a bot can start here as they are now, not by installing them first: the host's default agent, else the last-used one, else the highest-priority one; none when the host runs none yet. So an install-first agent never beats a ready one. (Orca's `readyBotDefaultAgent`, extended with Manta's last choice — the two preferences are tried as plain membership, not through `newBotAgent`, whose priority fallback would swallow the second try.) */
export function readyBotDefaultAgent(
  installed: ReadonlySet<BotAgentKind>,
  hostDefault: BotAgentKind | null | undefined,
  lastAgent: BotAgentKind | null | undefined
): BotAgentKind | undefined {
  const ready = NEW_BOT_AGENT_PRIORITY.filter((agent) => installed.has(agent))
  return (
    ready.find((agent) => agent === hostDefault) ??
    ready.find((agent) => agent === lastAgent) ??
    ready[0]
  )
}

/**
 * The agent a fresh create dialog opens on: the ready default above
 * when any agent is installed, else the pre-BD order (host default,
 * last choice, claude-code) so a host with nothing installed still
 * offers the install-first default instead of an empty picker.
 */
export function resolveNewBotAgent(options: {
  installed: ReadonlySet<BotAgentKind>
  hostDefault?: BotAgentKind | null
  lastAgent?: BotAgentKind | null
}): BotAgentKind {
  return (
    readyBotDefaultAgent(options.installed, options.hostDefault, options.lastAgent) ??
    options.hostDefault ??
    options.lastAgent ??
    'claude-code'
  )
}
