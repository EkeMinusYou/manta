import { useCallback, useRef, useState } from 'react'

// Window-local, bounded even when many short-lived workers are opened.
const positions = new Map<string, { top: number; following: boolean }>()

function rememberPosition(key: string, top: number, following: boolean): void {
  positions.delete(key)
  positions.set(key, { top, following })
  if (positions.size > 200) positions.delete(positions.keys().next().value!)
}

/**
 * Forget a screen's saved reading position so its next attach follows
 * the tail (Orca's transcript-key swap resets following to the end in
 * use-native-chat-transcript-scroll). Selecting a worker conversation
 * is such a swap: it lands at the latest message even when an earlier
 * visit ended scrolled up, and the resize observer in attach keeps
 * pinning the tail while the async history and late images grow the
 * content. A reader who then scrolls up detaches again as usual.
 */
export function pinScreenScrollToBottom(key: string): void {
  rememberPosition(key, 0, true)
}

export function useScreenScroll(key: string, transcript = false) {
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const followRef = useRef(transcript)
  // The pending detached restore offset, shared with scrollToBottom so
  // an explicit jump to the tail cancels a restore still in flight.
  const pendingRef = useRef(0)
  const [showJump, setShowJump] = useState(false)

  // React 19 detaches this ref on both screen changes and unmount. Recording
  // during scroll avoids reading a clamped offset after children are removed.
  const attach = useCallback((el: HTMLDivElement | null) => {
    if (!el) return
    scrollRef.current = el
    const saved = positions.get(key)
    followRef.current = saved?.following ?? transcript
    pendingRef.current = saved?.top ?? 0
    // Select labels mount through portals and can change row height during
    // the same commit. Reapply the saved offset once after layout settles.
    let settling = !followRef.current && pendingRef.current > 0
    let lastTop = 0
    const maxTop = () => Math.max(0, el.scrollHeight - el.clientHeight)
    const remember = () => {
      lastTop = el.scrollTop
      rememberPosition(key, pendingRef.current || el.scrollTop, followRef.current)
      if (transcript) setShowJump(!followRef.current && maxTop() - el.scrollTop > 48)
    }
    const restore = () => {
      if (followRef.current) {
        pendingRef.current = 0
        el.scrollTop = maxTop()
      } else if (pendingRef.current) {
        el.scrollTop = pendingRef.current
        if (!settling && maxTop() >= pendingRef.current) pendingRef.current = 0
      }
      remember()
    }
    const onScroll = () => {
      // A partially loaded history may still be shorter than the saved offset.
      if (settling || (pendingRef.current && el.scrollTop >= maxTop() - 1)) return
      pendingRef.current = 0
      // A resize or a second streaming chunk can move the bottom before
      // the scroll event for our last write arrives. Only detach on ascent.
      if (transcript) {
        if (maxTop() - el.scrollTop <= 4) followRef.current = true
        else if (el.scrollTop < lastTop) followRef.current = false
      }
      remember()
    }
    if (!followRef.current && !pendingRef.current) el.scrollTop = 0
    restore()
    const frame = settling ? requestAnimationFrame(() => {
      settling = false
      restore()
    }) : null
    el.addEventListener('scroll', onScroll)
    const observer = new ResizeObserver(restore)
    observer.observe(el)
    if (el.firstElementChild) observer.observe(el.firstElementChild)
    return () => {
      if (frame !== null) cancelAnimationFrame(frame)
      observer.disconnect()
      el.removeEventListener('scroll', onScroll)
      scrollRef.current = null
    }
  }, [key, transcript])

  /**
   * Jump a mounted screen to its tail and follow it again. Re-selecting
   * the already-open worker conversation does not remount, so attach
   * never reruns; this is the live counterpart of
   * pinScreenScrollToBottom. Cancelling the pending detached restore
   * keeps a settling frame from pulling the view back up, and the
   * resize observer keeps the tail pinned as late content grows.
   */
  const scrollToBottom = useCallback(() => {
    followRef.current = true
    pendingRef.current = 0
    rememberPosition(key, 0, true)
    const el = scrollRef.current
    if (el) {
      el.scrollTop = Math.max(0, el.scrollHeight - el.clientHeight)
    }
    if (transcript) setShowJump(false)
  }, [key, transcript])

  return { attach, scrollRef, followRef, showJump, setShowJump, scrollToBottom }
}
