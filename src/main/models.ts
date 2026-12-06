/**
 * Known-model catalogs for the composer model picker (batch F).
 *
 * Orca does not free-text the model either: its structured chats offer
 * a picker fed by a curated per-provider catalog
 * (src/shared/agent-session/options/catalog-providers/
 * agent-session-option-catalog-claude-codex.ts), with host probing on
 * top. Manta takes the same shape: the catalog rows below are adapted
 * from Orca's (MIT), and live sources refine them where a provider
 * offers one — Codex's app-server answers `model/list` once a session
 * exists, and Antigravity's availability is account-scoped (Orca's own
 * Antigravity catalog is an empty list for the same reason), so agy
 * models come from the session's ACP `models` report and the
 * `agy models` probe, never from a static list invented here.
 */

export interface ModelOption {
  id: string
  label: string
  description?: string
}

/** Claude Code family aliases (Orca's catalog rows, descriptions kept). */
export const CLAUDE_MODELS: ModelOption[] = [
  {
    id: 'fable',
    label: 'Fable',
    description: 'Most capable for the hardest, longest-running tasks'
  },
  { id: 'opus', label: 'Opus', description: 'Best for everyday, complex tasks' },
  { id: 'sonnet', label: 'Sonnet', description: 'Efficient for routine tasks' },
  { id: 'haiku', label: 'Haiku', description: 'Fastest for quick answers' }
]

/** Codex models (Orca's catalog rows). A live session's `model/list`
 * reply replaces these when it answers — the catalog is the fallback
 * for a bot that has not started a session yet. */
export const CODEX_MODELS: ModelOption[] = [
  { id: 'gpt-5.6-sol', label: 'GPT-5.6 Sol' },
  { id: 'gpt-5.6-terra', label: 'GPT-5.6 Terra' },
  { id: 'gpt-5.6-luna', label: 'GPT-5.6 Luna' },
  { id: 'gpt-5.5', label: 'GPT-5.5' },
  { id: 'gpt-5.2-codex', label: 'GPT-5.2 Codex' }
]

export function catalogModels(agent: string): ModelOption[] {
  if (agent === 'claude-code') return CLAUDE_MODELS
  if (agent === 'codex') return CODEX_MODELS
  return []
}
