import { Fragment, useCallback, useContext, useEffect, useId, useRef, useState } from 'react'
import { ArrowUpDown, Check, ChevronRight, Coffee, Download, RefreshCw } from 'lucide-react'
import {
  formatCreditCount,
  formatStripResetDuration,
  formatStripWindowLabel,
  formatUsageCurrency,
  getDisplayedUsagePercentage,
  getUsageHealthTone,
  usageBarClass,
  usageNeedsRefresh,
  type UsageBarTone,
  type UsagePercentageDisplay
} from '@shared/usage-display'
import {
  usagePoolWindowHot,
  usageStripCompactLabel,
  usageStripHeadline,
  usageStripVerboseSections,
  usageWindowSections
} from '@shared/usage-strip'
import { Popover, PopoverContent, PopoverTrigger } from '@renderer/components/ui/popover'
import { cn } from '@renderer/lib/class-names'
import { t as translate } from '@renderer/lib/i18n'
import type {
  AccountSummary,
  AccountUsage,
  UsageWindow,
  AgentKind,
  BotSummary,
  HostIntegration
} from '@renderer/types'
import { agentLabel, AGENT_KINDS } from '@renderer/lib/agent-permissions'
import { UsageDisplayContext } from '@renderer/lib/app-contexts'

/**
 * One account in the settings Accounts page, on Orca's AccountCard
 * anatomy: name + runtime tag (+ an attention tag when signed out),
 * the identity line under it, and the sign-in action on the right.
 * Manta has no "active account" state to mark — accounts are only
 * referenced by bots — so the card's states are signed-in and
 * needs-sign-in only (map adaptation A10).
 */
/**
 * The remaining time until an ISO instant, in Orca's compact
 * duration form (batch AN; its formatResetDuration floors to whole
 * units: "47m", "3h 54m", "6d 7h" — the label a usage window
 * carries next to its percent). A passed reset reads as the now
 * word, as Orca's does.
 */
function usageResetDuration(resetsAt: string | null, now: number): string | null {
  if (!resetsAt) return null
  const ms = Date.parse(resetsAt) - now
  if (!Number.isFinite(ms)) return null
  if (ms <= 0) return translate('今')
  const minutes = Math.floor(ms / 60_000)
  if (minutes < 60) {
    return translate('{durationMinutes}分', { durationMinutes: Math.max(1, minutes) })
  }
  const hours = Math.floor(minutes / 60)
  if (hours < 24) {
    const rest = minutes % 60
    return rest > 0
      ? translate('{durationHours}時間{durationMinutes}分', {
          durationHours: hours,
          durationMinutes: rest
        })
      : translate('{durationHours}時間', { durationHours: hours })
  }
  const days = Math.floor(hours / 24)
  const restHours = hours % 24
  return restHours > 0
    ? translate('{durationDays}日{durationHours}時間', {
        durationDays: days,
        durationHours: restHours
      })
    : translate('{durationDays}日', { durationDays: days })
}

/**
 * The strip's own countdown (batch BR): Orca labels a strip
 * segment by the compact Latin duration ("4h 23m", "1d 21h") —
 * the long localized form above belongs to the roster and
 * details captions, not the strip. A valid reset at or past
 * reads 'now' (Orca's formatResetDuration); no reset at all
 * answers null and the segment falls back to the window's short
 * length label.
 */
function usageStripResetDuration(resetsAt: string | null, now: number): string | null {
  if (resetsAt === null) return null
  const at = Date.parse(resetsAt)
  if (Number.isNaN(at)) return null
  return formatStripResetDuration(at - now)
}

/**
 * A strip segment's fallback label when the window names no
 * reset (Orca's formatSectionWindowLabel → formatWindowLabel):
 * the window's length in short form ('5h', the localized week
 * word) when its length is known, else the provider's own label.
 */
function usageStripWindowFallback(window: UsageWindow): string {
  if (typeof window.windowMinutes === 'number' && window.windowMinutes > 0) {
    return formatStripWindowLabel(window.windowMinutes, translate('週'))
  }
  return window.label
}

/**
 * One usage window as the strip and the account menu speak it
 * (batch AN, Orca's status-bar section form): the used percent and
 * the window's OWN reset duration — "72% 1h 53m" — with the
 * window's name standing in only when the provider names no reset.
 * Every window gets its segment; no window's reset stands in for
 * another's. A window with no percent (a session announcement that
 * carried none) speaks its label and status instead, with its
 * duration while the reset is still ahead.
 */
function usageWindowSegment(
  window: UsageWindow,
  now: number,
  display: UsagePercentageDisplay
): string {
  const duration = usageStripResetDuration(window.resetsAt, now)
  if (window.usedPercent !== null) {
    return `${getDisplayedUsagePercentage(window.usedPercent, display)}% ${duration ?? usageStripWindowFallback(window)}`
  }
  const status =
    window.status === 'rejected'
      ? translate('上限に達しています')
      : (window.status ?? '')
  const ahead =
    window.resetsAt !== null && Date.parse(window.resetsAt) > now ? duration : null
  return [window.label, status, ahead].filter(Boolean).join(' ')
}

/**
 * The provider glyphs (batch AY; Orca's ProviderIcon — the Claude
 * and OpenAI marks ported verbatim from provider-icons.tsx, MIT).
 * Orca's Antigravity mark is a raster favicon; Manta draws the
 * Gemini sparkle as a vector in its place.
 *
 * `colored` is the bottom usage strip's owner-requested variant
 * (2026-12-13): Orca colors neither mark here — its OpenAI glyph
 * is currentColor and only its Antigravity favicon is a color
 * raster — and Manta has no color raster for either, so the strip
 * alone gets a teal OpenAI mark and a blue-to-purple Gemini
 * gradient, each readable on light and dark chrome. Every other
 * surface keeps the monochrome glyphs above.
 */
