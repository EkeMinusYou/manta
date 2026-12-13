import { useEffect, useState } from 'react'
import {
  AlertTriangle,
  Check,
  ChevronLeft,
  ChevronRight,
  Circle,
  CircleHelp,
  Clock,
  Loader2,
  Moon,
  X
} from 'lucide-react'
import {
  botItemSnoozeAt,
  botItemSnoozeDayRange,
  botItemSnoozePickerPresets,
  botItemSnoozePresetName,
  botItemSnoozePresetTime,
  botItemSnoozeSlotOn,
  botItemSnoozeSlots,
  botItemSnoozeTimeFormat,
  BOT_ITEM_SNOOZE_DEFAULT_MINUTES
} from '@shared/item-snooze'
import { Button } from '@renderer/components/ui/button'
import { DropdownMenuItem, DropdownMenuSeparator } from '@renderer/components/ui/dropdown-menu'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@renderer/components/ui/dialog'
import { cn } from '@renderer/lib/class-names'
import { getLocale, t as translate } from '@renderer/lib/i18n'
import type {
  BotItemDetail,
  BotItemStatus,
  BotItemView,
  BotSummary,
  SessionAttachment
} from '@renderer/types'
import { FormSelect } from '@renderer/components/settings/SettingsPrimitives'

/** Item status labels (Orca's bot item statuses). Batch S: lazy. */
export function itemStatusLabels(): Record<BotItemStatus, string> {
  return {
    planned: translate('予定'),
    working: translate('進行中'),
    waiting: translate('待機中'),
    needs_you: translate('対応が必要'),
    done: translate('完了'),
    canceled: translate('キャンセル済み')
  }
}

/** The board's group sections (Orca's bot-item-groups order and folds). */
/** Batch S (i18n): lazy like weekdayLabels — group labels are UI copy. */
export function itemGroups(): {
  id: BotItemView['group']
  label: string
  foldedByDefault: boolean
}[] {
  return [
    { id: 'needs_you', label: translate('対応が必要'), foldedByDefault: false },
    { id: 'working', label: translate('進行中'), foldedByDefault: false },
    { id: 'waiting', label: translate('待機中'), foldedByDefault: false },
    { id: 'planned', label: translate('予定'), foldedByDefault: true },
    { id: 'snoozed', label: translate('スヌーズ中'), foldedByDefault: true },
    { id: 'stale', label: translate('停滞中'), foldedByDefault: true },
    { id: 'closed', label: translate('クローズ'), foldedByDefault: true }
  ]
}

/** An item row's state glyph (the panel's status set). */
export function itemGlyph(item: BotItemView): React.JSX.Element {
  if (item.snoozed) return <Moon className="size-3.5 text-muted-foreground" />
  switch (item.status) {
    case 'needs_you':
      return <CircleHelp className="size-3.5 text-agent-question" />
    case 'working':
      return <Loader2 className="size-3.5 animate-spin text-agent-working" />
    case 'waiting':
      return <Clock className="size-3.5 text-muted-foreground" />
    case 'done':
      return <Check className="size-3.5 text-status-success" />
    case 'canceled':
      return <X className="size-3.5 text-muted-foreground" />
    default:
      return item.stale ? (
        <AlertTriangle className="size-3.5 text-muted-foreground" />
      ) : (
        <Circle className="size-3.5 text-muted-foreground" />
      )
  }
}

/**
 * The pane comment box's per-item draft store (batch BN-5,
 * cluster C §4): the text survives closing the pane and switching
 * items, keyed by bot + item. Staged file references use a separate key.
 */
export function itemCommentDraftKey(botName: string, uid: string): string {
  return `manta.itemCommentDraft.${botName}.${uid}`
}

export function readItemCommentDraft(botName: string, uid: string): string {
  try {
    return window.localStorage.getItem(itemCommentDraftKey(botName, uid)) ?? ''
  } catch {
    return ''
  }
}

