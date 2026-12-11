/**
 * An In progress item whose every live worker stopped on its agent's
 * usage limit waits on the soonest continue (batch BU, BE §G-16).
 *
 * Ported from Orca's `bot-item-usage-limit-wait.ts`
 * (`botItemUsageLimitWaitText`) — the text function is Orca's shape
 * verbatim: the soonest stop's agent and time, "continues" when Orca
 * continues it itself, "usage resets" otherwise. Manta's cut differs
 * in one recorded way (BENCHMARK §80): a Manta worker never
 * auto-continues — a limit stop fails its dispatch — so `auto` is
 * always false here today and the text is always the reset form; the
 * continues branch is kept so a future worker auto-continue can use
 * it without changing this function.
 *
 * The agent in the text is Manta's display label for the dispatch's
 * agent ("Claude Code" for claude-code — the renderer's agentLabel
 * table, not Orca's "Claude"); the date is Orca's format (short
 * month, day, hour, minute) in the reader's locale.
 */
import type { LocaleKey, LocaleVars } from './locales'

type Translate = (key: LocaleKey, vars?: LocaleVars) => string

/** A live worker's stop: its agent, when it ends, and whether the host continues it. */
export interface ItemUsageLimitCut {
  /** The agent's display label ("Claude Code", "Codex", "Antigravity"). */
  agentLabel: string
  /** Epoch ms of the continue (auto) or the reset (not auto). */
  at: number
  /** Whether the host continues the work itself at `at`. Always false in Manta today. */
  auto: boolean
}

/**
 * What an item waits on when every live worker (by its dispatch) is
 * stopped; null when one isn't, or none is live. One entry per live
 * linked dispatch: a cut for a stopped one, undefined for one still
 * working — a single undefined blocks the wait, exactly as Orca's
 * missing cut does.
 */
export function itemUsageLimitWaitText(
  cuts: readonly (ItemUsageLimitCut | undefined)[],
  t: Translate,
  locale?: string
): string | null {
  if (cuts.length === 0 || cuts.some((cut) => cut === undefined)) {
    return null
  }
  const soonest = cuts.reduce((a, b) => (b!.at < a!.at ? b : a))!
  const when = new Intl.DateTimeFormat(locale, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  }).format(new Date(soonest.at))
  return soonest.auto
    ? t('{agent} は {when} に自動で再開します', { agent: soonest.agentLabel, when })
    : t('{agent} の使用量は {when} にリセットされます', { agent: soonest.agentLabel, when })
}
