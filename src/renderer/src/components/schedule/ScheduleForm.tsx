import { useState } from 'react'
import { isExpressionPrecheckError, scheduleExpressionShape } from '@shared/schedule-expression'
import { AutomationTimeField } from '@renderer/components/AutomationTimeField'
import { Button } from '@renderer/components/ui/button'
import { Input } from '@renderer/components/ui/input'
import { Textarea } from '@renderer/components/ui/textarea'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@renderer/components/ui/dialog'
import { cn } from '@renderer/lib/class-names'
import { t as translate } from '@renderer/lib/i18n'
import type {
  BotSummary,
  ScheduleInput,
  SchedulePrecheckResult,
  ScheduleSummary,
  ScheduleTrigger
} from '@renderer/types'
import { weekdayLabels, formatDateTime } from '@renderer/lib/format-datetime'
import { scheduleToInput } from '@renderer/lib/schedule-labels'
import { FormSelect } from '@renderer/components/settings/SettingsPrimitives'

/**
 * The schedule definition form, shared by the settings add block
 * and the edit dialog (G13): the same fields in both places, so an
 * edit is the add form prefilled — including the automation's own
 * model and extra agent args (S5).
 */
export function ScheduleFormFields(props: {
  name: string
  prompt: string
  kind: ScheduleTrigger['kind']
  interval: string
  time: string
  day: string
  onceAt: string
  expression: string
  timezone: string
  model: string
  extraArgs: string
  grace: string
  resultsTo: 'chat' | 'none'
  modelOptions: { value: string; label: string }[]
  precheck: SchedulePrecheckResult | null
  onName: (value: string) => void
  onPrompt: (value: string) => void
  onKind: (value: ScheduleTrigger['kind']) => void
  onInterval: (value: string) => void
  onTime: (value: string) => void
  onDay: (value: string) => void
  onOnceAt: (value: string) => void
  onExpression: (value: string) => void
  onTimezone: (value: string) => void
  onModel: (value: string) => void
  onExtraArgs: (value: string) => void
  onGrace: (value: string) => void
  onResultsTo: (value: 'chat' | 'none') => void
  onPrecheck: () => void
  onSubmit: () => void
  submitLabel: string
}): React.JSX.Element {
  const zoned =
    props.kind === 'daily' ||
    props.kind === 'weekdays' ||
    props.kind === 'weekly' ||
    props.kind === 'custom'
  const expressionShape = scheduleExpressionShape(props.expression)
  // A malformed expression can fail trigger normalization before the
  // scheduler reaches its more specific expression checks.
  const precheck: SchedulePrecheckResult | null =
    props.kind === 'custom' &&
    props.precheck && !props.precheck.ok &&
    props.precheck.error.startsWith('Invalid schedule trigger:')
      ? { ok: false, error: translate('式を指定してください（cron 5フィールド、または RRULE）。') }
      : props.precheck
  // Radix reserves the empty string for a cleared selection. Prefix every
  // option so inheriting the bot model is a visible, selectable choice.
  const modelKey = (id: string): string => `model:${id}`
  const models = props.modelOptions.some((option) => option.value === props.model)
    ? props.modelOptions
    : [...props.modelOptions, { value: props.model, label: props.model }]
  const incomplete = !props.name.trim() || !props.prompt.trim()
  const field = 'flex min-w-0 flex-col gap-1 text-[13px] font-medium'
  return (
    <div data-schedule-form="" className="@container flex min-w-0 flex-col gap-2 [overflow-wrap:anywhere]">
      <label className={field}>
        {translate('名前')}
        <Input
          value={props.name}
          onChange={(e) => props.onName(e.target.value)}
          placeholder={translate('スケジュールの名前')}
        />
      </label>
      <div
        className={cn(
          'grid grid-cols-1 items-start gap-3 [&_[data-slot=select-trigger]]:h-9!',
          props.kind === 'weekly'
            ? '@[384px]:grid-cols-2 @[680px]:grid-cols-[1fr_1fr_184px_1.4fr]'
            : props.kind === 'daily' || props.kind === 'weekdays'
              ? '@[340px]:grid-cols-[1fr_184px] @[494px]:grid-cols-[1fr_184px_1.4fr]'
              : '@[400px]:grid-cols-[1fr_2fr]'
        )}
      >
        <label className={field}>
          {translate('繰り返し')}
          <FormSelect
            className="w-full"
            value={props.kind}
            onValueChange={(value) => props.onKind(value as ScheduleTrigger['kind'])}
            options={[
              { value: 'interval', label: translate('間隔') },
              { value: 'daily', label: translate('毎日') },
              { value: 'weekdays', label: translate('平日') },
              { value: 'weekly', label: translate('毎週') },
              { value: 'once', label: translate('一回限り') },
              { value: 'custom', label: translate('式') }
            ]}
          />
        </label>
        {props.kind === 'interval' && (
          <label className={field}>
            {translate('間隔（分）')}
            <Input
              value={props.interval}
              onChange={(e) => props.onInterval(e.target.value)}
              inputMode="numeric"
            />
          </label>
        )}
        {props.kind === 'weekly' && (
          <label className={field}>
            {translate('曜日')}
            <FormSelect
              className="w-full"
              value={props.day}
              onValueChange={props.onDay}
              options={weekdayLabels().map((label, day) => ({
                value: String(day),
                label: translate('{label}曜', { label })
              }))}
            />
          </label>
        )}
        {(props.kind === 'daily' || props.kind === 'weekdays' || props.kind === 'weekly') && (
          <div className={field} role="group" aria-label={translate('時刻')}>
            {translate('時刻')}
            <AutomationTimeField time={props.time} onTimeChange={props.onTime} />
          </div>
        )}
        {props.kind === 'once' && (
          <label className={field}>
            {translate('実行日時')}
            <Input
              type="datetime-local"
              className="@max-[220px]:px-1! @max-[220px]:text-xs!"
              value={props.onceAt}
              onChange={(e) => props.onOnceAt(e.target.value)}
            />
          </label>
        )}
        {zoned && (
          <label className={cn(field, props.kind !== 'weekly' && props.kind !== 'custom' && 'col-span-full @[494px]:col-auto')}>
            {translate('タイムゾーン（任意）')}
            <Input
              value={props.timezone}
              onChange={(e) => props.onTimezone(e.target.value)}
              placeholder={translate('Asia/Tokyo')}
            />
          </label>
        )}
        {props.kind === 'custom' && (
          <div className="col-span-full flex min-w-0 flex-col gap-1">
            <label className={field}>
              {translate('式')}
              <Input
                value={props.expression}
                onChange={(e) => props.onExpression(e.target.value)}
                placeholder="30 9 * * *"
                spellCheck={false}
                aria-invalid={
                  props.precheck !== null &&
                  !props.precheck.ok &&
                  isExpressionPrecheckError(props.precheck.error)
                }
              />
            </label>
            {/* The expression's live reading (batch BN-5, cluster
                C §6; the settings form's BN-3 shape): five field
                chips echo the cron shape as typed, and the status
                line carries the scheduler's own verdict from the
                precheck — the chips alone never claim validity. */}
            {expressionShape.kind === 'cron' && (
              <div className="flex flex-wrap gap-1">
                {expressionShape.fields.map((field, index) => (
                  <span
                    key={index}
                    className="min-w-0 rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground"
                  >
                    {
                      [
                        translate('分'),
                        translate('時'),
                        translate('日'),
                        translate('月'),
                        translate('曜日')
                      ][index]
                    }
                    {': '}
                    <span className="font-mono text-foreground">{field}</span>
                  </span>
                ))}
              </div>
            )}
            {expressionShape.kind === 'empty' && (
              <p className="text-xs text-muted-foreground">
                {translate('30 9 * * * または FREQ=DAILY;BYHOUR=9;BYMINUTE=30')}
              </p>
            )}
          </div>
        )}
      </div>
      <label className={field}>
        {translate('プロンプト')}
        <Textarea
          className="resize-y"
          rows={3}
          value={props.prompt}
          onChange={(e) => props.onPrompt(e.target.value)}
          placeholder={translate('実行するプロンプト')}
        />
      </label>
      <details className="text-[13px]">
        <summary className="cursor-pointer font-medium">{translate('詳細設定（任意）')}</summary>
        <div className="mt-3 grid grid-cols-1 gap-3 @[400px]:grid-cols-2">
          <label className={cn(field, 'col-span-full')}>
            {translate('モデル')}
            <FormSelect
              className="h-auto! min-h-8 w-full whitespace-normal"
              value={modelKey(props.model)}
              onValueChange={(value) => props.onModel(value.slice('model:'.length))}
              options={models.map(({ value, label }) => ({ value: modelKey(value), label }))}
              title={translate('このスケジュールの実行に使うモデル')}
            />
          </label>
          <label className={cn(field, 'col-span-full')}>
            {translate('追加のエージェント引数')}
            <Textarea
              className="resize-y"
              rows={2}
              value={props.extraArgs}
              onChange={(e) => props.onExtraArgs(e.target.value)}
            />
          </label>
          <label className={field}>
            {translate('取りこぼしの猶予')}
            <FormSelect
              className="w-full"
              value={props.grace || '720'}
              onValueChange={props.onGrace}
              options={[
                { value: '0', label: translate('猶予なし') },
                { value: '30', label: translate('30 分') },
                { value: '60', label: translate('1 時間') },
                { value: '180', label: translate('3 時間') },
                { value: '720', label: translate('12 時間') },
                { value: '1440', label: translate('24 時間') },
                { value: '2880', label: translate('48 時間') },
                // A stored value the fixed list does not carry (written
                // before the select, or by the CLI) stays selectable so
                // opening the form never silently rewrites it.
                ...(props.grace &&
                !['0', '30', '60', '180', '720', '1440', '2880'].includes(props.grace)
                  ? [
                      {
                        value: props.grace,
                        label: translate('{value} 分', { value: props.grace })
                      }
                    ]
                  : [])
              ]}
              aria-label={translate('取りこぼしの猶予（分）')}
            />
          </label>
          <label className={field}>
            {translate('結果の届け先')}
            <FormSelect
              className="w-full"
              value={props.resultsTo}
              onValueChange={(value) => props.onResultsTo(value as 'chat' | 'none')}
              options={[
                { value: 'chat', label: translate('チャットに届ける') },
                { value: 'none', label: translate('届けない') }
              ]}
              title={translate('実行結果をこの Bot のメインチャットに届けるか')}
            />
          </label>
          <p className="col-span-full text-xs text-muted-foreground">
            {translate('アプリを閉じていた間の実行は、猶予（既定12時間）内の最新の1回だけ再開時に実行し、残りはスキップとして記録します。')}
          </p>
        </div>
      </details>
      {precheck && (
        <div role="status" className={cn('text-[13px]', precheck.ok ? 'text-muted-foreground' : 'text-destructive')}>
          {precheck.ok
            ? translate('検証 OK：次回は {value}', { value: precheck.nextRunAt ? formatDateTime(precheck.nextRunAt) : translate('（なし）') })
            : translate('検証エラー：{error}', { error: precheck.error })}
        </div>
      )}
      <div className="flex flex-wrap justify-end gap-2 border-t border-border/50 pt-2">
        <Button size="sm" variant="outline" onClick={props.onPrecheck} disabled={incomplete}>
          {translate('検証')}
        </Button>
        <Button size="sm" onClick={props.onSubmit} disabled={incomplete}>
          {props.submitLabel}
        </Button>
      </div>
    </div>
  )
}

