import { useEffect, useState } from 'react'
import { Check, ChevronDown, ChevronRight, Clock, ListChecks, ListFilter, X } from 'lucide-react'
import { needsYouFold } from '@shared/needs-you-fold'
import { visibleWithOverflow } from '@shared/list-overflow'
import { itemWalkOf } from '@shared/item-walk'
import { itemWorkerApprovals } from '@renderer/lib/item-activity'
import { Button } from '@renderer/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@renderer/components/ui/dropdown-menu'
import { t as translate } from '@renderer/lib/i18n'
import type { BotItemView, BotItemsSurface, BotSummary, DispatchSummary } from '@renderer/types'
import { shortAge, snoozeTimeLabel } from '@renderer/lib/format-datetime'
import type { PanelAsk, PanelAskActions } from '@renderer/components/panel/PanelPrimitives'
import { PanelAskRow, PanelRow } from '@renderer/components/panel/PanelPrimitives'
import {
  itemGroups,
  itemGlyph,
  ItemSnoozeMenuItems,
  ItemSnoozeDialog
} from '@renderer/components/items/ItemHelpers'

/**
 * The item board in the panel's Activity tab (batch AD; Orca's
 * BotItemsSection): the bot's persistent work items in Orca's group
 * sections, with the owner's action set — comment (an answer to a
 * Needs you question), status moves, links, snooze, close, and
 * reassignment (which wakes the target bot). There is no creation
 * form: Orca's panel has none — items arrive when the bot takes
 * something on, and the owner creates by asking in chat (the bot
 * files it through its CLI). Mutations answer with the fresh board
 * from main, so the board renders the record, never optimism.
 */
