import { useEffect, useRef, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { validModelId } from '@shared/model-id'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@renderer/components/ui/select'
import { Input } from '@renderer/components/ui/input'
import { Slider } from '@renderer/components/ui/slider'
import { Switch } from '@renderer/components/ui/switch'
import { cn } from '@renderer/lib/class-names'
import { t as translate } from '@renderer/lib/i18n'
import type { AgentKind, ModelOption } from '@renderer/types'
import type { BotSettingsPageId } from '@renderer/lib/bot-settings-page'

export type WorkerModelChoice = { id: string; label: string } | { custom: string }

export function WorkerModelField({ agent, account, choice, onChange, className }: {
  agent: AgentKind
  account: string
  choice: WorkerModelChoice | null
  onChange: (choice: WorkerModelChoice | null) => void
  className: string
}): React.JSX.Element {
  // Mounted only in worker settings and keyed by agent/account. Never
  // present the static fallback as a list supplied by this account.
  const [rows, setRows] = useState<ModelOption[] | null>(null)
  useEffect(() => {
    if (!account) return
    let live = true
    void window.manta.getModelCatalog(agent, account).then(({ models, source }) => {
      if (live) setRows(source === 'catalog' ? [] : models.filter(row => validModelId(row.id)))
    }).catch(() => { if (live) setRows([]) })
    return () => { live = false }
  }, [agent, account])

  const listed = choice && 'id' in choice ? choice : null
  const custom = choice && 'custom' in choice ? choice.custom : null
  const options = [...(rows ?? [])]
  if (listed && !options.some(row => row.id === listed.id)) options.push(listed)
  const title = translate('モデル（任意）')
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label className="flex min-w-0 flex-col gap-1">
        <span className="text-xs text-muted-foreground">{title}</span>
        <FormSelect
          aria-label={title}
          className={className}
          disabled={!account}
          value={listed ? `model:${listed.id}` : custom !== null ? 'custom' : 'default'}
          onValueChange={value => {
            const row = options.find(row => `model:${row.id}` === value)
            onChange(row ? { id: row.id, label: row.label } : value === 'custom' ? { custom: '' } : null)
          }}
          options={[
            { value: 'default', label: translate('既定のモデル') },
            ...options.map(({ id, label }) => ({ value: `model:${id}`, label })),
            ...(agent === 'opencode-go' ? [] : [{ value: 'custom', label: translate('カスタム…') }])
          ]}
        />
      </label>
      {custom !== null && (
        <Input
          aria-label={translate('カスタムモデル ID')}
          placeholder={translate('カスタムモデル ID')}
          className="h-7 text-[13px] md:text-[13px]"
          value={custom}
          onChange={e => onChange({ custom: e.target.value })}
        />
      )}
      {custom !== null && !validModelId(custom.trim()) ? (
        <span className="text-xs text-muted-foreground">{translate('空白や制御文字を含まない200文字以内の ID を入力してください。')}</span>
      ) : account && !rows?.length && (
        <span role="status" className="text-xs text-muted-foreground">
          {rows ? translate('モデル一覧を取得できません。既定のモデルで登録できます。') : translate('読み込み中…')}
        </span>
      )}
    </div>
  )
}

/**
 * A form dropdown on the ported Radix Select primitive — the renderer
 * has no native <select> left. Options are plain value/label pairs;
 * the trigger takes Orca's sizes (the settings shell's density rules
 * shrink triggers there, as in Orca).
 */
