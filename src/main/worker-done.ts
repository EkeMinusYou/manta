/**
 * The explicit worker completion report (#147), modelled on Orca's
 * `worker_done` (src/cli/specs/orchestration-send-spec.ts and the
 * runner's send validation in the local Orca checkout): a Dispatch
 * settles only when the worker sends that signal with an explicit
 * outcome and a non-empty body; a turn that ends without it is
 * reported as stopped-without-reporting and never settles the task
 * as done.
 *
 * Manta has no mailbox: the worker's final answer IS its report, so
 * the explicit signal rides as the closing line of that answer — a
 * per-task marker minted host-side (the same shape as the host
 * commit marker in worker-git.ts) plus a small JSON outcome. The
 * host strips the line, checks the outcome against the report body,
 * and only then may settle the task `done`. Every provider runner
 * returns through this one judgement in workers.ts; no provider is
 * judged by its turn ending.
 *
 * Closing shape (review-driven, #147 follow-up): exactly one
 * completion line, as the last non-empty line — or immediately
 * before this task's genuine host-commit request line when that
 * line closes the answer instead. Any other placement (a line of
 * prose after it, a foreign commit line after it, the commit line
 * before it, a second completion line anywhere) is not a report
 * for this task. Control lines never count as report body: with
 * them removed, an empty body or a start-announcement-only body
 * is incomplete even when a marker claims otherwise. On failure
 * and question judgements the preserved body and reason carry no
 * internal marker lines; on success the host-commit line is handed
 * back separately so the ticket reads it last, in the right order.
 *
 * Outcomes mirror Orca's:
 * - `succeeded`: the work is finished. Finished work is succeeded
 *   even when the results are bad (tests found bugs) — the problems
 *   are listed in the body above the line.
 * - `failed`: the worker could not finish (blocked, no access, a
 *   concrete failure stopped the work). The task settles failed
 *   with the worker's own summary, so Home can judge and re-dispatch.
 * - `question`: the worker ends only to ask a question (or because
 *   a gate/decision is outstanding) that the bot or owner must
 *   answer. The task is not complete; it settles failed with the
 *   question preserved, and a follow-up send carries the answer.
 *
 * Anything else — no marker, a malformed or foreign marker, a
 * marker in the wrong closing position, an empty body, or a body
 * that only announces starting work — is `incomplete`: the task
 * settles failed with the reason named and the (control-line-free)
 * body preserved on the record, so Home reads what actually
 * happened instead of a bare success. This module never retries,
 * re-prompts, or completes a case by itself.
 *
 * Summary length is not a validity condition (#166: the former
 * 200-character bound rejected an otherwise valid report in #160
 * for a 205-character summary alone). A longer summary is
 * preserved as sent — judgement and storage never cut it; any
 * shortening is display-only, at the list boundary. Orca's
 * `worker_done` likewise judges outcome and body, never a
 * subject/body length.
 */

export type WorkerDoneOutcome = 'succeeded' | 'failed' | 'question'

export type WorkerDoneKind =
  | 'succeeded'
  | 'failed'
  | 'question'
  | 'incomplete-no-marker'
  | 'incomplete-invalid-marker'
  | 'incomplete-empty'
  | 'incomplete-start-only'

export interface WorkerDoneJudgement {
  kind: WorkerDoneKind
  /** The explicit outcome, when a valid marker declared one. */
  outcome?: WorkerDoneOutcome
  /** The worker's one-line summary from the marker, when valid. */
  summary?: string
  /**
   * The report body with every control line removed (completion
   * lines and host-commit request lines never appear here).
   */
  body: string
  /**
   * On a `succeeded` judgement in the commit shape, this task's
   * genuine host-commit request line, handed back separately so
   * workers.ts can re-attach it last before `ticket.finish`.
   */
  hostCommitLine?: string
  /** Why the task must not settle done (human-readable, Home-facing). */
  reason?: string
}

/** One screenful of the worker's own words, as Orca's stop report keeps. */
export const WORKER_DONE_REPORT_MAX_CHARS = 2_000

/** The report excerpt carried on an incomplete/failed judgement. */
export function workerDoneReportExcerpt(body: string): string {
  const trimmed = body.trim()
  if (!trimmed) return ''
  return trimmed.length > WORKER_DONE_REPORT_MAX_CHARS
    ? '…' + trimmed.slice(-WORKER_DONE_REPORT_MAX_CHARS)
    : trimmed
}

function hasAsciiControl(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code < 0x20 || code === 0x7f) return true
  }
  return false
}

/** Any internal control line (this task's markers or a foreign one). */
const CONTROL_LINE = /^MANTA_(?:DONE|COMMIT)_\S+\s/

function stripControlTokens(text: string): string {
  return text.replace(/MANTA_(?:DONE|COMMIT)_\S+\s?/g, '')
}

/**
 * Judge one worker run's final answer against the completion report
 * this task's brief asked for. `marker` is the exact per-task
 * completion marker (including its trailing space); `commitMarker`
 * is this task's genuine host-commit marker when the host issued
 * one (undefined when no ticket exists — then no closing commit
 * line is recognised). `isStartAnnouncementOnly` is the host's
 * announcement detector (workers.ts passes the generalized preamble
 * check with the original brief), applied provider-commonly to the
 * body with control lines removed: a start announcement is not a
 * result even when a marker claims otherwise, while a short
 * substantive answer is.
 */