export function ProviderIcon(props: {
  provider: AgentKind
  size?: number
  colored?: boolean
}): React.JSX.Element {
  const size = props.size ?? 13
  const geminiGradientId = `manta-gemini-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  if (props.provider === 'codex') {
    return (
      <svg
        fill="currentColor"
        fillRule="evenodd"
        height={size}
        width={size}
        viewBox="0 0 24 24"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        data-usage-icon={props.colored ? 'openai-teal' : undefined}
        className={
          props.colored
            ? 'shrink-0 text-teal-700 dark:text-teal-300'
            : 'shrink-0'
        }
      >
        <path d="M9.205 8.658v-2.26c0-.19.072-.333.238-.428l4.543-2.616c.619-.357 1.356-.523 2.117-.523 2.854 0 4.662 2.212 4.662 4.566 0 .167 0 .357-.024.547l-4.71-2.759a.797.797 0 00-.856 0l-5.97 3.473zm10.609 8.8V12.06c0-.333-.143-.57-.429-.737l-5.97-3.473 1.95-1.118a.433.433 0 01.476 0l4.543 2.617c1.309.76 2.189 2.378 2.189 3.948 0 1.808-1.07 3.473-2.76 4.163zM7.802 12.703l-1.95-1.142c-.167-.095-.239-.238-.239-.428V5.899c0-2.545 1.95-4.472 4.591-4.472 1 0 1.927.333 2.712.928L8.23 5.067c-.285.166-.428.404-.428.737v6.898zM12 15.128l-2.795-1.57v-3.33L12 8.658l2.795 1.57v3.33L12 15.128zm1.796 7.23c-1 0-1.927-.332-2.712-.927l4.686-2.712c.285-.166.428-.404.428-.737v-6.898l1.974 1.142c.167.095.238.238.238.428v5.233c0 2.545-1.974 4.472-4.614 4.472zm-5.637-5.303l-4.544-2.617c-1.308-.761-2.188-2.378-2.188-3.948A4.482 4.482 0 014.21 6.327v5.423c0 .333.143.571.428.738l5.947 3.449-1.95 1.118a.432.432 0 01-.476 0zm-.262 3.9c-2.688 0-4.662-2.021-4.662-4.519 0-.19.024-.38.047-.57l4.686 2.71c.286.167.571.167.856 0l5.97-3.448v2.26c0 .19-.07.333-.237.428l-4.543 2.616c-.619.357-1.356.523-2.117.523zm5.899 2.83a5.947 5.947 0 005.827-4.756C22.287 18.339 24 15.84 24 13.296c0-1.665-.713-3.282-1.998-4.448.119-.5.19-.999.19-1.498 0-3.401-2.759-5.947-5.946-5.947-.642 0-1.26.095-1.88.31A5.962 5.962 0 0010.205 0a5.947 5.947 0 00-5.827 4.757C1.713 5.447 0 7.945 0 10.49c0 1.666.713 3.283 1.998 4.448-.119.5-.19 1-.19 1.499 0 3.401 2.759 5.946 5.946 5.946.642 0 1.26-.095 1.88-.309a5.96 5.96 0 004.162 1.713z" />
      </svg>
    )
  }
  if (props.provider === 'opencode-go') return <span aria-hidden>Go</span>
  if (props.provider === 'antigravity') {
    return (
      <svg
        fill="currentColor"
        height={size}
        width={size}
        viewBox="0 0 24 24"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        data-usage-icon={props.colored ? 'gemini-gradient' : undefined}
        className="shrink-0"
      >
        {props.colored && (
          <defs>
            <linearGradient id={geminiGradientId} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#4285F4" />
              <stop offset="100%" stopColor="#9B72CB" />
            </linearGradient>
          </defs>
        )}
        <path
          fill={props.colored ? `url(#${geminiGradientId})` : 'currentColor'}
          d="M12 1l2.5 8.5L23 12l-8.5 2.5L12 23l-2.5-8.5L1 12l8.5-2.5L12 1z"
        />
      </svg>
    )
  }
  return (
    <svg
      height={size}
      width={size}
      viewBox="0 0 24 24"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className="shrink-0"
    >
      <path
        d="M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 01-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z"
        fill="#D97757"
        fillRule="nonzero"
      />
    </svg>
  )
}

/**
 * One usage bar (batch AY; Orca's UsageBar). The track stays
 * neutral; the fill is the DISPLAYED percent, while its COLOR is
 * the tone's business: 'plain' (the default — muted grey) on every
 * surface except a provider's details card, which passes 'health'
 * and colors the fill by the RAW used percent. The saturated
 * green/amber fills Manta used to give the strip and the popover
 * at every level were never Orca's (BENCHMARK §51).
 */
function UsageBar(props: {
  usedPercent: number
  display: UsagePercentageDisplay
  tone?: UsageBarTone
  className?: string
  trackClassName?: string
}): React.JSX.Element {
  return (
    <span
      data-usage-bar
      className={cn(
        'block overflow-hidden rounded-full',
        props.trackClassName ?? 'bg-muted',
        props.className
      )}
    >
      <span
        className={cn(
          'block h-full rounded-full transition-all duration-300',
          usageBarClass(props.usedPercent, props.tone ?? 'plain')
        )}
        style={{
          width: `${getDisplayedUsagePercentage(props.usedPercent, props.display)}%`
        }}
      />
    </span>
  )
}

/** A window's consumption as surfaces rank it: a rejection reads as spent. */
function usageEffectivePercent(window: UsageWindow): number | null {
  if (window.status === 'rejected') return 100
  return window.usedPercent
}

/**
 * The tightest window of a reading (batch AY; Orca's
 * getTightestUsageSection): the most-consumed window, ranked by
 * the RAW used percent even when the display reads remaining.
 * `primaryOnly` skips scoped (per-model) windows — the roster
 * headline's scope; the strip's mini bar ranks every window.
 */
function usageTightestWindow(
  usage: AccountUsage,
  primaryOnly: boolean
): UsageWindow | null {
  let best: UsageWindow | null = null
  let bestPercent = -1
  for (const window of usage.windows) {
    if (primaryOnly && window.scoped) continue
    const percent = usageEffectivePercent(window)
    if (percent === null) continue
    if (percent > bestPercent) {
      best = window
      bestPercent = percent
    }
  }
  return best
}

/** The most-consumed scoped window at or above 90% (Orca's urgent scoped flag). */
function usageUrgentScopedWindow(usage: AccountUsage): UsageWindow | null {
  let best: UsageWindow | null = null
  let bestPercent = -1
  for (const window of usage.windows) {
    if (!window.scoped) continue
    const percent = usageEffectivePercent(window)
    if (percent === null || percent < 90) continue
    if (percent > bestPercent) {
      best = window
      bestPercent = percent
    }
  }
  return best
}

/**
 * The collapsed verbose row's metric line (batch AY; Orca's
 * DetailMetric row in UsageRosterPanel): one inline mini segment
 * per window — a small label, a 28×5 PLAIN bar, the value — never
 * the full-width labeled bars batch AQ rendered here. What the
 * 詳細/コンパクト tabs switch is exactly this: verbose carries
 * these metrics under the name; compact carries the one-line
 * summary at the header's right (UsageRowSummary).
 */
function UsageDetailMetrics(props: {
  usage: AccountUsage
  display: UsagePercentageDisplay
}): React.JSX.Element {
  return (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
      {usageWindowSections(props.usage.windows).map((window) => {
        // Only a REPORTED percent becomes a metric: a rejection
        // announcement that carried none must not fabricate a
        // number here (its state reads in the details body).
        if (window.usedPercent === null) return null
        const percent = window.usedPercent
        return (
          <span key={window.label} className="flex shrink-0 items-center gap-1.5">
            <span className="text-[10px] text-muted-foreground">
              {usageRosterWindowLabel(window)}
            </span>
            <UsageBar
              usedPercent={percent}
              display={props.display}
              className="h-[5px] w-7"
            />
            <span className="text-[11px] tabular-nums">
              {getDisplayedUsagePercentage(percent, props.display)}%
            </span>
          </span>
        )
      })}
    </div>
  )
}

/**
 * The compact row's right-aligned summary (batch AY; Orca's
 * UsageRosterRowSummary): the headline window's reset label — or,
 * while the headline is not itself urgent, the urgent scoped
 * window's flag — then the headline's PLAIN bar and value. The
 * headline is the tightest PRIMARY window; scoped windows never
 * stand in for it.
 */
