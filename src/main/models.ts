import { GO_MODELS } from './opencode-go'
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
 * provider's own list wherever the provider offers one. Antigravity's
 * static catalog is empty (Orca's is too): its models come from the
 * account's own `agy models` listing and from the session's ACP
 * inventory (the `models` report, or the model config select's values
 * when the report is absent) — the parsers below (batch BH).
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
  /**
   * The model offers a fast mode (batch BN-6): Claude's ModelInfo
   * `supportsFastMode`, Codex's fast service tier. The composer's
   * mode chip appears only for a row that carries this.
   */
  supportsFastMode?: boolean
  /**
   * Codex service tiers this model accepts (batch BN-6), from the
   * app-server row's `serviceTiers` / `additionalSpeedTiers` — the
   * mode chip's choices; the `default` tier is the picker's own
   * no-choice row and is never listed here.
   */
  serviceTiers?: EffortOption[]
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

/**
 * The Ultracode effort value (batch BN-6): a workflow mode a
 * session surface may advertise among its effort levels — Orca
 * keeps it beside the levels as a toggle, never as a stop of its
 * own (native-chat-effort-levels.ts, MIT). The composer catalog
 * splits it out of the effort list; the effort choice carries it
 * as its value while it is on.
 */
export const ULTRACODE_EFFORT = 'ultracode'

/** Split an advertised effort list into its stops and its Ultracode mode, if any. */
export function splitUltracodeEffort(efforts: readonly EffortOption[]): {
  efforts: EffortOption[]
  ultracode: EffortOption | null
} {
  const ultracode = efforts.find((entry) => entry.value === ULTRACODE_EFFORT) ?? null
  return {
    efforts: efforts.filter((entry) => entry.value !== ULTRACODE_EFFORT),
    ultracode: ultracode
      ? { ...ultracode, label: ultracode.label || 'Ultracode' }
      : null
  }
}

const EFFORT_RANK: ReadonlyMap<string, number> = new Map([
  ['none', 0],
  ['off', 0],
  ['minimal', 1],
  ['low', 2],
  ['medium', 3],
  ['high', 4],
  ['xhigh', 5],
  ['max', 6],
  ['ultra', 7]
])

/**
 * Effort levels weakest first (Orca's orderEffortLevels, MIT):
 * agents may report levels highest-first. Unranked entries other
 * than `default` keep their slots; `default` is not a strength, so
 * it is placed last.
 */
export function orderEffortLevels<T extends { value: string }>(choices: readonly T[]): T[] {
  const rank = (value: string): number | undefined =>
    EFFORT_RANK.get(value.toLowerCase())
  const isDefault = (value: string): boolean => value.toLowerCase() === 'default'
  const levels = choices.filter((choice) => !isDefault(choice.value))
  const ranked = levels
    .filter((choice) => rank(choice.value) !== undefined)
    .sort((a, b) => rank(a.value)! - rank(b.value)!)
  let next = 0
  return [
    ...levels.map((choice) => (rank(choice.value) === undefined ? choice : ranked[next++]!)),
    ...choices.filter((choice) => isDefault(choice.value))
  ]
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
    efforts: CLAUDE_EFFORTS,
    // Orca's seed gives the fast-mode descriptor to opus (and to
    // unknown models); a live SDK list refines it per row.
    supportsFastMode: true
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
  if (agent === 'opencode-go') return GO_MODELS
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
/**
 * A Codex row's service tiers (Orca's readCodexServiceTiers in
 * codex-structured-service-tier.ts, MIT): the modern shape is a
 * `serviceTiers` list of {id, name, description}; older catalogs
 * list bare ids in `additionalSpeedTiers` instead. Undefined when
 * the row names neither field at all.
 */
export function parseCodexServiceTiers(row: Record<string, unknown>): EffortOption[] | undefined {
  const modern = Array.isArray(row['serviceTiers']) ? (row['serviceTiers'] as unknown[]) : []
  if (modern.length > 0) {
    const tiers: EffortOption[] = []
    for (const entry of modern) {
      const tier = isRecordValue(entry) ? entry : null
      const id = textValue(tier?.['id'])
      const name = textValue(tier?.['name'])
      if (!id || !name) continue
      const tierDescription = textValue(tier?.['description'])
      tiers.push({
        value: id,
        label: name,
        ...(tierDescription ? { description: tierDescription } : {})
      })
    }
    return tiers
  }
  // Older catalogs list bare ids instead, sometimes beside an empty `serviceTiers`.
  if (Array.isArray(row['additionalSpeedTiers']) && row['additionalSpeedTiers'].length > 0) {
    const tiers: EffortOption[] = []
    for (const entry of row['additionalSpeedTiers'] as unknown[]) {
      const id = textValue(entry)
      if (id) tiers.push({ value: id, label: id.toLowerCase() === 'fast' ? 'Fast' : id })
    }
    return tiers
  }
  return Array.isArray(row['serviceTiers']) || Array.isArray(row['additionalSpeedTiers'])
    ? []
    : undefined
}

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
  const serviceTiers = parseCodexServiceTiers(row)
  return {
    id,
    label,
    ...(description ? { description } : {}),
    ...(row['isDefault'] === true ? { isDefault: true } : {}),
    ...(defaultEffort ? { defaultEffort } : {}),
    ...(efforts.length > 0 ? { efforts } : {}),
    ...(serviceTiers !== undefined ? { serviceTiers } : {}),
    // A fast tier among the model's tiers is its fast mode
    // (Orca's isFastServiceTier: the tier whose id or label is
    // exactly "fast").
    ...(serviceTiers?.some(
      (tier) => tier.value.toLowerCase() === 'fast' || tier.label.toLowerCase() === 'fast'
    )
      ? { supportsFastMode: true }
      : {})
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
  supportsFastMode?: boolean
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
  // An advertised Ultracode mode rides along as its own effort row
  // (batch BN-6); the composer catalog splits it back out into the
  // toggle beside the stops.
  if (
    info.supportsEffort &&
    Array.isArray(info.supportedEffortLevels) &&
    (info.supportedEffortLevels as readonly string[]).includes(ULTRACODE_EFFORT) &&
    !efforts.some((e) => e.value === ULTRACODE_EFFORT)
  ) {
    efforts.push({ value: ULTRACODE_EFFORT, label: 'Ultracode' })
  }
  return {
    id,
    label: textValue(info.displayName) ?? id,
    ...(textValue(info.description) ? { description: info.description as string } : {}),
    ...(textValue(info.resolvedModel)
      ? { resolvedModel: info.resolvedModel as string }
      : {}),
    ...(efforts.length > 0 ? { efforts } : {}),
    ...(info.supportsFastMode ? { supportsFastMode: true } : {})
  }
}

/**
 * One row of an ACP session's `models` report (a ModelInfo), in
 * Manta's ModelOption shape: `modelId` + `name`, description when
 * the agent offers one.
 */
export function parseAcpModelInfo(value: unknown): ModelOption | null {
  const row = isRecordValue(value) ? value : null
  if (!row) return null
  const id = textValue(row['modelId']) ?? textValue(row['id'])
  if (!id) return null
  const description = textValue(row['description'])
  return {
    id,
    label: textValue(row['name']) ?? id,
    ...(description ? { description } : {})
  }
}

/**
 * The flattened rows of an ACP select config option's values: an
 * entry carrying its own `options` is a group and contributes its
 * children (Orca's modelSelectOptionIds flattens the same way); any
 * other entry contributes itself. First occurrence of a value wins.
 */
export function acpSelectOptionRows(option: unknown): ModelOption[] {
  const record = isRecordValue(option) ? option : null
  const entries = Array.isArray(record?.['options']) ? (record['options'] as unknown[]) : []
  const rows: ModelOption[] = []
  const seen = new Set<string>()
  const push = (entry: unknown): void => {
    const row = isRecordValue(entry) ? entry : null
    if (!row) return
    const value = textValue(row['value'])
    if (!value || seen.has(value)) return
    seen.add(value)
    const description = textValue(row['description'])
    rows.push({
      id: value,
      label: textValue(row['name']) ?? value,
      ...(description ? { description } : {})
    })
  }
  for (const entry of entries) {
    const recordEntry = isRecordValue(entry) ? entry : null
    if (recordEntry && Array.isArray(recordEntry['options'])) {
      for (const child of recordEntry['options'] as unknown[]) push(child)
    } else {
      push(entry)
    }
  }
  return rows
}

/**
 * The model inventory a session-open result (session/new, session/load
 * or session/resume) advertises, merged the way Orca's
 * resumeModelInventory merges it (agy-conversation-backend.ts, MIT):
 * the `models` report wins when it names any model; otherwise the
 * 'model' config select's values are the inventory. The session's
 * current model (`currentModelId`, else the select's `currentValue`)
 * is marked isDefault — it is the row that runs when nothing is
 * chosen, which is what the pickers' fallback notice names. Null
 * when the result advertises no inventory at all.
 */
export function acpSessionModelInventory(result: unknown): ModelOption[] | null {
  const record = isRecordValue(result) ? result : null
  if (!record) return null
  const markCurrent = (rows: ModelOption[], current: string | null): ModelOption[] =>
    current
      ? rows.map((row) => (row.id === current ? { ...row, isDefault: true } : row))
      : rows
  const models = isRecordValue(record['models']) ? record['models'] : null
  const available = Array.isArray(models?.['availableModels'])
    ? (models['availableModels'] as unknown[])
    : []
  const fromReport: ModelOption[] = []
  for (const entry of available) {
    const parsed = parseAcpModelInfo(entry)
    if (parsed && !fromReport.some((row) => row.id === parsed.id)) fromReport.push(parsed)
  }
  if (fromReport.length > 0) {
    return markCurrent(fromReport, textValue(models?.['currentModelId']))
  }
  const options = Array.isArray(record['configOptions'])
    ? (record['configOptions'] as unknown[])
    : []
  const select = options.find(
    (option) =>
      isRecordValue(option) &&
      option['category'] === 'model' &&
      option['type'] === 'select'
  )
  if (!isRecordValue(select)) return null
  const rows = acpSelectOptionRows(select)
  if (rows.length === 0) return null
  return markCurrent(rows, textValue(select['currentValue']))
}

/**
 * `agy models` prints "<id>\t<name>" per model and level; only
 * exactly-two-field lines are models (Orca's parseAgyModelListing in
 * antigravity-model-listing.ts, MIT). The rows keep the listing's raw
 * ids: Manta writes the chosen id back verbatim (session/set_model,
 * or the model config option — whose values must be verbatim by
 * construction), so every offered row is a directly writable id.
 * Orca's chat menu additionally collapses leveled ids into family
 * rows for its family+effort write algebra; Manta does not carry
 * that algebra (BENCHMARK §60).
 */
export function parseAgyModelListing(stdout: string): ModelOption[] {
  const rows: ModelOption[] = []
  const seen = new Set<string>()
  for (const line of stdout.split(/\r?\n/)) {
    const fields = line.split('\t').map((field) => field.trim())
    if (fields.length !== 2) continue
    const [id, name] = fields as [string, string]
    if (!id || !name || seen.has(id)) continue
    seen.add(id)
    rows.push({ id, label: name })
  }
  return rows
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