export function judgeWorkerReport(
  text: string,
  marker: string,
  isStartAnnouncementOnly: (body: string) => boolean,
  commitMarker?: string
): WorkerDoneJudgement {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const doneLines = lines
    .map((line, index) => ({ line, index }))
    .filter(({ line }) => line.startsWith(marker))
  const commitLines = commitMarker
    ? lines
      .map((line, index) => ({ line, index }))
      .filter(({ line }) => line.startsWith(commitMarker))
    : []
  const closing = lines
    .map((line, index) => ({ line, index }))
    .filter(({ line }) => line.trim())
  const last = closing.at(-1)
  const beforeLast = closing.at(-2)

  // Body for judgement and preservation: every internal control
  // line removed (exact markers of this task, and any foreign
  // MANTA_DONE_/MANTA_COMMIT_ line), so neither the empty/start
  // checks nor a failed record can mistake a control line for a
  // report, and no marker leaks into Home-facing text.
  const body = lines
    .filter(line => !CONTROL_LINE.test(line))
    .join('\n')
    .trim()

  const incomplete = (kind: WorkerDoneKind, reason: string): WorkerDoneJudgement =>
    ({ kind, body, reason })

  if (doneLines.length === 0) {
    if (!body) {
      return incomplete('incomplete-empty',
        'The worker ended without reporting any result, so the task is recorded as incomplete instead of done.')
    }
    if (isStartAnnouncementOnly(body)) {
      return incomplete('incomplete-start-only',
        'The worker ended after only announcing that it was starting, without an explicit completion report, so the task is recorded as incomplete instead of done. Its report text is preserved for Home to judge.')
    }
    return incomplete('incomplete-no-marker',
      'The worker ended its turn without an explicit completion report, so the task is recorded as incomplete instead of done. Its final text is preserved for Home to judge; a follow-up send can continue it.')
  }

  // Exactly one completion line, closing the answer — or closing
  // it together with the genuine host-commit line right after it.
  const doneIndex = doneLines[0]!.index
  const commitShape = commitMarker !== undefined &&
    last !== undefined && commitLines.length === 1 &&
    last.line.startsWith(commitMarker) &&
    beforeLast?.index === doneIndex
  const doneClosingPos = closing.findIndex(entry => entry.index === doneIndex)
  const beforeDone = doneClosingPos > 0 ? closing[doneClosingPos - 1] : undefined
  const plainShape = last?.index === doneIndex && commitLines.length === 0 &&
    !(beforeDone && CONTROL_LINE.test(beforeDone.line) && /^MANTA_COMMIT_/.test(beforeDone.line))
  if (doneLines.length !== 1 || commitLines.length > 1 ||
    (!commitShape && !plainShape)) {
    return incomplete('incomplete-invalid-marker',
      'The worker sent its explicit completion report in the wrong position (it must be the last line, or immediately before this task\'s host-commit line, and appear only once), so the task is recorded as incomplete instead of done. Its report text is preserved for Home to judge.')
  }

  const line = lines[doneIndex]!
  if (line.length > 32768) {
    return incomplete('incomplete-invalid-marker',
      'The worker sent an explicit completion report that was too long to verify, so the task is recorded as incomplete instead of done.')
  }
  let request: unknown
  try {
    request = JSON.parse(line.slice(marker.length))
  } catch {
    return incomplete('incomplete-invalid-marker',
      'The worker sent a malformed explicit completion report, so the task is recorded as incomplete instead of done. Its report text is preserved for Home to judge.')
  }
  const record = isRecord(request) ? request : null
  const valid = record !== null &&
    Object.keys(record).every(key => key === 'outcome' || key === 'summary') &&
    (record['outcome'] === 'succeeded' || record['outcome'] === 'failed' || record['outcome'] === 'question') &&
    typeof record['summary'] === 'string' &&
    (record['summary'] as string).trim() !== '' &&
    !hasAsciiControl(record['summary'] as string)
  if (!valid) {
    return incomplete('incomplete-invalid-marker',
      'The worker sent an invalid explicit completion report (outcome must be succeeded, failed, or question, with a non-empty summary), so the task is recorded as incomplete instead of done. Its report text is preserved for Home to judge.')
  }
  const outcome = record!['outcome'] as WorkerDoneOutcome
  const summary = stripControlTokens((record!['summary'] as string).trim())
  if (!body) {
    return incomplete('incomplete-empty',
      `The worker sent an explicit "${outcome}" completion report with no report text, so the task is recorded as incomplete instead of ${outcome}.`)
  }
  if (outcome === 'succeeded' && isStartAnnouncementOnly(body)) {
    return incomplete('incomplete-start-only',
      'The worker claimed completion but its report only announces starting work, so the task is recorded as incomplete instead of done. Its report text is preserved for Home to judge.')
  }
  if (outcome === 'succeeded') {
    return {
      kind: 'succeeded', outcome, summary, body,
      ...(commitShape ? { hostCommitLine: last!.line } : {})
    }
  }
  if (outcome === 'failed') {
    return {
      kind: 'failed', outcome, summary, body,
      reason: `The worker reported that it could not finish: ${summary}`
    }
  }
  return {
    kind: 'question', outcome, summary, body,
    reason: `The worker ended with a question for the bot or owner: ${summary}`
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