function UsageRowSummary(props: {
  usage: AccountUsage
  now: number
  display: UsagePercentageDisplay
}): React.JSX.Element | null {
  const { usage, now, display } = props
  const headline = usageTightestWindow(usage, true)
  if (!headline) return null
  if (headline.usedPercent === null) {
    // A rejection that reported no percent: the summary carries
    // the state, never an invented number.
    return (
      <span className="ml-auto shrink-0 text-[11px] text-muted-foreground">
        {headline.status === 'rejected'
          ? translate('上限に達しています')
          : (headline.status ?? '')}
      </span>
    )
  }
  const headlinePercent = usageEffectivePercent(headline) ?? 0
  const scoped =
    getUsageHealthTone(headlinePercent) !== 'urgent'
      ? usageUrgentScopedWindow(usage)
      : null
  const resetDuration =
    !scoped && headline.resetsAt !== null && Date.parse(headline.resetsAt) > now
      ? usageResetDuration(headline.resetsAt, now)
      : null
  return (
    <span className="ml-auto flex shrink-0 items-center gap-2">
      {scoped ? (
        <span className="shrink-0 text-2xs tabular-nums text-muted-foreground">
          {scoped.label}{' '}
          {getDisplayedUsagePercentage(usageEffectivePercent(scoped) ?? 0, display)}%
        </span>
      ) : resetDuration ? (
        <span className="shrink-0 text-2xs text-muted-foreground">{resetDuration}</span>
      ) : null}
      <UsageBar
        usedPercent={headlinePercent}
        display={display}
        className="h-[5px] w-[30px]"
      />
      <span className="w-9 shrink-0 text-right text-[12px] font-medium tabular-nums">
        {getDisplayedUsagePercentage(headlinePercent, display)}%
      </span>
    </span>
  )
}

/**
 * One account's details form (batch AY; Orca's ProviderPanel —
 * the provider details card the roster row drills into, and the
 * shape Settings → Accounts' UsageBlock shares): the reset-credit
 * block under the identity (the available count and the next
 * expiry, Orca's sentence form), then one section per window —
 * the label with its own reset caption, the value, and a
 * full-width HEALTH bar under it (this card is the one surface
 * whose fills are colored, by the raw used percent) — then the
 * pay-as-you-go credits section, whose balance renders through
 * formatCreditCount ("61,555"), never as the raw decimal the
 * app-server sent. The consume action Orca puts next to the
 * credits is NOT here: spending a reset credit is the owner's
 * call, never a surface default (BENCHMARK §42, OWNER-DECISION).
 */
function UsageDetailsBody(props: {
  usage: AccountUsage
  now: number
  display: UsagePercentageDisplay
  /** The bar track: the popover's panel takes Orca's bg-muted; a card-embedded block takes bg-foreground/10. */
  trackClassName?: string
}): React.JSX.Element {
  const { usage, now, display } = props
  const creditExpiry =
    usage.resetCreditExpiresAt !== null
      ? usageResetDuration(usage.resetCreditExpiresAt, now)
      : null
  return (
    <div className="flex flex-col gap-3">
      {(usage.resetCredits !== null || creditExpiry !== null) && (
        <div className="text-[11px] leading-4 text-muted-foreground">
          {usage.resetCredits !== null && (
            <div>
              {translate('レート制限リセットが{count}回利用可能', {
                count: usage.resetCredits
              })}
            </div>
          )}
          {creditExpiry !== null && (
            <div className="text-muted-foreground/80">
              {translate('次は {duration} 後に期限切れ', { duration: creditExpiry })}
            </div>
          )}
        </div>
      )}
      {usageWindowSections(usage.windows).map((window) => {
        const percent = usageEffectivePercent(window)
        const caption =
          window.resetsAt !== null && Date.parse(window.resetsAt) > now
            ? usageResetDuration(window.resetsAt, now)
            : null
        return (
          <div key={window.label} className="space-y-1.5">
            <div className="flex items-baseline justify-between gap-2">
              <span className="min-w-0 truncate">
                <span className="font-semibold text-foreground">
                  {usageDetailsWindowLabel(window)}
                </span>
                {caption ? (
                  <span className="text-muted-foreground">
                    {' · '}
                    {translate('{duration}後にリセット', { duration: caption })}
                  </span>
                ) : null}
              </span>
              <span className="shrink-0 font-semibold text-foreground tabular-nums">
                {window.status === 'rejected'
                  ? translate('上限に達しています')
                  : percent !== null
                    ? `${getDisplayedUsagePercentage(percent, display)}%`
                    : (window.status ?? '')}
              </span>
            </div>
            {percent !== null && (
              <UsageBar
                usedPercent={percent}
                display={display}
                tone="health"
                className="h-[6px] w-full"
                trackClassName={props.trackClassName}
              />
            )}
          </div>
        )
      })}
      {usage.creditBalance !== null && (
        <div className="space-y-1">
          <div className="font-medium text-foreground">{translate('クレジット')}</div>
          <div className="text-muted-foreground">
            {usage.creditBalance.unlimited
              ? translate('無制限')
              : translate('利用可能 {amount} クレジット', {
                  amount: formatCreditCount(usage.creditBalance.amount)
                })}
          </div>
        </div>
      )}
      {usage.spendBalance !== null && (
        <UsageSpendSection
          spend={usage.spendBalance}
          display={display}
          trackClassName={props.trackClassName}
        />
      )}
    </div>
  )
}

/**
 * A details section's window name (batch BR): Orca's details card
 * names the two primary windows by their short forms — '5h' and
 * the localized full week word ('Weekly' / '毎週') — while a
 * scoped or provider-named window keeps the label it was read
 * with. The main-side labels stay the long forms; only this
 * card's rendering shortens.
 */
function usageDetailsWindowLabel(window: UsageWindow): string {
  if (!window.scoped && window.windowMinutes === 300) return '5h'
  if (!window.scoped && window.windowMinutes === 10080) return translate('毎週')
  return window.label
}

/**
 * A roster metric's window name (batch BR): the roster's compact
 * sibling of the details label — '5h' and the single-character
 * week word ('wk' / '週'), Orca's shortUsageLabel forms.
 */
function usageRosterWindowLabel(window: UsageWindow): string {
  if (!window.scoped && window.windowMinutes === 300) return '5h'
  if (!window.scoped && window.windowMinutes === 10080) return translate('週')
  return window.label
}

/**
 * Claude's pay-as-you-go spend in the details card (batch BR;
 * Orca's ProviderExtraUsageSection currency form): the section
 * label, the spend bar FIRST (plain grey below the warning line —
 * money spent against a cap is not health, so no green; yellow
 * from 80%, red from 90%, keyed to the raw spent percent), then
 * "{spent} / {limit}" on the left and the display-side percent
 * on the right. A read that named only a balance renders the
 * uncapped line instead.
 */
function UsageSpendSection(props: {
  spend: NonNullable<AccountUsage['spendBalance']>
  display: UsagePercentageDisplay
  trackClassName?: string
}): React.JSX.Element {
  const { spend, display } = props
  const capped = spend.limit !== null && spend.spent !== null && spend.percent !== null
  return (
    <div className="space-y-1.5">
      <div className="font-medium text-foreground">{translate('利用クレジット')}</div>
      {capped ? (
        <>
          <UsageBar
            usedPercent={spend.percent as number}
            display={display}
            tone="spend"
            className="h-[6px] w-full"
            trackClassName={props.trackClassName}
          />
          <div className="flex items-baseline justify-between gap-2 text-muted-foreground">
            <span className="tabular-nums">
              {formatUsageCurrency(spend.spent as number, spend.currency)}
              {' / '}
              {formatUsageCurrency(spend.limit as number, spend.currency)}
            </span>
            <span className="shrink-0 tabular-nums">
              {usageUnitLabel(display)}{' '}
              {getDisplayedUsagePercentage(spend.percent as number, display)}%
            </span>
          </div>
          {spend.balance !== null && (
            <div className="text-muted-foreground/80">
              {translate('残高 {amount}', {
                amount: formatUsageCurrency(spend.balance, spend.currency)
              })}
            </div>
          )}
        </>
      ) : spend.balance !== null ? (
        <div className="text-muted-foreground">
          {translate('{amount} が利用可能', {
            amount: formatUsageCurrency(spend.balance, spend.currency)
          })}
        </div>
      ) : spend.limit !== null ? (
        <div className="text-muted-foreground">
          {translate('上限 {amount}', {
            amount: formatUsageCurrency(spend.limit, spend.currency)
          })}
        </div>
      ) : null}
    </div>
  )
}

