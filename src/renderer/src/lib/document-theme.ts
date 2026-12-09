/**
 * Document theme application (batch BA) — the renderer half of
 * Orca's applyDocumentTheme (src/renderer/src/app-shell/appearance/
 * document-theme.ts), reduced to the built-in palettes: resolve the
 * mode through shared/theme.ts, toggle .dark AND its .light mirror
 * on the document root, and hold transitions for two frames so the
 * palette swap lands at once. Orca's plugin-theme token painting is
 * not ported (no plugin themes — owner decision 2026-12-09,
 * BENCHMARK §55).
 *
 * The boot problem this solves: the host settings arrive over IPC,
 * after the first paint. main.tsx applies this module before React
 * mounts, seeding from the last resolved palette cached in
 * localStorage (written by every application below); on the very
 * first run there is no cache and the OS scheme stands — which is
 * also what the default 'system' mode resolves to. Once App has the
 * real setting it re-applies through the same function, so the boot
 * guess is at most one frame stale and only after the owner changed
 * the setting on another machine.
 */
import { resolveThemeDark, type ThemeMode } from '../../../shared/theme'

export const THEME_TRANSITION_DISABLED_CLASS = 'theme-transition-disabled'

/** localStorage key for the last resolved palette ('dark' | 'light'). */
export const THEME_RESOLVED_CACHE_KEY = 'manta.theme.resolved'

const DARK_MODE_QUERY = '(prefers-color-scheme: dark)'

let pendingFrames: number[] = []

function cancelPendingFrames(): void {
  for (const id of pendingFrames) cancelAnimationFrame(id)
  pendingFrames = []
}

/**
 * Apply a theme mode to the document root. Returns the resolved
 * darkness so callers can cache it. `transitions` defaults on —
 * Orca disables them for the swap; the boot call passes false
 * because there is nothing painted yet to desynchronize.
 */
export function applyDocumentTheme(
  mode: ThemeMode,
  options: { transitions?: boolean } = {}
): boolean {
  const dark = resolveThemeDark(mode, window.matchMedia(DARK_MODE_QUERY).matches)
  const root = document.documentElement
  const hold = options.transitions !== false
  if (hold) root.classList.add(THEME_TRANSITION_DISABLED_CLASS)
  root.classList.toggle('dark', dark)
  root.classList.toggle('light', !dark)
  try {
    localStorage.setItem(THEME_RESOLVED_CACHE_KEY, dark ? 'dark' : 'light')
  } catch {
    // A denied localStorage only costs the next launch its boot seed.
  }
  if (hold) {
    cancelPendingFrames()
    const first = requestAnimationFrame(() => {
      pendingFrames = pendingFrames.filter((id) => id !== first)
      const second = requestAnimationFrame(() => {
        pendingFrames = pendingFrames.filter((id) => id !== second)
        root.classList.remove(THEME_TRANSITION_DISABLED_CLASS)
      })
      pendingFrames.push(second)
    })
    pendingFrames.push(first)
  }
  return dark
}

/**
 * The boot application (main.tsx, before React mounts): the cached
 * palette when one exists, else the OS scheme — the same answer the
 * default 'system' mode gives.
 */
export function applyBootTheme(): void {
  const root = document.documentElement
  let cached: string | null = null
  try {
    cached = localStorage.getItem(THEME_RESOLVED_CACHE_KEY)
  } catch {
    cached = null
  }
  const dark =
    cached === 'dark'
      ? true
      : cached === 'light'
        ? false
        : window.matchMedia(DARK_MODE_QUERY).matches
  root.classList.toggle('dark', dark)
  root.classList.toggle('light', !dark)
}