/** The schedule form's field values, as an editor surface holds them. */
interface ScheduleFormValues {
  name: string
  prompt: string
  kind: ScheduleTrigger['kind']
  interval: string
  time: string
  day: string
  onceAt: string
  expression: string
  timezone: string
  model: string
  extraArgs: string
  grace: string
  resultsTo: 'chat' | 'none'
}

/** The add-mode defaults for the schedule form. */
function emptyScheduleFormValues(): ScheduleFormValues {
  return {
    name: '',
    prompt: '',
    kind: 'daily',
    interval: '60',
    time: '09:00',
    day: '1',
    onceAt: '',
    expression: '',
    timezone: '',
    model: '',
    extraArgs: '',
    grace: '',
    resultsTo: 'chat'
  }
}

/** A stored schedule's form values (the edit dialog's prefill). */
function scheduleFormValuesOf(schedule: ScheduleSummary): ScheduleFormValues {
  const values = emptyScheduleFormValues()
  values.name = schedule.name
  values.prompt = schedule.prompt
  values.timezone = schedule.timezone ?? ''
  values.model = schedule.model ?? ''
  values.extraArgs = schedule.extraArgs ?? ''
  values.grace =
    schedule.missedRunGraceMinutes !== undefined
      ? String(schedule.missedRunGraceMinutes)
      : ''
  values.resultsTo = schedule.resultsTo ?? 'chat'
  const trigger = schedule.trigger
  values.kind = trigger.kind
  if (trigger.kind === 'interval') values.interval = String(trigger.everyMinutes)
  if (trigger.kind === 'daily' || trigger.kind === 'weekdays') values.time = trigger.time
  if (trigger.kind === 'weekly') {
    values.time = trigger.time
    values.day = String(trigger.dayOfWeek)
  }
  if (trigger.kind === 'once') {
    const at = new Date(trigger.at)
    const pad = (value: number): string => String(value).padStart(2, '0')
    values.onceAt = `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(at.getHours())}:${pad(at.getMinutes())}`
  }
  if (trigger.kind === 'custom') values.expression = trigger.expression
  return values
}

