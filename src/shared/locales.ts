// Manta locales (batch S): English + Japanese UI support.
//
// The catalog is keyed by the Japanese source string — the text the UI
// was written in — with `{name}` placeholders for interpolated values.
// English is the translation of that key. A key whose Japanese text
// needs two different English renderings in different contexts uses a
// disambiguated key `japanese|context` (the ja dict maps it back to the
// plain Japanese text). driver-batchS enforces: every ja key has an en
// entry, every en key exists in ja, and the `{name}` placeholders match
// on both sides.
//
// Relation to Orca: Orca has a full i18n stack (i18next, eleven
// locales, plugin language packs) behind the same `uiLanguage`
// setting shape. Manta's deviation (owner decision 2026-12-07,
// BENCHMARK §19) is the machinery, not the shape: exactly two
// built-in languages and a dependency-free typed catalog keyed by
// the Japanese source strings, because the scaffold carries no
// package.json (dependency changes belong to the ship step) and two
// locales do not need a framework. Japanese is primary (the owner's
// language) and English is natural app English, not a machine
// translation of the Japanese wording.
import { en, ja } from './locale-data'

export type Locale = 'ja' | 'en'

/** The stored language setting: follow the OS, or pin one language. */
export type LanguageSetting = 'system' | Locale

export const LANGUAGE_SETTING_DEFAULT: LanguageSetting = 'system'

/** Normalize a stored language setting; anything unknown follows the OS. */
export function normalizeLanguageSetting(raw: unknown): LanguageSetting {
  return raw === 'ja' || raw === 'en' ? raw : 'system'
}

/**
 * Resolve the effective locale. A pinned setting wins; 'system' follows
 * the OS locale (Electron's app.getLocale(), e.g. 'ja-JP', or
 * navigator.language in the renderer).
 */
export function resolveLocale(
  setting: LanguageSetting,
  systemLocale: string | null | undefined
): Locale {
  if (setting === 'ja' || setting === 'en') return setting
  return (systemLocale ?? '').toLowerCase().startsWith('ja') ? 'ja' : 'en'
}

/** The catalog keys (the Japanese source strings, plus |context keys). */
export type LocaleKey = keyof typeof ja

export type LocaleVars = Record<string, string | number>

/**
 * Translate a catalog key into the given locale, interpolating
 * `{name}` placeholders from `vars`. A missing key falls back to the
 * key itself (the Japanese text) so the UI never shows a raw key; a
 * missing variable leaves its placeholder visible so the gap is
 * obvious in QA instead of silently wrong.
 */
export function translate(
  locale: Locale,
  key: string,
  vars?: LocaleVars
): string {
  const dict = locale === 'en' ? en : ja
  let text = (dict as Record<string, string>)[key]
  if (typeof text !== 'string') text = key
  if (!vars) return text
  return text.replace(/\{([A-Za-z_$][\w$]*)\}/g, (whole, name) =>
    vars[name] === undefined ? whole : String(vars[name])
  )
}

/** The placeholders a catalog key declares, e.g. ['name'] for '{name}'. */
export function keyPlaceholders(key: string): string[] {
  return [...key.matchAll(/\{([A-Za-z_$][\w$]*)\}/g)].map((m) => m[1])
}
