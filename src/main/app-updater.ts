/**
 * Automatic app updates (batch AI, D3 — Orca's update posture at
 * Manta's scope; Orca is MIT-licensed, Copyright (c) 2026 Lovecast
 * Inc. — see THIRD-PARTY-NOTICES.md).
 *
 * Policy, as decided with the owner (2026-12-07):
 * - Feed: GitHub Releases of EkeMinusYou/manta (public repo),
 *   wired through electron-builder's publish config; the updater
 *   reads the embedded app-update.yml.
 * - Checks: once shortly after launch, then every 24 hours; a
 *   failed check retries with backoff (1h → 2h → 4h → 6h cap)
 *   instead of hammering the feed. A manual check is always
 *   available from Settings and the menu.
 * - Downloads happen in the background (autoDownload). Installing
 *   NEVER happens on its own: `autoInstallOnAppQuit` is false and
 *   `quitAndInstall` runs only from the owner's explicit click on
 *   the update card or the Settings row — no surprise restart
 *   mid-conversation, ever. (Orca holds automatic installs while
 *   agents run; Manta goes one step further and never installs
 *   automatically at all.)
 * - Failures are quiet: an automatic check that fails only moves
 *   the retry timer; a user-initiated failure surfaces as the
 *   `error` status and nothing louder.
 *
 * The updater itself is injected (AutoUpdaterLike) so the driver
 * can run the whole state machine against a fixture feed without
 * Electron; production injects electron-updater's autoUpdater
 * through electron-updater-loader.ts.
 */
import type { UpdateSnapshot, UpdateStatus } from '../shared/update-status'

export interface UpdateInfoLike {
  version: string
}

export interface DownloadProgressLike {
  percent: number
}

/** The slice of electron-updater's AppUpdater this service uses. */
export interface AutoUpdaterLike {
  autoDownload: boolean
  autoInstallOnAppQuit: boolean
  allowPrerelease: boolean
  on(event: 'checking-for-update', listener: () => void): unknown
  on(event: 'update-available', listener: (info: UpdateInfoLike) => void): unknown
  on(event: 'update-not-available', listener: (info: UpdateInfoLike) => void): unknown
  on(event: 'download-progress', listener: (progress: DownloadProgressLike) => void): unknown
  on(event: 'update-downloaded', listener: (info: UpdateInfoLike) => void): unknown
  on(event: 'error', listener: (error: Error) => void): unknown
  checkForUpdates(): Promise<unknown>
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void
}

export const UPDATE_FIRST_CHECK_DELAY_MS = 15_000
export const UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60_000
export const UPDATE_RETRY_DELAYS_MS = [60 * 60_000, 2 * 60 * 60_000, 4 * 60 * 60_000, 6 * 60 * 60_000]

interface TimerDeps {
  setTimeout: (fn: () => void, ms: number) => unknown
  clearTimeout: (handle: unknown) => void
}

const realTimers: TimerDeps = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as NodeJS.Timeout)
}

export class UpdateService {
  private status: UpdateStatus = { state: 'idle' }
  private readonly supported: boolean
  private timer: unknown = null
  private failures = 0
  private checkInFlight = false
  private pendingUserInitiated = false
  private started = false

  constructor(
    private readonly deps: {
      updater: AutoUpdaterLike | null
      packaged: boolean
      onStatus: (snapshot: UpdateSnapshot) => void
      timers?: TimerDeps
    }
  ) {
    this.supported = deps.packaged && deps.updater !== null
    const updater = deps.updater
    if (updater) {
      updater.autoDownload = true
      updater.autoInstallOnAppQuit = false
      updater.allowPrerelease = false
      updater.on('update-available', (info) => {
        this.setStatus({ state: 'available', version: info.version })
      })
      updater.on('update-not-available', () => {
        this.failures = 0
        this.setStatus({ state: 'not-available', userInitiated: this.pendingUserInitiated || undefined })
        this.scheduleNext(UPDATE_CHECK_INTERVAL_MS)
      })
      updater.on('download-progress', (progress) => {
        if (this.status.state === 'available' || this.status.state === 'downloading') {
          const version = this.status.version
          this.setStatus({
            state: 'downloading',
            version,
            percent: Math.max(0, Math.min(100, Math.round(progress.percent)))
          })
        }
      })
      updater.on('update-downloaded', (info) => {
        this.setStatus({ state: 'downloaded', version: info.version })
      })
      updater.on('error', () => this.handleFailure())
    }
  }

  snapshot(): UpdateSnapshot {
    return { supported: this.supported, status: this.status }
  }

  /** Begin the launch check + the 24h cadence. No-op when unsupported. */
  start(): void {
    if (!this.supported || this.started) {
      return
    }
    this.started = true
    this.scheduleNext(UPDATE_FIRST_CHECK_DELAY_MS)
  }

  stop(): void {
    if (this.timer !== null) {
      this.deps.timers ?? realTimers
      ;(this.deps.timers ?? realTimers).clearTimeout(this.timer)
      this.timer = null
    }
    this.started = false
  }

  /** Run one check now. `userInitiated` failures surface; automatic ones stay quiet. */
  async check(userInitiated: boolean): Promise<void> {
    const updater = this.deps.updater
    if (!this.supported || !updater || this.checkInFlight) {
      return
    }
    this.checkInFlight = true
    this.pendingUserInitiated = userInitiated
    this.setStatus({ state: 'checking', userInitiated: userInitiated || undefined })
    try {
      await updater.checkForUpdates()
    } catch {
      this.handleFailure()
    } finally {
      this.checkInFlight = false
      this.pendingUserInitiated = false
    }
  }

  /** Install a downloaded update — owner-consented call sites only. */
  install(): void {
    if (this.status.state === 'downloaded') {
      this.deps.updater?.quitAndInstall(false, true)
    }
  }

  private handleFailure(): void {
    const userInitiated = this.pendingUserInitiated
    this.failures += 1
    if (userInitiated) {
      this.setStatus({ state: 'error', userInitiated: true })
    } else if (this.status.state === 'checking' || this.status.state === 'available' || this.status.state === 'downloading') {
      // A background failure never clobbers a downloaded update
      // waiting for consent, and never raises a surface by itself.
      if (this.status.state !== 'available' && this.status.state !== 'downloading') {
        this.setStatus({ state: 'idle' })
      }
    }
    const delay =
      UPDATE_RETRY_DELAYS_MS[Math.min(this.failures - 1, UPDATE_RETRY_DELAYS_MS.length - 1)] ??
      UPDATE_CHECK_INTERVAL_MS
    this.scheduleNext(delay)
  }

  private scheduleNext(delayMs: number): void {
    // Scheduling only makes sense once started; a manual check
    // before start() must not arm the cadence on its own.
    if (!this.started) {
      return
    }
    const timers = this.deps.timers ?? realTimers
    if (this.timer !== null) {
      timers.clearTimeout(this.timer)
    }
    this.timer = timers.setTimeout(() => {
      this.timer = null
      void this.check(false)
    }, delayMs)
  }

  private setStatus(status: UpdateStatus): void {
    this.status = status
    this.deps.onStatus(this.snapshot())
  }
}
