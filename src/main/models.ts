/**
 * Model catalogs and the shapes live model lists take (batch F,
 * reworked in batch M).
 *
 * Orca does not free-text the model either: its structured chats
 * offer a picker fed by a curated per-provider catalog
 * (src/shared/agent-session/options/catalog-providers/
 * agent-session-option-catalog-claude-codex.ts), refined by live
 * probing — Codex's app-server answers `model/list`, Claude's CLI
 * answers a `list_models` control request (surfaced through the
 * Agent SDK's `supportedModels()`). Manta takes the same shape: the
 * catalog rows below are the fallback for an account that has not
 * been probed yet, and model-resolution.ts replaces them with the
 * provider's own list wherever the provider offers one. Antigravity
 * has no host-side list: its models come from the session's ACP
 * `models` report (Orca's own Antigravity catalog is an empty list
 * for the same reason).
 */

export interface EffortOption {
  value: string
  label: string
  description?: string
}

export interface ModelOption {
  id: string
  label: string
  description?: string
  /** The provider's own default row (Codex `isDefault`, an SDK row the CLI names as default). */
  isDefault?: boolean
  /** The model id this row's id resolves to (Claude aliases: `sonnet` → a versioned id). */
  resolvedModel?: string
  /** The effort the provider runs when none is chosen (Codex `defaultReasoningEffort`). */
  defaultEffort?: string
  /** Effort levels this model accepts, when the provider names them. */
  efforts?: EffortOption[]
}

/** Claude's effort levels (Orca's EXTENDED_EFFORT_CHOICES; the SDK's EffortLevel union). */
export const CLAUDE_EFFORTS: EffortOption[] = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
  { value: 'xhigh', label: 'Extra high' },
  { value: 'max', label: 'Max' }
]

/** The effort values the Claude Agent SDK accepts (`effort` option / flag settings). */
export const CLAUDE_EFFORT_VALUES: readonly string[] = CLAUDE_EFFORTS.map((e) => e.value)

/**
 * Codex's effort ladder (Orca's CODEX_EFFORT_CHOICES). A model's own
 * `supportedReasoningEfforts` narrows this per model; the ladder is
 * the fallback for a model whose efforts are not known yet.
 */
export const CODEX_EFFORTS: EffortOption[] = [
  { value: 'minimal', label: 'Minimal' },
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
  { value: 'xhigh', label: 'Extra high' },
  { value: 'max', label: 'Max' },
  { value: 'ultra', label: 'Ultra' }
]

export function effortLabel(value: string): string {
  for (const option of [...CLAUDE_EFFORTS, ...CODEX_EFFORTS]) {
    if (option.value === value) return option.label
  }
  return value === 'minimal'
    ? 'Minimal'
    : value === 'ultra'
      ? 'Ultra'
      : `${value.charAt(0).toUpperCase()}${value.slice(1)}`
}

/** The fallback effort choices for a provider when no model row names its own. */
export function providerEfforts(agent: string): EffortOption[] {
  if (agent === 'claude-code') return CLAUDE_EFFORTS
  if (agent === 'codex') return CODEX_EFFORTS
  return []
}

/** Claude Code family aliases (Orca's catalog rows, descriptions kept). */
export const CLAUDE_MODELS: ModelOption[] = [
  {
    id: 'fable',
    label: 'Fable',
    description: 'Most capable for the hardest, longest-running tasks',
    efforts: CLAUDE_EFFORTS
  },
  {
    id: 'opus',
    label: 'Opus',
    description: 'Best for everyday, complex tasks',
    efforts: CLAUDE_EFFORTS
  },
  {
    id: 'sonnet',
    label: 'Sonnet',
    description: 'Efficient for routine tasks',
    efforts: CLAUDE_EFFORTS
  },
  {
    id: 'haiku',
    label: 'Haiku',
    description: 'Fastest for quick answers',
    efforts: CLAUDE_EFFORTS
  }
]

/** Codex models (Orca's catalog rows). A live `model/list` reply
 * replaces these when it answers — the catalog is the fallback for
 * an account that has not been probed yet. Effort ceilings follow
 * Orca's catalog (gpt-5.5 tops out at xhigh; the 5.6 family at
 * max/ultra). */
