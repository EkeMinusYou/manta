// Pure host-side authorization helpers for local integration (#85
// continuation). No imports and no I/O: the manager's lineage checks
// and the regression suite exercise this file without Git or
// Electron. The host verifies an explicit integration request from
// the owner's own standalone wording — never from the bot's or a
// worker's claim — and only ever as one conjunct alongside the
// structural lineage (live coordinator, bound dispatch, recorded
// commit) re-checked in workers.ts.

const INTEGRATION_REQUEST_PATTERNS: RegExp[] = [
  // main named with an imperative/request integration verb.
  /(?:ローカル\s*)?main\s*(?:に|へ)\s*(?:統合|反映|マージ|取り込み)\s*(?:して|しておいて|してください|しといて|してほしい|をお願いします|を頼みます)/,
  /(?:ローカル\s*)?main\s*(?:に|へ)\s*(?:入れて|上げて|取り込んで)/,
  // Bare integration addressed to the bound dispatch's result.
  /統合\s*(?:して|しておいて|してください|しといて|してほしい|をお願いします|を頼みます)/,
  // English equivalents.
  /\b(?:integrate|merge|land)\b[^.\n]*\binto\s+(?:local\s+)?main\b/i,
  /\bfast[-\s]?forward\s+(?:local\s+)?main\b/i
]

// A negation, a question, a quotation or a merely conditional mention
// is never an explicit instruction to integrate, however it is
// phrased. These guards run first and fail closed to the normal
// approval card.
const NEGATION_PATTERN = /(?:しない|しないで|するな|しないこと|してない|していない|ないで|できません|できない|しなくて|やめて|やめる|キャンセル|保留|まだ[^。\n]*(?:統合|反映|マージ)|(?:統合|反映|マージ)[^。\n]*まだ)/
const CONDITIONAL_PATTERN = /(?:たら|れば|場合は|場合に|予定|検討|つもり)/
const QUOTE_PATTERN = /[「」『』]/
const QUOTE_PREFIX_PATTERN = /^\s*(?:>|"|“|'|`)/

/**
 * Whether one standalone owner message explicitly requests local
 * integration. This is a closed request grammar over the owner's
 * wording — imperative/request forms naming main or integration
 * itself — not a semantic guess: questions, negations, quotations,
 * conditionals and unrelated or implementation-only briefs never
 * match, and fall back to the owner's normal approval card.
 */
export function isExplicitIntegrationRequest(text: string): boolean {
  const value = text.trim()
  if (!value) return false
  if (value.includes('?') || value.includes('？')) return false
  if (/か\s*[。．.]?\s*$/.test(value)) return false
  if (NEGATION_PATTERN.test(value)) return false
  if (CONDITIONAL_PATTERN.test(value)) return false
  if (QUOTE_PATTERN.test(value) || QUOTE_PREFIX_PATTERN.test(value)) return false
  if (value.split('\n').some((line) => /^\s*>/.test(line))) return false
  return INTEGRATION_REQUEST_PATTERNS.some((pattern) => pattern.test(value))
}

/**
 * Whether an owner delivery may mint a one-time lineage approval:
 * the message must explicitly request integration, and it must bind
 * to the one direct dispatch an earlier owner turn started whose
 * task is still running or whose host commit is the recorded one.
 * A message that itself starts the dispatch satisfies neither the
 * wording nor the binding at delivery time, so its wake delegation
 * takes the normal approval path.
 */
export function shouldMintLineageApproval(input: {
  ownerText: string | undefined
  hasDispatch: boolean
  dispatchLiveOrCompleted: boolean
}): boolean {
  return (
    input.ownerText !== undefined &&
    input.hasDispatch &&
    input.dispatchLiveOrCompleted &&
    isExplicitIntegrationRequest(input.ownerText)
  )
}

/** Every fact a lineage delegation must match to consume its approval. */
export interface LineageClaim {
  approvalExpiresAt: number
  now: number
  approvalTurnId?: string
  delegationTurnId?: string
  bindingMatches: boolean
  dispatchWorkerMatches: boolean
  specShaMatches: boolean
  completedTaskMatches: boolean
  targetMatches: boolean
  hostCommitMatches: boolean
  inspectedTargetMatches: boolean
  inspectedExpiresAt: number
}

/**
 * Whether a bot delegation may consume the lineage approval minted
 * for it. One mismatch — wrong turn, changed binding, another
 * worker, another SHA, a superseded task, a different inspected
 * target or policy grant, an expired approval — refuses the
 * shortcut and leaves the delegation to the normal approval card.
 * The caller consumes the approval either way, so a refusal can
 * never be replayed.
 */
export function canConsumeLineageApproval(claim: LineageClaim): boolean {
  return (
    claim.approvalExpiresAt > claim.now &&
    claim.delegationTurnId !== undefined &&
    claim.approvalTurnId === claim.delegationTurnId &&
    claim.bindingMatches &&
    claim.dispatchWorkerMatches &&
    claim.specShaMatches &&
    claim.completedTaskMatches &&
    claim.targetMatches &&
    claim.hostCommitMatches &&
    claim.inspectedTargetMatches &&
    claim.inspectedExpiresAt > claim.now
  )
}

/** The full SHA of an integration command body, when it is exactly that command. */
export function integrationSpecSha(spec: string): string | undefined {
  return /^\/integrate-local main ([0-9a-f]{40}(?:[0-9a-f]{24})?)$/.exec(spec)?.[1]
}