export function writeItemCommentDraft(botName: string, uid: string, text: string): void {
  try {
    if (text) window.localStorage.setItem(itemCommentDraftKey(botName, uid), text)
    else window.localStorage.removeItem(itemCommentDraftKey(botName, uid))
  } catch {
    // Storage unavailable (private mode, quota) — the draft just
    // stays session-local.
  }
}

/** Who an item sits with, as the board names it. */
export function itemAssigneeLabel(item: BotItemView, bot: BotSummary, allBots: BotSummary[]): string {
  const assignee = item.assignee
  if (!assignee) return bot.name
  if (assignee.kind === 'owner') return translate('あなた')
  return (
    allBots.find((candidate) => candidate.id === assignee.botId)?.name ??
    assignee.name ??
    translate('別のボット')
  )
}

/** One event of an item's history, as a thread line. */
export function itemEventLine(
  event: BotItemDetail['events'][number],
  botNameFor: (botId: string) => string
): string {
  const actor =
    event.actor.kind === 'owner'
      ? translate('あなた')
      : event.actor.kind === 'bot'
        ? botNameFor(event.actor.botId)
        : 'Manta'
  const data = event.data
  const text = typeof data['text'] === 'string' ? data['text'] : ''
  const note = typeof data['note'] === 'string' ? data['note'] : ''
  const ask = typeof data['ask'] === 'string' ? data['ask'] : typeof data.askText === 'string' ? data.askText : ''
  switch (event.kind) {
    case 'made':
      return translate('{actor} が作成', { actor: actor })
    case 'commented':
      return `${actor}: ${text}`
    case 'status': {
      const to = typeof data['to'] === 'string' ? (data['to'] as BotItemStatus) : null
      const label = (to && itemStatusLabels()[to]) || translate('変更')
      const extra = ask || note
      return translate('{actor} が「{label}」に変更{value}', { actor: actor, label: label, value: extra ? `: ${extra}` : '' })
    }
    case 'edited':
      return translate('{actor} が編集', { actor: actor })
    case 'linked': {
      const link = data['link'] as { label?: string; ref?: string } | undefined
      const label = link?.label ?? link?.ref
      return translate('{actor} がリンクを追加{value}', { actor: actor, value: label ? `: ${label}` : '' })
    }
    case 'reassigned': {
      const to = data['to'] as { kind?: string; name?: string | null } | undefined
      const target = to?.kind === 'owner' ? translate('あなた') : (to?.name ?? translate('別のボット'))
      return translate('{actor} が担当を {target} に変更{value}', { actor: actor, target: target, value: note ? `: ${note}` : '' })
    }
    case 'snoozed':
      return translate('{actor} がスヌーズ', { actor: actor })
    case 'wait_ended':
      return translate('待機が終了しました')
    case 'unsnoozed':
      return translate('{actor} がスヌーズを解除', { actor: actor })
    default:
      return actor
  }
}

/**
 * The snooze menu's items (batch BN-5, cluster C §4; the math is
 * shared/item-snooze, Orca's bot-item-snooze): each preset shows
 * its name AND the resolved wake time beside it, then the custom
 * entry that opens the calendar dialog, then Unsnooze while the
 * item is snoozed. One list for the row hover menu and the pane's
 * menu alike.
 */
export function ItemSnoozeMenuItems(props: {
  item: BotItemView
  onSnooze: (until: number) => void
  onUnsnooze: () => void
  onCustom: () => void
}): React.JSX.Element {
  const now = Date.now()
  const locale = getLocale() === 'ja' ? 'ja-JP' : 'en-US'
  return (
    <>
      {botItemSnoozePickerPresets(now).map((preset) => (
        <DropdownMenuItem
          key={preset.id}
          data-snooze-preset={preset.id}
          onSelect={() => props.onSnooze(preset.at)}
        >
          <span className="flex-1">{botItemSnoozePresetName(preset, translate)}</span>
          <span className="ml-4 text-xs text-muted-foreground">
            {botItemSnoozePresetTime(preset, now, locale)}
          </span>
        </DropdownMenuItem>
      ))}
      <DropdownMenuSeparator />
      <DropdownMenuItem data-snooze-custom="" onSelect={props.onCustom}>
        {translate('カスタム…')}
      </DropdownMenuItem>
      {props.item.snoozedUntil !== null && (
        <DropdownMenuItem onSelect={props.onUnsnooze}>
          {translate('スヌーズを解除')}
        </DropdownMenuItem>
      )}
    </>
  )
}