export function ItemsBoard(props: {
  bot: BotSummary
  surface: BotItemsSurface | undefined
  allBots: BotSummary[]
  onSurface: (surface: BotItemsSurface) => void
  /** Batch AR (SW-01): the bot's pending asks, leading Needs you. */
  asks: PanelAsk[]
  askActions: PanelAskActions
  /** #61: the board's dispatches, so a row can name the worker approval
   * parked on one of its linked tasks. Absent = link refs only. */
  dispatches?: DispatchSummary[]
  /**
   * Batch AT (SW-04): opening an item hands the panel its walk —
   * the board's shown items flattened in board order under the
   * filter as it stands — and the pane takes the panel over.
   * `action: 'cancel'` is the row hover action's route in: the
   * pane opens with its cancel-reason form engaged (Manta's store
   * takes no reasonless cancel).
   */
  onOpenItem: (uid: string, walk: string[], action?: 'cancel') => void
  /** The item pane is open over the board: its chords own the keys. */
  suspended?: boolean
  /**
   * Batch AU (SW-06): the group board's adaptations — the board
   * renders several bots' items merged, so an action routes to the
   * store that holds its item (`BotItemView.ownerBotName`), the
   * returned surface lands in that bot's slot, opening the board
   * marks every shown bot's items seen, and the empty line speaks
   * for the group. Absent on the single-bot board, whose items all
   * live in its own store.
   */
  onSurfaceFor?: (botName: string, surface: BotItemsSurface) => void
  seenNames?: string[]
  boardKey?: string
  emptyText?: string
  /** Batch BI: the single-bot panel owns the filter in its header;
   * when these are supplied the board renders no filter row. */
  needsYouOnly?: boolean
  onNeedsYouOnlyChange?: (value: boolean) => void
  /** Rows name their owning bot (a merged board's #numbers repeat across stores). */
  showOwnerName?: boolean
}): React.JSX.Element {
  const { bot, surface } = props
  /** The store an item's actions address: its owner's, never the board's host bot. */
  const storeOf = (item: BotItemView): string => item.ownerBotName ?? bot.name
  const applySurface = (botName: string, next: BotItemsSurface): void => {
    if (props.onSurfaceFor) props.onSurfaceFor(botName, next)
    else props.onSurface(next)
  }
  const [expandedAskKey, setExpandedAskKey] = useState<string | null>(null)
  const [needsYouExpanded, setNeedsYouExpanded] = useState(false)
  /** Batch AR (SW-03): the panel items filter — Orca's BotItemFilter
   * reduced to its single-owner part, the Needs you only toggle. */
  const [localNeedsYouOnly, setLocalNeedsYouOnly] = useState(false)
  const needsYouOnly = props.needsYouOnly ?? localNeedsYouOnly
  const setNeedsYouOnly = (value: boolean): void => {
    props.onNeedsYouOnlyChange?.(value)
    if (props.needsYouOnly === undefined) setLocalNeedsYouOnly(value)
  }
  /**
   * Batch BN-5 (cluster C §4): the Bot dimension of Orca's
   * BotItemFilter, live only on the merged (group) board — a set
   * of owner bot names; an empty set shows every bot. The
   * single-bot board has one owner, so the dimension stays hidden
   * there (the §43 reduction stands).
   */
  const [botFilter, setBotFilter] = useState<ReadonlySet<string>>(new Set())
  const [expandedGroups, setExpandedGroups] = useState<ReadonlySet<string>>(new Set())
  const [folded, setFolded] = useState<ReadonlySet<string>>(
    () => new Set(itemGroups().filter((group) => group.foldedByDefault).map((g) => g.id))
  )
  const [error, setError] = useState<string | null>(null)

  const items = surface?.items ?? []
  const shownItems = (needsYouOnly
    ? items.filter((item) => item.group === 'needs_you')
    : items
  ).filter((item) => botFilter.size === 0 || botFilter.has(storeOf(item)))
  const needsYouItemCount = items.filter((item) => item.group === 'needs_you').length
  /** The merged board's filterable owners, in board order. */
  const filterOwners = props.showOwnerName ? (props.seenNames ?? []) : []
  const allClear =
    items.length > 0 &&
    props.asks.length === 0 &&
    !needsYouOnly &&
    botFilter.size === 0 &&
    !items.some((item) => item.group === 'needs_you' || item.group === 'working')

  /** The walk an open takes: board order under the current filter. */
  const walkOf = (): string[] =>
    itemWalkOf(
      itemGroups().map((group) =>
        shownItems.filter((item) => item.group === group.id).map((item) => item.uid)
      )
    )
  const openItem = (uid: string, action?: 'cancel'): void => {
    setFocusedUid(uid)
    props.onOpenItem(uid, walkOf(), action)
  }

  /** A row hover action's write (batch AT, SW-05), the board's
   * error line carrying a refusal like the pane's does. The fresh
   * surface lands in the slot of the store the action addressed
   * (batch AU: a merged board's items live in different stores). */
  const runAction = async (
    storeName: string,
    action: () => Promise<BotItemsSurface>
  ): Promise<void> => {
    try {
      setError(null)
      applySurface(storeName, await action())
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  /**
   * Keyboard navigation (batch R; Orca's §24 items keys): j / k and
   * the arrow keys walk the item list, Enter opens the focused item
   * in the pane, Escape clears the focus. Never while typing in a
   * field. (The pane has its own chords — see ItemPane.)
   */
  const [focusedUid, setFocusedUid] = useState<string | null>(null)
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (props.suspended) return
      const target = event.target as HTMLElement | null
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        (target?.isContentEditable ?? false)
      ) {
        return
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return
      const list = surface?.items ?? []
      if (list.length === 0) return
      const currentIndex = list.findIndex((item) => item.uid === focusedUid)
      if (event.key === 'ArrowDown' || event.key === 'j') {
        event.preventDefault()
        const next = list[Math.min(currentIndex + 1, list.length - 1)] ?? list[0]
        if (next) setFocusedUid(next.uid)
      } else if (event.key === 'ArrowUp' || event.key === 'k') {
        event.preventDefault()
        const prev = list[Math.max(currentIndex - 1, 0)] ?? list[list.length - 1]
        if (prev) setFocusedUid(prev.uid)
      } else if (event.key === 'Enter' && focusedUid) {
        event.preventDefault()
        openItem(focusedUid)
      } else if (event.key === 'Escape') {
        setFocusedUid(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  useEffect(() => {
    setError(null)
    setExpandedAskKey(null)
    setNeedsYouExpanded(false)
    setNeedsYouOnly(false)
    setBotFilter(new Set())
    setExpandedGroups(new Set())
  }, [props.boardKey ?? bot.name])

  // Opening the board marks the bot's items seen (batch AH, AE #12;
  // Orca's markItemsSeen): the surface on screen keeps the unseen
  // flags it was loaded with — the mark applies from the next load.
  // A merged board marks every shown bot (batch AU).
  const seenKey = (props.seenNames ?? [bot.name]).join('\n')
  useEffect(() => {
    for (const name of seenKey.split('\n')) {
      void window.manta.markItemsSeen(name).catch(() => {})
    }
  }, [seenKey])

  return (
    <div className="flex flex-col gap-3.5" data-items-tab="">
      {error && (
        <div className="px-2 text-xs leading-4 text-destructive" role="alert">
          {error}
        </div>
      )}
      {(surface?.corruptCount ?? 0) > 0 && (
        <div className="px-2 text-xs leading-4 text-destructive">
          {translate('項目の記録に読み取れない行が')}{surface?.corruptCount} {translate("件あります（記録は保護のため\n          書き込みを停止しています）")}</div>
      )}
      {props.onNeedsYouOnlyChange === undefined && (
      <div className="flex flex-wrap items-center gap-1.5 px-2" data-items-filter="">
        {needsYouOnly && (
          <span className="flex h-6 items-center gap-1 rounded-md border border-input bg-background pr-1 pl-2 text-xs text-foreground">
            {translate('対応が必要なもののみ')}
            <button
              type="button"
              aria-label={translate('対応が必要なもののみ')}
              onClick={() => setNeedsYouOnly(false)}
              className="flex size-4 items-center justify-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
            >
              <X className="size-3" />
            </button>
          </span>
        )}
        {[...botFilter].map((name) => (
          <span
            key={name}
            className="flex h-6 items-center gap-1 rounded-md border border-input bg-background pr-1 pl-2 text-xs text-foreground"
            data-items-filter-bot={name}
          >
            {name}
            <button
              type="button"
              aria-label={name}
              onClick={() =>
                setBotFilter((prev) => {
                  const next = new Set(prev)
                  next.delete(name)
                  return next
                })
              }
              className="flex size-4 items-center justify-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
            >
              <X className="size-3" />
            </button>
          </span>
        ))}
        <span className="flex-1" />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={translate('絞り込み')}
              title={translate('絞り込み')}
              data-items-filter-button=""
              className="relative text-muted-foreground"
            >
              <ListFilter />
              {(needsYouOnly || botFilter.size > 0) && (
                <span className="absolute top-1 right-1 size-1.5 rounded-full bg-primary" />
              )}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuCheckboxItem
              checked={needsYouOnly}
              onCheckedChange={(checked) => setNeedsYouOnly(checked === true)}
            >
              {translate('対応が必要なもののみ')}
              <span className="ml-auto pl-4 text-xs text-muted-foreground tabular-nums">
                {needsYouItemCount + props.asks.length}
              </span>
            </DropdownMenuCheckboxItem>
            {filterOwners.length > 0 && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuLabel>{translate('Bot')}</DropdownMenuLabel>
                {filterOwners.map((name) => (
                  <DropdownMenuCheckboxItem
                    key={name}
                    checked={botFilter.has(name)}
                    data-items-filter-owner={name}
                    onCheckedChange={(checked) =>
                      setBotFilter((prev) => {
                        const next = new Set(prev)
                        if (checked === true) next.add(name)
                        else next.delete(name)
                        return next
                      })
                    }
                  >
                    {name}
                    <span className="ml-auto pl-4 text-xs text-muted-foreground tabular-nums">
                      {items.filter((item) => storeOf(item) === name).length}
                    </span>
                  </DropdownMenuCheckboxItem>
                ))}
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      )}
      {allClear && (
        <div className="px-2 py-1.5 text-xs leading-4 text-muted-foreground">
          {translate('対応が必要な項目はありません')}
        </div>
      )}
      {needsYouOnly && items.length > 0 && shownItems.length === 0 && props.asks.length === 0 && (
        <div className="px-2 py-1.5 text-xs leading-4 text-muted-foreground">
          {translate('対応が必要な項目はありません。')}
        </div>
      )}
      {itemGroups().map((group) => {
        const groupItems = shownItems.filter((item) => item.group === group.id)
        const groupAsks = group.id === 'needs_you' ? props.asks : []
        if (groupItems.length === 0 && groupAsks.length === 0) return null
        // Batch AR (SW-01): the Needs you group folds asks + items as
        // one list (needsYouFold) — approvals first, never folded.
        const askFold =
          group.id === 'needs_you'
            ? needsYouFold(
                [
                  ...groupAsks.map((ask) => ({
                    key: ask.key,
                    approval: ask.approval,
                    ask
                  })),
                  ...groupItems.map((item) => ({
                    key: `item:${item.uid}`,
                    approval: false,
                    ask: null as PanelAsk | null,
                    item
                  }))
                ],
                { expanded: needsYouExpanded }
              )
            : null
        if (askFold && !askFold.folds && needsYouExpanded) {
          // Too few rows to fold: the group starts folded again when
          // it grows back (Orca's rule).
          setNeedsYouExpanded(false)
        }
        const shownAsks = askFold
          ? askFold.ordered
              .filter((row) => row.ask && askFold.visible.has(row.key))
              .map((row) => row.ask!)
          : []
        const groupOverflow = askFold ? null : visibleWithOverflow(groupItems, 5)
        const shownGroupItems = askFold
          ? groupItems.filter((item) => askFold.visible.has(`item:${item.uid}`))
          : expandedGroups.has(group.id)
            ? groupItems
            : (groupOverflow?.visible ?? groupItems)
        const groupHidden = askFold
          ? 0
          : expandedGroups.has(group.id)
            ? 0
            : (groupOverflow?.hiddenCount ?? 0)
        const groupTotal = groupItems.length + groupAsks.length
        const groupUnseen = groupItems.filter((item) => item.unseen).length
        const groupSummary =
          group.id === 'closed' && groupUnseen > 0
            ? `${groupTotal} · ${translate('新着 {count} 件', { count: groupUnseen })}`
            : `${groupTotal}`
        const isFolded = folded.has(group.id)
        return (
          <section key={group.id} className="flex flex-col gap-0.5" aria-label={group.label}>
            <button
              type="button"
              onClick={() =>
                setFolded((prev) => {
                  const next = new Set(prev)
                  if (next.has(group.id)) next.delete(group.id)
                  else next.add(group.id)
                  return next
                })
              }
              className="flex h-7 min-w-0 items-center gap-1 px-2 text-left focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
            >
              <h3 className="min-w-0 truncate text-xs font-semibold text-muted-foreground/80 select-none">
                {group.label}
              </h3>
              {isFolded && (
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                  {groupSummary}
                </span>
              )}
              {isFolded ? (
                <ChevronRight className="size-3.5 text-muted-foreground" />
              ) : (
                <ChevronDown className="size-3.5 text-muted-foreground" />
              )}
            </button>
            {!isFolded &&
              shownAsks.map((ask) => (
                <PanelAskRow
                  key={ask.key}
                  ask={ask}
                  expanded={expandedAskKey === ask.key}
                  onToggle={() =>
                    setExpandedAskKey(expandedAskKey === ask.key ? null : ask.key)
                  }
                  actions={props.askActions}
                />
              ))}
            {!isFolded &&
              shownGroupItems.map((item) => {
                const open = item.status !== 'done' && item.status !== 'canceled'
                // #61: a worker approval parked on a linked task marks
                // the row; the ask itself leads Needs you above and
                // answers in the item pane below.
                const linkedApprovals = itemWorkerApprovals(
                  item,
                  props.dispatches ?? [],
                  props.asks,
                  storeOf(item)
                )
                const detailParts = [
                  props.showOwnerName ? storeOf(item) : null,
                  linkedApprovals.length ? translate('承認待ちです') : null
                ].filter(Boolean)
                return (
                  <div
                    key={item.uid}
                    className={
                      focusedUid === item.uid
                        ? 'flex flex-col rounded-md ring-2 ring-primary/60'
                        : 'flex flex-col rounded-md'
                    }
                  >
                    <PanelRow
                      glyph={itemGlyph(item)}
                      number={`#${item.number}`}
                      title={item.title}
                      titleMuted={item.group === 'closed'}
                      detail={detailParts.length ? detailParts.join(' · ') : undefined}
                      trailing={
                        item.snoozed && item.snoozedUntil !== null
                          ? translate('{when} まで', { when: snoozeTimeLabel(item.snoozedUntil) })
                          : shortAge(item.lastActivityAt)
                      }
                      unseen={item.unseen}
                      onClick={() => openItem(item.uid)}
                      hoverActions={
                        open ? (
                          <ItemRowHoverActions
                            item={item}
                            onDone={() =>
                              void runAction(storeOf(item), () =>
                                window.manta.doneItem(storeOf(item), item.uid)
                              )
                            }
                            onSnooze={(until) =>
                              void runAction(storeOf(item), () =>
                                window.manta.snoozeItem(storeOf(item), item.uid, until)
                              )
                            }
                            onUnsnooze={() =>
                              void runAction(storeOf(item), () =>
                                window.manta.unsnoozeItem(storeOf(item), item.uid)
                              )
                            }
                            onCancel={() => openItem(item.uid, 'cancel')}
                          />
                        ) : undefined
                      }
                    />
                  </div>
                )
              })}
            {!isFolded && askFold && askFold.hidden > 0 && (
              <button
                type="button"
                aria-expanded={false}
                onClick={() => setNeedsYouExpanded(true)}
                data-needs-you-more=""
                className="self-start py-0.5 pr-2 pl-8 text-xs text-muted-foreground hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
              >
                {translate('さらに {count} 件を表示', { count: askFold.hidden })}
              </button>
            )}
            {!isFolded && groupHidden > 0 && (
              <button
                type="button"
                aria-expanded={false}
                onClick={() =>
                  setExpandedGroups((prev) => new Set(prev).add(group.id))
                }
                data-group-more={group.id}
                className="self-start py-0.5 pr-2 pl-8 text-xs text-muted-foreground hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
              >
                {translate('さらに {count} 件を表示', { count: groupHidden })}
              </button>
            )}
          </section>
        )
      })}
      {items.length === 0 && props.asks.length === 0 && (
        props.emptyText ? (
          <div className="px-2 py-1 text-xs leading-4 text-muted-foreground">
            {props.emptyText}
          </div>
        ) : (
          <div className="flex flex-col items-center gap-2 px-2 py-12 text-center">
            <ListChecks className="size-4 text-muted-foreground" />
            <span className="text-[13px] leading-5 font-medium text-foreground">
              {translate('項目はまだありません')}
            </span>
            <span className="text-xs leading-4 text-muted-foreground">
              {translate('{name} があなたのために何かを引き受けると、ここに表示されます。ボットが何をしているか、あなたに何をしてほしいかがわかります。', { name: bot.name })}
            </span>
          </div>
        )
      )}
    </div>
  )
}

/**
 * An open item row's hover quick actions (batch AT, SW-05; Orca's
 * BotItemRow hover set, the same three in kind): Done closes the
 * item at once, Snooze opens its menu, Cancel routes into the pane
 * with its cancel form engaged — Manta's store takes no reasonless
 * cancel, where Orca's row cancels outright (BENCHMARK §45).
 */
function ItemRowHoverActions(props: {
  item: BotItemView
  onDone: () => void
  onSnooze: (until: number) => void
  onUnsnooze: () => void
  onCancel: () => void
}): React.JSX.Element {
  const { item } = props
  const [customOpen, setCustomOpen] = useState(false)
  return (
    <>
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label={translate('完了')}
        title={translate('完了')}
        data-item-action="done"
        onClick={props.onDone}
      >
        <Check className="size-3.5" />
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={translate('スヌーズ')}
            title={translate('スヌーズ')}
            data-item-action="snooze"
          >
            <Clock className="size-3.5" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <ItemSnoozeMenuItems
            item={item}
            onSnooze={props.onSnooze}
            onUnsnooze={props.onUnsnooze}
            onCustom={() => setCustomOpen(true)}
          />
        </DropdownMenuContent>
      </DropdownMenu>
      <ItemSnoozeDialog
        open={customOpen}
        onOpenChange={setCustomOpen}
        onSnooze={props.onSnooze}
      />
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label={translate('キャンセル')}
        title={translate('キャンセル')}
        data-item-action="cancel"
        onClick={props.onCancel}
      >
        <X className="size-3.5" />
      </Button>
    </>
  )
}
