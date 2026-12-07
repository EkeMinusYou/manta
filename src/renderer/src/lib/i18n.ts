// Renderer translation (batch S).
//
// The locale catalog itself is static data (bundled from
// src/shared/locales), so `t()` works anywhere — inside components,
// helper functions and module-scope tables alike — as long as the
// current locale has been set. The locale is set once at startup from
// the main process and re-set whenever the language setting changes
// (the main process broadcasts `app:locale-changed`); `useLocale()`
// re-renders subscribed components on that change. Module-scope
// constants must NOT call `t()` at import time (the locale is not
// known yet) — they stay lazy accessors instead.
import { useSyncExternalStore } from 'react'
import {
  resolveLocale,
  translate,
  type Locale,
  type LocaleVars
} from '@shared/locales'
import { en as enCatalog, ja as jaCatalog } from '@shared/locale-data'

let current: Locale = 'ja'
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) listener()
}

/** The locale the renderer is currently rendering in. */
export function getLocale(): Locale {
  return current
}

/** Set the renderer's locale (startup + `app:locale-changed`). */
export function setLocale(locale: Locale): void {
  if (current === locale) return
  current = locale
  emit()
}

/**
 * Whether a side-chat title is still the minted default
 * (「サイド会話 {count}」). The default is minted by main from the
 * catalog in whichever locale was active at creation time, so both
 * languages' shapes count — a chat created under Japanese must still
 * read as default after the owner switches the UI to English.
 */
export function isDefaultSideChatTitle(title: string): boolean {
  return [jaCatalog, enCatalog].some((dict) => {
    const template = dict['サイド会話 {count}']
    if (!template) return false
    const pattern = template
      .split('{count}')
      .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('\\d+')
    return new RegExp(`^${pattern}$`).test(title)
  })
}

/** Resolve the startup locale from the stored setting + OS locale. */
export function initialLocale(
  setting: 'system' | Locale,
  systemLocale: string | null | undefined
): Locale {
  return resolveLocale(setting, systemLocale)
}

/** Translate a catalog key with the current locale. */
export function t(key: string, vars?: LocaleVars): string {
  return translate(current, key, vars)
}

/** Re-render the calling component whenever the locale changes. */
export function useLocale(): Locale {
  return useSyncExternalStore(
    (onChange) => {
      listeners.add(onChange)
      return () => {
        listeners.delete(onChange)
      }
    },
    () => current
  )
}
