/*
 * The shortcuts settings page (batch BN-7): a port of Orca's
 * ShortcutsPane + ShortcutCommandBlock + ShortcutBindingSubRow +
 * ShortcutRecorderButton + ShortcutFilterRail
 * (src/renderer/src/components/settings/shortcuts/, MIT — see
 * THIRD-PARTY-NOTICES.md), narrowed to Manta's ten catalog actions.
 *
 * Narrowings (BENCHMARK §71): no keybindings.json file actions or
 * diagnostics (overrides live in the host settings record), no
 * terminal policy row (no terminal), no disable/enable pair —
 * removing every binding reaches the same stored state ([] =
 * unassigned) and Reset restores the defaults.
 */
import type React from 'react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Plus, RotateCcw, Search, X } from 'lucide-react'

import {
  KEYBINDING_DEFINITIONS,
  ModifierDoubleTapDetector,
  doubleTapBindingForModifier,
  findKeybindingConflicts,
  formatKeybinding,
  getEffectiveKeybindings,
  isModifiedKeybinding,
  keybindingFromEvent,
  modifierFromKeyEvent,
  toModifierDoubleTapEvent,
  type KeybindingActionId,
  type KeybindingOverrides
} from '@shared/keybindings'
import { t } from '@renderer/lib/i18n'
import { cn } from '@renderer/lib/class-names'
import {
  publishKeybindingOverrides,
  setShortcutRecordingActive
} from '@renderer/lib/keyboard/keybindings-store'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip'

// ------------------------------------------------------------ key caps

function ShortcutKeyCombo(props: { binding: string }): React.JSX.Element {
  const parts = formatKeybinding(props.binding)
  return (
    <span className="flex flex-wrap items-center justify-end gap-1">
      {parts.map((part, index) => (
        <kbd
          key={index}
          className="flex h-5 min-w-5 items-center justify-center rounded border border-border bg-muted px-1 text-[10px] font-medium text-muted-foreground"
        >
          {part}
        </kbd>
      ))}
    </span>
  )
}

// ------------------------------------------------------- recorder button
// Orca's ShortcutRecorderButton grammar: Enter/Space or a click
// starts recording on the focused button; while recording the next
// chord is captured, a modifier alone only counts as a double-tap
// (the ported detector), Escape cancels, and a click that moves
// focus away cancels (capture phase, so the clicked control still
// gets its click).

interface RecorderButtonProps {
  actionId: KeybindingActionId
  title: string
  binding: string | null
  bindingIndex: number
  bindingCount: number
  recording: boolean
  isAppendSlot?: boolean
  onStartRecording: (actionId: KeybindingActionId, index: number) => void
  onCancelRecording: () => void
  onCapture: (actionId: KeybindingActionId, binding: string) => void
  onError: (actionId: KeybindingActionId, error: string | null) => void
}

