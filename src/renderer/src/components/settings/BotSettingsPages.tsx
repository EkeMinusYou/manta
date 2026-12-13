import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import {
  isImeCompositionKeyDown
} from '@renderer/lib/text-input/ime/ime-composition-keyboard-event'
import {
  LOOK_AROUND_EVERY_CHOICES,
  lookAroundSupported,
  type LookAroundEvery
} from '@shared/look-around'
import { Button } from '@renderer/components/ui/button'
import { ImeInput } from '@renderer/lib/text-input/ime/ime-text-field'
import { Input } from '@renderer/components/ui/input'
import {
  useDebouncedSettingsTextDraft
} from '@renderer/components/ui/use-debounced-settings-text-draft'
import { Textarea } from '@renderer/components/ui/textarea'
import { Switch } from '@renderer/components/ui/switch'
import { cn } from '@renderer/lib/class-names'
import { t as translate } from '@renderer/lib/i18n'
import type {
  AgentKind,
  BotMemoryFactView,
  BotMemoryHistoryView,
  BotMemorySurface,
  BotSummary,
  LookAroundView,
  AgentHostSettings
} from '@renderer/types'
import type { BotSettingsPageId } from '@renderer/lib/bot-settings-page'
import { formatDateTime } from '@renderer/lib/format-datetime'
import { agentLabel } from '@renderer/lib/agent-permissions'
import {
  FormSelect,
  SettingsRow,
  SettingsInsetGroup,
  SettingsInsetRow,
  BotSettingsSwitch
} from '@renderer/components/settings/SettingsPrimitives'

/** A memory history row's author, in the surface's words. */
export function memoryAuthorLabel(by: BotMemoryHistoryView['by']): string {
  switch (by.kind) {
    case 'chat':
      return by.source ? translate('チャット · {source}', { source: by.source }) : translate('チャット')
    case 'kept':
      return translate('保持（消えた事実の復元）')
    case 'owner':
      return translate('オーナー（設定から）')
    case 'upkeep':
      return translate('記憶の整理（自動）')
    case 'undo':
      return translate('元に戻す')
  }
}

/** A recorded memory line without its bullet, for row labels. */
export function memoryLineText(line: string): string {
  return line.replace(/^\s*[-*]\s+/, '')
}

/**
 * The facts list both memory surfaces share (G12; Orca's
 * BotMemoryList): a search filter over the facts, an editor per fact
 * (the words are the identity — saving goes through the same
 * guard/history machinery as 忘れる）, and the topic files listed
 * under the facts (the archive apart, as Orca lists it). The editor
 * is a dialog with a real multiline field (batch M): the panel's
 * inline strip was too cramped to reword a fact in, which is the
 * whole point of the surface.
 */