/**
 * One account's proactive usage (D6; Orca's usage-tracking shape):
 * each plan window with its used percentage and its own reset
 * duration, the provider's own status where it reports one, and
 * Orca's details health tones on the bars (emerald / yellow from
 * 80% / red from 90%). `compact` renders the header menu's one
 * line — every window's segment, the strip's form (batch AN).
 */
export function UsageBlock(props: {
  provider: AgentKind
  account: string
  compact?: boolean
}): React.JSX.Element | null {
  const { display } = useContext(UsageDisplayContext)
  const [usage, setUsage] = useState<AccountUsage | null>(null)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    let live = true
    window.manta
      .getAccountUsage(props.provider, props.account)
      .then((next) => {
        if (live) setUsage(next)
      })
      .catch(() => {
        if (live) setUsage(null)
      })
    return () => {
      live = false
    }
  }, [props.provider, props.account])
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [])
  if (!usage) return null
  if (props.compact) {
    // Batch AN: the menu's one line carries every window's own
    // segment (percent + its reset duration), the strip's form —
    // not the worst percent with some other window's reset.
    // Batch AY: the text itself stays uncolored at every level —
    // Orca colors no usage text outside the details card's bars.
    if (usage.windows.length === 0) return null
    return (
      <span>
        {usageWindowSections(usage.windows)
          .map((window) => usageWindowSegment(window, now, display))
          .join(' · ')}
      </span>
    )
  }
  return (
    <div className="flex flex-col gap-1 pt-1">
      {usage.source === 'unavailable' && (
        <span className="text-2xs leading-4 text-muted-foreground">
          {usage.error ?? translate('このプロバイダーには使用量の読み取りがありません')}</span>
      )}
      {usage.source === 'error' && (
        <span className="text-2xs leading-4 text-destructive">
          {translate('使用量を取得できませんでした')}{usage.error ? translate('：{error}', { error: usage.error }) : ''}
        </span>
      )}
      {usage.source === 'session' && usage.windows.length === 0 && (
        <span className="text-2xs leading-4 text-muted-foreground">
          {translate('使用量はまだ取得できていません（会話すると更新されます）')}</span>
      )}
      <UsageDetailsBody
        usage={usage}
        now={now}
        display={display}
        trackClassName="bg-foreground/10"
      />
      <button
        type="button"
        className="self-start text-2xs leading-4 text-muted-foreground underline-offset-2 hover:underline"
        onClick={() => {
          window.manta
            .getAccountUsage(props.provider, props.account, true)
            .then(setUsage)
            .catch(() => {})
        }}
      >
        {translate('使用量を更新')}</button>
    </div>
  )
}

/**
 * The usage roster (batch AQ): EVERY account's usage, through the
 * same per-account read UsageBlock uses. Batch T/AN's strip showed
 * only the selected bot's account; the owner's real-machine
 * comparison (2026-12-08) proved Orca's strip is account-global —
 * and a single-account fixture could not tell the two scopes
 * apart. Entries are ordered by provider (picker order), then by
 * the accounts list's own order. A read that itself fails answers
 * as an error entry, never a stuck spinner.
 */
interface UsageRosterEntry {
  account: AccountSummary
  usage: AccountUsage
}

function useUsageRoster(refreshKey: string): {
  entries: UsageRosterEntry[] | null
  refreshing: boolean
  refresh: (force: boolean) => void
  /** Force-read ONE account and patch its entry (batch BN-5 §1). */
  refreshAccount: (provider: AgentKind, name: string) => Promise<void>
  now: number
} {
  const [entries, setEntries] = useState<UsageRosterEntry[] | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const load = useCallback((force: boolean) => {
    setRefreshing(true)
    void window.manta
      .listAccounts()
      .then((accounts) => {
        const ordered = [...accounts].sort(
          (a, b) => AGENT_KINDS.indexOf(a.provider) - AGENT_KINDS.indexOf(b.provider)
        )
        // The account identities (labels included) land at once,
        // carrying each account's previous reading until its fresh
        // one resolves — a rename shows immediately, and one slow
        // read never holds the whole roster back.
        setEntries((previous) => {
          const before = new Map(
            (previous ?? []).map((entry) => [
              `${entry.account.provider}/${entry.account.name}`,
              entry.usage
            ])
          )
          return ordered.map((account) => ({
            account,
            usage: before.get(`${account.provider}/${account.name}`) ?? {
              provider: account.provider,
              account: account.name,
              readAt: new Date().toISOString(),
              source: 'session',
              windows: [],
              plan: null,
              resetCredits: null,
              resetCreditExpiresAt: null,
              creditBalance: null,
              spendBalance: null,
              error: null
            }
          }))
        })
        let pending = ordered.length
        if (pending === 0) setRefreshing(false)
        for (const account of ordered) {
          window.manta
            .getAccountUsage(account.provider, account.name, force)
            .catch(
              (): AccountUsage => ({
                provider: account.provider,
                account: account.name,
                readAt: new Date().toISOString(),
                source: 'error',
                windows: [],
                plan: null,
                resetCredits: null,
                resetCreditExpiresAt: null,
                creditBalance: null,
                spendBalance: null,
                error: null
              })
            )
            .then((usage) => {
              setEntries((current) =>
                (current ?? []).map((entry) =>
                  entry.account.provider === account.provider &&
                  entry.account.name === account.name
                    ? { account: entry.account, usage }
                    : entry
                )
              )
              pending -= 1
              if (pending === 0) setRefreshing(false)
            })
        }
      })
      .catch(() => setRefreshing(false))
  }, [])
  useEffect(() => {
    load(false)
    const timer = setInterval(() => load(false), 60_000)
    return () => clearInterval(timer)
  }, [load])
  // A rename of the current bot's account (its label is part of
  // the key) re-reads the roster at once instead of waiting out
  // the cadence — the strip names accounts by their labels.
  const firstKey = useRef(refreshKey)
  useEffect(() => {
    if (firstKey.current === refreshKey) return
    firstKey.current = refreshKey
    load(false)
  }, [refreshKey, load])
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [])
  const refreshAccount = useCallback(
    async (provider: AgentKind, name: string): Promise<void> => {
      const usage = await window.manta
        .getAccountUsage(provider, name, true)
        .catch(
          (): AccountUsage => ({
            provider,
            account: name,
            readAt: new Date().toISOString(),
            source: 'error',
            windows: [],
            plan: null,
            resetCredits: null,
            resetCreditExpiresAt: null,
            creditBalance: null,
            spendBalance: null,
            error: null
          })
        )
      setEntries((current) =>
        (current ?? []).map((entry) =>
          entry.account.provider === provider && entry.account.name === name
            ? { account: entry.account, usage }
            : entry
        )
      )
    },
    []
  )
  return { entries, refreshing, refresh: load, refreshAccount, now }
}

