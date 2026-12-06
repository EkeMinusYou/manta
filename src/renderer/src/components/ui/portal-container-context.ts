/*
 * Ported verbatim from Orca (src/renderer/src/components/ui/portal-container-context.ts).
 * Orca is MIT-licensed — Copyright (c) 2026 Lovecast Inc.
 * See THIRD-PARTY-NOTICES.md at the repository root.
 */
import { createContext, useContext } from 'react'

export const PortalContainerContext = createContext<HTMLElement | null | undefined>(undefined)

export function usePortalContainer(portalContainer?: HTMLElement | null) {
  const inheritedContainer = useContext(PortalContainerContext)
  return portalContainer === undefined ? inheritedContainer : portalContainer
}