export function MemoryFactsList(props: {
  surface: BotMemorySurface | undefined
  onForget: (fact: BotMemoryFactView) => void
  onEdit: (fact: BotMemoryFactView, newText: string) => void
  onAdd: (text: string) => void
}): React.JSX.Element {
  const [query, setQuery] = useState('')
  const [editingFact, setEditingFact] = useState<BotMemoryFactView | null>(null)
  const [draft, setDraft] = useState('')
  const [newFact, setNewFact] = useState('')
  const facts = props.surface?.facts ?? []
  const needle = query.trim().toLowerCase()
  const shown = needle
    ? facts.filter((fact) => fact.text.toLowerCase().includes(needle))
    : facts
  const topics = props.surface?.topics ?? []
  // The quick-add's known-fact check mirrors the record's fact key
  // (oneLine): whitespace-collapsed words.
  const knownFact = (text: string): boolean => {
    const key = text.replace(/\s+/g, ' ').trim()
    return facts.some((fact) => fact.text.replace(/\s+/g, ' ').trim() === key)
  }
  const submitNewFact = (): void => {
    const text = newFact.trim()
    if (!text) return
    if (knownFact(text)) {
      toast(translate('すでに覚えています'))
      return
    }
    props.onAdd(text)
    setNewFact('')
  }
  const submitEdit = (): void => {
    if (editingFact && draft.trim()) {
      props.onEdit(editingFact, draft)
      setEditingFact(null)
    }
  }
  return (
    <div className="flex min-w-0 flex-col">
      {/* The quick-add (batch BN-3, Orca's BotMemoryList): a fact
          typed here lands at the top of MEMORY.md as an owner
          change; the Save button appears once the input holds
          words. */}
      <div className="flex items-center gap-2 px-2 pt-1 pb-1.5">
        <ImeInput
          className="h-7 min-w-0 flex-1 text-[13px]"
          value={newFact}
          onChange={(e) => setNewFact(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !isImeCompositionKeyDown(e)) {
              e.preventDefault()
              submitNewFact()
            } else if (e.key === 'Escape') {
              setNewFact('')
              e.currentTarget.blur()
            }
          }}
          placeholder={translate('新しいことを覚えさせる')}
          aria-label={translate('新しいことを覚えさせる')}
        />
        {newFact.trim() && (
          <Button size="xs" variant="secondary" onClick={submitNewFact}>
            {translate('保存')}</Button>
        )}
      </div>
      {facts.length > 3 && (
        <div className="px-2 pt-1 pb-1.5">
          <Input
            className="h-7 text-[13px]"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={translate('記憶を検索')}
            aria-label={translate('記憶を検索')}
          />
        </div>
      )}
      {shown.map((fact) => (
        <div
          key={fact.line}
          className="group/item flex min-w-0 items-start gap-2 rounded-sm px-2 py-1 hover:bg-accent"
        >
          {editingFact?.line === fact.line ? (
            <span className="flex min-w-0 flex-1 flex-col gap-1.5">
              <Textarea
                autoFocus
                rows={2}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  // Enter submits, Shift+Enter breaks the line,
                  // Escape cancels — all IME-guarded (batch BN-3).
                  if (e.key === 'Enter' && !e.shiftKey && !isImeCompositionKeyDown(e)) {
                    e.preventDefault()
                    submitEdit()
                  } else if (e.key === 'Escape' && !isImeCompositionKeyDown(e)) {
                    e.preventDefault()
                    setEditingFact(null)
                  }
                }}
                aria-label={translate('事実を編集')}
                className="text-[13px] leading-5"
              />
              <span className="flex justify-end gap-1.5">
                <Button
                  size="xs"
                  variant="ghost"
                  className="text-muted-foreground"
                  onClick={() => setEditingFact(null)}
                >
                  {translate('キャンセル')}</Button>
                <Button size="xs" disabled={!draft.trim()} onClick={submitEdit}>
                  {translate('保存')}</Button>
              </span>
            </span>
          ) : (
            <>
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] leading-5 text-foreground">
                  {fact.text}
                </span>
                <span className="block truncate text-xs leading-4 text-muted-foreground">
                  {[fact.date, fact.source ? `from: ${fact.source}` : null]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </span>
              <Button
                size="xs"
                variant="ghost"
                className="shrink-0 text-muted-foreground"
                onClick={() => {
                  setDraft(fact.text)
                  setEditingFact(fact)
                }}
              >
                {translate('編集')}</Button>
              <Button
                size="xs"
                variant="ghost"
                className="shrink-0 text-muted-foreground"
                onClick={() => props.onForget(fact)}
              >
                {translate('忘れる')}</Button>
            </>
          )}
        </div>
      ))}
      {facts.length === 0 && (
        <div className="px-2 py-1 text-xs leading-4 text-muted-foreground">
          {translate('まだありません。会話の中で Bot が覚えた事実がここに並びます')}</div>
      )}
      {facts.length > 0 && shown.length === 0 && (
        <div className="px-2 py-1 text-xs leading-4 text-muted-foreground">
          {translate('「')}{query}{translate('」に一致する事実はありません')}</div>
      )}
      {(topics.length > 0 || props.surface?.archive) && (
        <div className="px-2 pt-2">
          <div className="pb-1 text-xs font-medium text-muted-foreground">{translate('トピック')}</div>
          {topics.map((topic) => (
            <div
              key={topic.name}
              className="flex min-w-0 items-baseline gap-2 py-0.5 text-[13px] leading-5"
            >
              <span className="min-w-0 flex-1 truncate text-foreground">
                {topic.name}.md
              </span>
              <span className="shrink-0 text-xs text-muted-foreground">
                {topic.facts} {translate('件')}</span>
            </div>
          ))}
          {props.surface?.archive && (
            <div className="flex min-w-0 items-baseline gap-2 py-0.5 text-[13px] leading-5">
              <span className="min-w-0 flex-1 truncate text-muted-foreground">
                {translate('archive.md（整理で退避した事実）')}</span>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

/** A look-around cadence as the settings page's select says it
 *  (Orca's LOOK_AROUND_EVERY_LABELS, through the catalog). */
function lookAroundEveryLabel(every: LookAroundEvery): string {
  switch (every) {
    case 'every-2h':
      return translate('8:00〜20:00 の 2 時間ごと')
    case 'twice-daily':
      return translate('1 日 2 回、8:00 と 13:00')
    case 'mornings':
      return translate('毎朝 8:00')
    case 'every-4h':
      return translate('8:00〜20:00 の 4 時間ごと')
  }
}

/** A look-around cadence as the settings root and panel rows say it. */
export function lookAroundEveryShortLabel(every: LookAroundEvery): string {
  switch (every) {
    case 'every-2h':
      return translate('2時間')
    case 'twice-daily':
      return translate('1 日 2 回')
    case 'mornings':
      return translate('毎朝')
    case 'every-4h':
      return translate('4時間')
  }
}

export function botSettingsPageTitle(page: BotSettingsPageId): string {
  switch (page) {
    case 'agent':
      return translate('Agent とモデル')
    case 'permissions':
      return translate('権限')
    case 'computer':
      return translate('コンピュータ')
    case 'schedules':
      return translate('スケジュール')
    case 'tidy-up':
      return translate('メモリーのメンテナンス')
    case 'look-around':
      return translate('見回り')
    case 'soul':
      return translate('ソウル')
    case 'memory':
      return translate('メモリー')
    case 'tools':
      return translate('ツール')
    case 'skills':
      return translate('スキル')
    case 'workers':
      return translate('ワーカー')
  }
}

/**
 * The per-bot session settings (batch R): the idle stop override,
 * the idle compaction switch, the SOUL.md editor, and the items
 * stale threshold. SOUL.md follows the memory editor's shape — a
 * roomy dialog, the file on disk stays the source of truth, and
 * main records every save as a revision (the count shows here).
 */
/**
 * The bot settings view's soul page (batch AL): the SOUL.md editor
 * inline, Orca's shape — before batch AL this was a dialog behind a
 * row in the flat settings list (the old BotSessionSettings). The
 * file on disk is the truth; every save leaves a revision. No leave
 * guard: leaving the page drops the draft, as the old dialog's
 * Cancel did (recorded in BENCHMARK §37).
 */
/**
 * The Look around settings page (batch BG; Orca's BotLookAroundSection
 * in Manta's inset anatomy): the patrol's switch, cadence, weekdays
 * toggle, the owner's focus text, and the last look with Look now.
 * An antigravity bot never reaches it (the settings root row is
 * gated), and the page itself renders nothing for one — Orca's
 * section returns null the same way.
 */
export function BotLookAroundSettingsPage(props: {
  bot: BotSummary
  view: LookAroundView | undefined
  onSet: (patch: {
    on?: boolean
    every?: LookAroundEvery
    weekdaysOnly?: boolean
    focus?: string
  }) => void
  onLookNow: () => void
}): React.JSX.Element | null {
  const { bot, view } = props
  const [focusDraft, setFocusDraft] = useState<string | null>(null)
  // Save-on-close (batch BN-3): leaving the page with an unsaved
  // focus draft saves it — the blur commit alone lost the draft
  // whenever the page unmounted without a blur (a page switch).
  // The refs carry the latest values into the unmount cleanup,
  // which must be registered before the early return below.
  const focusDraftRef = useRef<string | null>(null)
  focusDraftRef.current = focusDraft
  const savedFocusRef = useRef('')
  const onSetRef = useRef(props.onSet)
  onSetRef.current = props.onSet
  useEffect(
    () => () => {
      const draft = focusDraftRef.current
      if (draft !== null && draft.trim() !== savedFocusRef.current) {
        onSetRef.current({ focus: draft.trim() })
      }
    },
    []
  )
  if (!lookAroundSupported(bot.agent)) return null
  const setting = view?.setting ?? {
    on: true,
    every: 'every-4h' as LookAroundEvery,
    weekdaysOnly: true,
    focus: ''
  }
  const state = view?.state
  const running = state?.running ?? false
  savedFocusRef.current = setting.focus
  const focus = focusDraft ?? setting.focus
  const saveFocus = (): void => {
    if (focusDraft === null) return
    setFocusDraft(null)
    if (focusDraft.trim() !== setting.focus) props.onSet({ focus: focusDraft.trim() })
  }
  const lastLookedDetail = state?.failure && !state.limited && state.error
    ? state.error
    : state?.lastLookedAt
      ? [
          translate('前回の見回り：{value}', {
            value: formatDateTime(new Date(state.lastLookedAt).toISOString())
          }),
          ...(state.tookMs !== null && state.tookMs !== undefined
            ? [
                translate('{value} 分かかりました', {
                  value: Math.max(1, Math.round(state.tookMs / 60000))
                })
              ]
            : []),
          translate('提案 {count} 件', { count: view?.items.length ?? 0 })
        ].join(' · ')
      : translate('最初の見回りは、最初の会話の数時間後に行われます。')
  return (
    <SettingsInsetGroup>
      <SettingsInsetRow
        title={translate('見回り')}
        detail={translate('項目・会話・ファイルを読み取り、次のステップを提案します。読み取り専用で、投稿やファイルの変更はできません。')}
        wrapDetail
        end={(
          <>
            <BotSettingsSwitch
              checked={setting.on}
              onCheckedChange={(value) => props.onSet({ on: value })}
              aria-label={translate('見回り')}
            />
          </>
        )}
      />
      {setting.on && (
        <>
          <SettingsInsetRow
            title={translate('頻度')}
            detail={translate('見回りのたびに、短いチャットと同じようにこの Bot のプランを使います。')}
            wrapDetail
            end={(
              <>
                <FormSelect
                  size="sm"
                  value={setting.every}
                  onValueChange={(value) =>
                    props.onSet({ every: value as LookAroundEvery })
                  }
                  options={LOOK_AROUND_EVERY_CHOICES.map((every) => ({
                    value: every,
                    label: lookAroundEveryLabel(every)
                  }))}
                />
              </>
            )}
          />
          <SettingsInsetRow
            title={translate('平日のみ')}
            end={(
              <>
                <BotSettingsSwitch
                  checked={setting.weekdaysOnly}
                  onCheckedChange={(value) => props.onSet({ weekdaysOnly: value })}
                  aria-label={translate('平日のみ')}
                />
              </>
            )}
          />
          <SettingsInsetRow
            title={translate('確認する内容')}
            detail={translate('任意です。空にすると、対応待ちのものすべてを確認します。')}
            wrapDetail
            end={(
              <>
                <Input
                  className="h-8 w-64 text-[13px]"
                  value={focus}
                  maxLength={500}
                  placeholder={translate('自分の対応待ちの PR、#eng での質問、今週が期限の Issue')}
                  aria-label={translate('確認する内容')}
                  onChange={(event) => setFocusDraft(event.target.value)}
                  onBlur={saveFocus}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && !isImeCompositionKeyDown(event)) {
                      ;(event.target as HTMLInputElement).blur()
                    }
                  }}
                />
              </>
            )}
          />
          <SettingsInsetRow
            title={translate('前回の見回り')}
            detail={`${lastLookedDetail} ${translate('このコンピュータで Manta が起動している必要があります。')}`}
            wrapDetail
            end={(
              <>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={running || bot.paused}
                  onClick={() => props.onLookNow()}
                >
                  {running ? translate('見回り中…') : translate('今すぐ見回り')}
                </Button>
              </>
            )}
          />
        </>
      )}
    </SettingsInsetGroup>
  )
}

export function BotSoulSettingsPage(props: { bot: BotSummary }): React.JSX.Element {
  const { bot } = props
  const [soulText, setSoulText] = useState<string | null>(null)
  const [soulDraft, setSoulDraft] = useState('')
  const [soulRevisions, setSoulRevisions] = useState(0)
  // The Read/Edit editor (batch BN-3, Orca's BotSoulEditor): the
  // soul reads as prose until Edit (or a double-click) opens the
  // textarea; leaving the textarea saves, Escape returns to Read,
  // and a file that changed on disk since the load blocks both
  // the save and the Read tab until it is re-read.
  const [soulMode, setSoulMode] = useState<'read' | 'edit'>('read')
  const [soulDiskChanged, setSoulDiskChanged] = useState(false)
  useEffect(() => {
    let cancelled = false
    void window.manta.getBotSoul(bot.name).then((soul) => {
      if (cancelled) return
      setSoulText(soul.text)
      setSoulDraft(soul.text)
      setSoulRevisions(soul.revisions)
      setSoulMode('read')
      setSoulDiskChanged(false)
    })
    return () => {
      cancelled = true
    }
  }, [bot.name])
  const saveSoul = async (): Promise<void> => {
    const soul = await window.manta.setBotSoul(bot.name, soulDraft)
    setSoulText(soul.text)
    setSoulDraft(soul.text)
    setSoulRevisions(soul.revisions)
  }
  const blurSaveSoul = async (): Promise<void> => {
    if (soulText === null || soulDraft === soulText) {
      setSoulMode('read')
      return
    }
    // Re-read before writing: a file that moved on disk since the
    // load is never overwritten blind.
    const fresh = await window.manta.getBotSoul(bot.name)
    if (fresh.text !== soulText) {
      setSoulDiskChanged(true)
      return
    }
    await saveSoul()
    setSoulMode('read')
  }
  const reloadSoul = async (): Promise<void> => {
    const soul = await window.manta.getBotSoul(bot.name)
    setSoulText(soul.text)
    setSoulDraft(soul.text)
    setSoulRevisions(soul.revisions)
    setSoulDiskChanged(false)
    setSoulMode('read')
  }
  const lineCount = soulDraft === '' ? 0 : soulDraft.split('\n').length
  const wordCount = soulDraft.trim() === '' ? 0 : soulDraft.trim().split(/\s+/).length
  return (
    <div className="flex flex-col gap-4">
      <p className="text-xs leading-[17px] text-muted-foreground">
        {translate('この Bot の人格・口調を決めるファイルです。ディスク上のファイルが正で、保存のたびに履歴が残ります')}
        {translate('（これまでの保存 {count} 件）', { count: soulRevisions })}
      </p>
      <div className="flex items-center gap-1" role="tablist" aria-label={translate('ソウル')}>
        {(['read', 'edit'] as const).map((mode) => (
          <button
            key={mode}
            type="button"
            role="tab"
            aria-selected={soulMode === mode}
            data-soul-mode={mode}
            disabled={mode === 'read' && soulDiskChanged}
            onClick={() => setSoulMode(mode)}
            className={cn(
              'rounded-md px-2.5 py-1 text-[13px] outline-none transition-colors',
              soulMode === mode
                ? 'bg-accent font-medium text-foreground'
                : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
              mode === 'read' && soulDiskChanged && 'cursor-not-allowed opacity-50'
            )}
          >
            {mode === 'read' ? translate('読み取り') : translate('編集')}
          </button>
        ))}
      </div>
      {soulDiskChanged && (
        <div className="flex items-center gap-2 rounded-md bg-destructive/10 px-3 py-2 text-xs leading-relaxed text-destructive">
          <span className="min-w-0 flex-1">
            {translate('ファイルがディスク上で変更されました')}</span>
          <Button size="xs" variant="secondary" onClick={() => void reloadSoul()}>
            {translate('読み直す')}</Button>
        </div>
      )}
      {soulMode === 'read' ? (
        <div
          data-soul-read=""
          onDoubleClick={() => setSoulMode('edit')}
          className="min-h-40 whitespace-pre-wrap rounded-md bg-foreground/[0.035] px-3 py-2 text-[13px] leading-6"
        >
          {soulText ?? ''}
        </div>
      ) : (
        <Textarea
          rows={14}
          value={soulDraft}
          disabled={soulText === null}
          onChange={(e) => setSoulDraft(e.target.value)}
          onBlur={() => void blurSaveSoul()}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && !isImeCompositionKeyDown(e)) {
              e.preventDefault()
              setSoulDraft(soulText ?? '')
              setSoulMode('read')
            }
          }}
          aria-label={translate('SOUL.md を編集')}
          className="text-[13px] leading-6"
        />
      )}
      <div className="flex items-center justify-between">
        <span className="text-xs tabular-nums text-muted-foreground">
          {translate('{value} 行 · {value2} 語', { value: lineCount, value2: wordCount })}
        </span>
        {soulMode === 'edit' && (
          <span className="text-xs text-muted-foreground">
            {translate('欄を離れると保存されます')}</span>
        )}
      </div>
    </div>
  )
}

