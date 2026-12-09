/**
 * The app theme mode (batch BA; Orca's GlobalSettings['theme'],
 * src/shared/settings/global-settings-types.ts): 'system' follows
 * the OS, 'dark' / 'light' pin the palette. The resolution below is
 * Orca's resolveDocumentTheme (src/renderer/src/app-shell/appearance/
 * document-theme.ts) verbatim in shape: dark → true, light → false,
 * system → the OS prefers-dark answer. Both processes and the
 * renderer boot script resolve through this one function, so the
 * palette the window is painted with and the palette the document
 * renders can never disagree about what a mode means.
 *
 * The window background colors are the token foundation's
 * --background values (styles.css :root / .dark, batch AZ token
 * audit: identical to Orca's) — the main process paints the
 * BrowserWindow with the resolved one so the first frame is never
 * the wrong color.
 */
export type ThemeMode = 'system' | 'dark' | 'light'

/** The factory value (Orca's default-global-settings: theme 'system'). */
export const THEME_MODE_DEFAULT: ThemeMode = 'system'

/** A stored value read back as a theme mode; anything else is the default. */
export function normalizeThemeMode(raw: unknown): ThemeMode {
  return raw === 'dark' || raw === 'light' ? raw : THEME_MODE_DEFAULT
}

/** Whether the resolved palette is the dark one (Orca's resolveDocumentTheme). */
export function resolveThemeDark(mode: ThemeMode, systemPrefersDark: boolean): boolean {
  if (mode === 'dark') return true
  if (mode === 'light') return false
  return systemPrefersDark
}

/** The --background token value of the light palette (styles.css :root). */
export const THEME_BACKGROUND_LIGHT = '#ffffff'

/** The --background token value of the dark palette (styles.css .dark). */
export const THEME_BACKGROUND_DARK = '#0a0a0a'

/** The window background color for a resolved palette. */
export function themeBackgroundColor(dark: boolean): string {
  return dark ? THEME_BACKGROUND_DARK : THEME_BACKGROUND_LIGHT
}
