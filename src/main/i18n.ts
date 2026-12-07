// Main-process translation (batch S).
//
// `t()` resolves the effective locale on every call from the host
// settings (read fresh, like every other host setting) and the OS
// locale, so a language change in the UI reaches the next notice,
// notification and failure message without a restart. In the driver
// harness there is no Electron app: app.getLocale() is unavailable
// and the fallback is 'ja' (the factory language).
import { app } from 'electron'
import { loadHostSettings } from './settings'
import {
  resolveLocale,
  translate,
  type LocaleVars
} from '../shared/locales'

/** The OS locale Electron reports (e.g. 'ja-JP'), or null outside Electron. */
export function systemLocale(): string | null {
  try {
    return app.getLocale()
  } catch {
    return null
  }
}

/** The effective locale for main-process user-facing copy right now. */
export function currentLocale(): 'ja' | 'en' {
  try {
    return resolveLocale(loadHostSettings().language, systemLocale())
  } catch {
    return 'ja'
  }
}

/**
 * Translate a catalog key with the current locale. Agent-facing text
 * (prompts, tool results, log lines) must NOT go through here — it
 * stays in the agent's working language by design.
 */
export function t(key: string, vars?: LocaleVars): string {
  return translate(currentLocale(), key, vars)
}
