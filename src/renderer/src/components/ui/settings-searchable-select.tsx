/*
 * Ported from Orca (src/renderer/src/components/settings/form-controls/
 * SettingsSearchableSelect.tsx), MIT — see THIRD-PARTY-NOTICES.md.
 *
 * The user-visible grammar is Orca's: a popover select with a search
 * field, grouped options filtered by settings-form-option-filter,
 * type-to-open on the trigger (a single printable key opens and
 * seeds the query; IME-composing keys are ignored), the highlight
 * bookkeeping that re-derives the active row from (query, value)
 * exactly as Orca's cmdk wiring does, footer actions reachable by
 * arrows/Enter, and the checked row scrolled into view on open.
 *
 * The one implementation adaptation: Orca builds on cmdk's Command
 * primitives, which are not among Manta's dependencies — the list is
 * a hand-rolled listbox on Manta's Radix Popover instead (the same
 * substitution batch BL made for FontAutocomplete). Filtering itself
 * is the verbatim-ported filter module.
 */
import type React from 'react'
import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import { Check, ChevronsUpDown } from 'lucide-react'
import { Button } from './button'
import { Popover, PopoverContent, PopoverTrigger } from './popover'
import { Tooltip, TooltipContent, TooltipTrigger } from './tooltip'
import { cn } from '@renderer/lib/class-names'
import { t } from '@renderer/lib/i18n'
import { isImeCompositionKeyDown } from '@renderer/lib/text-input/ime/ime-composition-keyboard-event'
import { filterSearchableSelectGroups } from './settings-form-option-filter'

export type SettingsSearchableSelectOption = {
  value: string
  label: string
  icon?: React.ReactNode
  /** Muted text after the label. */
  detail?: React.ReactNode
  keywords?: readonly string[]
  disabled?: boolean
  /** Language of the label when it differs from the UI's, e.g. a language's native name. */
  lang?: string
  action?: Omit<SettingsSearchableSelectAction, 'key'>
}

export type SettingsSearchableSelectGroup = {
  key: string
  heading?: string
  /** Draws a divider above this group when another group precedes it. */
  separated?: boolean
  /** A quiet link at the right of the heading, e.g. to browse more of this group online. */
  headingAction?: SettingsSearchableSelectHeadingAction
  options: readonly SettingsSearchableSelectOption[]
}

type SettingsSearchableSelectHeadingAction = {
  label: string
  /** Full name for assistive tech, e.g. where the link goes. */
  ariaLabel: string
  icon?: React.ReactNode
  onSelect: () => void
}

export type SettingsSearchableSelectAction = {
  key: string
  label: string
  icon?: React.ReactNode
  onSelect: () => void
}

type SettingsSearchableSelectProps = {
  ariaLabel: string
  value: string
  groups: readonly SettingsSearchableSelectGroup[]
  onValueChange: (value: string) => void
  searchPlaceholder: string
  compact?: boolean
  /** Size the trigger to its value like the plain settings selects, instead of a fixed 220px. */
  fitValue?: boolean
  emptyText?: string
  open?: boolean
  disabled?: boolean
  onOpenChange?: (open: boolean) => void
  query?: string
  onQueryChange?: (query: string) => void
  /** Reapplying a theme can clear its custom color overrides. */
  allowReselect?: boolean
  /** Non-selectable rows after the options, e.g. a loading indicator. */
  status?: React.ReactNode
  /** Footer rows that run a command instead of picking a value. */
  actions?: readonly SettingsSearchableSelectAction[]
  /** Footer actions become list items: arrow keys reach them and Enter runs one when nothing matches. */
  navigableActions?: boolean
}

// Why a prefix: footer commands share the highlight value space with option values.
function actionCommandValue(key: string): string {
  return `settings-select-action:${key}`
}

type Entry =
  | { kind: 'option'; option: SettingsSearchableSelectOption }
  | { kind: 'action'; action: SettingsSearchableSelectAction }

function entryValue(entry: Entry): string {
  return entry.kind === 'option' ? entry.option.value : actionCommandValue(entry.action.key)
}

