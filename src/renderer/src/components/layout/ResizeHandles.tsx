import { useRef } from 'react'
import { t as translate } from '@renderer/lib/i18n'

/**
 * The left sidebar's drag range and factory width (batch M). The
 * main process clamps the persisted value to the same range
 * (settings.ts SIDEBAR_WIDTH_*); the numbers are duplicated here
 * because the renderer cannot import main-process values.
 */
export const SIDEBAR_WIDTH_DEFAULT = 280

const SIDEBAR_WIDTH_MIN = 200

const SIDEBAR_WIDTH_MAX = 480

export function clampSidebarWidth(width: number): number {
  if (!Number.isFinite(width)) return SIDEBAR_WIDTH_DEFAULT
  return Math.min(SIDEBAR_WIDTH_MAX, Math.max(SIDEBAR_WIDTH_MIN, Math.round(width)))
}

/**
 * The drag handle on a sidebar's right edge (batch M): pointer drag
 * resizes live, the drop commits (and persists), arrow keys nudge,
 * a double-click returns to the factory width. Orca's chrome layout
 * offers the same drag on its sidebar (use-app-chrome-layout).
 */
export function SidebarResizeHandle(props: {
  width: number
  onResize: (width: number) => void
  onCommit: (width: number) => void
}): React.JSX.Element {
  const dragRef = useRef<{ startX: number; startWidth: number } | null>(null)
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={translate('サイドバーの幅を変える')}
      title={translate('ドラッグでサイドバーの幅を変えられます')}
      tabIndex={0}
      className="absolute inset-y-0 right-0 z-20 w-1.5 cursor-col-resize touch-none outline-none hover:bg-primary/30 focus-visible:bg-primary/40"
      onPointerDown={(event) => {
        event.preventDefault()
        dragRef.current = { startX: event.clientX, startWidth: props.width }
        const move = (moveEvent: PointerEvent): void => {
          const drag = dragRef.current
          if (!drag) return
          props.onResize(
            clampSidebarWidth(drag.startWidth + (moveEvent.clientX - drag.startX))
          )
        }
        const up = (upEvent: PointerEvent): void => {
          const drag = dragRef.current
          dragRef.current = null
          window.removeEventListener('pointermove', move)
          window.removeEventListener('pointerup', up)
          if (drag) {
            props.onCommit(
              clampSidebarWidth(drag.startWidth + (upEvent.clientX - drag.startX))
            )
          }
        }
        window.addEventListener('pointermove', move)
        window.addEventListener('pointerup', up)
      }}
      onKeyDown={(event) => {
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          event.preventDefault()
          props.onCommit(props.width + (event.key === 'ArrowRight' ? 8 : -8))
        }
      }}
      onDoubleClick={() => props.onCommit(SIDEBAR_WIDTH_DEFAULT)}
    />
  )
}

/**
 * The right Bot panel's drag range and factory width (batch Q;
 * default aligned to Orca's 344 in batch AD — the 320 was the
 * port's w-80 inertia, AE #14). The panel was ported at a fixed
 * w-80; the QA surface loop flagged it (R6) — Orca's right sidebar
 * drags too (its layout constants hold RIGHT_SIDEBAR_MIN/MAX_WIDTH;
 * its range is 200–500, Manta keeps 240–560 for its label+value
 * rows, the recorded batch Q reason). The main process clamps the
 * persisted value to the same range (settings.ts PANEL_WIDTH_*);
 * the numbers are duplicated here, as the sidebar's are.
 */
export const PANEL_WIDTH_DEFAULT = 350

const PANEL_WIDTH_MIN = 240

const PANEL_WIDTH_MAX = 560

export function clampPanelWidth(width: number): number {
  if (!Number.isFinite(width)) return PANEL_WIDTH_DEFAULT
  return Math.min(PANEL_WIDTH_MAX, Math.max(PANEL_WIDTH_MIN, Math.round(width)))
}

/**
 * The drag handle on the Bot panel's left edge (batch Q): the
 * SidebarResizeHandle's mirror — pointer drag resizes live (the
 * panel grows as the edge moves left), the drop commits (and
 * persists), arrow keys move the edge, a double-click returns to
 * the factory width.
 */
export function PanelResizeHandle(props: {
  width: number
  onResize: (width: number) => void
  onCommit: (width: number) => void
}): React.JSX.Element {
  const dragRef = useRef<{ startX: number; startWidth: number } | null>(null)
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={translate('パネルの幅を変える')}
      title={translate('ドラッグでパネルの幅を変えられます')}
      tabIndex={0}
      className="absolute inset-y-0 left-0 z-20 w-1.5 cursor-col-resize touch-none outline-none hover:bg-primary/30 focus-visible:bg-primary/40"
      onPointerDown={(event) => {
        event.preventDefault()
        dragRef.current = { startX: event.clientX, startWidth: props.width }
        const move = (moveEvent: PointerEvent): void => {
          const drag = dragRef.current
          if (!drag) return
          props.onResize(
            clampPanelWidth(drag.startWidth + (drag.startX - moveEvent.clientX))
          )
        }
        const up = (upEvent: PointerEvent): void => {
          const drag = dragRef.current
          dragRef.current = null
          window.removeEventListener('pointermove', move)
          window.removeEventListener('pointerup', up)
          if (drag) {
            props.onCommit(
              clampPanelWidth(drag.startWidth + (drag.startX - upEvent.clientX))
            )
          }
        }
        window.addEventListener('pointermove', move)
        window.addEventListener('pointerup', up)
      }}
      onKeyDown={(event) => {
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          event.preventDefault()
          props.onCommit(props.width + (event.key === 'ArrowLeft' ? 8 : -8))
        }
      }}
      onDoubleClick={() => props.onCommit(PANEL_WIDTH_DEFAULT)}
    />
  )
}