/**
 * The custom snooze dialog (batch BN-5, cluster C §4; Orca's
 * BotItemSnoozeDialog): preset rows first — a click commits at
 * once — then "Custom time": a month calendar bounded by the
 * snooze day range and a quarter-hour select of the chosen day's
 * still-open slots (a passed time rolls to the next open slot; the
 * default is 09:00). The Snooze button disables when no slot
 * remains, over a summary of the resolved time.
 */
export function ItemSnoozeDialog(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSnooze: (until: number) => void
}): React.JSX.Element {
  const now = Date.now()
  const locale = getLocale() === 'ja' ? 'ja-JP' : 'en-US'
  const range = botItemSnoozeDayRange(now)
  const [cursor, setCursor] = useState(() => {
    const first = botItemSnoozeDayRange(Date.now()).first
    return { year: first.getFullYear(), month: first.getMonth() }
  })
  const [day, setDay] = useState<Date>(() => botItemSnoozeDayRange(Date.now()).first)
  const [slot, setSlot] = useState<number | null>(() =>
    botItemSnoozeSlotOn(
      botItemSnoozeDayRange(Date.now()).first,
      BOT_ITEM_SNOOZE_DEFAULT_MINUTES,
      Date.now()
    )
  )
  // Re-seed on each open: "now" moves, and yesterday's pick is past.
  useEffect(() => {
    if (!props.open) return
    const at = Date.now()
    const first = botItemSnoozeDayRange(at).first
    setCursor({ year: first.getFullYear(), month: first.getMonth() })
    setDay(first)
    setSlot(botItemSnoozeSlotOn(first, BOT_ITEM_SNOOZE_DEFAULT_MINUTES, at))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.open])
  const slots = botItemSnoozeSlots(day, now)
  const resolved = slot !== null ? botItemSnoozeAt(day, slot) : null
  const monthStart = new Date(cursor.year, cursor.month, 1)
  const monthLabel = monthStart.toLocaleDateString(locale, {
    year: 'numeric',
    month: 'long'
  })
  const canPrev =
    cursor.year > range.first.getFullYear() ||
    (cursor.year === range.first.getFullYear() && cursor.month > range.first.getMonth())
  const canNext =
    cursor.year < range.last.getFullYear() ||
    (cursor.year === range.last.getFullYear() && cursor.month < range.last.getMonth())
  const stepMonth = (delta: number): void => {
    const next = new Date(cursor.year, cursor.month + delta, 1)
    setCursor({ year: next.getFullYear(), month: next.getMonth() })
  }
  const pickDay = (picked: Date): void => {
    setDay(picked)
    setSlot(botItemSnoozeSlotOn(picked, BOT_ITEM_SNOOZE_DEFAULT_MINUTES, Date.now()))
  }
  const firstWeekday = new Date(cursor.year, cursor.month, 1).getDay()
  const daysInMonth = new Date(cursor.year, cursor.month + 1, 0).getDate()
  const cells: (Date | null)[] = [
    ...Array.from({ length: firstWeekday }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => new Date(cursor.year, cursor.month, i + 1))
  ]
  const commit = (until: number): void => {
    props.onSnooze(until)
    props.onOpenChange(false)
  }
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="snooze-dialog sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{translate('スヌーズ')}</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-1">
          {botItemSnoozePickerPresets(now).map((preset) => (
            <button
              key={preset.id}
              type="button"
              data-snooze-preset={preset.id}
              className="flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-accent"
              onClick={() => commit(preset.at)}
            >
              <span className="flex-1">{botItemSnoozePresetName(preset, translate)}</span>
              <span className="text-xs text-muted-foreground">
                {botItemSnoozePresetTime(preset, now, locale)}
              </span>
            </button>
          ))}
        </div>
        <div className="flex flex-col gap-2 border-t border-border pt-3">
          <div className="text-[13px] font-medium text-foreground">
            {translate('カスタムの日時')}
          </div>
          <div className="flex items-center gap-1">
            <Button
              size="icon-xs"
              variant="ghost"
              disabled={!canPrev}
              aria-label={translate('前の月')}
              onClick={() => stepMonth(-1)}
            >
              <ChevronLeft />
            </Button>
            <span className="flex-1 text-center text-[13px] text-foreground">{monthLabel}</span>
            <Button
              size="icon-xs"
              variant="ghost"
              disabled={!canNext}
              aria-label={translate('次の月')}
              onClick={() => stepMonth(1)}
            >
              <ChevronRight />
            </Button>
          </div>
          <div className="grid grid-cols-7 gap-0.5">
            {[0, 1, 2, 3, 4, 5, 6].map((weekday) => (
              <span
                key={weekday}
                className="py-0.5 text-center text-[11px] text-muted-foreground"
              >
                {new Date(2023, 0, 1 + weekday).toLocaleDateString(locale, {
                  weekday: 'short'
                })}
              </span>
            ))}
            {cells.map((cell, i) => {
              if (!cell) return <span key={`pad-${i}`} />
              const inRange =
                cell.getTime() >= range.first.getTime() &&
                cell.getTime() <= range.last.getTime()
              const hasSlots = inRange && botItemSnoozeSlots(cell, now).length > 0
              const isPicked = cell.toDateString() === day.toDateString()
              return (
                <button
                  key={cell.toISOString()}
                  type="button"
                  disabled={!hasSlots}
                  aria-pressed={isPicked}
                  data-snooze-day={cell.getDate()}
                  className={cn(
                    'rounded-md py-1 text-center text-[13px] tabular-nums',
                    isPicked
                      ? 'bg-primary text-primary-foreground'
                      : 'hover:bg-accent',
                    !hasSlots && 'text-muted-foreground/40 hover:bg-transparent'
                  )}
                  onClick={() => pickDay(cell)}
                >
                  {cell.getDate()}
                </button>
              )
            })}
          </div>
          <FormSelect
            value={slot !== null ? String(slot) : ''}
            onValueChange={(value) => setSlot(Number(value))}
            placeholder={translate('時刻')}
            options={slots.map((minutes) => ({
              value: String(minutes),
              label: `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`
            }))}
          />
          <div className="text-xs text-muted-foreground" aria-live="polite">
            {resolved !== null
              ? translate('{when} までスヌーズ', {
                  when: new Date(resolved).toLocaleString(
                    locale,
                    botItemSnoozeTimeFormat(resolved, now)
                  )
                })
              : translate('選べる時刻がありません')}
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" size="sm" onClick={() => props.onOpenChange(false)}>
            {translate('キャンセル')}
          </Button>
          <Button
            size="sm"
            disabled={resolved === null}
            onClick={() => {
              if (resolved !== null) commit(resolved)
            }}
          >
            {translate('スヌーズ')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function readItemDraftFiles(key: string): SessionAttachment[] {
  try {
    const rows = JSON.parse(localStorage.getItem(key) ?? '[]')
    return Array.isArray(rows)
      ? rows.filter(
          (row) =>
            typeof row?.path === 'string' &&
            typeof row.name === 'string' &&
            typeof row.mimeType === 'string'
        )
      : []
  } catch {
    return []
  }
}
