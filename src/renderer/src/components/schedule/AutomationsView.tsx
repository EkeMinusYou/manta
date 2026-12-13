import { useCallback, useContext, useEffect, useRef, useState } from 'react'
import { ListFilter, Plus, RefreshCw, Search } from 'lucide-react'
import { formatElapsedDuration } from '@shared/short-time-ago'
import {
  EMPTY_AUTOMATION_FILTER,
  automationFilterCount,
  filterAutomationRows,
  mergeScheduleRuns,
  type AutomationListFilterState
} from '@shared/automations-view'
import { Button } from '@renderer/components/ui/button'
import { textFieldClaimsCtrlChord } from '@renderer/lib/keyboard/text-input-shortcut-policy'
import {
  isShortcutRecordingActive,
  useKeybindingOverrides
} from '@renderer/lib/keyboard/keybindings-store'
import {
  ModifierDoubleTapDetector,
  hasDoubleTapBinding,
  matchDoubleTapAction,
  matchKeybindingAction,
  toModifierDoubleTapEvent
} from '@shared/keybindings'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@renderer/components/ui/dropdown-menu'
import { Input } from '@renderer/components/ui/input'
import { Switch } from '@renderer/components/ui/switch'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@renderer/components/ui/dialog'
import { cn } from '@renderer/lib/class-names'
import { t as translate } from '@renderer/lib/i18n'
import type {
  BotSummary,
  ScheduleInput,
  ScheduleSummary,
  BotScheduleListing,
  BotScheduleRunListing
} from '@renderer/types'
import { formatDateTime } from '@renderer/lib/format-datetime'
import {
  scheduleTriggerLabel,
  scheduleStatusLabel,
  scheduleOriginLabel,
  scheduleToInput,
  scheduleRunStatusLabel
} from '@renderer/lib/schedule-labels'
import { ChatBehaviorContext, ChatBehaviorChangeContext } from '@renderer/lib/app-contexts'
import { ScheduleEditorDialog } from '@renderer/components/schedule/ScheduleForm'
import { scheduleGlyph } from '@renderer/components/panel/PanelPrimitives'

/**
 * The top-level Automations view (batch AV; sweep SW-14; Orca's
 * Automations page): every bot's automations in one list under the
 * 自動化 tab — bot filter and ⌘F search in the toolbar, create/edit
 * in place — and the cross-bot run history under 実行. It replaces
 * the settings-shell page batch R built: one automations surface,
 * reached from the sidebar's 自動化 row. Pause, run-now and delete
 * reach the same per-bot machinery everything else uses
 * (setSchedules / runScheduleNow).
 */