export const CODEX_MODELS: ModelOption[] = [
  { id: 'gpt-5.6-sol', label: 'GPT-5.6 Sol', efforts: CODEX_EFFORTS },
  { id: 'gpt-5.6-terra', label: 'GPT-5.6 Terra', efforts: CODEX_EFFORTS },
  { id: 'gpt-5.6-luna', label: 'GPT-5.6 Luna', efforts: CODEX_EFFORTS },
  {
    id: 'gpt-5.5',
    label: 'GPT-5.5',
    efforts: CODEX_EFFORTS.filter((e) => e.value !== 'max' && e.value !== 'ultra')
  },
  {
    id: 'gpt-5.2-codex',
    label: 'GPT-5.2 Codex',
    efforts: CODEX_EFFORTS.filter((e) => e.value !== 'max' && e.value !== 'ultra')
  }
]

export function catalogModels(agent: string): ModelOption[] {
  if (agent === 'claude-code') return CLAUDE_MODELS
  if (agent === 'codex') return CODEX_MODELS
  return []
}

function isRecordValue(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function textValue(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null
}

/**
 * One row of Codex's app-server `model/list`, in Manta's ModelOption
 * shape. Adapted from Orca's codex-structured-model-catalog.ts (MIT):
 * hidden rows are not offered, `supportedReasoningEfforts` rows carry
 * `{ reasoningEffort, description }`, and the default effort /
 * isDefault flags ride along for the picker's fallback logic.
 */
export function parseCodexModelRow(value: unknown): ModelOption | null {
  const row = isRecordValue(value) ? value : null
  if (!row || row['hidden'] === true) return null
  const id = textValue(row['model']) ?? textValue(row['id'])
  if (!id) return null
  const label = textValue(row['displayName']) ?? id
  const description = textValue(row['description'])
  const defaultEffort = textValue(row['defaultReasoningEffort'])
  const efforts: EffortOption[] = []
  if (Array.isArray(row['supportedReasoningEfforts'])) {
    for (const entry of row['supportedReasoningEfforts']) {
      const effortRow = isRecordValue(entry) ? entry : null
      const effort = textValue(effortRow?.['reasoningEffort'])
      if (!effort) continue
      const effortDescription = textValue(effortRow?.['description'])
      efforts.push({
        value: effort,
        label: effortLabel(effort),
        ...(effortDescription ? { description: effortDescription } : {})
      })
    }
  }
  return {
    id,
    label,
    ...(description ? { description } : {}),
    ...(row['isDefault'] === true ? { isDefault: true } : {}),
    ...(defaultEffort ? { defaultEffort } : {}),
    ...(efforts.length > 0 ? { efforts } : {})
  }
}

/** The slice of the Claude Agent SDK's ModelInfo the picker reads. */
export interface ClaudeModelInfoLike {
  value: string
  displayName?: string
  description?: string
  resolvedModel?: string
  supportsEffort?: boolean
  supportedEffortLevels?: readonly string[]
}

/** One SDK `supportedModels()` row in Manta's ModelOption shape. */
export function parseClaudeModelInfo(info: ClaudeModelInfoLike): ModelOption | null {
  const id = textValue(info.value)
  if (!id) return null
  const efforts =
    info.supportsEffort && Array.isArray(info.supportedEffortLevels)
      ? CLAUDE_EFFORTS.filter((e) => info.supportedEffortLevels?.includes(e.value))
      : info.supportsEffort
        ? CLAUDE_EFFORTS
        : []
  return {
    id,
    label: textValue(info.displayName) ?? id,
    ...(textValue(info.description) ? { description: info.description as string } : {}),
    ...(textValue(info.resolvedModel)
      ? { resolvedModel: info.resolvedModel as string }
      : {}),
    ...(efforts.length > 0 ? { efforts } : {})
  }
}

/**
 * Whether a stored model id is one a resolved list knows. A Claude
 * row also covers the versioned id it resolves to (and vice versa):
 * a bot stored with `claude-sonnet-5` is known when the list offers
 * the `sonnet` alias row that resolves to it.
 */
export function modelKnownInList(model: string, models: readonly ModelOption[]): boolean {
  return models.some((row) => row.id === model || row.resolvedModel === model)
}

/** The provider-default row of a resolved list, when the list names one. */
export function defaultModelOf(models: readonly ModelOption[]): ModelOption | null {
  return models.find((row) => row.isDefault) ?? models[0] ?? null
}

/**
 * Whether an error text is the provider refusing a model it does not
 * know — the one turn failure batch M turns into a fallback instead
 * of a dead end. Deliberately narrow: the text must name a model AND
 * a not-known shape (a quota message that mentions a model is not
 * this; failures.ts keeps its own classification for display).
 */
export function isUnknownModelError(text: string): boolean {
  if (!/model/i.test(text)) return false
  return /not found|does not exist|doesn't exist|unknown model|invalid model|no such model|not available|unsupported model|model_not_found|model not found/i.test(
    text
  )
}
