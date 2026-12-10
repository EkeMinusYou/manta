/**
 * Context-window usage summary (batch BN-6 — ported from Orca's
 * src/shared/native-chat/native-chat-context-usage-summary.ts;
 * Orca is MIT-licensed, Copyright (c) 2026 Lovecast Inc. — see
 * THIRD-PARTY-NOTICES.md).
 *
 * A session reports its context usage (Claude via the SDK's
 * getContextUsage, Codex via the app-server's token-usage frame);
 * the composer ring renders the summary when one exists and hides
 * when none was reported, as Orca's does.
 */
export type ContextUsageSummary = {
  /** Null, with the window, when the provider states only a percentage. */
  usedTokens: number | null
  windowTokens: number | null
  percentage: number
  estimated: boolean
  /** Largest first, as a share of the window; empty rows are dropped, and deferred rows sit outside the used total. */
  rows: readonly { name: string; tokens: number; percentage: number; deferred?: true }[]
}

/** A provider's raw context report, before it becomes a summary. */
export interface ContextUsageReport {
  usedTokens: number | null
  windowTokens: number | null
  percentage: number
  estimated: boolean
  categories: readonly { name: string; tokens: number; deferred?: boolean }[]
}

function rowPercentage(tokens: number, windowTokens: number | null): number {
  return windowTokens !== null && windowTokens > 0
    ? Math.round((tokens / windowTokens) * 1000) / 10
    : 0
}

/** Reduce a provider context report to the rows the composer ring shows. */
export function summarizeContextUsage(report: ContextUsageReport): ContextUsageSummary {
  return {
    usedTokens: report.usedTokens,
    windowTokens: report.windowTokens,
    percentage: report.percentage,
    estimated: report.estimated,
    rows: report.categories
      .filter((row) => row.tokens > 0)
      .map((row) => ({
        name: row.name,
        tokens: row.tokens,
        percentage: rowPercentage(row.tokens, report.windowTokens),
        ...(row.deferred === true ? { deferred: true as const } : {})
      }))
      .sort((left, right) => right.tokens - left.tokens)
  }
}

/** Past this the window is nearly spent, so the ring turns red to say so. */
const CRITICAL_PERCENTAGE = 90

/** What a ring draws: its fill clamped to 0-100, the red state, and the token counts as shown. */
export function contextUsageRingReadout(usage: ContextUsageSummary): {
  filled: number
  critical: boolean
  /** Null when the provider states only a percentage. */
  tokens: { used: string; window: string } | null
} {
  return {
    filled: Math.min(Math.max(usage.percentage, 0), 100),
    critical: usage.percentage >= CRITICAL_PERCENTAGE,
    tokens:
      usage.usedTokens === null || usage.windowTokens === null
        ? null
        : {
            used: formatContextTokenCount(usage.usedTokens),
            window: formatContextTokenCount(usage.windowTokens)
          }
  }
}

/** The CLI can repeat a category name, so a row's key counts which repeat it is. */
export function keyContextUsageRows(
  rows: ContextUsageSummary['rows']
): { key: string; row: ContextUsageSummary['rows'][number] }[] {
  const seen = new Map<string, number>()
  return rows.map((row) => {
    const repeat = seen.get(row.name) ?? 0
    seen.set(row.name, repeat + 1)
    return { key: `${repeat}:${row.name}`, row }
  })
}

/** `18.6k`, `981.4k`, `1M`: capital M, since a lowercase one reads as minutes. */
export function formatContextTokenCount(tokens: number): string {
  const safe = Math.max(0, tokens)
  // Compared after rounding, so 999,960 reads `1M` rather than `1000k`.
  if (Math.round(safe / 100) >= 10_000) {
    return `${trimZero((safe / 1_000_000).toFixed(1))}M`
  }
  if (safe >= 1_000) {
    return `${trimZero((safe / 1_000).toFixed(1))}k`
  }
  return String(Math.round(safe))
}

function trimZero(value: string): string {
  return value.endsWith('.0') ? value.slice(0, -2) : value
}
