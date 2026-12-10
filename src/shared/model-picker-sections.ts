/**
 * Model-picker legacy fold (batch BN-6 — ported from Orca's
 * src/shared/agent-session/options/model-catalog/legacy-agent-models.ts;
 * Orca is MIT-licensed, Copyright (c) 2026 Lovecast Inc. — see
 * THIRD-PARTY-NOTICES.md).
 *
 * The fold is a pure function of the offered list: a Codex model
 * superseded within its family (6-sol by 6.1-sol), or from an older
 * major line than the newest listed, is legacy; a Claude alias row
 * the list itself covers with a self-resolved versioned row is
 * hidden (listed only while it is the current choice or a search is
 * running), and an alias whose family has versioned rows but no such
 * proof folds as legacy. The default row and unrecognized ids are
 * never folded or hidden.
 */

export interface PickerModelLike {
  id: string
  resolvedModel?: string
  isDefault?: boolean
}

const VERSIONED_MODEL_ID = /^([a-z]+)-(\d+(?:\.\d+)*)(?:-([a-z][a-z0-9-]*))?$/
const CLAUDE_ALIAS_ID = /^([a-z]+)(\[1m\])?$/
const CLAUDE_VERSIONED_ID = /^claude-([a-z]+)-\d[\d-]*(\[1m\])?$/

type VersionedModelId = { prefix: string; version: number[]; family: string }

function versionedModelId(id: string): VersionedModelId | null {
  const match = VERSIONED_MODEL_ID.exec(id)
  return match
    ? {
        prefix: match[1]!,
        version: match[2]!.split('.').map(Number),
        family: match[3] ?? ''
      }
    : null
}

function compareVersions(left: readonly number[], right: readonly number[]): number {
  for (let index = 0; index < Math.max(left.length, right.length); index++) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0)
    if (difference !== 0) {
      return difference
    }
  }
  return 0
}

// Superseded within its family (6-sol by 6.1-sol), or from an older major line than the newest listed.
// Why one pass: the picker reclassifies on every render.
function supersededCodexModels(
  models: readonly PickerModelLike[]
): (model: PickerModelLike) => ModelClass {
  const parsed = new Map<string, VersionedModelId>()
  const newestInFamily = new Map<string, number[]>()
  const newestMajor = new Map<string, number>()
  for (const { id } of models) {
    const own = versionedModelId(id)
    if (!own) {
      continue
    }
    parsed.set(id, own)
    const family = `${own.prefix}\0${own.family}`
    const newest = newestInFamily.get(family)
    if (!newest || compareVersions(own.version, newest) > 0) {
      newestInFamily.set(family, own.version)
    }
    newestMajor.set(own.prefix, Math.max(newestMajor.get(own.prefix) ?? 0, own.version[0]!))
  }
  return ({ id }) => {
    const own = parsed.get(id)
    return own &&
      (compareVersions(newestInFamily.get(`${own.prefix}\0${own.family}`) ?? [], own.version) >
        0 ||
        (newestMajor.get(own.prefix) ?? 0) > own.version[0]!)
      ? 'legacy'
      : null
  }
}

// Hidden only when the row names the versioned model it runs and is that family's short name
// (opus → claude-opus-5-5). Other covered names (opusplan) and rows a saved list or older host
// lists without that proof (opus beside claude-opus-5-5) only fold.
function coveredClaudeAliases(
  models: readonly PickerModelLike[]
): (model: PickerModelLike) => ModelClass {
  const selfResolved = new Set<string>()
  const versionedFamilies = new Set<string>()
  for (const row of models) {
    if (row.resolvedModel === row.id) {
      selfResolved.add(row.id)
    }
    const family = claudeVersionedFamily(row.id)
    if (family) {
      versionedFamilies.add(family)
    }
  }
  return (model) => {
    const alias = CLAUDE_ALIAS_ID.exec(model.id)
    const family = alias ? `${alias[1]}${alias[2] ?? ''}` : null
    const resolved = model.resolvedModel
    if (resolved && resolved !== model.id) {
      if (!selfResolved.has(resolved)) {
        return null
      }
      return family && claudeVersionedFamily(resolved) === family ? 'hidden' : 'legacy'
    }
    return family && versionedFamilies.has(family) ? 'legacy' : null
  }
}

function claudeVersionedFamily(id: string): string | null {
  const versioned = CLAUDE_VERSIONED_ID.exec(id)
  return versioned ? `${versioned[1]}${versioned[2] ?? ''}` : null
}

type ModelClass = 'legacy' | 'hidden' | null

/** Rows pickers fold under More models, and rows they list only while searched or current. */
export type AgentModelClasses = { legacy: ReadonlySet<string>; hidden: ReadonlySet<string> }

const NONE: AgentModelClasses = { legacy: new Set(), hidden: new Set() }
// Why weak and per list: the picker reclassifies on every render; catalogs are replaced, never mutated.
const classified = new WeakMap<readonly PickerModelLike[], Map<string, AgentModelClasses>>()

/** The default and unrecognized ids are never folded or hidden. */
export function classifyAgentModels(
  agent: string,
  models: readonly PickerModelLike[]
): AgentModelClasses {
  const catalogAgent = agent === 'claude-code' ? 'claude' : agent === 'codex' ? 'codex' : null
  if (catalogAgent === null || models.length === 0) {
    return NONE
  }
  const byAgent = classified.get(models) ?? new Map<string, AgentModelClasses>()
  const cached = byAgent.get(catalogAgent)
  if (cached) {
    return cached
  }
  const classOf =
    catalogAgent === 'claude' ? coveredClaudeAliases(models) : supersededCodexModels(models)
  const classes: { legacy: Set<string>; hidden: Set<string> } = {
    legacy: new Set(),
    hidden: new Set()
  }
  for (const model of models) {
    const modelClass = model.isDefault ? null : classOf(model)
    if (modelClass) {
      classes[modelClass].add(model.id)
    }
  }
  byAgent.set(catalogAgent, classes)
  classified.set(models, byAgent)
  return classes
}

export type ModelPickerRow<T> = T & { legacy?: boolean }

export type ModelPickerSections<T> = {
  rows: ModelPickerRow<T>[]
  legacy: { rows: ModelPickerRow<T>[]; count: number } | null
}

/**
 * Orca's modelPickerSections partition: hides covered aliases unless
 * current or searched, folds legacy models while browsing, and
 * orders legacy models last with `legacy: true` when searching.
 */
export function modelPickerSections<T extends PickerModelLike>({
  agent,
  models,
  current,
  query,
  expanded = false
}: {
  agent?: string
  models: readonly T[]
  current?: string | null
  query?: string
  expanded?: boolean
}): ModelPickerSections<T> {
  const classes = agent !== undefined ? classifyAgentModels(agent, models) : null
  const isCurrent = (id: string): boolean => current != null && id === current
  const searching = Boolean(query?.trim())
  const keepLegacyRows = searching || expanded
  const currentRows: ModelPickerRow<T>[] = []
  const legacyRows: ModelPickerRow<T>[] = []
  let legacyCount = 0
  for (const model of models) {
    const isHidden = classes ? classes.hidden.has(model.id) : false
    if (isHidden && !searching && !isCurrent(model.id)) {
      continue
    }
    const isLegacy = classes ? classes.legacy.has(model.id) : false
    if (isLegacy) {
      legacyCount += 1
      if (keepLegacyRows) {
        legacyRows.push({ ...model, legacy: true as const })
      }
    } else {
      currentRows.push(model)
    }
  }
  return {
    rows: currentRows,
    legacy: legacyCount > 0 ? { rows: legacyRows, count: legacyCount } : null
  }
}