/**
 * The form values as a ScheduleInput, or the validation problem as a
 * message — the same rules the bot-settings form enforces (its
 * buildScheduleFormInput), returned instead of reported so an editor
 * surface can show the problem where its form lives.
 */
function scheduleInputFromForm(
  values: ScheduleFormValues
): { input: ScheduleInput } | { error: string } {
  let trigger: ScheduleTrigger
  if (values.kind === 'interval') {
    const every = Number(values.interval)
    if (!Number.isInteger(every) || every < 1) {
      return { error: translate('間隔は1以上の整数（分）で指定してください。') }
    }
    trigger = { kind: 'interval', everyMinutes: every }
  } else if (values.kind === 'daily') {
    trigger = { kind: 'daily', time: values.time }
  } else if (values.kind === 'weekdays') {
    trigger = { kind: 'weekdays', time: values.time }
  } else if (values.kind === 'weekly') {
    trigger = { kind: 'weekly', dayOfWeek: Number(values.day), time: values.time }
  } else if (values.kind === 'custom') {
    if (!values.expression.trim()) {
      return { error: translate('式を指定してください（cron 5フィールド、または RRULE）。') }
    }
    trigger = { kind: 'custom', expression: values.expression.trim() }
  } else {
    if (!values.onceAt) {
      return { error: translate('一回限りの実行日時を指定してください。') }
    }
    trigger = { kind: 'once', at: new Date(values.onceAt).toISOString() }
  }
  const zoned =
    values.kind === 'daily' ||
    values.kind === 'weekdays' ||
    values.kind === 'weekly' ||
    values.kind === 'custom'
  let grace: number | undefined
  if (values.grace.trim()) {
    const parsed = Number(values.grace)
    if (!Number.isInteger(parsed) || parsed < 0) {
      return { error: translate('取りこぼしの猶予は0以上の整数（分）で指定してください。') }
    }
    grace = parsed
  }
  return {
    input: {
      name: values.name.trim(),
      prompt: values.prompt,
      trigger,
      enabled: true,
      ...(grace !== undefined ? { missedRunGraceMinutes: grace } : {}),
      ...(zoned && values.timezone.trim() ? { timezone: values.timezone.trim() } : {}),
      model: values.model || null,
      extraArgs: values.extraArgs.trim() || null,
      resultsTo: values.resultsTo
    }
  }
}

