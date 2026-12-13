/**
 * Worker silence watch (#150): a bot-launched worker that shows no
 * output or tool progress for 15 continuous minutes is reported
 * once to its bot's Home — still running, nothing stopped.
 *
 * Ported from Orca's chat model-wait watch
 * (`src/main/runtime/orchestration/workers/turn-stops/chat-worker-model-wait.ts`
 * + `worker-model-wait-report.ts`, MIT; see THIRD-PARTY-NOTICES.md),
 * adapted to Manta's records and to #150's terms:
 *
 * - Orca runs two limits: 10 minutes of model silence
 *   (`WORKER_MODEL_WAIT_MS`) and 15 minutes with a tool open and
 *   quiet (`WORKER_QUIET_TOOL_WAIT_MS`). #150 asks for one rule —
 *   15 continuous minutes without activity (output, tool progress,
 *   a provider stream event) — so Manta uses a single
 *   `WORKER_SILENCE_MS` (15 min) for every stretch. This is the
 *   recorded deviation from Orca's numbers.
 * - Orca reports to the coordinator's mailbox and records a stall
 *   for `worker-show`/`worker-list`. Manta has no mailbox: the
 *   notice is delivered through the injected `deliver` port (the
 *   host sends it into the bot's Home conversation), once per
 *   silence stretch. The watch itself never stops, retries, or
 *   changes any worker state — delivery is its only effect, and
 *   only ever through the port.
 * - Orca pauses the clock while the worker waits on a person
 *   (an attention edge, a pending approval/question): the paused
 *   span does not count toward the silence, and activity after
 *   the wait resets the stretch. `setWaiting` is that pause here.
 *   A task that has not begun (queued behind a running one, or
 *   held by a gate) has no watch at all — the host begins one only
 *   when a task starts executing.
 * - The host feeds activity (`noteActivity`) from the worker's own
 *   stream — provider messages, tool progress, a session opening,
 *   a running record being emitted. The watch's own updates are
 *   never activity: `deliver` runs on the bot's Home turn, not on
 *   the worker run, and this module never calls `noteActivity`
 *   itself. A delivery the port refuses (returns false / throws)
 *   is not recorded as said: the stretch is retried one interval
 *   later, still without activity, rather than being lost or
 *   stormed.
 * - Watches are keyed by task id alone: dispatch ids are
 *   host-unique stamps, while a bot's name can change under a
 *   running task (rename). `end` (settle / stop) and `dispose`
 *   (app quit) cancel the timer and forget the watch, so a
 *   finished, stopped, or pre-restart stretch can never notify
 *   afterwards, and a restarted task — a new record under the
 *   recovery paths — starts a fresh stretch with no memory of the
 *   interrupted one's notice.
 */

/** Minutes of continuous worker silence before Home is told once. */
export const WORKER_SILENCE_MS = 15 * 60_000

/** One running bot-launched task under watch. */
export interface WorkerSilenceTarget {
  botId: string
  botName: string
  workerId: string
  workerName: string
  taskId: string
  /** The bot item this task was started for, when the record names one. */
  itemNumber?: number
}

/** What the host is asked to deliver: the target plus the stretch it closed. */
export interface WorkerSilenceNotice extends WorkerSilenceTarget {
  /** Continuous silence (ms) when the notice fired — at least WORKER_SILENCE_MS. */
  waitedMs: number
  /** The stretched identity: one notice per (task, activity stretch). */
  stretchKey: string
  /** When the worker last showed activity, epoch ms on the watch's clock. */
  since: number
}

export interface WorkerSilenceDeps {
  /**
   * Deliver the notice (the host's Home send). Return true only
   * when the notice was accepted (delivered or durably queued);
   * false — or a throw — leaves the stretch unreported so a later
   * interval retries it. Delivery must never feed `noteActivity`
   * back for this task.
   */
  deliver: (notice: WorkerSilenceNotice) => boolean
  /** Still executing? Checked at fire time; false ends the watch silently. */
  isRunning?: (target: WorkerSilenceTarget) => boolean
  /**
   * Waiting on an approval/question right now? Checked at fire
   * time as a backstop for a wait the host did not announce via
   * `setWaiting`: firing into a wait pauses the clock instead of
   * notifying.
   */
  isWaiting?: (target: WorkerSilenceTarget) => boolean
  /** Clock, injectable for drivers (fake clocks in tests). */
  now?: () => number
  /** Timer factory, injectable for drivers; default unref'd setTimeout. */
  setTimer?: (run: () => void, delayMs: number) => () => void
}

interface Watch {
  target: WorkerSilenceTarget
  activityAt: number
  /** Bumped by every real activity; the stretch identity rides on it. */
  activitySeq: number
  /** The activitySeq already reported, when this stretch was said. */
  reportedSeq?: number
  pausedSince?: number
  cancelTimer?: () => void
}

const unrefTimer: (run: () => void, delayMs: number) => () => void = (run, delayMs) => {
  const timer = setTimeout(run, delayMs)
  timer.unref?.()
  return () => clearTimeout(timer)
}

/** The host notice text (Orca's model-wait wording, Manta's Home shape). */
export function workerSilenceNoticeText(notice: WorkerSilenceNotice): string {
  const minutes = Math.max(1, Math.round(notice.waitedMs / 60_000))
  const item = notice.itemNumber ? ` (item #${notice.itemNumber})` : ''
  return (
    `[Manta: worker "${notice.workerName}" (${notice.workerId}) has shown no output or tool progress ` +
    `for ${minutes} minutes on task ${notice.taskId}${item}. It is still running; nothing was stopped. ` +
    `It may be waiting on a slow reply, stuck on a tool, or the machine may be busy. ` +
    `Check \`manta orchestration worker-read --worker ${notice.workerId} --task ${notice.taskId}\` if you need to look.]`
  )
}