/** The unit label at the strip's left edge (Orca's UsageUnitLabel):
 * it names what the percentages count — 使用済み or 残り. */
function usageUnitLabel(display: UsagePercentageDisplay): string {
  return display === 'used' ? translate('使用済み') : translate('残り')
}

/**
 * One window's strip segment text (batch AY; Orca's WindowLabel):
 * the percent and, in the verbose density, the window's own reset
 * duration (or its name when the provider names no reset). The
 * compact density renders the value alone, bright with its unit
 * smaller and faded — Orca's compact headline label is empty
 * (batch AZ). Neither form colors the text — Orca's strip carries
 * no amber at any level (the ≥80% rule there drives chip
 * retention under width pressure, a layout Manta does not have).
 */
function UsageStripSegmentText(props: {
  window: UsageWindow
  now: number
  display: UsagePercentageDisplay
  compact: boolean
  /** The compact headline's standing label (batch BK; Orca's named-bucket rule). */
  compactLabel?: string
}): React.JSX.Element {
  const { window, now, display } = props
  // The percent form needs a REPORTED percent; a percent-less
  // window (a bare status announcement) keeps the text form.
  const percent = window.usedPercent
  if (percent === null) {
    return (
      <span className="tabular-nums">{usageWindowSegment(window, now, display)}</span>
    )
  }
  const duration = usageStripResetDuration(window.resetsAt, now)
  const rest = duration ?? usageStripWindowFallback(window)
  const shown = getDisplayedUsagePercentage(percent, display)
  if (!props.compact) {
    return <span className="tabular-nums">{`${shown}% ${rest}`}</span>
  }
  // Batch AZ: Orca's compact headline section carries an EMPTY label
  // for time windows ("Compact shows the percent only; reset
  // countdowns live in the tooltip") — the compact strip segment is
  // the percent alone, no duration, no window name. Batch BK: a
  // pool-bucket headline is the one exception — Orca names it by
  // its roster label ("Gemini wk"), standing first in muted text.
  return (
    <span className="tabular-nums">
      {props.compactLabel ? (
        <span className="text-muted-foreground">{`${props.compactLabel} `}</span>
      ) : null}
      <span className="text-foreground">
        {shown}
        <span className="text-[0.82em] opacity-70">%</span>
      </span>
    </span>
  )
}

/**
 * One account's strip segment group (batch AY; Orca's
 * ProviderSegment anatomy): the PROVIDER ICON leads (12px) — no
 * provider or account name text at all when the provider has a
 * single account in the roster; the account's own label joins
 * only when a second account of the same provider must be told
 * apart (Orca's strip carries one segment per provider — its
 * active account — and tells accounts apart by label in its
 * account rows; Manta's account-global strip keeps every account
 * and borrows that label for exactly the multi-account case).
 * Then, in the verbose density, ONE mini bar for the headline
 * window (48×6, PLAIN fill — the strip is never colored, at any
 * level) and every window's own segment joined by '·'; the
 * compact density keeps only the headline percent (batch AZ).
 * The segment form follows the popover's density mode, as Orca's
 * StatusBarUsageMode drives both surfaces. Batch AN/AQ's amber
 * bar and amber text here are superseded (BENCHMARK §51).
 * Batch BK: an account with pool buckets (Antigravity) breaks
 * the "every window's segment" rule exactly where Orca does —
 * its verbose form is the grouped pools (shared/usage-strip),
 * and its headline prefers the primary pool (BENCHMARK §63).
 */
function UsageAccountSegments(props: {
  entry: UsageRosterEntry
  now: number
  display: UsagePercentageDisplay
  mode: UsagePopoverMode
  showAccountName: boolean
  /** The strip-only Claude/GPT pool preference (owner request, 2026-12-12). */
  showAntigravityClaudeGptPool: boolean
}): React.JSX.Element {
  const { entry, now, display } = props
  const usage = entry.usage
  // Batch BK: the headline is Orca's status-bar pick
  // (usageStripHeadline): Antigravity prefers its primary pool —
  // the tightest NON-scoped window — so an exhausted third-party
  // pool never headlines over Gemini; other providers rank every
  // window. AZ/AY ranked all windows for every provider, which
  // only stayed invisible while Antigravity reported nothing.
  const headline = usageStripHeadline(entry.account.provider, usage.windows, {
    showClaudeGptPool: props.showAntigravityClaudeGptPool
  })
  // Batch AZ: the strip form follows Orca's StatusBarUsageMode for
  // real (getStatusBarUsageSections): VERBOSE renders the headline
  // mini bar plus every window's section with its reset label;
  // COMPACT (the default on both sides) renders NO bar and only the
  // headline window's percent. AY had ported the number
  // transform and the compact percent typography but kept the
  // verbose anatomy in both modes — the AZ rig's seeded-usage sweep
  // caught it, because at matched defaults Orca's strip showed a
  // bare percent where Manta showed bars and durations.
  const compact = props.mode === 'compact'
  // Batch BK: an account with pool buckets (Antigravity) renders,
  // in verbose, ONLY its pools in Orca's grouped form — the
  // rollup windows do not stand beside them, and no family name
  // repeats per window (BENCHMARK §63).
  const verbose = compact
    ? null
    : usageStripVerboseSections(usage.windows, {
        showClaudeGptPool: props.showAntigravityClaudeGptPool
      })
  return (
    <span className="flex shrink-0 items-center gap-1.5">
      <ProviderIcon provider={entry.account.provider} size={12} colored />
      {props.showAccountName && (
        <span className="text-muted-foreground">
          {entry.account.displayName ?? entry.account.name}
        </span>
      )}
      {!compact && headline && (
        <UsageBar
          usedPercent={usageEffectivePercent(headline) ?? 0}
          display={display}
          className="h-[6px] w-[48px] shrink-0"
        />
      )}
      {compact ? (
        headline && (
          <UsageStripSegmentText
            window={headline}
            now={now}
            display={display}
            compact
            compactLabel={usageStripCompactLabel(usage.windows, headline)}
          />
        )
      ) : verbose && verbose.hasPools ? (
        // A pool account whose every pool is hidden (a Claude/GPT-only
        // account with the preference off) renders no segment at all —
        // no divider, no gap item, and no fall-back to the plain form.
        verbose.pools.length > 0 ? (
        <span className="flex shrink-0 items-center gap-1.5">
          {verbose.pools.map((pool, groupIndex) => (
            <Fragment key={pool.group}>
              {groupIndex > 0 && (
                <span aria-hidden="true" className="h-3 w-px shrink-0 bg-border" />
              )}
              <span className="max-w-[120px] truncate" title={pool.group}>
                {pool.groupLabel}
              </span>
              {pool.windows.map((poolWindow, windowIndex) => {
                const percent = poolWindow.window.usedPercent
                if (percent === null) return null
                const duration = usagePoolWindowHot(poolWindow.window, now)
                  ? usageStripResetDuration(poolWindow.window.resetsAt, now)
                  : null
                const name = duration
                  ? `${poolWindow.windowName} (${duration})`
                  : poolWindow.windowName
                return (
                  <Fragment
                    key={`${poolWindow.window.label}:${poolWindow.window.windowMinutes ?? 0}`}
                  >
                    {windowIndex > 0 && <span className="text-muted-foreground">·</span>}
                    <span className="tabular-nums">
                      {`${getDisplayedUsagePercentage(percent, display)}% ${name}`.trim()}
                    </span>
                  </Fragment>
                )
              })}
            </Fragment>
          ))}
        </span>
        ) : null
      ) : (
        <span className="flex shrink-0 items-center gap-1.5">
          {usage.windows.map((window, index) => (
            <span key={window.label} className="flex shrink-0 items-center gap-1.5">
              {index > 0 && <span className="text-muted-foreground">·</span>}
              <UsageStripSegmentText
                window={window}
                now={now}
                display={display}
                compact={compact}
              />
            </span>
          ))}
        </span>
      )}
    </span>
  )
}

