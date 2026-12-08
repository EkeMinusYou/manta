/*
 * Ported verbatim from Orca (src/renderer/src/components/ui/popover-layer-context.ts).
 * Orca is MIT-licensed — Copyright (c) 2026 Lovecast Inc.
 * See THIRD-PARTY-NOTICES.md at the repository root.
 */
import { createContext, useContext } from 'react'

/** True inside popover content: overlays opened from there must stack over the popover (z-[60]). */
export const PopoverLayerContext = createContext(false)

export function useInsidePopover(): boolean {
  return useContext(PopoverLayerContext)
}