/**
 * The bot settings card's inline name edit (batch AL, Orca's
 * BotSettingsName): the name reads as text until clicked, then an
 * input takes its place — Enter or blur saves, Escape cancels.
 */
export function BotSettingsNameEdit(props: {
  name: string
  onRename: (name: string) => Promise<void>
}): React.JSX.Element {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(props.name)
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (!editing) setDraft(props.name)
  }, [props.name, editing])
  useEffect(() => {
    if (editing) {
      inputRef.current?.focus()
      inputRef.current?.select()
    }
  }, [editing])
  const commit = (): void => {
    setEditing(false)
    const next = draft.trim()
    if (next && next !== props.name) void props.onRename(next)
  }
  if (!editing) {
    return (
      <button
        type="button"
        data-bot-settings-name=""
        onClick={() => setEditing(true)}
        title={translate('クリックして名前を変更')}
        className="-mx-1 min-w-0 max-w-full truncate rounded px-1 text-left text-[13px] font-medium leading-5 outline-none transition-colors hover:bg-accent/60 focus-visible:bg-accent/60"
      >
        {props.name}
      </button>
    )
  }
  return (
    <Input
      ref={inputRef}
      data-bot-settings-name-edit=""
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        // An IME-confirmed Enter is the composition's, not a commit
        // (batch BN-3) — the same guard the name field carries
        // everywhere else.
        if (e.key === 'Enter' && !isImeCompositionKeyDown(e)) {
          e.preventDefault()
          commit()
        } else if (e.key === 'Escape') {
          e.preventDefault()
          setDraft(props.name)
          setEditing(false)
        }
      }}
      maxLength={64}
      aria-label={translate('ボット名')}
      className="h-6 w-full min-w-0 px-1 text-[13px] font-medium"
    />
  )
}