/**
 * The strip popover's density (Orca's StatusBarUsageMode): the
 * popover's own persisted choice, defaulting to Orca's default.
 */
type UsagePopoverMode = 'verbose' | 'compact'

const USAGE_POPOVER_MODE_KEY = 'manta.usage.popoverMode'

function storedUsagePopoverMode(): UsagePopoverMode {
  try {
    return window.localStorage.getItem(USAGE_POPOVER_MODE_KEY) === 'verbose'
      ? 'verbose'
      : 'compact'
  } catch {
    return 'compact'
  }
}

/** The soonest future reset among a usage's windows, as a caption. */
function usageSoonestResetCaption(usage: AccountUsage, now: number): string | null {
  let soonest: string | null = null
  for (const window of usage.windows) {
    if (window.resetsAt === null) continue
    if (Date.parse(window.resetsAt) <= now) continue
    if (soonest === null || window.resetsAt < soonest) soonest = window.resetsAt
  }
  if (soonest === null) return null
  const duration = usageResetDuration(soonest, now)
  return duration
    ? translate('{duration}後にリセット', { duration })
    : null
}

/**
 * One account's row in the usage popover (batch AY; Orca's
 * UsageRow, converged onto Manta's account-first roster): the
 * provider icon in its bordered chip, the name (agent · plan,
 * plus the account's own label only when the provider has a
 * second account to tell apart — the strip's rule), the current
 * bot's account checked (batch AQ's mapping of Orca's
 * active-account mark), then the mode's own body: verbose carries
 * the soonest-reset caption in the header and the inline metric
 * line under the name; compact carries the one-line summary at
 * the header's right. A row with details EXPANDS in place on
 * click — Orca drills into the provider details submenu; the
 * popover's in-place form shows the same ProviderPanel body
 * (UsageDetailsBody) under the row, chevron turned down. An
 * account whose read failed shows Orca's unfetchable row: the
 * plain fact plus a sign-in action.
 */
function UsagePopoverRow(props: {
  entry: UsageRosterEntry
  bot: BotSummary
  now: number
  display: UsagePercentageDisplay
  mode: UsagePopoverMode
  showAccountName: boolean
  onSignInAccount: (account: AccountSummary) => void
  onRefreshAccount: (provider: AgentKind, name: string) => Promise<void>
}): React.JSX.Element {
  const { entry, now, display, mode } = props
  const usage = entry.usage
  const [expanded, setExpanded] = useState(false)
  const [rowRefreshing, setRowRefreshing] = useState(false)
  // A stale reading carries its own refresh (batch BN-5, cluster
  // C §1; Orca's per-row refresh): a window at its limit, or past
  // the reset it names. It force-reads this account alone.
  const stale = usageNeedsRefresh(usage, now)
  const refreshRow = (): void => {
    if (rowRefreshing) return
    setRowRefreshing(true)
    void props
      .onRefreshAccount(entry.account.provider, entry.account.name)
      .finally(() => setRowRefreshing(false))
  }
  const isCurrent =
    entry.account.provider === props.bot.agent &&
    entry.account.name === props.bot.account
  const expandable =
    usage.windows.length > 0 ||
    usage.resetCredits !== null ||
    usage.creditBalance !== null ||
    usage.spendBalance !== null
  const soonest =
    mode === 'verbose' && !expanded ? usageSoonestResetCaption(usage, now) : null
  const header = (
    <>
      {isCurrent ? (
        <Check className="size-3.5 shrink-0 text-foreground" />
      ) : (
        <span className="size-3.5 shrink-0" />
      )}
      <span className="flex size-5 shrink-0 items-center justify-center rounded-md border border-border bg-secondary">
        <ProviderIcon provider={entry.account.provider} size={13} />
      </span>
      <span className="min-w-0 truncate text-[13px] font-medium text-foreground">
        {agentLabel(entry.account.provider)}
        {usage.plan ? (
          <span className="font-normal text-muted-foreground"> · {usage.plan}</span>
        ) : null}
        {props.showAccountName && (
          <span className="font-normal text-muted-foreground">
            {' '}
            · {entry.account.displayName ?? entry.account.name}
          </span>
        )}
      </span>
      {soonest && (
        <span className="shrink-0 text-[11px] text-muted-foreground">{soonest}</span>
      )}
      {mode === 'compact' && usage.windows.length > 0 && (
        <UsageRowSummary usage={usage} now={now} display={display} />
      )}
    </>
  )
  return (
    <div className="flex flex-col gap-1 px-3.5 py-2.5">
      <div className="flex w-full items-center gap-2.5">
        {expandable ? (
          <button
            type="button"
            className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
            aria-expanded={expanded}
            onClick={() => setExpanded((value) => !value)}
          >
            {header}
            <ChevronRight
              className={cn(
                'size-3.5 shrink-0 text-muted-foreground transition-transform',
                expanded && 'rotate-90'
              )}
            />
          </button>
        ) : (
          <div className="flex min-w-0 flex-1 items-center gap-2.5">{header}</div>
        )}
        {stale && (
          <button
            type="button"
            aria-label={translate('使用量を更新')}
            title={translate('使用量を更新')}
            className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
            onClick={refreshRow}
          >
            <RefreshCw size={12} className={rowRefreshing ? 'animate-spin' : ''} />
          </button>
        )}
      </div>
      {usage.source === 'unavailable' && (
        <span className="pl-[52px] text-[11px] text-muted-foreground">
          {usage.error ?? translate('このプロバイダーには使用量の読み取りがありません')}</span>
      )}
      {usage.source === 'error' && (
        <div className="flex items-center gap-2 pl-[52px]">
          <span className="min-w-0 text-[11px] break-words text-muted-foreground">
            {translate('使用量を取得できません')}</span>
          <button
            type="button"
            className="shrink-0 rounded-md border border-border bg-secondary px-2.5 py-0.5 text-xs text-foreground hover:bg-accent"
            onClick={() => props.onSignInAccount(entry.account)}
          >
            {translate('サインイン')}</button>
        </div>
      )}
      {usage.source === 'session' && usage.windows.length === 0 && (
        <span className="pl-[52px] text-[11px] text-muted-foreground">
          {translate('使用量はまだ取得できていません（会話すると更新されます）')}</span>
      )}
      {mode === 'verbose' && !expanded && usage.windows.length > 0 && (
        <div className="pl-[52px]">
          <UsageDetailMetrics usage={usage} display={display} />
        </div>
      )}
      {expanded && (
        <div className="pt-1.5 pl-[52px]">
          <div className="flex items-center gap-1 pb-2 text-[11px] text-muted-foreground">
            <span>{usageUpdatedAgo(usage.readAt, now)}</span>
            <button
              type="button"
              aria-label={translate('使用量を更新')}
              title={translate('使用量を更新')}
              className="flex size-4 items-center justify-center rounded hover:bg-accent hover:text-foreground"
              onClick={refreshRow}
            >
              <RefreshCw size={11} className={rowRefreshing ? 'animate-spin' : ''} />
            </button>
          </div>
          <UsageDetailsBody usage={usage} now={now} display={display} />
        </div>
      )}
    </div>
  )
}

