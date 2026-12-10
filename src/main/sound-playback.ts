import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Notification sound playback (batch BN-2). Electron's
 * Notification `sound` option takes a macOS sound name or a file
 * path but has no volume; where the owner's volume setting must
 * apply (and for the settings pane's preview), Manta plays the
 * file itself through afplay, whose -v takes the 0..1 fraction of
 * the owner's 0..100 setting. The OS default sound never comes
 * through here — it has no file and no volume, mirroring Orca's
 * 'system' row, which its player never governs either.
 */

/** The file behind a macOS system sound name, or null when no such sound is installed. */
export function resolveSystemSoundPath(name: string): string | null {
  const path = join('/System/Library/Sounds', `${name}.aiff`)
  return existsSync(path) ? path : null
}

/** Play one sound file at a 0..1 volume; resolves false when playback could not start. */
export function playSoundFile(path: string, volume: number): Promise<boolean> {
  if (process.platform !== 'darwin') {
    return Promise.resolve(false)
  }
  const fraction = Math.min(1, Math.max(0, volume))
  return new Promise((resolve) => {
    execFile('afplay', ['-v', String(fraction), path], (error) => {
      resolve(!error)
    })
  })
}