/**
 * One free-text field of the agent host block (batch BN-1): the
 * debounced settings draft grammar — commits 700ms after typing
 * stops or on blur, through the same setAgentSettings patch the
 * Save button used; the button is gone (Orca has none).
 */
function AgentHostTextField(props: {
  value: string
  commit: (next: string) => void
  placeholder: string
  ariaLabel: string
}): React.JSX.Element {
  const draft = useDebouncedSettingsTextDraft({ value: props.value, commit: props.commit })
  return (
    <Input
      className="h-7 flex-1 text-[13px]"
      value={draft.value}
      onChange={(e) => draft.onChange(e.target.value)}
      onBlur={draft.onBlur}
      placeholder={props.placeholder}
      aria-label={props.ariaLabel}
    />
  )
}

/**
 * One provider's host rows (batch R; Orca's §7 agent rows): the CLI
 * command override with the path it resolves to, the default CLI
 * arguments, the default environment, and the provider's disabled
 * flag. The two text fields commit debounced (batch BN-1); the
 * environment editor keeps its validating save button because its
 * commit can reject a line, which the debounced grammar cannot
 * surface mid-typing.
 */
export function AgentHostSettingsBlock(props: { kind: AgentKind }): React.JSX.Element {
  const [loaded, setLoaded] = useState<{
    settings: AgentHostSettings
    resolvedPath: string | null
  } | null>(null)
  const [envText, setEnvText] = useState('')
  const [envError, setEnvError] = useState<string | null>(null)
  useEffect(() => {
    void window.manta
      .getAgentSettings(props.kind)
      .then((value) => {
        setLoaded(value)
        setEnvText(
          Object.entries(value.settings.defaultEnv)
            .map(([key, val]) => `${key}=${val}`)
            .join('\n')
        )
      })
      .catch(() => undefined)
  }, [props.kind])
  const save = async (patch: Partial<AgentHostSettings>): Promise<void> => {
    const next = await window.manta.setAgentSettings(props.kind, patch)
    setLoaded(next)
  }
  const saveEnv = async (): Promise<void> => {
    const env: Record<string, string> = {}
    for (const line of envText.split('\n')) {
      const trimmed = line.trim()
      if (!trimmed) continue
      const eq = trimmed.indexOf('=')
      const key = eq === -1 ? '' : trimmed.slice(0, eq).trim()
      if (eq === -1 || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
        setEnvError(translate('環境変数の行が読み取れません：{trimmed}', { trimmed: trimmed }))
        return
      }
      env[key] = trimmed.slice(eq + 1)
    }
    setEnvError(null)
    await save({ defaultEnv: env })
  }
  if (!loaded) {
    return (
      <SettingsRow label={agentLabel(props.kind)} description={translate('読み込み中…')}>
        <span />
      </SettingsRow>
    )
  }
  const { settings, resolvedPath } = loaded
  return (
    <>
      <SettingsRow
        label={agentLabel(props.kind)}
        description={
          settings.disabled
            ? translate('無効です。新規ボットの候補に出ません。')
            : (resolvedPath ?? translate('この Mac では見つかりません'))
        }
      >
        <Switch
          checked={!settings.disabled}
          onCheckedChange={(checked) => void save({ disabled: !checked })}
          aria-label={translate('{value} を有効にする', { value: agentLabel(props.kind) })}
        />
      </SettingsRow>
      <div className="flex flex-col gap-1.5 px-3 py-1">
        <div className="flex items-center gap-1.5">
          <AgentHostTextField
            value={settings.commandOverride ?? ''}
            commit={(next) => void save({ commandOverride: next.trim() || null })}
            placeholder={translate('コマンドの上書き（パス、またはコマンド名。空欄 = 自動検出）')}
            ariaLabel={translate('{value} のコマンド上書き', { value: agentLabel(props.kind) })}
          />
        </div>
        {props.kind === 'opencode-go' ? (
          <p className="text-xs text-muted-foreground">{translate('CLI v2 を使用します。認証はアカウントのログインからターミナルで行ってください。権限は Ask 固定です。')}</p>
        ) : (
          <>
            <div className="flex items-center gap-1.5">
              <AgentHostTextField
                value={settings.defaultArgs}
                commit={(next) => void save({ defaultArgs: next })}
                placeholder={translate('既定の CLI 引数（セッションとワーカーの起動に付きます）')}
                ariaLabel={translate('{value} の既定の引数', { value: agentLabel(props.kind) })}
              />
            </div>
            <Textarea
              value={envText}
              onChange={(e) => setEnvText(e.target.value)}
              placeholder={translate('既定の環境変数（1行に1つ、KEY=VALUE）')}
              aria-label={translate('{value} の既定の環境変数', { value: agentLabel(props.kind) })}
              className="min-h-14 text-[13px]"
            />
            <div className="flex items-center gap-1.5">
              <Button size="xs" variant="secondary" onClick={() => void saveEnv()}>
                {translate('環境変数を保存')}</Button>
              {envError && <span className="text-xs text-destructive">{envError}</span>}
              <span className="text-xs text-muted-foreground">
                {translate('プロジェクトの環境変数がこれより優先されます。秘密情報はここではなくプロジェクトの秘密（キーチェーン）に置いてください。')}</span>
            </div>
          </>
        )}
      </div>
    </>
  )
}
