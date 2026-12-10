/*
 * The app font control (batch BL): a port of Orca's
 * AppFontFamilyControl + FontAutocomplete
 * (src/renderer/src/components/settings/appearance/fonts/, MIT — see
 * THIRD-PARTY-NOTICES.md), adapted to Manta's primitives: the
 * installed-fonts-unavailable flag arrives as a prop (Orca keeps it
 * in a module store shared by every font picker; Manta has one
 * picker), and the ScrollArea becomes an overflow div.
 *
 * The control commits on blur: typing only edits the draft, Enter or
 * blur commits it, Escape restores the committed value, and an empty
 * commit falls back to Geist — the app font cannot be empty.
 *
 * Batch BN-2 extends the port with Orca's remaining props for the
 * CHAT font row (ChatFontFamilySetting): `defaultOptionLabel` adds
 * the empty value as a labelled first row (the chat font CAN be
 * empty — empty means "same as the app font"), `fallbackValue`
 * overrides what an empty commit lands on, and `placeholder`
 * overrides the input's placeholder. The app font row passes none
 * of them and keeps the behavior above, verbatim.
 */
import type React from 'react'
import { useCallback, useId, useMemo, useRef, useState } from 'react'
import { Check, ChevronsUpDown, CircleX } from 'lucide-react'

import {
  buildAppFontFamily,
  DEFAULT_APP_FONT_FAMILY,
  filterFontSuggestions,
  getRenderedFontSuggestions
} from '@shared/app-font'
import { t } from '@renderer/lib/i18n'
import { Input } from './ui/input'
import { Popover, PopoverAnchor, PopoverContent } from './ui/popover'

// Why: these OS-shipped fonts draw pictographs or Greek for Latin letters, so their own name would be unreadable.
const SYMBOL_FONT_FAMILIES = new Set([
  'webdings',
  'wingdings',
  'wingdings 2',
  'wingdings 3',
  'marlett',
  'symbol',
  'mt extra',
  'bookshelf symbol 7',
  'd050000l',
  'standard symbols ps'
])

function fontPreviewStyle(font: string): React.CSSProperties | undefined {
  return font && !SYMBOL_FONT_FAMILIES.has(font.toLowerCase())
    ? { fontFamily: buildAppFontFamily(font) }
    : undefined
}

type FontAutocompleteProps = {
  value: string
  suggestions: string[]
  onChange: (value: string) => void
  onRequestSuggestions?: () => void
  /** The installed-font list could not be read; the footer note says so. */
  fontsUnavailable?: boolean
  disabled?: boolean
  ariaLabel?: string
  className?: string
  /** Input placeholder; defaults to the Geist default's name. */
  placeholder?: string
  /** What an empty commit lands on; defaults to Geist (the app font cannot be empty). */
  fallbackValue?: string
  /** When set, the empty value appears as a first list row under this label, and typing the label commits empty. */
  defaultOptionLabel?: string
}

