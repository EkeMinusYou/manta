/*
 * The renderer's one keybinding-overrides store (batch BN-7): the
 * settings page writes through main, then broadcasts the stored map
 * here; every dispatch site (the App window handler, the chat find
 * hook, the automations search hook) reads the same cached value, so
 * a rebind takes effect everywhere without a restart.
 *
 * The recording flag is Orca's recorder-focus rule: while the
 * shortcuts page is capturing a chord, app-level dispatch stands
 * down, so the chord being recorded does not also fire its action.
 */
import { useEffect, useState } from 'react'
import type { KeybindingOverrides } from '@shared/keybindings'

const CHANGE_EVENT = 'manta:keybindings-changed'

let cache: KeybindingOverrides | null = null
let loading: Promise<KeybindingOverrides> | null = null

function load(): Promise<KeybindingOverrides> {
  if (cache) {
    return Promise.resolve(cache)
  }
  loading ??= window.manta
    .getKeybindings()
    .then((value) => {
      cache = value
      return value
    })
    .catch(() => ({}))
  return loading
}

/** The stored overrides, for dispatch sites that read imperatively. */
export function peekKeybindingOverrides(): KeybindingOverrides {
  return cache ?? {}
}

export function ensureKeybindingOverridesLoaded(): void {
  void load()
}

/** Broadcast a freshly stored map (the settings page's save path). */
export function publishKeybindingOverrides(next: KeybindingOverrides): void {
  cache = next
  window.dispatchEvent(new CustomEvent<KeybindingOverrides>(CHANGE_EVENT, { detail: next }))
}

export function useKeybindingOverrides(): KeybindingOverrides {
  const [overrides, setOverrides] = useState<KeybindingOverrides>(() => cache ?? {})
  useEffect(() => {
    let alive = true
    if (cache) {
      setOverrides(cache)
    } else {
      void load().then((value) => {
        if (alive) {
          setOverrides(value)
        }
      })
    }
    const onChange = (event: Event): void => {
      setOverrides((event as CustomEvent<KeybindingOverrides>).detail)
    }
    window.addEventListener(CHANGE_EVENT, onChange)
    return () => {
      alive = false
      window.removeEventListener(CHANGE_EVENT, onChange)
    }
  }, [])
  return overrides
}

let recordingActive = false

export function setShortcutRecordingActive(active: boolean): void {
  recordingActive = active
}

export function isShortcutRecordingActive(): boolean {
  return recordingActive
}
