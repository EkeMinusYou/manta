import { useEffect, useRef } from 'react'
import { ArrowDown, ArrowUp, Search, X } from 'lucide-react'
import { Button } from '@renderer/components/ui/button'
import { ImeInput } from '@renderer/lib/text-input/ime/ime-text-field'
import { t as translate } from '@renderer/lib/i18n'
import type { FindInChat } from '@renderer/lib/find-in-chat'
import { findTargetOwnsEscape } from '@renderer/lib/find-in-chat'

/** The find bar itself, pinned over a transcript's top-right. */
export function FindBar(props: { find: FindInChat }): React.JSX.Element {
  const { find } = props
  const inputRef = useRef<HTMLInputElement | null>(null)
  // Opening focuses the input AND selects the retained query
  // (batch BN-5, cluster C §2; Orca's find open), so re-opening
  // with ⌘F starts from the whole previous text, ready to replace.
  useEffect(() => {
    const el = inputRef.current
    if (!el) return
    el.focus()
    el.select()
  }, [])
  // Escape reaches the bar from anywhere in the window while it is
  // open (BN-5 §2; Orca's chat-root capture): the chat root's own
  // Escape targets are the bar's concern, while a menu, dialog or
  // expanded field keeps its Escape for its own layer.
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      if (event.defaultPrevented || event.isComposing) return
      const target = event.target
      const bar = find.barRef.current
      const inBar = bar !== null && target instanceof Node && bar.contains(target)
      if (!inBar) {
        if (findTargetOwnsEscape(target)) return
        if (
          target instanceof Element &&
          target.closest(
            '[data-radix-popper-content-wrapper], [role="dialog"], [role="menu"]'
          )
        ) {
          return
        }
      }
      event.preventDefault()
      find.close()
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [find])
  return (
    <div
      ref={find.barRef}
      className="find-bar absolute top-12 right-3 z-20 flex items-center gap-1.5 rounded-lg border border-border bg-popover px-2 py-1.5 shadow-md"
    >
      <Search className="size-3.5 text-muted-foreground" />
      {/* ImeInput (Orca's find bar input): an Enter that only
          confirms an IME composition belongs to the IME and must not
          walk the matches; a settled Enter still does. */}
      <ImeInput
        ref={inputRef}
        value={find.query}
        onChange={(event) => find.setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            if (event.shiftKey) find.prev()
            else find.next()
          }
        }}
        placeholder={translate('会話内を検索')}
        aria-label={translate('会話内を検索')}
        className="w-44 bg-transparent text-[13px] text-foreground outline-none placeholder:text-muted-foreground"
      />
      <span className="min-w-10 text-center text-xs text-muted-foreground">
        {find.query.trim()
          ? find.matchCount === 0
            ? translate('0 件')
            : `${find.current + 1} / ${find.matchCount}`
          : ''}
      </span>
      <Button
        size="icon-xs"
        variant="ghost"
        onClick={find.prev}
        disabled={find.matchCount === 0}
        aria-label={translate('前の一致')}
      >
        <ArrowUp />
      </Button>
      <Button
        size="icon-xs"
        variant="ghost"
        onClick={find.next}
        disabled={find.matchCount === 0}
        aria-label={translate('次の一致')}
      >
        <ArrowDown />
      </Button>
      <Button
        size="icon-xs"
        variant="ghost"
        onClick={() => find.close()}
        aria-label={translate('検索を閉じる')}
      >
        <X />
      </Button>
    </div>
  )
}