export function FontAutocomplete({
  value,
  suggestions,
  onChange,
  onRequestSuggestions,
  fontsUnavailable = false,
  disabled = false,
  ariaLabel,
  className,
  placeholder,
  fallbackValue = DEFAULT_APP_FONT_FAMILY,
  defaultOptionLabel
}: FontAutocompleteProps): React.JSX.Element {
  const [query, setQuery] = useState(value)
  const [prevValue, setPrevValue] = useState(value)
  const [open, setOpen] = useState(false)
  const [highlightedIndex, setHighlightedIndex] = useState(-1)
  const [isFilteringQuery, setIsFilteringQuery] = useState(false)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const lastCommittedValueRef = useRef(value)
  const listboxId = useId()

  const requestSuggestions = useCallback((): void => {
    onRequestSuggestions?.()
  }, [onRequestSuggestions])

  if (value !== prevValue) {
    setPrevValue(value)
    lastCommittedValueRef.current = value
    setQuery(value)
    if (value !== query) {
      setIsFilteringQuery(false)
    }
  }
  if (disabled && open) {
    setOpen(false)
    setQuery(value)
    setIsFilteringQuery(false)
  }

  const handleOpenChange = (nextOpen: boolean): void => {
    setOpen(nextOpen)
    if (nextOpen) {
      requestSuggestions()
    }
    if (!nextOpen) {
      setIsFilteringQuery(false)
    }
  }

  const normalizedQuery = query.trim().toLowerCase()
  const normalizedValue = value.trim().toLowerCase()
  // Orca's default-option shape: with a default label, the empty
  // value rides the list as a first row of its own, and a committed
  // value missing from the suggestions joins the list.
  const allSuggestions = useMemo(() => {
    if (!defaultOptionLabel) {
      return suggestions
    }
    const fonts = suggestions.filter(Boolean)
    if (value && !fonts.includes(value)) {
      fonts.push(value)
    }
    return ['', ...fonts]
  }, [defaultOptionLabel, suggestions, value])
  const filteredSuggestions = useMemo(() => {
    if (!defaultOptionLabel) {
      return filterFontSuggestions(allSuggestions, query)
    }
    // The shared filter matches on the row's text; the default
    // row's text is its label, so filter over the labelled list and
    // map the label back to the empty value.
    const labelled = allSuggestions.map((font) => font || defaultOptionLabel)
    return filterFontSuggestions(labelled, query).map((font) =>
      font === defaultOptionLabel ? '' : font
    )
  }, [allSuggestions, defaultOptionLabel, query])
  // Opening with the committed font must still show all fonts rather than filter by its name.
  const visibleSuggestions =
    !isFilteringQuery && normalizedQuery === normalizedValue
      ? allSuggestions
      : filteredSuggestions
  const renderedSuggestions = useMemo(
    () => getRenderedFontSuggestions(visibleSuggestions, highlightedIndex),
    [visibleSuggestions, highlightedIndex]
  )

  // Reconcile highlights before paint so opening/filter changes cannot flash a stale index.
  const [prevVisibleSuggestions, setPrevVisibleSuggestions] = useState(visibleSuggestions)
  const [prevOpen, setPrevOpen] = useState(open)
  const [prevHighlightedValue, setPrevHighlightedValue] = useState(value)
  if (
    visibleSuggestions !== prevVisibleSuggestions ||
    open !== prevOpen ||
    value !== prevHighlightedValue
  ) {
    setPrevVisibleSuggestions(visibleSuggestions)
    setPrevOpen(open)
    setPrevHighlightedValue(value)
    if (!open || visibleSuggestions.length === 0) {
      setHighlightedIndex(-1)
    } else if (!query.trim()) {
      // Why: an empty draft has no pick yet, so Enter commits the draft rather than the saved font.
      // Opening alone keeps the index: closing resets it to -1, so only an arrow key that opened the menu set one.
      if (visibleSuggestions !== prevVisibleSuggestions || value !== prevHighlightedValue) {
        setHighlightedIndex(-1)
      }
    } else {
      const selectedIndex = visibleSuggestions.indexOf(value)
      setHighlightedIndex(Math.max(selectedIndex, 0))
    }
  }

  const commitValue = (nextValue: string): void => {
    const trimmed = nextValue.trim()
    // Orca's commit rule: typing the default label commits the
    // empty value; an empty commit lands on the fallback.
    const committed =
      (defaultOptionLabel &&
      trimmed.toLowerCase() === defaultOptionLabel.toLowerCase()
        ? ''
        : trimmed) || fallbackValue
    setQuery(committed)
    setIsFilteringQuery(false)
    if (committed !== lastCommittedValueRef.current) {
      lastCommittedValueRef.current = committed
      onChange(committed)
    }
    setOpen(false)
  }

  const focusInput = (): void => {
    inputRef.current?.focus()
  }
  const popoverAvailableHeightStyle = {
    // Why: keep the Radix available-height clamp as inline style, as in Orca.
    maxHeight: 'var(--radix-popover-content-available-height)'
  } as React.CSSProperties

  return (
    <div ref={rootRef} className={className ?? 'relative w-64'}>
      <Popover open={open && !disabled} onOpenChange={handleOpenChange}>
        <PopoverAnchor asChild>
          <div className="relative">
            <Input
              ref={inputRef}
              value={query}
              disabled={disabled}
              aria-label={ariaLabel}
              onChange={(e) => {
                const next = e.target.value
                requestSuggestions()
                setQuery(next)
                setIsFilteringQuery(true)
                setOpen(true)
              }}
              onFocus={() => {
                requestSuggestions()
                setIsFilteringQuery(false)
                setOpen(true)
              }}
              onBlur={() => {
                if (!disabled) {
                  commitValue(query)
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setQuery(lastCommittedValueRef.current)
                  if (open) {
                    e.preventDefault()
                    setOpen(false)
                    setIsFilteringQuery(false)
                  }
                  return
                }

                if (e.key === 'ArrowDown') {
                  e.preventDefault()
                  setOpen(true)
                  if (visibleSuggestions.length > 0) {
                    setHighlightedIndex((current) =>
                      current < 0
                        ? 0
                        : Math.min(current + 1, visibleSuggestions.length - 1)
                    )
                  }
                  return
                }

                if (e.key === 'ArrowUp') {
                  e.preventDefault()
                  setOpen(true)
                  if (visibleSuggestions.length > 0) {
                    setHighlightedIndex((current) =>
                      current < 0
                        ? visibleSuggestions.length - 1
                        : Math.max(current - 1, 0)
                    )
                  }
                  return
                }

                if (e.key === 'Enter' && e.nativeEvent.isComposing) {
                  return
                }

                if (e.key === 'Enter' && open && highlightedIndex >= 0) {
                  const highlightedFont = visibleSuggestions[highlightedIndex]
                  if (highlightedFont !== undefined) {
                    e.preventDefault()
                    commitValue(highlightedFont)
                  }
                } else if (e.key === 'Enter') {
                  e.preventDefault()
                  commitValue(query)
                }
              }}
              placeholder={placeholder ?? DEFAULT_APP_FONT_FAMILY}
              className="pr-18"
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={open}
              aria-controls={listboxId}
              aria-activedescendant={
                open && highlightedIndex >= 0
                  ? `${listboxId}-option-${highlightedIndex}`
                  : undefined
              }
            />
            <div className="absolute inset-y-0 right-2 flex items-center gap-1">
              {query ? (
                <button
                  type="button"
                  disabled={disabled}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    // Clearing starts a fresh search; blur or Enter commits it, so a fallback cannot refill the field.
                    setQuery('')
                    setIsFilteringQuery(true)
                    setOpen(true)
                    focusInput()
                  }}
                  className="rounded-sm p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  aria-label={t('フォントの選択をクリア')}
                  title={t('クリア')}
                >
                  <CircleX className="size-3.5" />
                </button>
              ) : null}
              <button
                type="button"
                disabled={disabled}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  const nextOpen = !open
                  setOpen(nextOpen)
                  if (!nextOpen) {
                    setIsFilteringQuery(false)
                  }
                  if (nextOpen) {
                    requestSuggestions()
                    focusInput()
                  }
                }}
                className="rounded-sm p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                aria-label={t('フォントの候補を切り替えます')}
                title={t('フォント')}
              >
                <ChevronsUpDown className="size-3.5" />
              </button>
            </div>
          </div>
        </PopoverAnchor>

        {/* Portal outside Settings so option scrollIntoView cannot scroll the whole pane away. */}
        <PopoverContent
          align="start"
          className="w-[var(--radix-popover-trigger-width)]"
          wheelScroll
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => e.preventDefault()}
          onInteractOutside={(e) => {
            // The input/buttons are anchors outside content; prevent Radix from dismissing on those clicks.
            if (rootRef.current?.contains(e.target as Node)) {
              e.preventDefault()
            }
          }}
        >
          <div
            className={
              renderedSuggestions.length > 8 ? 'h-64 overflow-y-auto' : 'overflow-y-auto'
            }
            style={popoverAvailableHeightStyle}
          >
            <div id={listboxId} role="listbox" className="p-1">
              {visibleSuggestions.length > 0 ? (
                renderedSuggestions.map(({ font, sourceIndex }) => (
                  <button
                    key={font}
                    type="button"
                    id={`${listboxId}-option-${sourceIndex}`}
                    role="option"
                    aria-selected={sourceIndex === highlightedIndex}
                    ref={(element) => {
                      if (element && sourceIndex === highlightedIndex) {
                        element.scrollIntoView({ block: 'nearest' })
                      }
                    }}
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseEnter={() => setHighlightedIndex(sourceIndex)}
                    onClick={() => commitValue(font)}
                    // Why content-visibility: each row loads its own font, so skip offscreen rows until scrolled to; 20px is the line height inside py-2.
                    className={`flex w-full items-center justify-between rounded-sm px-3 py-2 text-left text-sm transition-colors [contain-intrinsic-size:auto_20px] [content-visibility:auto] ${
                      sourceIndex === highlightedIndex
                        ? 'bg-accent text-accent-foreground'
                        : 'hover:bg-muted/60'
                    }`}
                  >
                    <span className="truncate" style={fontPreviewStyle(font)}>
                      {font || defaultOptionLabel}
                    </span>
                    {font === value ? <Check className="ml-3 size-4 shrink-0" /> : null}
                  </button>
                ))
              ) : (
                <div className="px-3 py-3 text-sm text-muted-foreground">
                  {t('一致するフォントがありません。')}
                </div>
              )}
            </div>
          </div>
          {fontsUnavailable ? (
            <p className="border-t border-border px-3 py-2 text-xs text-muted-foreground">
              {t('インストール済みのフォントを一覧表示できませんでした。使用するには、インストール済みのフォント名を入力してください。')}
            </p>
          ) : null}
        </PopoverContent>
      </Popover>
    </div>
  )
}
