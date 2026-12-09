import { ja } from './locale-data';
export type Locale = 'ja' | 'en';
/** The stored language setting: follow the OS, or pin one language. */
export type LanguageSetting = 'system' | Locale;
export declare const LANGUAGE_SETTING_DEFAULT: LanguageSetting;
/** Normalize a stored language setting; anything unknown follows the OS. */
export declare function normalizeLanguageSetting(raw: unknown): LanguageSetting;
/**
 * Resolve the effective locale. A pinned setting wins; 'system' follows
 * the OS locale (Electron's app.getLocale(), e.g. 'ja-JP', or
 * navigator.language in the renderer).
 */
export declare function resolveLocale(setting: LanguageSetting, systemLocale: string | null | undefined): Locale;
/** The catalog keys (the Japanese source strings, plus |context keys). */
export type LocaleKey = keyof typeof ja;
export type LocaleVars = Record<string, string | number>;
/**
 * Translate a catalog key into the given locale, interpolating
 * `{name}` placeholders from `vars`. A missing key falls back to the
 * key itself (the Japanese text) so the UI never shows a raw key; a
 * missing variable leaves its placeholder visible so the gap is
 * obvious in QA instead of silently wrong.
 */
export declare function translate(locale: Locale, key: string, vars?: LocaleVars): string;
/** The placeholders a catalog key declares, e.g. ['name'] for '{name}'. */
export declare function keyPlaceholders(key: string): string[];
