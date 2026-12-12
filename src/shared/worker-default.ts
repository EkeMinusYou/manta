/**
 * The default worker (batch BM): Orca has no worker definitions at
 * all — `orca orchestration worker-start (--agent <agent> | --terminal
 * <handle>)` chooses everything per call (cli/specs/
 * orchestration-worker-specs.ts), and its bot settings have no
 * workers page (settings-view/bot-settings-place.ts BotSettingsPage).
 * Manta keeps named definitions (DESIGN.md §7: a worker may run on a
 * different agent/account than the bot), but a bot must never NEED
 * one. Omission follows the bot's selection. An explicit name
 * always addresses that definition, even when named "default".
 */

/** Historical name of a Bot-derived worker. */
export const DEFAULT_WORKER_NAME = 'default'

/** Only legacy records without the field infer a choice from the name. */
export function selectedWorker(bot: {
  defaultWorker?: string | null
  workers: { name: string }[]
}): string | null {
  const choice = bot.defaultWorker === undefined ? DEFAULT_WORKER_NAME : bot.defaultWorker
  return bot.workers.some(worker => worker.name === choice) ? choice : null
}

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
