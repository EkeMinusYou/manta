/**
 * The default worker (batch BM): Orca has no worker definitions at
 * all — `orca orchestration worker-start (--agent <agent> | --terminal
 * <handle>)` chooses everything per call (cli/specs/
 * orchestration-worker-specs.ts), and its bot settings have no
 * workers page (settings-view/bot-settings-place.ts BotSettingsPage).
 * Manta keeps named definitions (DESIGN.md §7: a worker may run on a
 * different agent/account than the bot), but a bot must never NEED
 * one: a dispatch that names no definition — or names the reserved
 * default — runs on a definition derived from the bot itself (its
 * agent, account and model; its permission choice resolved the same
 * way its own sessions resolve it). This module is the one copy of
 * that derivation's shape; main/workers.ts resolves the permission
 * chain (it owns the host chat default) and the renderer uses the
 * name for the dispatch card's default option.
 */

/** The reserved worker name a definition-less dispatch runs under. */
export const DEFAULT_WORKER_NAME = 'default'

export type DefaultWorkerPlacement = 'current' | 'new-child' | 'new-top-level'

export interface DefaultWorkerFields<AgentKind, PermissionMode> {
  name: string
  agent: AgentKind
  account: string
  model: string | null
  permissionMode: PermissionMode
  placement: DefaultWorkerPlacement
}

/**
 * The derived definition's fields: the bot's own agent/account/model,
 * the caller's already-resolved concrete permission mode, and the
 * host-managed worktree placement (the add-worker's form default;
 * repository work always cuts a fresh worktree).
 */
export function defaultWorkerFields<AgentKind, PermissionMode>(
  bot: { agent: AgentKind; account: string; model: string | null },
  permissionMode: PermissionMode
): DefaultWorkerFields<AgentKind, PermissionMode> {
  return {
    name: DEFAULT_WORKER_NAME,
    agent: bot.agent,
    account: bot.account,
    model: bot.model,
    permissionMode,
    placement: 'new-top-level'
  }
}
