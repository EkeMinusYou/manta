import { powerSaveBlocker } from 'electron'

/**
 * Keep-awake (batch L, docs finding F5): a resident bot host is only
 * reachable while its Mac is awake, so the app can hold the machine
 * open the way Orca does — `powerSaveBlocker` in
 * 'prevent-app-suspension' (power/power-save-blocker-hold.ts), with
 * Orca's three modes (shared/app-lifecycle/computer-awake-mode.ts):
 *
 * - 'on': the blocker is held whenever the app runs;
 * - 'auto': the blocker is held while any agent is working (a bot
 *   turn, a worker run, a scheduled run) and released when the last
 *   one settles — Orca's "Agent" mode;
 * - 'off': never held (the default, Orca's factory posture).
 *
 * The mode lives in the host settings (settings.ts); activity is
 * reported by index.ts from the session/worker/scheduler event
 * streams it already routes. The blocker seam is injectable so the
 * mode logic is driver-testable without Electron.
 */

export type ComputerAwakeMode = 'on' | 'auto' | 'off'

export function isComputerAwakeMode(value: unknown): value is ComputerAwakeMode {
  return value === 'on' || value === 'auto' || value === 'off'
}

export interface PowerSaveBlockerLike {
  start: (type: 'prevent-app-suspension' | 'prevent-display-sleep') => number
  stop: (id: number) => void
  isStarted: (id: number) => boolean
}

export class KeepAwakeService {
  private mode: ComputerAwakeMode = 'off'
  private working = 0
  private blockerId: number | null = null
  private readonly blocker: PowerSaveBlockerLike

  constructor(blocker?: PowerSaveBlockerLike) {
    this.blocker = blocker ?? (powerSaveBlocker as PowerSaveBlockerLike)
  }

  /** Whether the machine is currently being held awake. */
  get active(): boolean {
    return this.blockerId !== null
  }

  get currentMode(): ComputerAwakeMode {
    return this.mode
  }

  /** How many agent runs are in flight (the 'auto' mode's input). */
  get workingCount(): number {
    return this.working
  }

  setMode(mode: ComputerAwakeMode): void {
    this.mode = mode
    this.refresh()
  }

  /** One agent run started (a turn, a worker task, a scheduled run). */
  workStarted(): void {
    this.working += 1
    this.refresh()
  }

  /** One agent run settled. Never drives the count negative. */
  workFinished(): void {
    if (this.working > 0) this.working -= 1
    this.refresh()
  }

  /** Forget all in-flight work (app shutdown); releases any hold. */
  dispose(): void {
    this.working = 0
    this.refresh()
    if (this.blockerId !== null) {
      this.release()
    }
  }

  private shouldHold(): boolean {
    if (this.mode === 'on') return true
    if (this.mode === 'auto') return this.working > 0
    return false
  }

  private refresh(): void {
    if (this.shouldHold() && this.blockerId === null) {
      this.blockerId = this.blocker.start('prevent-app-suspension')
    } else if (!this.shouldHold() && this.blockerId !== null) {
      this.release()
    }
  }

  private release(): void {
    const id = this.blockerId
    this.blockerId = null
    if (id !== null && this.blocker.isStarted(id)) {
      this.blocker.stop(id)
    }
  }
}
