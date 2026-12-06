/*
 * Ported verbatim from Orca (src/renderer/src/components/ui/security-surface.tsx).
 * Orca is MIT-licensed — Copyright (c) 2026 Lovecast Inc.
 * See THIRD-PARTY-NOTICES.md at the repository root.
 */
import type React from 'react'
import * as Slot from 'radix-ui/slot'

/** Host-owned tokens a plugin theme cannot restyle; see `.plugin-security-chrome` in styles.css. */
export const SECURITY_SURFACE_CLASS = 'plugin-security-chrome'

/** Apply host-owned tokens to non-dialog trust decisions; dialogs use surface="security". */
export function SecuritySurface({ children }: { children: React.ReactElement }): React.JSX.Element {
  return (
    <Slot.Root data-slot="security-surface" className={SECURITY_SURFACE_CLASS}>
      {children}
    </Slot.Root>
  )
}