export function AutomationsView(props: {
  bots: BotSummary[]
  modelOptionsFor: (botName: string) => { value: string; label: string }[]
}): React.JSX.Element {
  const behavior = useContext(ChatBehaviorContext)
  const changeBehavior = useContext(ChatBehaviorChangeContext)
  const [dontAskAgain, setDontAskAgain] = useState(false)
  const [tab, setTab] = useState<'automations' | 'runs'>('automations')
  const [listings, setListings] = useState<BotScheduleListing[] | null>(null)
  const [runListings, setRunListings] = useState<BotScheduleRunListing[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<AutomationListFilterState>(EMPTY_AUTOMATION_FILTER)
  const [query, setQuery] = useState('')
  const [editor, setEditor] = useState<{
    botName: string
    schedule: ScheduleSummary | null
    nonce: number
  } | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<{
    botName: string
    schedule: ScheduleSummary
  } | null>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  // The search chord is the catalog's automations.search action
  // (batch BN-7), read from the same overrides store as every site.
  const keybindingOverrides = useKeybindingOverrides()
  const keybindingOverridesRef = useRef(keybindingOverrides)
  keybindingOverridesRef.current = keybindingOverrides
  const searchDoubleTapRef = useRef<ModifierDoubleTapDetector | null>(null)
  if (!searchDoubleTapRef.current) {
    searchDoubleTapRef.current = new ModifierDoubleTapDetector()
  }
  const load = useCallback(async (): Promise<void> => {
    const [schedules, runs] = await Promise.all([
      window.manta.listAllSchedules(),
      window.manta.listAllScheduleRuns()
    ])
    setListings(schedules)
    setRunListings(runs)
  }, [])
  useEffect(() => {
    void load().catch(() => undefined)
  }, [load])
  // The search chord focuses the list search (Orca's search field
  // carries the hint).
  useEffect(() => {
    const focusSearch = (): void => {
      searchRef.current?.focus()
      searchRef.current?.select()
    }
    const onKey = (event: KeyboardEvent): void => {
      if (isShortcutRecordingActive()) return
      // Same prompt-claim arbitration as the chat find: Ctrl+F in a
      // text field is the field's editing chord, not this shortcut.
      if (textFieldClaimsCtrlChord(event)) return
      if (
        matchKeybindingAction(
          event,
          ['automations.search'],
          keybindingOverridesRef.current,
          true
        ) !== 'automations.search'
      ) {
        return
      }
      event.preventDefault()
      focusSearch()
    }
    const detector = searchDoubleTapRef.current
    const onTapKey =
      (type: 'keyDown' | 'keyUp') =>
      (event: KeyboardEvent): void => {
        if (!detector) return
        if (isShortcutRecordingActive()) {
          detector.reset()
          return
        }
        const overridesNow = keybindingOverridesRef.current
        if (!hasDoubleTapBinding(['automations.search'], overridesNow)) {
          detector.reset()
          return
        }
        const detected = detector.process(toModifierDoubleTapEvent(type, event), Date.now())
        if (
          detected &&
          matchDoubleTapAction(detected, ['automations.search'], overridesNow) ===
            'automations.search'
        ) {
          focusSearch()
        }
      }
    const onKeyDownTap = onTapKey('keyDown')
    const onKeyUpTap = onTapKey('keyUp')
    window.addEventListener('keydown', onKey)
    window.addEventListener('keydown', onKeyDownTap)
    window.addEventListener('keyup', onKeyUpTap)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keydown', onKeyDownTap)
      window.removeEventListener('keyup', onKeyUpTap)
    }
  }, [])
  const mutate = async (
    botName: string,
    change: (schedules: ScheduleSummary[]) => ScheduleInput[]
  ): Promise<void> => {
    setError(null)
    try {
      const current = await window.manta.listSchedules(botName)
      await window.manta.setSchedules(botName, change(current))
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }
  const toggleEnabled = (botName: string, schedule: ScheduleSummary): void => {
    void mutate(botName, (schedules) =>
      schedules.map((row) =>
        row.id === schedule.id
          ? { ...scheduleToInput(row), enabled: !row.enabled }
          : scheduleToInput(row)
      )
    )
  }
  const remove = (botName: string, schedule: ScheduleSummary): void => {
    if (behavior.confirmDeleteAutomation) {
      setConfirmDelete({ botName, schedule })
      return
    }
    void mutate(botName, (schedules) =>
      schedules.filter((row) => row.id !== schedule.id).map(scheduleToInput)
    )
  }
  const runNow = async (botName: string, schedule: ScheduleSummary): Promise<void> => {
    setError(null)
    try {
      await window.manta.runScheduleNow(botName, schedule.id)
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }
  const rows = listings ? filterAutomationRows(listings, filter, query) : []
  const merged = runListings
    ? mergeScheduleRuns(runListings)
    : { runs: [], corruptNotices: [] }
  const activeFilters = automationFilterCount(filter)
  const openCreate = (): void => {
    const first = filter.botName ?? props.bots[0]?.name
    if (first) setEditor({ botName: first, schedule: null, nonce: Date.now() })
  }
  return (
    <div
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-background"
      data-automations-view=""
    >
      <div className="mx-auto flex min-h-0 w-full max-w-5xl flex-1 flex-col px-6 pt-5 pb-6">
        <div className="flex items-center gap-3">
          <h2 className="min-w-0 flex-1 truncate text-xl font-semibold tracking-tight">
            {translate('自動化')}</h2>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={translate('再読み込み')}
            title={translate('再読み込み')}
            onClick={() => void load().catch(() => undefined)}
          >
            <RefreshCw className="size-4" />
          </Button>
          <Button size="sm" onClick={openCreate} disabled={props.bots.length === 0}>
            <Plus className="size-4" />
            {translate('新しい自動化')}</Button>
        </div>
        <div className="mt-4 flex items-center gap-4 border-b border-border">
          {(
            [
              { id: 'automations', label: translate('自動化') },
              { id: 'runs', label: translate('実行') }
            ] as const
          ).map((entry) => (
            <button
              key={entry.id}
              type="button"
              data-automations-tab={entry.id}
              aria-current={tab === entry.id ? 'page' : undefined}
              onClick={() => setTab(entry.id)}
              className={cn(
                '-mb-px border-b-2 px-1 pb-2 text-[13px]',
                tab === entry.id
                  ? 'border-foreground font-medium text-foreground'
                  : 'border-transparent text-muted-foreground hover:text-foreground'
              )}
            >
              {entry.label}</button>
          ))}
        </div>
        {error && <p className="pt-3 text-[13px] text-destructive">{error}</p>}
        {tab === 'automations' && (
          <>
            <div className="flex items-center gap-2 pt-4">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="sm" variant="outline" data-automations-filter="">
                    <ListFilter className="size-4" />
                    {translate('フィルター')}
                    {activeFilters > 0 && (
                      <span className="flex size-4 items-center justify-center rounded-full bg-foreground text-[10px] font-medium text-background">
                        {activeFilters}</span>
                    )}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-56">
                  <DropdownMenuLabel>{translate('対象のボット')}</DropdownMenuLabel>
                  <DropdownMenuRadioGroup
                    value={filter.botName ?? ''}
                    onValueChange={(value) =>
                      setFilter((prev) => ({ ...prev, botName: value || null }))
                    }
                  >
                    <DropdownMenuRadioItem value="">
                      {translate('すべてのボット')}</DropdownMenuRadioItem>
                    {props.bots.map((bot) => (
                      <DropdownMenuRadioItem key={bot.name} value={bot.name}>
                        {bot.name}</DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel>{translate('状態')}</DropdownMenuLabel>
                  <DropdownMenuRadioGroup
                    value={filter.status}
                    onValueChange={(value) =>
                      setFilter((prev) => ({
                        ...prev,
                        status: value as AutomationListFilterState['status']
                      }))
                    }
                  >
                    <DropdownMenuRadioItem value="all">
                      {translate('すべて')}</DropdownMenuRadioItem>
                    <DropdownMenuRadioItem value="enabled">
                      {translate('有効')}</DropdownMenuRadioItem>
                    <DropdownMenuRadioItem value="paused">
                      {translate('一時停止')}</DropdownMenuRadioItem>
                  </DropdownMenuRadioGroup>
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel>{translate('前回の実行')}</DropdownMenuLabel>
                  <DropdownMenuRadioGroup
                    value={filter.lastRun}
                    onValueChange={(value) =>
                      setFilter((prev) => ({
                        ...prev,
                        lastRun: value as AutomationListFilterState['lastRun']
                      }))
                    }
                  >
                    <DropdownMenuRadioItem value="all">
                      {translate('すべて')}</DropdownMenuRadioItem>
                    <DropdownMenuRadioItem value="failed">
                      {translate('失敗')}</DropdownMenuRadioItem>
                    <DropdownMenuRadioItem value="succeeded">
                      {translate('完了')}</DropdownMenuRadioItem>
                    <DropdownMenuRadioItem value="never">
                      {translate('未実行')}</DropdownMenuRadioItem>
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>
              <div className="relative ml-auto">
                <Search className="pointer-events-none absolute top-1/2 left-2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  ref={searchRef}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={translate('検索…')}
                  aria-label={translate('検索…')}
                  data-automations-search=""
                  className="h-8 w-64 pr-14 pl-8 text-[13px]"
                />
                <span className="pointer-events-none absolute top-1/2 right-2 flex -translate-y-1/2 items-center gap-0.5">
                  <kbd className="flex size-4 items-center justify-center rounded border border-border bg-muted text-[10px] text-muted-foreground">
                    ⌘</kbd>
                  <kbd className="flex size-4 items-center justify-center rounded border border-border bg-muted text-[10px] text-muted-foreground">
                    F</kbd>
                </span>
              </div>
            </div>
            <div className="scrollbar-sleek mt-3 min-h-0 flex-1 overflow-y-auto">
              {listings === null && (
                <p className="text-[13px] text-muted-foreground">{translate('読み込み中…')}</p>
              )}
              {listings !== null && listings.length === 0 && (
                <p className="text-[13px] text-muted-foreground">
                  {translate('自動化はまだありません')}</p>
              )}
              {listings !== null && listings.length > 0 && rows.length === 0 && (
                <p className="text-[13px] text-muted-foreground">
                  {translate('条件に合う自動化がありません')}</p>
              )}
              {rows.length > 0 && (
                <div className="divide-y divide-border rounded-lg border border-border">
                  {rows.map(({ botName, schedule }) => {
                    const origin = scheduleOriginLabel(schedule)
                    return (
                      <div
                        key={`${botName}:${schedule.id}`}
                        className="flex items-center gap-3 px-3 py-2.5"
                        data-automation-row=""
                      >
                        {scheduleGlyph(schedule)}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-baseline gap-2">
                            <button
                              type="button"
                              className="min-w-0 truncate text-left text-[13px] font-medium text-foreground hover:underline"
                              onClick={() =>
                                setEditor({
                                  botName,
                                  schedule,
                                  nonce: Date.now()
                                })
                              }
                            >
                              {schedule.name}</button>
                            {origin && (
                              <span className="shrink-0 text-[11px] text-muted-foreground">
                                {origin}</span>
                            )}
                          </div>
                          <div className="truncate text-xs text-muted-foreground">
                            {botName}
                            {' · '}
                            {scheduleTriggerLabel(schedule.trigger)}
                            {' · '}
                            {translate('次回の実行')}
                            {' '}
                            {schedule.nextRunAt
                              ? formatDateTime(schedule.nextRunAt)
                              : '—'}
                            {' · '}
                            {translate('前回の実行')}
                            {' '}
                            {scheduleStatusLabel(schedule)}
                          </div>
                        </div>
                        <Switch
                          checked={schedule.enabled}
                          onCheckedChange={() => toggleEnabled(botName, schedule)}
                          aria-label={translate('{name} を有効にする', { name: schedule.name })}
                        />
                        <Button
                          size="xs"
                          variant="ghost"
                          className="text-muted-foreground"
                          onClick={() => void runNow(botName, schedule)}
                        >
                          {translate('今すぐ実行')}</Button>
                        <Button
                          size="xs"
                          variant="ghost"
                          className="text-muted-foreground"
                          onClick={() =>
                            setEditor({ botName, schedule, nonce: Date.now() })
                          }
                        >
                          {translate('編集')}</Button>
                        <Button
                          size="xs"
                          variant="ghost"
                          className="text-muted-foreground"
                          onClick={() => remove(botName, schedule)}
                        >
                          {translate('削除')}</Button>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </>
        )}
        {tab === 'runs' && (
          <div className="scrollbar-sleek mt-3 min-h-0 flex-1 overflow-y-auto pt-1">
            {runListings === null && (
              <p className="text-[13px] text-muted-foreground">{translate('読み込み中…')}</p>
            )}
            {runListings !== null && merged.runs.length === 0 && (
              <p className="text-[13px] text-muted-foreground">
                {translate('まだ実行履歴がありません。')}</p>
            )}
            {merged.runs.length > 0 && (
              <div className="divide-y divide-border rounded-lg border border-border">
                {merged.runs.map(({ botName, run }, index) => (
                  <div
                    key={`${botName}:${run.scheduleId}:${run.firedAt}:${index}`}
                    className="flex items-center gap-3 px-3 py-2.5"
                    data-automation-run-row=""
                  >
                    <span
                      className={cn(
                        'size-2 shrink-0 rounded-full',
                        run.status === 'done' && 'bg-emerald-500',
                        run.status === 'failed' && 'bg-destructive',
                        (run.status === 'cancelled' ||
                          run.status === 'skipped-paused' ||
                          run.status === 'skipped-missed') &&
                          'bg-muted-foreground'
                      )}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline gap-2">
                        <span className="min-w-0 truncate text-[13px] font-medium text-foreground">
                          {run.name}</span>
                        <span className="shrink-0 text-[11px] text-muted-foreground">
                          {botName}</span>
                      </div>
                      <div className="truncate text-xs text-muted-foreground">
                        {formatDateTime(run.firedAt)}
                        {' · '}
                        {scheduleRunStatusLabel(run.status)}
                        {run.finishedAt &&
                          ` · ${formatElapsedDuration(new Date(run.firedAt).getTime(), new Date(run.finishedAt).getTime())}`}
                        {run.restartContinuation && ` · ${translate('再起動後の継続')}`}
                        {run.detail && ` · ${run.detail}`}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
            {merged.corruptNotices.map((notice) => (
              <p
                key={notice.botName}
                className="pt-3 text-[13px] text-muted-foreground"
              >
                {notice.botName}
                {'：'}
                {notice.detail}</p>
            ))}
          </div>
        )}
      </div>
      {editor && (
        <ScheduleEditorDialog
          key={editor.nonce}
          bots={props.bots}
          initialBotName={editor.botName}
          schedule={editor.schedule}
          modelOptionsFor={props.modelOptionsFor}
          onClose={() => setEditor(null)}
          onSaved={() => {
            setEditor(null)
            void load().catch(() => undefined)
          }}
        />
      )}
      <Dialog
        open={confirmDelete !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmDelete(null)
        }}
      >
        <DialogContent size="confirm">
          <DialogHeader>
            <DialogTitle>
              {translate('「')}{confirmDelete?.schedule.name}{translate('」を削除しますか？')}</DialogTitle>
            <DialogDescription>
              {confirmDelete?.botName} {translate('の自動実行を削除します。実行履歴は残ります。')}</DialogDescription>
          </DialogHeader>
          <label className="flex items-center gap-2 text-[13px] text-foreground">
            <input
              type="checkbox"
              checked={dontAskAgain}
              onChange={(event) => setDontAskAgain(event.target.checked)}
              className="size-4 accent-primary"
            />
            {translate('今後表示しない')}
          </label>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline" size="sm">
                {translate('キャンセル')}</Button>
            </DialogClose>
            <Button
              variant="destructive"
              size="sm"
              onClick={() => {
                if (!confirmDelete) return
                const { botName, schedule } = confirmDelete
                if (dontAskAgain) {
                  changeBehavior({ confirmDeleteAutomation: false })
                  setDontAskAgain(false)
                }
                setConfirmDelete(null)
                void mutate(botName, (schedules) =>
                  schedules
                    .filter((row) => row.id !== schedule.id)
                    .map(scheduleToInput)
                )
              }}
            >
              {translate('削除する')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