/**
 * The expansion's freshness line (batch BR; Orca's formatTimeAgo +
 * 'Updated {{time}}' in provider-usage-panel.tsx): "just now"
 * under a minute, then minutes, then hours — no day form, as
 * Orca's caps there. An unreadable read time reads 未更新.
 */
function usageUpdatedAgo(readAt: string, now: number): string {
  const at = Date.parse(readAt)
  if (Number.isNaN(at)) return translate('未更新')
  const diff = now - at
  if (diff < 60_000) return translate('{time}に更新', { time: translate('たった今') })
  const mins = Math.floor(diff / 60_000)
  if (mins < 60) {
    return translate('{time}に更新', {
      time: translate('{minutes} 分前', { minutes: mins })
    })
  }
  const hours = Math.floor(mins / 60)
  return translate('{time}に更新', {
    time: translate('{hours} 時間前', { hours })
  })
}

/**
 * The usage popover (batch AQ; Orca's UsageRosterPanel): header
 * (使用量 · 全 Agent, a refresh, and the used/remaining toggle at
 * the top right — the perch Orca gives it, flipping the same host
 * setting the Appearance page edits), the 詳細/コンパクト density
 * segmented control, one row per account, and the footer. Orca's
 * other footer row （使用量の詳細と履歴） has no Manta counterpart
 * and is not rendered (BENCHMARK §42). The reset-credit consume
 * button Orca shows in its expanded Codex detail is likewise not
 * ported — OWNER-DECISION, §42.
 */