/**
 * The schedule editor dialog (batch AV; Orca's
 * AutomationsPageEditorDialog): create and edit in place, on the
 * cross-bot Automations view. The fields are the existing
 * ScheduleFormFields and the save is the same wholesale setSchedules
 * the bot settings use — the dialog holds its own field state so it
 * can serve any bot, where the settings form's state belongs to the
 * selected bot. A create picks its bot; an edit stays with the
 * schedule's bot (a schedule cannot move between bots).
 */
export function ScheduleEditorDialog(props: {
  bots: BotSummary[]
  initialBotName: string
  schedule: ScheduleSummary | null
  modelOptionsFor: (botName: string) => { value: string; label: string }[]
  onClose: () => void
  onSaved: () => void
}): React.JSX.Element {
  const [botName, setBotName] = useState(props.initialBotName)
  const [values, setValues] = useState<ScheduleFormValues>(() =>
    props.schedule ? scheduleFormValuesOf(props.schedule) : emptyScheduleFormValues()
  )
  const [precheck, setPrecheck] = useState<SchedulePrecheckResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const set = (patch: Partial<ScheduleFormValues>): void => {
    setPrecheck(null)
    setValues((prev) => ({ ...prev, ...patch }))
  }
  const editing = props.schedule
  const submit = async (): Promise<void> => {
    if (!values.name.trim() || !values.prompt.trim()) return
    const built = scheduleInputFromForm(values)
    if ('error' in built) {
      setError(built.error)
      return
    }
    setError(null)
    try {
      const current = await window.manta.listSchedules(botName)
      const next = editing
        ? current.map((row) =>
            row.id === editing.id
              ? { ...built.input, id: row.id, enabled: row.enabled }
              : scheduleToInput(row)
          )
        : [...current.map(scheduleToInput), built.input]
      await window.manta.setSchedules(botName, next)
      props.onSaved()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }
  const runPrecheck = async (): Promise<void> => {
    if (!values.name.trim() || !values.prompt.trim()) return
    const built = scheduleInputFromForm(values)
    if ('error' in built) {
      setError(built.error)
      return
    }
    setError(null)
    try {
      setPrecheck(await window.manta.precheckSchedule(botName, built.input))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.onClose()
      }}
    >
      <DialogContent scrollable className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {editing ? translate('スケジュールを編集') : translate('新しい自動化')}</DialogTitle>
          <DialogDescription>
            {editing
              ? translate('実行中の状態や履歴はそのままに、定義だけを書き換えます。')
              : translate('選んだ Bot に新しい自動実行を作ります。')}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          {!editing && props.bots.length > 1 && (
            <div className="flex items-center gap-2">
              <span className="text-[13px] text-foreground">{translate('対象のボット')}</span>
              <FormSelect
                size="sm"
                value={botName}
                onValueChange={setBotName}
                options={props.bots.map((bot) => ({ value: bot.name, label: bot.name }))}
              />
            </div>
          )}
          <ScheduleFormFields
            name={values.name}
            prompt={values.prompt}
            kind={values.kind}
            interval={values.interval}
            time={values.time}
            day={values.day}
            onceAt={values.onceAt}
            expression={values.expression}
            timezone={values.timezone}
            model={values.model}
            extraArgs={values.extraArgs}
            grace={values.grace}
            resultsTo={values.resultsTo}
            modelOptions={props.modelOptionsFor(botName)}
            precheck={precheck}
            onName={(value) => set({ name: value })}
            onPrompt={(value) => set({ prompt: value })}
            onKind={(value) => set({ kind: value })}
            onInterval={(value) => set({ interval: value })}
            onTime={(value) => set({ time: value })}
            onDay={(value) => set({ day: value })}
            onOnceAt={(value) => set({ onceAt: value })}
            onExpression={(value) => set({ expression: value })}
            onTimezone={(value) => set({ timezone: value })}
            onModel={(value) => set({ model: value })}
            onExtraArgs={(value) => set({ extraArgs: value })}
            onGrace={(value) => set({ grace: value })}
            onResultsTo={(value) => set({ resultsTo: value })}
            onPrecheck={() => void runPrecheck()}
            onSubmit={() => void submit()}
            submitLabel={editing ? translate('保存') : translate('追加')}
          />
          {error && <p className="text-[13px] text-destructive">{error}</p>}
        </div>
      </DialogContent>
    </Dialog>
  )
}