export function FormSelect(props: {
  value: string
  onValueChange: (value: string) => void
  options: { value: string; label: string }[]
  className?: string
  size?: 'xs' | 'sm' | 'default'
  disabled?: boolean
  title?: string
  /** Shown in the trigger while no option is selected (batch BM). */
  placeholder?: string
  'aria-label'?: string
  /**
   * The trigger's closed label when it is not the selected option's
   * own (batch BN-5, cluster C §5: the group reply-mode select
   * reads the draft-derived audience while the stored mode stays
   * the value). The menu still lists the options' own labels.
   */
  displayLabel?: string
}): React.JSX.Element {
  return (
    <Select value={props.value} onValueChange={props.onValueChange} disabled={props.disabled}>
      <SelectTrigger
        size={props.size ?? 'sm'}
        className={props.className}
        title={props.title}
        aria-label={props['aria-label']}
      >
        {props.displayLabel !== undefined ? (
          <span className="flex flex-1 text-left">{props.displayLabel}</span>
        ) : (
          <SelectValue placeholder={props.placeholder} />
        )}
      </SelectTrigger>
      <SelectContent>
        {props.options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/**
 * The settings segmented control (batch BA) — ported from Orca's
 * SettingsSegmentedControl (settings/form-controls, MIT): a
 * radiogroup of roving-tabindex buttons with arrow/Home/End keys.
 * Reduced to what Manta's settings use (text options, no tooltips
 * or disabled entries); the anatomy and classes are Orca's.
 */
export function SettingsSegmentedControl(props: {
  value: string
  onChange: (value: string) => void
  options: { value: string; label: string }[]
  ariaLabel: string
}): React.JSX.Element {
  const buttonRefs = useRef<(HTMLButtonElement | null)[]>([])
  const activeIndex = props.options.findIndex((option) => option.value === props.value)
  const tabStopIndex = activeIndex === -1 ? 0 : activeIndex
  const moveSelection = (startIndex: number, step: 1 | -1 | 'first' | 'last'): void => {
    const count = props.options.length
    const nextIndex =
      step === 'first'
        ? 0
        : step === 'last'
          ? count - 1
          : (startIndex + step + count) % count
    const next = props.options[nextIndex]
    if (next && next.value !== props.value) props.onChange(next.value)
    buttonRefs.current[nextIndex]?.focus()
  }
  return (
    <div
      role="radiogroup"
      aria-label={props.ariaLabel}
      className="inline-flex items-center rounded-md border border-border bg-background/50 p-0.5"
    >
      {props.options.map((option, index) => {
        const active = option.value === props.value
        return (
          <button
            key={option.value}
            ref={(el) => {
              buttonRefs.current[index] = el
            }}
            type="button"
            role="radio"
            aria-checked={active}
            tabIndex={index === tabStopIndex ? 0 : -1}
            onClick={() => props.onChange(option.value)}
            onKeyDown={(event) => {
              if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
                event.preventDefault()
                moveSelection(index, 1)
              } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
                event.preventDefault()
                moveSelection(index, -1)
              } else if (event.key === 'Home') {
                event.preventDefault()
                moveSelection(index, 'first')
              } else if (event.key === 'End') {
                event.preventDefault()
                moveSelection(index, 'last')
              }
            }}
            className={cn(
              'rounded-sm px-3 py-1 text-center text-sm outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50',
              active
                ? 'bg-accent font-medium text-accent-foreground'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}

/**
 * The chat contrast slider (batch BN-2; Orca's ChatContrastSlider
 * in AppearanceChatContrastControls): the thumb moves a local
 * draft, the numeric readout follows the draft, and the setting
 * commits only when the drag or key step settles (onValueCommit).
 * Orca's disabled-with-tooltip state rides its matchTerminal
 * setting, which Manta does not have, so the port is the slider
 * alone.
 */
export function ChatContrastSlider(props: {
  value: number
  onCommit: (value: number) => void
}): React.JSX.Element {
  const [draft, setDraft] = useState({ saved: props.value, value: props.value })
  // Keep the thumb mounted so committed keyboard changes retain focus.
  if (draft.saved !== props.value) {
    setDraft({ saved: props.value, value: props.value })
  }
  return (
    <div className="flex items-center gap-2">
      <span className="text-xs text-muted-foreground">{translate('柔らかく')}</span>
      <div className="w-40">
        <Slider
          min={50}
          max={150}
          step={1}
          value={[draft.value]}
          thumbLabels={[translate('コントラスト')]}
          onValueChange={([value]) => {
            if (value !== undefined) setDraft({ saved: props.value, value })
          }}
          onValueCommit={([value]) => {
            if (value !== undefined) props.onCommit(value)
          }}
        />
      </div>
      <span className="text-xs text-muted-foreground">{translate('シャープに')}</span>
      <span className="w-8 text-right text-xs text-muted-foreground tabular-nums">
        {draft.value}
      </span>
    </div>
  )
}

/**
 * The settings shell's section anatomy, copied from Orca's
 * SettingsSection: a ruled header (title + description) over a stack
 * of groups.
 */
export function SettingsSection(props: {
  title: string
  description?: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <section className="space-y-6">
      <div className="border-b border-border/60 pb-5">
        <h2 className="text-2xl font-semibold leading-tight">{props.title}</h2>
        {props.description && (
          <p className="pt-1 text-sm leading-6 text-muted-foreground">{props.description}</p>
        )}
      </div>
      <div className="flex flex-col gap-8">{props.children}</div>
    </section>
  )
}

/**
 * One settings group, copied from Orca's SettingsGroup: the title sits
 * outside the card; rows inside divide by hairlines the group body
 * draws (nested rows — an add form's second line — stay undivided,
 * Orca's own rule).
 */
export function SettingsGroup(props: {
  title: string
  description?: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <section className="space-y-3">
      <div>
        <h3 data-settings-group-heading="" className="text-base font-semibold">
          {props.title}
        </h3>
        {props.description && (
          <p
            data-settings-group-description=""
            className="pt-0.5 text-xs leading-relaxed text-muted-foreground"
          >
            {props.description}
          </p>
        )}
      </div>
      <div className="overflow-hidden rounded-xl border border-border bg-card/50 shadow-xs">
        <div className="px-5 [&_[data-settings-row]:not(:where([data-settings-row] [data-settings-row]))]:border-t [&_[data-settings-row]:not(:where([data-settings-row] [data-settings-row]))]:border-t-border [&_[data-settings-row]:not(:where([data-settings-row] [data-settings-row])):first-child]:border-t-0">
          {props.children}
        </div>
      </div>
    </section>
  )
}

/**
 * One leaf row inside a settings group: label + detail on the left,
 * the control on the right. The shell's density CSS gives the row its
 * padding and scales the label/detail text.
 */
export function SettingsRow(props: {
  wrapActions?: boolean
  label: string
  description?: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div data-settings-row="" className={cn('flex items-center gap-4', props.wrapActions && 'flex-wrap gap-y-1')}>
      <div className={cn('min-w-0 flex-1', props.wrapActions && 'basis-40')}>
        <div data-slot="label" className="truncate font-medium">
          {props.label}
        </div>
        {props.description && (
          <p className="truncate text-xs text-muted-foreground" title={props.description}>
            {props.description}
          </p>
        )}
      </div>
      <div className={cn('flex shrink-0 items-center gap-2', props.wrapActions && 'max-w-full flex-wrap')}>
        {props.children}
      </div>
    </div>
  )
}

/**
 * The bot settings view's inset groups and rows (batch AL) — ported
 * from Orca's BotSettingsRows: a muted card of rows under a small
 * heading, with an optional foot line. Hairlines between rows start
 * at the text, under an icon only when both rows have one. Direct
 * children mark themselves with `data-inset-row` (set by
 * SettingsInsetRow) instead of a universal sibling selector.
 */
const INSET_GROUP = cn(
  'overflow-hidden rounded-[10px] bg-foreground/[0.035]',
  '[&>[data-inset-row]+[data-inset-row]]:relative [&>[data-inset-row]+[data-inset-row]]:before:pointer-events-none [&>[data-inset-row]+[data-inset-row]]:before:absolute [&>[data-inset-row]+[data-inset-row]]:before:top-0',
  "[&>[data-inset-row]+[data-inset-row]]:before:right-0 [&>[data-inset-row]+[data-inset-row]]:before:left-3 [&>[data-inset-row]+[data-inset-row]]:before:border-t [&>[data-inset-row]+[data-inset-row]]:before:border-border [&>[data-inset-row]+[data-inset-row]]:before:content-['']",
  '[&>[data-inset-row][data-row-icon]+[data-inset-row][data-row-icon]]:before:left-[38px]'
)

export function SettingsInsetGroup(props: {
  title?: React.ReactNode
  /** At the heading's end, such as Add. */
  action?: React.ReactNode
  foot?: React.ReactNode
  children: React.ReactNode
  className?: string
}): React.JSX.Element {
  return (
    <section className={cn('flex min-w-0 flex-col gap-1.5', props.className)}>
      {props.title || props.action ? (
        <div className="flex min-h-5 items-center gap-1.5 px-3">
          <h3 className="flex min-w-0 flex-1 items-center gap-1.5 text-xs font-medium text-muted-foreground">
            {props.title}
          </h3>
          {props.action}
        </div>
      ) : null}
      <div className={INSET_GROUP}>{props.children}</div>
      {props.foot ? (
        <p className="px-3 text-xs leading-[17px] text-muted-foreground">{props.foot}</p>
      ) : null}
    </section>
  )
}

export const INSET_ROW =
  'flex min-h-11 w-full min-w-0 items-center gap-2.5 py-2 pr-2.5 pl-3 in-data-bot-settings-root:min-h-9 in-data-bot-settings-root:py-1 text-left text-[13px] outline-none'

export function InsetRowText(props: {
  icon?: React.ReactNode
  title: React.ReactNode
  detail?: React.ReactNode
  wrapDetail?: boolean
  /** A short muted value at the row's end; shown only when it fits whole. A node for the Default badge (batch BD). */
  value?: React.ReactNode
  muted?: boolean
}): React.JSX.Element {
  return (
    <>
      {props.icon ? (
        <span
          className={cn(
            'flex w-4 shrink-0 justify-center text-muted-foreground [&_svg]:size-4 in-data-bot-settings-root:[&_svg]:size-3.5',
            props.detail ? 'self-start pt-px' : null
          )}
        >
          {props.icon}
        </span>
      ) : null}
      {/* With a value, the title keeps its width up to 70% and the value gives way first. */}
      <span className={cn('min-w-0', props.value ? 'max-w-[70%] flex-[1_0_auto]' : 'flex-1')}>
        <span
          className={cn(
            'block truncate font-medium leading-[18px]',
            props.muted ? 'text-muted-foreground' : null
          )}
        >
          {props.title}
        </span>
        {props.detail ? (
          <span
            className={cn(
              'block text-xs leading-4 text-muted-foreground',
              props.wrapDetail ? 'break-words' : 'truncate'
            )}
          >
            {props.detail}
          </span>
        ) : null}
      </span>
      {props.value ? (
        // Whole or not at all: a value wider than its room wraps past the empty first item onto a
        // clipped second line. Screen readers still hear "Computer, This Mac" as the row's name.
        <span className="ml-auto flex h-4 min-w-0 flex-wrap justify-end overflow-hidden text-xs leading-4 text-muted-foreground">
          <span aria-hidden className="h-4 w-0 shrink-0" />
          <span className="shrink-0 whitespace-nowrap">
            <span className="sr-only">, </span>
            {props.value}
          </span>
        </span>
      ) : null}
    </>
  )
}

type SettingsInsetRowProps = {
  icon?: React.ReactNode
  title: React.ReactNode
  detail?: React.ReactNode
  /** The second line wraps instead of truncating, for descriptions. */
  wrapDetail?: boolean
  /** A short muted value at the row's end; shown only when it fits whole. */
  value?: React.ReactNode
  /** A control at the row's end (a switch, a button). Without one, `onOpen` draws a chevron. */
  end?: React.ReactNode
  onOpen?: () => void
  /** The subpage it opens, so Back returns focus here. */
  page?: BotSettingsPageId
  /** Wraps the end control under the text when the view is narrow. */
  wrapEnd?: boolean
  muted?: boolean
  className?: string
}

/** One row: opens a subpage when it has `onOpen` and no `end`; otherwise holds its control. */
export function SettingsInsetRow({
  end,
  onOpen,
  page,
  wrapEnd,
  className,
  ...text
}: SettingsInsetRowProps): React.JSX.Element {
  if (onOpen && end === undefined) {
    return (
      <button
        type="button"
        data-inset-row=""
        data-settings-page={page}
        data-row-icon={text.icon ? '' : undefined}
        aria-label={typeof text.title === 'string' ? text.title : undefined}
        onClick={onOpen}
        className={cn(
          INSET_ROW,
          'transition-colors hover:bg-accent/60 focus-visible:bg-accent/60',
          className
        )}
      >
        <InsetRowText {...text} />
        <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
      </button>
    )
  }
  return (
    <div
      data-inset-row=""
      data-row-icon={text.icon ? '' : undefined}
      className={cn(
        INSET_ROW,
        wrapEnd ? '@max-[420px]/bot-settings-view:flex-wrap' : null,
        onOpen ? 'transition-colors has-[>button:hover]:bg-accent/60' : null,
        className
      )}
    >
      {onOpen ? (
        // The text opens the subpage; the control at the end acts on its own.
        <button
          type="button"
          data-settings-page={page}
          aria-label={typeof text.title === 'string' ? text.title : undefined}
          onClick={onOpen}
          className="-my-2 -ml-3 flex min-w-0 flex-1 items-center gap-2.5 self-stretch py-2 pl-3 in-data-bot-settings-root:-my-1 in-data-bot-settings-root:py-1 text-left outline-none focus-visible:bg-accent/60"
        >
          <InsetRowText {...text} />
        </button>
      ) : (
        <InsetRowText {...text} />
      )}
      {end ? (
        <div
          className={cn(
            'flex shrink-0 items-center gap-1.5',
            wrapEnd
              ? '@max-[420px]/bot-settings-view:basis-full @max-[420px]/bot-settings-view:pl-6.5'
              : null
          )}
        >
          {end}
        </div>
      ) : null}
    </div>
  )
}

/** A switch in a bot settings row (Orca's BotSettingsSwitch): compact track, extended pointer target. */
export function BotSettingsSwitch(
  props: React.ComponentProps<typeof Switch>
): React.JSX.Element {
  return (
    <Switch {...props} size="compact" className="relative after:absolute after:-inset-2" />
  )
}
