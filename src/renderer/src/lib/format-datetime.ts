import { formatShortTimeAgo } from '@shared/short-time-ago'
import { getLocale, t as translate } from '@renderer/lib/i18n'

/**
 * Batch S (i18n): module-scope tables must stay lazy — `t()` at import
 * time would freeze the factory locale. Weekday labels, evaluated at
 * render time so a language switch re-renders them.
 */
export function weekdayLabels(): string[] {
  return [
    translate('日'),
    translate('月'),
    translate('火'),
    translate('水'),
    translate('木'),
    translate('金'),
    translate('土')
  ]
}

/** An ISO timestamp in the reader's clock, with its date. */
export function formatDateTime(iso: string): string {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return iso
  return new Intl.DateTimeFormat('ja-JP', {
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  }).format(at)
}

/** A usage limit's reset in the reader's clock: the time alone today, else with its date. */
export function formatResetAt(iso: string): string {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return iso
  const sameDay = at.toDateString() === new Date().toDateString()
  return new Intl.DateTimeFormat('ja-JP', sameDay
    ? { hour: 'numeric', minute: '2-digit' }
    : { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' }
  ).format(at)
}

const messageClock = new Intl.DateTimeFormat('ja-JP', { hour: 'numeric', minute: '2-digit' })

/** A clock time (HH:mm) for a message's hover timestamp. */
export function formatTime(iso: string | undefined): string {
  if (!iso) return ''
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return ''
  return messageClock.format(at)
}

/** A bot's last-activity age, Orca's compact relative form. */
export function relativeAge(at: number): string {
  const seconds = Math.max(0, Math.floor((Date.now() - at) / 1000))
  if (seconds < 60) return translate('今')
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return translate('{minutes}分', { minutes: minutes })
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return translate('{hours}時間', { hours: hours })
  return translate('{value}日', { value: Math.floor(hours / 24) })
}

/**
 * Batch AK: Orca's short relative form (5m / 3h / 2d, 今 under a
 * minute) — the age the bot rows and chat-tree rows carry. The
 * longer relativeAge stays for panels and cards that have room.
 */
export function shortAge(at: number): string {
  return formatShortTimeAgo(at, Date.now(), translate('今'))
}

/** A snoozed item's wake time, in Orca's row form. */
export function snoozeTimeLabel(until: number): string {
  const now = Date.now()
  const locale = getLocale() === 'ja' ? 'ja-JP' : 'en-US'
  const sameDay = new Date(until).toDateString() === new Date(now).toDateString()
  const options: Intl.DateTimeFormatOptions = sameDay
    ? { hour: 'numeric', minute: '2-digit' }
    : until - now < 6 * 24 * 60 * 60_000
      ? { weekday: 'short', hour: 'numeric', minute: '2-digit' }
      : { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }
  return new Intl.DateTimeFormat(locale, options).format(until)
}