function RecorderButton(props: RecorderButtonProps): React.JSX.Element {
  const buttonRef = useRef<HTMLButtonElement | null>(null)
  const detectorRef = useRef<ModifierDoubleTapDetector | null>(null)
  if (!detectorRef.current) {
    detectorRef.current = new ModifierDoubleTapDetector()
  }
  const { recording, actionId } = props

  useEffect(() => {
    if (recording) {
      buttonRef.current?.focus()
    } else {
      detectorRef.current?.reset()
    }
  }, [recording])

  useEffect(() => {
    if (!recording) {
      return
    }
    const cancelIfClickedAway = (): void => {
      if (document.activeElement !== buttonRef.current) {
        props.onCancelRecording()
      }
    }
    window.addEventListener('click', cancelIfClickedAway, true)
    return () => window.removeEventListener('click', cancelIfClickedAway, true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recording])

  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>): void => {
    if (!recording) {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        props.onStartRecording(actionId, props.bindingIndex)
      }
      return
    }
    event.preventDefault()
    event.stopPropagation()
    if (event.key === 'Escape') {
      detectorRef.current?.reset()
      props.onError(actionId, null)
      props.onCancelRecording()
      return
    }
    if (modifierFromKeyEvent(event.code, event.key) !== null) {
      const detected = detectorRef.current?.process(
        toModifierDoubleTapEvent('keyDown', {
          key: event.key,
          code: event.code,
          metaKey: event.metaKey,
          ctrlKey: event.ctrlKey,
          altKey: event.altKey,
          shiftKey: event.shiftKey,
          repeat: event.repeat
        }),
        Date.now()
      )
      if (detected) {
        props.onError(actionId, null)
        props.onCapture(actionId, doubleTapBindingForModifier(detected.modifier))
        detectorRef.current?.reset()
      }
      return
    }
    detectorRef.current?.reset()
    const result = keybindingFromEvent(
      {
        key: event.key,
        code: event.code,
        metaKey: event.metaKey,
        ctrlKey: event.ctrlKey,
        altKey: event.altKey,
        shiftKey: event.shiftKey
      },
      actionId
    )
    if (!result.ok) {
      props.onError(
        actionId,
        result.error === 'modifierRequired'
          ? t('修飾キー（⌘ など）と組み合わせてください')
          : t('そのキーの組み合わせは使えません')
      )
      return
    }
    props.onError(actionId, null)
    props.onCapture(actionId, result.value)
  }

  const handleKeyUp = (event: React.KeyboardEvent<HTMLButtonElement>): void => {
    if (!recording) {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    detectorRef.current?.process(
      toModifierDoubleTapEvent('keyUp', {
        key: event.key,
        code: event.code,
        metaKey: event.metaKey,
        ctrlKey: event.ctrlKey,
        altKey: event.altKey,
        shiftKey: event.shiftKey
      }),
      Date.now()
    )
  }

  const title = props.title
  const recorderLabel = recording
    ? t('{title} のショートカットを入力中。Esc でキャンセルします。', { title })
    : props.isAppendSlot || props.binding === null
      ? t('{title} のショートカットを追加', { title })
      : props.bindingCount <= 1
        ? t('{title} のショートカットを変更', { title })
        : t('{title} のショートカット {index} / {count} を変更', {
            title,
            index: props.bindingIndex + 1,
            count: props.bindingCount
          })
  const tooltipLabel = recording
    ? t('キー入力待ち')
    : props.isAppendSlot || props.binding === null
      ? t('ショートカットを追加')
      : t('ショートカットを変更')

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          ref={buttonRef}
          type="button"
          aria-label={recorderLabel}
          aria-pressed={recording}
          data-shortcut-recorder=""
          data-shortcut-recorder-active={recording ? '' : undefined}
          onClick={() => {
            if (!recording) {
              props.onStartRecording(actionId, props.bindingIndex)
            }
          }}
          onKeyDown={handleKeyDown}
          onKeyUp={handleKeyUp}
          className={cn(
            'flex min-h-7 min-w-[5.5rem] max-w-[14rem] items-center justify-end gap-1.5 overflow-hidden rounded-md border px-2 py-1 text-xs outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50',
            recording && 'border-ring bg-accent text-accent-foreground ring-[3px] ring-ring/30',
            !recording && 'border-transparent hover:border-border/70 hover:bg-background'
          )}
        >
          {recording || props.binding === null ? (
            <span className="px-1 whitespace-nowrap text-muted-foreground">
              {t('キーを押してください…')}
            </span>
          ) : (
            <ShortcutKeyCombo binding={props.binding} />
          )}
        </button>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        {tooltipLabel}
      </TooltipContent>
    </Tooltip>
  )
}

// ------------------------------------------------------------- page

type ShortcutFilter = 'all' | 'modified' | 'unassigned' | 'conflicts'

interface RowModel {
  actionId: KeybindingActionId
  title: string
  group: string
  effective: string[]
  modified: boolean
  conflictTitles: string[]
}

