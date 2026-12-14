import { useEffect, useRef, useState } from 'react'
import type { DispatchSummary } from '../types'

/**
 * #156 round 3: fetch one dispatch's full result detail, on demand.
 *
 * The screen's list IPCs carry only a summary (`resultSummarized`,
 * distinct from the display cap `resultTruncated`). This hook is
 * the shared "expand to read the rest" path for the chat worker
 * card and the item timeline: it fetches only while `expanded`,
 * only for a done dispatch whose list copy was summarized, and
 * only once per bot+dispatch — the held detail is keyed to its
 * bot and dispatch id, a response naming any other bot/id is
 * rejected (never shown, never passed to the parent), and a
 * failed read latches into `failed` for an explicit `retry()`
 * instead of refetching in a loop. The full text itself is the
 * single-dispatch read's display text (the same 20k cap the
 * detail views have always shown).
 */
export function useDispatchResultDetail(
  dispatch: Pick<DispatchSummary, 'botName' | 'id' | 'status' | 'resultSummarized'>,
  expanded: boolean,
  onLoaded?: (detail: DispatchSummary) => void
): {
  /** The fetched full detail for THIS dispatch, once it lands. */
  detail: DispatchSummary | null
  /** A fetch was attempted and failed; the summary stays up. */
  failed: boolean
  /** This dispatch still needs its detail (drives affordances). */
  needsDetail: boolean
  /** Re-attempt after a failure. */
  retry: () => void
} {
  const [detail, setDetail] = useState<DispatchSummary | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const onLoadedRef = useRef(onLoaded)
  onLoadedRef.current = onLoaded
  const detailForDispatch =
    detail && detail.botName === dispatch.botName && detail.id === dispatch.id ? detail : null
  const needsDetail =
    dispatch.status === 'done' && dispatch.resultSummarized === true && !detailForDispatch
  useEffect(() => {
    if (!expanded || !needsDetail || failed) return
    const fetchDetail = window.manta.dispatchProgress?.(dispatch.botName, dispatch.id, 'check')
    if (!fetchDetail) {
      setFailed(true)
      return
    }
    let live = true
    void fetchDetail
      .then((result) => {
        if (!live) return
        if (
          result?.resultText &&
          result.botName === dispatch.botName &&
          result.id === dispatch.id
        ) {
          setDetail(result)
          onLoadedRef.current?.(result)
        } else {
          setFailed(true)
        }
      })
      .catch(() => {
        if (live) setFailed(true)
      })
    return () => { live = false }
  }, [expanded, needsDetail, failed, attempt, dispatch.botName, dispatch.id])
  return {
    detail: detailForDispatch,
    failed,
    needsDetail,
    retry: () => {
      setFailed(false)
      setAttempt((value) => value + 1)
    }
  }
}
