/**
 * Batch BB (AZ-F1): the usage-limit dock's words and phases, ported
 * from Orca's native-chat usage-limit row (its
 * native-chat-usage-limit-row-words). Orca's card sits joined to the
 * composer while the open conversation's latest turn stopped at the
 * agent's usage limit; while it shows, the transcript's own limit
 * notice for that stop is suppressed.
 *
 * Manta's differences, all machinery-shaped (BENCHMARK §53): the
 * trigger is Manta's existing failure record (failures.ts usage_limit
 * + resetsAt), the auto-continue is the same-account intent main
 * already schedules (§2 — Orca's account-switch half is not ported),
 * and there is no account-switch slot, no hand-off and no
 * auto-continue settings screen, so the row's tools are the clock
 * (cancel / resume the scheduled intent) and the "…" menu's details /
 * copy-error / cancel entries only.
 */
import type { LocaleKey, LocaleVars } from './locales'

export type UsageLimitPhase = 'unknown' | 'waiting' | 'ready'

export type UsageLimitAutoState = 'scheduled' | 'cancelled' | 'none'

type Translate = (key: LocaleKey, vars?: LocaleVars) => string

/** The card's phase from the stop's reset time (Orca's row words). */
export function usageLimitPhase(
  resetsAt: string | undefined,
  now: number
): UsageLimitPhase {
  if (!resetsAt) return 'unknown'
  const at = new Date(resetsAt).getTime()
  if (Number.isNaN(at)) return 'unknown'
  return now >= at ? 'ready' : 'waiting'
}

export interface UsageLimitWords {
  title: string
  /** The faint line under the title; null in the ready phase. */
  subline: string | null
  /** The screen-reader live summary (Orca's polite live region). */
  summary: string
  /**
   * The auto-continue clock tool: its label and action. Null when the
   * stop carries no intent to cancel and none was cancelled — Orca's
   * "off" state turns a host setting on; Manta has no such setting and
   * nothing to schedule without a known reset, so the tool is absent.
   */
  autoTool: { label: string; pressed: boolean; action: 'cancel' | 'resume' } | null
  /**
   * The "…" menu's cancel entry, when it exists apart from the clock
   * tool: the ready phase's plain form (Orca shows the timed form in
   * the menu only when the auto time differs from the manual one —
   * Manta's intent always fires at the reset, so it never does).
   */
  menuCancelLabel: string | null
}

export interface UsageLimitWordsInput {
  phase: UsageLimitPhase
  autoState: UsageLimitAutoState
  /** The agent's display name ("Claude Code"). */
  agentLabel: string
  /** The stop's reset time (ISO), when the failure carried one. */
  resetsAt?: string
  /** The scheduled intent's fire time (ISO), when one is pending. */
  autoAt?: string
  /** Render an ISO time in the reader's clock (the renderer's formatResetAt). */
  formatTime: (iso: string) => string
  /** Whether an ISO time falls on the reader's today. */
  isToday: (iso: string) => boolean
  t: Translate
}

function autoLine(input: UsageLimitWordsInput): string | null {
  if (input.autoState !== 'scheduled' || !input.autoAt) return null
  return input.isToday(input.autoAt)
    ? input.t('{time} に自動再開', { time: input.formatTime(input.autoAt) })
    : input.t('{date} に自動再開', { date: input.formatTime(input.autoAt) })
}

function backLine(input: UsageLimitWordsInput): string | null {
  if (!input.resetsAt) return null
  return input.isToday(input.resetsAt)
    ? input.t('{time} に利用可能', { time: input.formatTime(input.resetsAt) })
    : input.t('{date} に利用可能', { date: input.formatTime(input.resetsAt) })
}

export function usageLimitWords(input: UsageLimitWordsInput): UsageLimitWords {
  const { phase, autoState, t } = input
  const auto = autoLine(input)
  const back = backLine(input)
  const title =
    phase === 'ready'
      ? t('{agent} の利用枠が回復しました', { agent: input.agentLabel })
      : t('{agent} が上限に達しました', { agent: input.agentLabel })
  const subline = phase === 'ready' ? null : (auto ?? back)
  const sentence = t('{agent} が使用量の上限に達しました。', {
    agent: input.agentLabel
  })
  const summary =
    phase === 'ready'
      ? title
      : autoState === 'scheduled' && auto
        ? `${sentence} ${auto}`
        : autoState === 'cancelled'
          ? `${sentence} ${t('自動では続行しません')}`
          : back
            ? `${sentence} ${back}`
            : sentence
  const autoTool: UsageLimitWords['autoTool'] =
    autoState === 'scheduled' && input.autoAt
      ? {
          label: t('{time} に続行しない', {
            time: input.formatTime(input.autoAt)
          }),
          pressed: true,
          action: 'cancel'
        }
      : autoState === 'cancelled'
        ? { label: t('自動では続行しません'), pressed: false, action: 'resume' }
        : null
  const menuCancelLabel =
    autoState === 'scheduled' && phase === 'ready'
      ? t('自動で再開しない')
      : null
  return { title, subline, summary, autoTool, menuCancelLabel }
}

/**
 * The text the "…" menu's copy-error entry puts on the clipboard:
 * Orca copies its composed notice text; Manta's is the failure
 * sentence, the reset line when known, and the failure's own message.
 */
export function usageLimitCopyText(input: UsageLimitWordsInput): string {
  const parts = [
    input.t('{agent} が使用量の上限に達しました。', {
      agent: input.agentLabel
    })
  ]
  const back = backLine(input)
  if (back) parts.push(back)
  return parts.join('\n')
}