export function ShortcutsPage(): React.JSX.Element {
  const [overrides, setOverrides] = useState<KeybindingOverrides>({})
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<ShortcutFilter>('all')
  const [recording, setRecording] = useState<{
    actionId: KeybindingActionId
    index: number
  } | null>(null)
  const [errors, setErrors] = useState<Partial<Record<KeybindingActionId, string>>>({})

  useEffect(() => {
    let alive = true
    void window.manta
      .getKeybindings()
      .then((value) => {
        if (alive) {
          setOverrides(value)
        }
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => {
    setShortcutRecordingActive(recording !== null)
    return () => setShortcutRecordingActive(false)
  }, [recording])

  const save = async (
    actionId: KeybindingActionId,
    bindings: string[] | null
  ): Promise<void> => {
    try {
      const next = await window.manta.setKeybindingBindings(actionId, bindings)
      setOverrides(next)
      publishKeybindingOverrides(next)
    } catch {
      // The stored map did not change; the row keeps its old value.
    }
  }

  const captureBinding = (actionId: KeybindingActionId, binding: string): void => {
    if (!recording || recording.actionId !== actionId) {
      return
    }
    const current = getEffectiveKeybindings(actionId, overrides)
    const next = [...current]
    if (recording.index >= next.length) {
      next.push(binding)
    } else {
      next[recording.index] = binding
    }
    setRecording(null)
    void save(actionId, [...new Set(next)])
  }

  const removeBinding = (actionId: KeybindingActionId, index: number): void => {
    const current = getEffectiveKeybindings(actionId, overrides)
    const next = current.filter((_, i) => i !== index)
    if (recording?.actionId === actionId) {
      setRecording(null)
    }
    void save(actionId, next)
  }

  const resetAction = (actionId: KeybindingActionId): void => {
    setErrors((prev) => ({ ...prev, [actionId]: undefined }))
    if (recording?.actionId === actionId) {
      setRecording(null)
    }
    void save(actionId, null)
  }

  const conflicts = useMemo(() => findKeybindingConflicts(overrides), [overrides])
  const conflictTitlesByAction = useMemo(() => {
    const map = new Map<KeybindingActionId, string[]>()
    for (const conflict of conflicts) {
      for (const actionId of conflict.actionIds) {
        const others = conflict.actionIds
          .filter((other) => other !== actionId)
          .map((other) => {
            const definition = KEYBINDING_DEFINITIONS.find((d) => d.id === other)
            return definition ? t(definition.title) : other
          })
        map.set(actionId, [...(map.get(actionId) ?? []), ...others])
      }
    }
    return map
  }, [conflicts])

  const rows: RowModel[] = useMemo(
    () =>
      KEYBINDING_DEFINITIONS.map((definition) => ({
        actionId: definition.id,
        title: t(definition.title),
        group: t(definition.group),
        effective: getEffectiveKeybindings(definition.id, overrides),
        modified: isModifiedKeybinding(definition.id, overrides),
        conflictTitles: conflictTitlesByAction.get(definition.id) ?? []
      })),
    [overrides, conflictTitlesByAction]
  )

  const filterCounts: Record<ShortcutFilter, number> = useMemo(
    () => ({
      all: rows.length,
      modified: rows.filter((row) => row.modified).length,
      unassigned: rows.filter((row) => row.effective.length === 0).length,
      conflicts: rows.filter((row) => row.conflictTitles.length > 0).length
    }),
    [rows]
  )

  const visibleRows = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return rows.filter((row) => {
      if (filter === 'modified' && !row.modified) return false
      if (filter === 'unassigned' && row.effective.length !== 0) return false
      if (filter === 'conflicts' && row.conflictTitles.length === 0) return false
      if (!needle) return true
      const definition = KEYBINDING_DEFINITIONS.find((d) => d.id === row.actionId)
      const searchable = [
        row.title,
        definition?.title ?? '',
        row.actionId,
        row.group,
        ...(definition?.searchKeywords ?? []),
        ...row.effective
      ]
      return searchable.some((value) => value.toLowerCase().includes(needle))
    })
  }, [rows, query, filter])

  const groups = useMemo(() => {
    const ordered: { title: string; rows: RowModel[] }[] = []
    for (const row of visibleRows) {
      const group = ordered.find((entry) => entry.title === row.group)
      if (group) {
        group.rows.push(row)
      } else {
        ordered.push({ title: row.group, rows: [row] })
      }
    }
    return ordered
  }, [visibleRows])

  const filterOptions: { id: ShortcutFilter; label: string }[] = [
    { id: 'all', label: t('すべて') },
    { id: 'modified', label: t('変更済み') },
    { id: 'unassigned', label: t('未割り当て') },
    { id: 'conflicts', label: t('競合') }
  ]

  const renderRow = (row: RowModel): React.JSX.Element => {
    const isRecordingThis = recording?.actionId === row.actionId
    const recordingIndex = isRecordingThis ? recording.index : null
    const isDisabled = row.modified && row.effective.length === 0
    const showAppendSlot = isRecordingThis && recordingIndex !== null && recordingIndex >= row.effective.length
    const error = errors[row.actionId]
    const recordingHint = isRecordingThis
      ? error
        ? t('別のショートカットを押すか、Esc でキャンセルしてください。')
        : t('ショートカットを押すか、修飾キーを 2 回タップしてください（例：⇧⇧）。Esc でキャンセル。')
      : ''
    const warning =
      !error && !isRecordingThis && row.conflictTitles.length > 0
        ? row.conflictTitles.map((title) => t('「{title}」と競合しています', { title })).join(' ')
        : ''

    const recorderFor = (binding: string | null, index: number): React.JSX.Element => (
      <RecorderButton
        actionId={row.actionId}
        title={row.title}
        binding={binding}
        bindingIndex={index}
        bindingCount={row.effective.length}
        recording={recordingIndex === index}
        isAppendSlot={binding === null}
        onStartRecording={(actionId, i) => {
          setErrors({})
          setRecording({ actionId, index: i })
        }}
        onCancelRecording={() => setRecording(null)}
        onCapture={captureBinding}
        onError={(actionId, message) =>
          setErrors((prev) => ({ ...prev, [actionId]: message ?? undefined }))
        }
      />
    )

    return (
      <div key={row.actionId} className="flex flex-col">
        <div className="group/shortcut -mx-2 flex flex-col gap-1 rounded-md px-2 py-1 transition-colors hover:bg-accent/40 focus-within:bg-accent/40">
          <div className="flex min-h-7 items-center gap-3">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
              <span className={cn('min-w-0', isDisabled ? 'text-muted-foreground' : 'text-foreground')}>
                {row.title}
              </span>
              {row.modified && (
                <span className="rounded-full border border-border px-1.5 py-0 text-2xs leading-4 text-muted-foreground">
                  {t('変更済み')}
                </span>
              )}
              {isDisabled && (
                <span className="rounded-full bg-muted px-1.5 py-0 text-2xs leading-4 text-muted-foreground">
                  {t('無効')}
                </span>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {row.modified && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost-muted"
                      size="icon-xs"
                      aria-label={t('{title} を既定に戻す', { title: row.title })}
                      onClick={() => resetAction(row.actionId)}
                    >
                      <RotateCcw className="size-3" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="top" sideOffset={4}>
                    {t('既定に戻す')}
                  </TooltipContent>
                </Tooltip>
              )}
              {row.effective.length > 0 && !showAppendSlot && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost-muted"
                      size="icon-xs"
                      aria-label={t('{title} のショートカットを追加', { title: row.title })}
                      onClick={() => {
                        setErrors({})
                        setRecording({
                          actionId: row.actionId,
                          index: row.effective.length
                        })
                      }}
                    >
                      <Plus className="size-3" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="top" sideOffset={4}>
                    {t('ショートカットを追加')}
                  </TooltipContent>
                </Tooltip>
              )}
              {row.effective.length === 0 && !showAppendSlot ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost-muted"
                      size="icon-xs"
                      aria-label={t('{title} のショートカットを追加', { title: row.title })}
                      onClick={() => {
                        setErrors({})
                        setRecording({ actionId: row.actionId, index: 0 })
                      }}
                    >
                      <Plus className="size-3" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="top" sideOffset={4}>
                    {t('ショートカットを追加')}
                  </TooltipContent>
                </Tooltip>
              ) : row.effective.length > 0 ? (
                <>
                  <span className="opacity-0 transition-opacity group-hover/shortcut:opacity-100 group-focus-within/shortcut:opacity-100">
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          aria-label={t('{title} のショートカット {index} を削除', {
                            title: row.title,
                            index: 1
                          })}
                          onClick={() => removeBinding(row.actionId, 0)}
                        >
                          <X className="size-3" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent side="top" sideOffset={4}>
                        {t('ショートカットを削除')}
                      </TooltipContent>
                    </Tooltip>
                  </span>
                  {recorderFor(row.effective[0], 0)}
                </>
              ) : null}
            </div>
          </div>
          {error || recordingHint || warning ? (
            <span
              className={cn(
                'block text-2xs leading-4 whitespace-normal',
                error || warning ? 'text-destructive' : 'text-muted-foreground'
              )}
              aria-live="polite"
            >
              {error ? <span>{error}</span> : null}
              {recordingHint ? <span className={error ? 'ms-1' : undefined}>{recordingHint}</span> : null}
              {warning}
            </span>
          ) : null}
        </div>
        {row.effective.length >= 2 &&
          row.effective.slice(1).map((binding, offset) => {
            const index = offset + 1
            return (
              <div
                key={index}
                className="group/binding -mx-2 flex min-h-8 items-center gap-1 rounded-md py-0.5 pr-2 pl-7 transition-colors hover:bg-accent/30"
              >
                <div className="min-w-0 flex-1" />
                <div className="shrink-0 opacity-0 transition-opacity group-hover/binding:opacity-100 group-focus-within/binding:opacity-100">
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        aria-label={t('{title} のショートカット {index} を削除', {
                          title: row.title,
                          index: index + 1
                        })}
                        onClick={() => removeBinding(row.actionId, index)}
                      >
                        <X className="size-3" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent side="top" sideOffset={4}>
                      {t('ショートカットを削除')}
                    </TooltipContent>
                  </Tooltip>
                </div>
                {recorderFor(binding, index)}
              </div>
            )
          })}
        {showAppendSlot && (
          <div className="-mx-2 flex min-h-8 items-center gap-1 rounded-md py-0.5 pr-2 pl-7">
            <div className="min-w-0 flex-1" />
            <span className="size-6 shrink-0" aria-hidden="true" />
            {recorderFor(null, row.effective.length)}
          </div>
        )}
      </div>
    )
  }

  return (
    <section className="space-y-6">
      <div className="border-b border-border/60 pb-5">
        <h2 className="text-2xl leading-tight font-semibold">{t('キーボードショートカット')}</h2>
        <p className="pt-1 text-sm leading-6 text-muted-foreground">
          {t('ショートカットをクリックして、新しいキーの組み合わせを押すと変更できます。')}
        </p>
      </div>
      <div className="grid gap-6 xl:grid-cols-[16rem_minmax(0,1fr)]">
        <aside className="flex min-h-0 flex-col gap-5">
          <div className="shrink-0 space-y-2">
            <div className="flex items-center justify-between gap-3">
              <label htmlFor="shortcut-filter-search" className="text-xs font-medium">
                {t('ショートカットを検索')}
              </label>
              <span className="text-[11px] text-muted-foreground">
                {visibleRows.length}/{rows.length}
              </span>
            </div>
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                id="shortcut-filter-search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t('コマンドやキーを検索')}
                className="h-8 pr-8 pl-8 text-sm"
              />
              {query ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label={t('ショートカット検索をクリア')}
                  onClick={() => setQuery('')}
                  className="absolute top-1/2 right-1 -translate-y-1/2 text-muted-foreground"
                >
                  <X className="size-3" />
                </Button>
              ) : null}
            </div>
          </div>
          <nav aria-label={t('ショートカットの状態フィルター')} className="shrink-0 space-y-2">
            <p className="text-[11px] font-semibold tracking-[0.05em] text-muted-foreground uppercase">
              {t('状態')}
            </p>
            <div className="grid gap-1">
              {filterOptions.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => setFilter(option.id)}
                  className={cn(
                    'flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50',
                    filter === option.id
                      ? 'bg-accent font-medium text-accent-foreground'
                      : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground'
                  )}
                >
                  <span className="truncate">{option.label}</span>
                  <span className="text-[11px] tabular-nums opacity-80">
                    {filterCounts[option.id]}
                  </span>
                </button>
              ))}
            </div>
          </nav>
        </aside>
        <div className="flex min-w-0 flex-col gap-6">
          {groups.map((group) => (
            <section key={group.title} className="space-y-1">
              <h3 className="px-0 pb-1 text-xs font-semibold tracking-[0.05em] text-muted-foreground uppercase">
                {group.title}
              </h3>
              <div className="flex flex-col">{group.rows.map(renderRow)}</div>
            </section>
          ))}
          {visibleRows.length === 0 && (
            <p className="text-sm text-muted-foreground">{t('一致するショートカットがありません')}</p>
          )}
        </div>
      </div>
    </section>
  )
}