export class WorkerSilenceWatch {
  private readonly watches = new Map<string, Watch>()
  private readonly nowFn: () => number
  private readonly setTimer: NonNullable<WorkerSilenceDeps['setTimer']>

  constructor(private readonly deps: WorkerSilenceDeps) {
    this.nowFn = deps.now ?? (() => Date.now())
    this.setTimer = deps.setTimer ?? unrefTimer
  }

  /**
   * A task began executing: watch it from now. Beginning a task
   * already watched (a duplicate start edge) is activity on the
   * same stretch identity, refreshed with the target's fields.
   */
  begin(target: WorkerSilenceTarget): void {
    const existing = this.watches.get(target.taskId)
    if (existing) {
      existing.target = { ...existing.target, ...target }
      this.recordActivity(existing)
      return
    }
    const watch: Watch = {
      target: { ...target },
      activityAt: this.nowFn(),
      activitySeq: 0
    }
    this.watches.set(target.taskId, watch)
    this.schedule(watch)
  }

  /**
   * The worker showed output or tool progress. Resets the silence
   * clock and re-arms the stretch: a stretch already reported is
   * forgotten, so the next full silence is a new stretch that may
   * be reported again. Activity for an unwatched task (already
   * ended, or never begun) is ignored.
   */
  noteActivity(taskId: string): void {
    const watch = this.watches.get(taskId)
    if (!watch) return
    this.recordActivity(watch)
  }

  /**
   * The worker entered (or left) a wait on a person — a parked
   * approval or question. Entering freezes the clock (the timer
   * is cancelled; the waited-before-the-wait is preserved);
   * leaving shifts the last-activity time forward by the paused
   * span and re-arms the remainder. Leaving a wait is not itself
   * activity and never clears a reported stretch.
   */
  setWaiting(taskId: string, waiting: boolean): void {
    const watch = this.watches.get(taskId)
    if (!watch) return
    if (waiting) {
      watch.pausedSince ??= this.nowFn()
      watch.cancelTimer?.()
      watch.cancelTimer = undefined
      return
    }
    if (watch.pausedSince !== undefined) {
      const pausedFor = this.nowFn() - Math.max(watch.pausedSince, watch.activityAt)
      if (pausedFor > 0) watch.activityAt += pausedFor
      watch.pausedSince = undefined
    }
    this.schedule(watch)
  }

  /** The task settled or was stopped: cancel and forget. Idempotent. */
  end(taskId: string): void {
    const watch = this.watches.get(taskId)
    if (!watch) return
    this.watches.delete(taskId)
    watch.cancelTimer?.()
    watch.cancelTimer = undefined
  }

  /** App quit: every watch ends, no timer survives to fire after. */
  dispose(): void {
    for (const taskId of [...this.watches.keys()]) this.end(taskId)
  }

  /** Whether this task is currently watched (drivers/tests). */
  has(taskId: string): boolean {
    return this.watches.has(taskId)
  }

  private recordActivity(watch: Watch): void {
    watch.activityAt = this.nowFn()
    watch.activitySeq += 1
    watch.reportedSeq = undefined
    this.schedule(watch)
  }

  private schedule(watch: Watch): void {
    if (this.watches.get(watch.target.taskId) !== watch) return
    if (watch.pausedSince !== undefined) {
      watch.cancelTimer?.()
      watch.cancelTimer = undefined
      return
    }
    if (watch.cancelTimer) return // armed; elapsed() re-arms the remainder
    if (watch.reportedSeq === watch.activitySeq) return // already said for this stretch
    const waited = this.nowFn() - watch.activityAt
    this.arm(watch, Math.max(0, WORKER_SILENCE_MS - waited))
  }

  private arm(watch: Watch, delayMs: number): void {
    watch.cancelTimer?.()
    watch.cancelTimer = this.setTimer(() => {
      watch.cancelTimer = undefined
      this.elapsed(watch)
    }, delayMs)
  }

  private elapsed(watch: Watch): void {
    if (this.watches.get(watch.target.taskId) !== watch) return
    if (watch.pausedSince !== undefined) return
    if (this.deps.isWaiting?.(watch.target)) {
      // A wait nobody announced: pause from here, preserving what
      // was already waited; setWaiting(false) resumes the remainder.
      watch.pausedSince = this.nowFn()
      return
    }
    if (this.deps.isRunning && !this.deps.isRunning(watch.target)) {
      this.end(watch.target.taskId)
      return
    }
    const waited = this.nowFn() - watch.activityAt
    if (waited < WORKER_SILENCE_MS) {
      this.arm(watch, WORKER_SILENCE_MS - waited)
      return
    }
    if (watch.reportedSeq === watch.activitySeq) return
    const stretchKey = `${watch.target.taskId}:${watch.activitySeq}:${watch.activityAt}`
    let sent = false
    try {
      sent =
        this.deps.deliver({
          ...watch.target,
          waitedMs: waited,
          stretchKey,
          since: watch.activityAt
        }) === true
    } catch {
      sent = false
    }
    if (this.watches.get(watch.target.taskId) !== watch) return
    if (sent) {
      watch.reportedSeq = watch.activitySeq
      return
    }
    // Not accepted: try again one interval later if the worker is
    // still silent (activity in between re-times via elapsed()).
    if (watch.pausedSince === undefined && watch.reportedSeq !== watch.activitySeq) {
      this.arm(watch, WORKER_SILENCE_MS)
    }
  }
}
