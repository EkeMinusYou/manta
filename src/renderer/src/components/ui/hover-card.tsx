/*
 * Adapted from Orca (src/renderer/src/components/ui/hover-card.tsx)
 * at Manta's scale: the Radix hover card with Orca's floating-surface
 * tokens, without Orca's popover-layer interaction context (Manta's
 * chats host no nested popovers over links). Orca is MIT-licensed —
 * Copyright (c) 2026 Lovecast Inc. See THIRD-PARTY-NOTICES.md at the
 * repository root.
 */
import * as React from 'react'
import * as HoverCardPrimitive from 'radix-ui/hover-card'

import { cn } from '@renderer/lib/class-names'
import { usePortalContainer } from './portal-container-context'

function HoverCard({
  ...props
}: React.ComponentProps<typeof HoverCardPrimitive.Root>): React.JSX.Element {
  return <HoverCardPrimitive.Root data-slot="hover-card" {...props} />
}

function HoverCardTrigger({
  ...props
}: React.ComponentProps<typeof HoverCardPrimitive.Trigger>): React.JSX.Element {
  return <HoverCardPrimitive.Trigger data-slot="hover-card-trigger" {...props} />
}

function HoverCardContent({
  className,
  align = 'center',
  sideOffset = 4,
  ...props
}: React.ComponentProps<typeof HoverCardPrimitive.Content>): React.JSX.Element {
  return (
    <HoverCardPrimitive.Portal
      data-slot="hover-card-portal"
      container={usePortalContainer() ?? undefined}
    >
      <HoverCardPrimitive.Content
        data-slot="hover-card-content"
        align={align}
        sideOffset={sideOffset}
        className={cn(
          'z-50 w-80 origin-(--radix-hover-card-content-transform-origin) rounded-md border border-floating-border bg-floating-surface p-4 text-popover-foreground shadow-[0_16px_36px_rgba(0,0,0,0.24),inset_0_1px_0_rgba(255,255,255,0.14)] backdrop-blur-2xl outline-hidden dark:shadow-[0_20px_44px_rgba(0,0,0,0.42),inset_0_1px_0_rgba(255,255,255,0.04)]',
          className
        )}
        {...props}
      />
    </HoverCardPrimitive.Portal>
  )
}

export { HoverCard, HoverCardTrigger, HoverCardContent }