/** A searchable settings dropdown that matches the New Worktree dialog pickers. */
export function SettingsSearchableSelect({
  ariaLabel,
  value,
  groups,
  onValueChange,
  searchPlaceholder,
  emptyText,
  compact = false,
  fitValue = false,
  open: controlledOpen,
  disabled = false,
  onOpenChange,
  query: controlledQuery,
  onQueryChange,
  allowReselect = false,
  status,
  actions,
  navigableActions = false
}: SettingsSearchableSelectProps): React.JSX.Element {
  const [internalOpen, setOpen] = useState(false)
  const [internalQuery, setInternalQuery] = useState('')
  // Why reset in render, not remount on `disabled`: a remount drops focus from the trigger.
  const [wasDisabled, setWasDisabled] = useState(disabled)
  if (wasDisabled !== disabled) {
    setWasDisabled(disabled)
    if (disabled) {
      setOpen(false)
      setInternalQuery('')
    }
  }
  const open = controlledOpen ?? internalOpen
  const query = controlledQuery ?? internalQuery
  const setQuery = useCallback(
    (next: string) => {
      setInternalQuery(next)
      onQueryChange?.(next)
    },
    [onQueryChange]
  )
  const [commandSelection, setCommandSelection] = useState<{
    value: string
    selectedValue: string
    query: string
  }>(() => ({ value, selectedValue: value, query: '' }))
  const inputRef = useRef<HTMLInputElement | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)
  const selected = groups.flatMap((group) => group.options).find((option) => option.value === value)
  const visibleGroups = open ? filterSearchableSelectGroups(groups, query) : []
  const entries: Entry[] = [
    ...visibleGroups.flatMap((group) =>
      group.options
        .filter((option) => !option.disabled)
        .map((option): Entry => ({ kind: 'option', option }))
    ),
    ...(navigableActions && actions
      ? actions.map((action): Entry => ({ kind: 'action', action }))
      : [])
  ]
  const enabledOptions = entries.filter(
    (entry): entry is Extract<Entry, { kind: 'option' }> => entry.kind === 'option'
  )
  const selectedValueChanged = commandSelection.selectedValue !== value
  const defaultCommandValue =
    (!query.trim() || selectedValueChanged
      ? enabledOptions.find((entry) => entry.option.value === value)?.option.value
      : undefined) ??
    (entries[0] ? entryValue(entries[0]) : undefined) ??
    ''
  const commandValue =
    commandSelection.query === query &&
    commandSelection.selectedValue === value &&
    entries.some((entry) => entryValue(entry) === commandSelection.value)
      ? commandSelection.value
      : defaultCommandValue

  const handleOpenChange = useCallback(
    (next: boolean) => {
      const nextOpen = next && !disabled
      setOpen(nextOpen)
      setQuery('')
      setCommandSelection({ value, selectedValue: value, query: '' })
      onOpenChange?.(nextOpen)
    },
    [disabled, onOpenChange, setQuery, value]
  )

  const close = (): void => handleOpenChange(false)

  const activate = (entry: Entry): void => {
    if (entry.kind === 'action') {
      close()
      entry.action.onSelect()
      return
    }
    close()
    if (allowReselect || entry.option.value !== value) {
      onValueChange(entry.option.value)
    }
  }

  const moveHighlight = (delta: number): void => {
    if (entries.length === 0) return
    const index = entries.findIndex((entry) => entryValue(entry) === commandValue)
    const next = entries[(index + delta + entries.length) % entries.length]
    if (next) {
      setCommandSelection({ value: entryValue(next), selectedValue: value, query })
    }
  }

  // Keep the highlighted row in view (on open Orca scrolls to the checked row).
  useEffect(() => {
    if (!open) return
    const target =
      listRef.current?.querySelector('[data-checked="true"]') ??
      listRef.current?.querySelector('[data-highlighted="true"]')
    target?.scrollIntoView({ block: 'nearest' })
  }, [open ])

  useEffect(() => {
    if (!open) return
    listRef.current
      ?.querySelector('[data-highlighted="true"]')
      ?.scrollIntoView({ block: 'nearest' })
  }, [commandValue, open])

  const handleTriggerKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>): void => {
    if (
      open ||
      event.defaultPrevented ||
      event.nativeEvent.isComposing ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey
    ) {
      return
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      handleOpenChange(true)
    } else if (event.key.length === 1 && /\S/.test(event.key)) {
      event.preventDefault()
      handleOpenChange(true)
      setQuery(event.key)
    }
  }

  const handleInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      moveHighlight(1)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      moveHighlight(-1)
    } else if (event.key === 'Enter') {
      if (isImeCompositionKeyDown(event)) return
      const entry = entries.find((candidate) => entryValue(candidate) === commandValue)
      if (entry) {
        event.preventDefault()
        activate(entry)
      }
    }
  }

  const rowClass = (highlighted: boolean): string =>
    cn(
      'flex w-full min-w-0 cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm outline-none',
      highlighted && 'bg-accent text-accent-foreground'
    )

  return (
    <Popover open={open && !disabled} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant={compact ? 'ghost' : 'outline'}
          size="sm"
          role="combobox"
          aria-expanded={open && !disabled}
          aria-label={ariaLabel}
          disabled={disabled}
          onKeyDown={handleTriggerKeyDown}
          className={
            compact
              ? 'w-auto min-w-0 max-w-56 justify-between'
              : fitValue
                ? 'min-w-32 justify-between'
                : 'min-w-[220px] justify-between'
          }
        >
          <span className="inline-flex min-w-0 flex-1 items-center gap-2">
            {selected?.icon}
            <span className="truncate">{selected?.label ?? value}</span>
          </span>
          <ChevronsUpDown className="size-3.5 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="flex max-h-(--radix-popover-content-available-height) w-[max(var(--radix-popover-trigger-width),18rem)] flex-col p-0"
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          requestAnimationFrame(() => {
            inputRef.current?.focus()
            // Why: long lists open scrolled to the current choice, like a native select.
            listRef.current
              ?.querySelector('[data-checked="true"]')
              ?.scrollIntoView({ block: 'nearest' })
          })
        }}
      >
        <div className="flex shrink-0 items-center gap-2 border-b border-border px-3">
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={handleInputKeyDown}
            placeholder={searchPlaceholder}
            aria-label={searchPlaceholder}
            className="flex h-9 w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
        </div>
        <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto p-1">
          {visibleGroups.length === 0 && !status ? (
            <div className="py-6 text-center text-sm text-muted-foreground">
              {emptyText ?? t('一致するものがありません')}
            </div>
          ) : null}
          {visibleGroups.map((group, groupIndex) => (
            <Fragment key={group.key}>
              {group.separated && groupIndex > 0 ? (
                <div className="-mx-1 my-1 h-px bg-border" />
              ) : null}
              <div className="relative">
                {group.headingAction ? (
                  <button
                    type="button"
                    aria-label={group.headingAction.ariaLabel}
                    className="absolute top-1 right-2 z-10 flex h-7 items-center gap-1 rounded-sm px-1 text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
                    onClick={(event) => {
                      event.preventDefault()
                      close()
                      group.headingAction?.onSelect()
                    }}
                  >
                    {group.headingAction.label}
                    {group.headingAction.icon}
                  </button>
                ) : null}
                <div role="group" aria-label={group.heading}>
                  {group.heading ? (
                    <div className="px-2 py-1.5 text-xs font-medium text-muted-foreground">
                      {group.heading}
                    </div>
                  ) : null}
                  {group.options.map((option) => {
                    const commandVal = option.value
                    const highlighted = commandValue === commandVal
                    return (
                      <div key={option.value} className="flex items-center gap-1">
                        <button
                          type="button"
                          role="option"
                          aria-selected={option.value === value}
                          data-checked={option.value === value}
                          data-highlighted={highlighted}
                          disabled={option.disabled}
                          className={cn(rowClass(highlighted), 'flex-1')}
                          onMouseEnter={() =>
                            setCommandSelection({
                              value: commandVal,
                              selectedValue: value,
                              query
                            })
                          }
                          onClick={() => activate({ kind: 'option', option })}
                        >
                          <Check
                            className={cn(
                              'size-4 shrink-0',
                              option.value === value ? 'opacity-100' : 'opacity-0'
                            )}
                          />
                          {option.icon}
                          <span lang={option.lang} className="min-w-0 truncate">
                            {option.label}
                          </span>
                          {option.detail ? (
                            <span className="ml-auto flex shrink-0 items-center text-xs text-muted-foreground">
                              {option.detail}
                            </span>
                          ) : null}
                        </button>
                        {option.action ? (
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon-xs"
                                className="mr-1 shrink-0"
                                aria-label={option.action.label}
                                disabled={option.disabled}
                                onKeyDown={(event) => {
                                  if (event.key === 'Enter' || event.key === ' ') {
                                    event.stopPropagation()
                                  }
                                }}
                                onClick={() => {
                                  option.action?.onSelect()
                                  inputRef.current?.focus()
                                }}
                              >
                                {option.action.icon}
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent side="top" sideOffset={4}>
                              {option.action.label}
                            </TooltipContent>
                          </Tooltip>
                        ) : null}
                      </div>
                    )
                  })}
                </div>
              </div>
            </Fragment>
          ))}
          {status}
          {navigableActions && actions && actions.length > 0 ? (
            // Why sticky inside the list: arrows only navigate the list, and the footer stays pinned.
            <div className="sticky bottom-0 border-t border-border bg-floating-surface">
              <div role="group">
                {actions.map((action) => {
                  const commandVal = actionCommandValue(action.key)
                  const highlighted = commandValue === commandVal
                  return (
                    <button
                      key={action.key}
                      type="button"
                      data-highlighted={highlighted}
                      className={rowClass(highlighted)}
                      onMouseEnter={() =>
                        setCommandSelection({
                          value: commandVal,
                          selectedValue: value,
                          query
                        })
                      }
                      onClick={() => activate({ kind: 'action', action })}
                    >
                      <span className="flex min-w-0 items-center gap-2 text-muted-foreground">
                        <span className="flex size-4 shrink-0 items-center justify-center">
                          {action.icon}
                        </span>
                        <span className="min-w-0 truncate">{action.label}</span>
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>
          ) : null}
        </div>
        {!navigableActions && actions && actions.length > 0 ? (
          <div className="shrink-0 border-t border-border">
            {actions.map((action) => (
              <Button
                key={action.key}
                type="button"
                variant="ghost"
                size="menu"
                className="w-full justify-start"
                onClick={() => {
                  close()
                  action.onSelect()
                }}
              >
                <span className="flex items-center gap-2 text-muted-foreground">
                  {action.icon}
                  {action.label}
                </span>
              </Button>
            ))}
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  )
}