function UsagePopoverBody(props: {
  entries: UsageRosterEntry[]
  bot: BotSummary
  now: number
  refreshing: boolean
  mode: UsagePopoverMode
  onModeChange: (mode: UsagePopoverMode) => void
  providerCounts: Map<AgentKind, number>
  onRefresh: () => void
  onRefreshAccount: (provider: AgentKind, name: string) => Promise<void>
  onOpenAccounts: () => void
  onSignInAccount: (account: AccountSummary) => void
}): React.JSX.Element {
  const { display, onChangeDisplay } = useContext(UsageDisplayContext)
  const mode = props.mode
  const changeMode = props.onModeChange
  return (
    <div className="usage-popover w-full text-xs">
      <div className="flex items-center justify-between gap-2 px-3.5 pt-3 pb-2">
        <div className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
          <span className="text-[13px] font-semibold text-foreground">
            {translate('使用量')}</span>
          <span className="truncate text-[11px]">· {translate('全 Agent')}</span>
          <button
            type="button"
            aria-label={translate('使用量を更新')}
            className="flex size-5 items-center justify-center rounded hover:bg-accent hover:text-foreground"
            onClick={props.onRefresh}
          >
            <RefreshCw size={12} className={props.refreshing ? 'animate-spin' : ''} />
          </button>
        </div>
        <button
          type="button"
          className="flex shrink-0 items-center gap-1 rounded px-1 py-0.5 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
          title={
            display === 'used'
              ? translate('残りの使用量を表示')
              : translate('使用済みの使用量を表示')
          }
          aria-label={
            display === 'used'
              ? translate('残りの使用量を表示')
              : translate('使用済みの使用量を表示')
          }
          data-usage-display-toggle={display}
          onClick={() => onChangeDisplay(display === 'used' ? 'remaining' : 'used')}
        >
          {usageUnitLabel(display)}
          <ArrowUpDown className="size-3" />
        </button>
      </div>
      <div className="px-3.5 pb-2.5">
        <div className="flex rounded-lg bg-foreground/5 p-0.5">
          {(
            [
              ['verbose', translate('詳細')],
              ['compact', translate('コンパクト')]
            ] as Array<[UsagePopoverMode, string]>
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={cn(
                'flex-1 rounded-md px-2 py-1 text-[11px]',
                mode === value
                  ? 'bg-background font-medium text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              )}
              onClick={() => changeMode(value)}
            >
              {label}</button>
          ))}
        </div>
      </div>
      <div className="border-t border-border/70" />
      <div className="max-h-80 overflow-y-auto">
        {props.entries.map((entry) => (
          <UsagePopoverRow
            key={`${entry.account.provider}/${entry.account.name}`}
            entry={entry}
            bot={props.bot}
            now={props.now}
            display={display}
            mode={mode}
            showAccountName={(props.providerCounts.get(entry.account.provider) ?? 0) > 1}
            onSignInAccount={props.onSignInAccount}
            onRefreshAccount={props.onRefreshAccount}
          />
        ))}
      </div>
      <div className="border-t border-border/70" />
      <button
        type="button"
        className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-[13px] text-foreground hover:bg-accent"
        onClick={props.onOpenAccounts}
      >
        {translate('アカウントを管理...')}
        <ChevronRight size={14} className="text-muted-foreground" />
      </button>
    </div>
  )
}

/**
 * The strip's keep-awake segment (batch AQ; Orca's
 * CaffeinateStatusSegment perch): the coffee icon, lit while the
 * machine is being held awake. Orca's icon opens a mode menu;
 * Manta's mode lives on the host settings page, so the click goes
 * there — the state and its perch are Orca's, the menu is not
 * duplicated.
 */
function StripKeepAwakeButton(props: {
  onOpenHost: () => void
}): React.JSX.Element | null {
  const [integration, setIntegration] = useState<HostIntegration | null>(null)
  useEffect(() => {
    let live = true
    const load = (): void => {
      window.manta
        .getHostIntegration()
        .then((next) => {
          if (live) setIntegration(next)
        })
        .catch(() => {})
    }
    load()
    const timer = setInterval(load, 60_000)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [])
  if (!integration) return null
  const active = integration.keepAwakeActive
  return (
    <button
      type="button"
      className={cn(
        'flex shrink-0 items-center rounded p-1.5 outline-none hover:bg-accent focus-visible:ring-1 focus-visible:ring-ring',
        active ? 'text-foreground' : 'text-muted-foreground/60 hover:text-foreground'
      )}
      title={translate('スリープ防止')}
      aria-label={translate('スリープ防止')}
      onClick={props.onOpenHost}
    >
      <Coffee className="size-3.5" />
    </button>
  )
}

/**
 * The strip's update segment (batch AQ; Orca's attention-pill
 * download): the count of agent CLIs with an update available,
 * opening the host settings page where CLI updates run. App
 * updates keep their own card (batch AI) and are not counted
 * here — the pill is the CLI half of Orca's pill, at its perch.
 */
function StripCliUpdatePill(props: {
  onOpenHost: () => void
}): React.JSX.Element | null {
  const [count, setCount] = useState(0)
  useEffect(() => {
    let live = true
    const load = (): void => {
      window.manta
        .checkCliUpdates()
        .then((statuses) => {
          if (live) setCount(statuses.filter((s) => s.updateAvailable).length)
        })
        .catch(() => {})
    }
    load()
    const timer = setInterval(load, 600_000)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [])
  if (count === 0) return null
  return (
    <button
      type="button"
      className="flex shrink-0 items-center gap-1 rounded-full bg-foreground/10 px-2 py-0.5 text-2xs text-foreground outline-none hover:bg-foreground/15 focus-visible:ring-1 focus-visible:ring-ring"
      title={translate('更新があります')}
      aria-label={translate('更新があります')}
      onClick={props.onOpenHost}
    >
      <Download className="size-3" />
      {count}
    </button>
  )
}

/**
 * The bottom usage strip (batch T; account-global since batch AQ):
 * usage for EVERY signed-in account, on screen at all times under
 * the chat view — Orca's status-bar usage area at Manta's chrome
 * scale (h-8). The unit label names what the percentages count
 * （使用済み/残り， the display mode), then each readable account's
 * segment group, then a refresh; the trailing segments are the
 * keep-awake coffee and the CLI-update pill. A click on the usage
 * area opens the usage popover; when NO account has a readable
 * window yet, the strip falls back to the selected bot's account's
 * honest state line (loading / not-yet-read / unavailable / error)
 * and a click opens Settings → Accounts, as before. Numbers come
 * only from the per-account read; nothing is invented.
 */
export function UsageStrip(props: {
  bot: BotSummary
  /** The bot's account as the owner names it (batch W): display label or slug. */
  accountLabel: string
  /** The strip-only Claude/GPT pool preference (owner request, 2026-12-12). */
  showAntigravityClaudeGptPool: boolean
  onOpenUsage: () => void
  onOpenHost: () => void
  onSignInAccount: (account: AccountSummary) => void
}): React.JSX.Element {
  const { bot } = props
  const { display } = useContext(UsageDisplayContext)
  const { entries, refreshing, refresh, refreshAccount, now } = useUsageRoster(
    `${bot.agent}/${bot.account}/${props.accountLabel}`
  )
  // The density is one choice for both surfaces (batch AY; Orca's
  // StatusBarUsageMode drives the popover rows and the strip's
  // segment form alike), persisted where batch AQ put it.
  const [mode, setMode] = useState<UsagePopoverMode>(storedUsagePopoverMode)
  const changeMode = (next: UsagePopoverMode): void => {
    setMode(next)
    try {
      window.localStorage.setItem(USAGE_POPOVER_MODE_KEY, next)
    } catch {
      // The density lives for the run only.
    }
  }
  const providerCounts = new Map<AgentKind, number>()
  for (const entry of entries ?? []) {
    providerCounts.set(
      entry.account.provider,
      (providerCounts.get(entry.account.provider) ?? 0) + 1
    )
  }
  const [popoverOpen, setPopoverOpen] = useState(false)
  // Opening the popover re-reads the roster (Orca refreshes on
  // open too) — renames and fresh windows are never a cadence
  // behind when the owner actually looks.
  useEffect(() => {
    if (popoverOpen) refresh(false)
  }, [popoverOpen, refresh])
  const readable = (entries ?? []).filter((entry) => entry.usage.windows.length > 0)
  const ownEntry = (entries ?? []).find(
    (entry) => entry.account.provider === bot.agent && entry.account.name === bot.account
  )
  return (
    <div className="usage-strip-bar flex h-8 shrink-0 items-center gap-3 overflow-hidden border-t border-border bg-shell-frame px-3 whitespace-nowrap">
      {entries === null || readable.length > 0 ? (
        <Popover open={popoverOpen} onOpenChange={setPopoverOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="usage-strip flex min-w-0 items-center gap-3 overflow-hidden rounded px-1 py-0.5 text-left text-xs focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
              aria-label={translate('使用量')}
              title={translate('使用量の詳細を開く')}
            >
              {entries === null ? (
                <span className="text-muted-foreground">{translate('使用量を取得中…')}</span>
              ) : (
                <>
                  <span className="shrink-0 text-muted-foreground">
                    {usageUnitLabel(display)}</span>
                  {readable.map((entry) => (
                    <UsageAccountSegments
                      key={`${entry.account.provider}/${entry.account.name}`}
                      entry={entry}
                      now={now}
                      display={display}
                      mode={mode}
                      showAccountName={(providerCounts.get(entry.account.provider) ?? 0) > 1}
                      showAntigravityClaudeGptPool={props.showAntigravityClaudeGptPool}
                    />
                  ))}
                </>
              )}
            </button>
          </PopoverTrigger>
          <PopoverContent
            side="top"
            align="start"
            sideOffset={8}
            // Batch AZ: Orca's usage popover is a dropdown "picker"
            // surface — opaque --popover at rounded-xl (rig-measured
            // rgb(23,23,23) / 12px) — not the generic popover's
            // translucent floating surface at rounded-md. The class
            // overrides ride twMerge over the tone variant.
            className="w-[440px] max-w-[calc(100vw-1rem)] rounded-[12px] bg-popover p-0 backdrop-blur-none"
          >
            {entries !== null && (
              <UsagePopoverBody
                entries={entries}
                bot={bot}
                now={now}
                refreshing={refreshing}
                mode={mode}
                onModeChange={changeMode}
                providerCounts={providerCounts}
                onRefresh={() => refresh(true)}
                onRefreshAccount={refreshAccount}
                onOpenAccounts={() => {
                  setPopoverOpen(false)
                  props.onOpenUsage()
                }}
                onSignInAccount={(account) => {
                  setPopoverOpen(false)
                  props.onSignInAccount(account)
                }}
              />
            )}
          </PopoverContent>
        </Popover>
      ) : (
        <button
          type="button"
          className="usage-strip flex min-w-0 items-center gap-1.5 overflow-hidden rounded px-1 py-0.5 text-left text-xs text-muted-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
          aria-label={translate('使用量')}
          title={translate('使用量の詳細を開く')}
          onClick={props.onOpenUsage}
        >
          <ProviderIcon provider={bot.agent} size={12} colored />
          <span className="shrink-0">
            {agentLabel(bot.agent)} · {props.accountLabel}
          </span>
          {ownEntry?.usage.source === 'unavailable' && (
            <span className="truncate">
              {translate('このプロバイダーには使用量の読み取りがありません')}</span>
          )}
          {ownEntry?.usage.source === 'error' && (
            <span className="truncate text-destructive">
              {translate('使用量を取得できませんでした')}</span>
          )}
          {ownEntry && ownEntry.usage.source !== 'unavailable' && ownEntry.usage.source !== 'error' && (
            <span className="truncate">
              {translate('使用量はまだ取得できていません（会話すると更新されます）')}</span>
          )}
        </button>
      )}
      {entries !== null && readable.length > 0 && (
        <button
          type="button"
          className="flex shrink-0 items-center rounded p-1.5 text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring"
          aria-label={translate('使用量を更新')}
          title={translate('使用量を更新')}
          onClick={() => refresh(true)}
        >
          <RefreshCw className={cn('size-3', refreshing && 'animate-spin')} />
        </button>
      )}
      <span className="flex-1" />
      <StripKeepAwakeButton onOpenHost={props.onOpenHost} />
      <StripCliUpdatePill onOpenHost={props.onOpenHost} />
    </div>
  )
}
