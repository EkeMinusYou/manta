import { useCallback, useRef, useState } from 'react'

// Window-local, bounded even when many short-lived workers are opened.
const positions = new Map<string, { top: number; following: boolean }>()

export function useScreenScroll(key: string, transcript = false) {
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const followRef = useRef(transcript)
  const [showJump, setShowJump] = useState(false)

  // React 19 detaches this ref on both screen changes and unmount. Recording
  // during scroll avoids reading a clamped offset after children are removed.
  const attach = useCallback((el: HTMLDivElement | null) => {
    if (!el) return
    scrollRef.current = el
    const saved = positions.get(key)
    followRef.current = saved?.following ?? transcript
    let pending = saved?.top ?? 0
    // Select labels mount through portals and can change row height during
    // the same commit. Reapply the saved offset once after layout settles.
    let settling = !followRef.current && pending > 0
    let lastTop = 0
    const maxTop = () => Math.max(0, el.scrollHeight - el.clientHeight)
    const remember = () => {
      lastTop = el.scrollTop
      positions.delete(key)
      positions.set(key, { top: pending || el.scrollTop, following: followRef.current })
      if (positions.size > 200) positions.delete(positions.keys().next().value!)
      if (transcript) setShowJump(!followRef.current && maxTop() - el.scrollTop > 48)
    }
    const restore = () => {
      if (followRef.current) {
        pending = 0
        el.scrollTop = maxTop()
      } else if (pending) {
        el.scrollTop = pending
        if (!settling && maxTop() >= pending) pending = 0
      }
      remember()
    }
    const onScroll = () => {
      // A partially loaded history may still be shorter than the saved offset.
      if (settling || (pending && el.scrollTop >= maxTop() - 1)) return
      pending = 0
      // A resize or a second streaming chunk can move the bottom before
      // the scroll event for our last write arrives. Only detach on ascent.
      if (transcript) {
        if (maxTop() - el.scrollTop <= 4) followRef.current = true
        else if (el.scrollTop < lastTop) followRef.current = false
      }
      remember()
    }
    if (!followRef.current && !pending) el.scrollTop = 0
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

  return { attach, scrollRef, followRef, showJump, setShowJump }
}
