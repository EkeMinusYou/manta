import { useId } from 'react'
import {
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Circle,
  FileText,
  Globe,
  Hand,
  ListTodo,
  Loader2,
  Pencil,
  RefreshCw,
  Search,
  SquareTerminal,
  Wrench,
  X
} from 'lucide-react'
import { cn } from '@renderer/lib/class-names'
import { t as translate } from '@renderer/lib/i18n'
import { commandPreview } from '@renderer/lib/command-preview'
import { toolRunSummary } from '@renderer/lib/tool-run-fold'
import type { PlanEntry, TurnActivity } from '@renderer/types'
import type { ToolItem } from '@renderer/lib/chat-item'

function isCommandTool(tool: string): boolean {
  return /bash|shell|terminal|command|exec/i.test(tool)
}

/** Orca's tool-line iconography: the tool family picks the glyph. */
function toolIcon(tool: string): typeof Wrench {
  const name = tool.toLowerCase()
  if (isCommandTool(tool)) return SquareTerminal
  if (name.includes('edit') || name.includes('write') || name.includes('patch')) {
    return Pencil
  }
  if (name.includes('search') || name.includes('grep') || name.includes('find')) {
    return Search
  }
  if (name.includes('fetch') || name.includes('web') || name.includes('url')) {
    return Globe
  }
  if (name.includes('read') || name.includes('file')) {
    return FileText
  }
  return Wrench
}

/**
 * One tool call as Orca's tool line: a category icon with the settled
 * run state as a corner badge. A running call pulses its icon instead
 * of wearing a second corner spinner (#138: the turn's tail status
 * line owns the one spinner; Orca/T3 Code live rows likewise cue
 * liveness on the row itself, never with a badge spinner). Commands
 * use the available width for their preview. The original command
 * and capped output sit behind the expand toggle.
 */
function toolPreview(item: ToolItem): string {
  return isCommandTool(item.tool) ? commandPreview(item.summary) : item.summary
}

/**
 * The folded run header's trailing label (#138): a command call is
 * named by its tool, never by its raw command — the full command
 * sits in the expanded row's detail (Orca keeps its collapsed
 * header bounded the same way; T3 Code's live label names the
 * program only). Other calls keep their one-line summary.
 */
function toolRunHeadLabel(item: ToolItem): string {
  return isCommandTool(item.tool) ? item.tool : toolPreview(item)
}

export function ToolRow(props: { item: ToolItem; onToggle: () => void }): React.JSX.Element {
  const { item } = props
  const Icon = toolIcon(item.tool)
  const command = isCommandTool(item.tool) && item.summary ? item.summary : undefined
  const expandable = Boolean(command || item.detail)
  return (
    <div className={cn('tool-row', item.state)}>
      <button
        type="button"
        className="tool-row-head group/tool-line flex min-h-6.5 w-full items-center gap-2 rounded-md text-left font-sans text-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset focus-visible:outline-none disabled:cursor-default"
        onClick={props.onToggle}
        disabled={!expandable}
        aria-expanded={expandable ? item.open : undefined}
        aria-label={
          item.state === 'running'
            ? `${translate('実行中')} · ${item.tool} ${toolPreview(item)}`
            : undefined
        }
      >
        <span className="relative flex size-4 shrink-0 items-center justify-center">
          <Icon
            className={cn(
              'size-3.5 text-chat-foreground-faint transition-colors group-hover/tool-line:text-chat-foreground',
              // #138: the pulse is only the motion cue — a running
              // icon also takes the strong colour, so the state
              // survives reduced-motion settings with no animation.
              item.state === 'running' && 'animate-pulse text-chat-foreground motion-reduce:animate-none'
            )}
            strokeWidth={1.75}
          />
          {item.state === 'failed' && (
            <span className="absolute -right-1 -bottom-1 flex size-2 items-center justify-center rounded-full bg-destructive">
              <X className="size-1.5 text-white" strokeWidth={3.5} />
            </span>
          )}
          {item.state === 'completed' && (
            <span className="absolute -right-1 -bottom-1 size-2 rounded-full bg-status-success ring-1 ring-chat-canvas" />
          )}
        </span>
        <span className={command ? 'sr-only' : 'shrink-0 font-medium text-chat-foreground-faint'}>
          {item.tool}
        </span>
        <span className="min-w-0 flex-1 truncate text-chat-foreground-faint">
          {toolPreview(item)}
        </span>
        {expandable &&
          (item.open ? (
            <ChevronDown className="size-3.5 shrink-0 text-chat-foreground-faint" />
          ) : (
            <ChevronRight className="size-3.5 shrink-0 text-chat-foreground-faint" />
          ))}
      </button>
      {item.open && expandable && (
        <div className="tool-detail scrollbar-sleek mt-0.5 max-h-64 overflow-auto rounded-lg border border-chat-code-border bg-chat-code-surface p-2 font-mono text-chat-code text-chat-foreground select-text [overflow-wrap:anywhere]">
          {command && <pre className="whitespace-pre-wrap">{command}</pre>}
          {item.detail && item.detail !== command && (
            <pre className={cn('whitespace-pre-wrap', command && 'mt-2 border-t border-chat-code-border pt-2')}>
              {item.detail}
            </pre>
          )}
        </div>
      )}
    </div>
  )
}

/**
 * A run of consecutive tool rows folded into one (batch F, Orca's
 * NativeChatToolRun): the header counts the run and its state; the
 * rows themselves sit behind the toggle. Since #124 a run always
 * starts closed — running or settled, live or history — and only
 * the owner's toggle opens it; the header names the count and any
 * running/failed calls so the closed state still reads at a glance.
 * The failed count rides in the surrounding neutral colour (Orca's
 * NativeChatToolRunCallCounts); only the small corner badge keeps
 * the failure colour, so the header never shouts in red twice.
 * Closed, the rows (and their detail) do not render at all.
 */
export function ToolRun(props: {
  items: ToolItem[]
  open: boolean
  onToggleRun: () => void
  onToggleItem: (id: string) => void
}): React.JSX.Element {
  const summary = toolRunSummary(props.items)
  const running = summary.running > 0
  const failed = summary.failed > 0
  const bodyId = useId()
  return (
    <div className="tool-run">
      <button
        type="button"
        className="tool-run-head flex min-h-6.5 w-full items-center gap-2 rounded-md text-left font-sans text-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset focus-visible:outline-none"
        onClick={props.onToggleRun}
        aria-expanded={props.open}
        aria-controls={bodyId}
      >
        <span className="relative flex size-4 shrink-0 items-center justify-center">
          <Wrench
            className="size-3.5 text-chat-foreground-faint"
            strokeWidth={1.75}
          />
          {failed && !running && (
            <span className="absolute -right-1 -bottom-1 flex size-2 items-center justify-center rounded-full bg-destructive">
              <X className="size-1.5 text-white" strokeWidth={3.5} />
            </span>
          )}
        </span>
        <span className="shrink-0 font-medium text-chat-foreground-faint">
          {translate('ツール')}{summary.count} {translate('件')}</span>
        {running && (
          <span className="shrink-0 text-chat-foreground-faint">
            {translate('実行中 {count} 件', { count: summary.running })}
          </span>
        )}
        {failed && (
          <span className="shrink-0 text-chat-foreground-faint">
            {translate('失敗 {count} 件', { count: summary.failed })}
          </span>
        )}
        <span className="min-w-0 flex-1 truncate text-chat-foreground-faint">
          {!props.open && props.items.length > 0 && toolRunHeadLabel(props.items[props.items.length - 1])}
        </span>
        {props.open ? (
          <ChevronDown className="size-3.5 shrink-0 text-chat-foreground-faint" />
        ) : (
          <ChevronRight className="size-3.5 shrink-0 text-chat-foreground-faint" />
        )}
      </button>
      {props.open && (
        <div id={bodyId} className="mt-0.5 flex flex-col gap-1">
          {props.items.map((item) => (
            <ToolRow
              key={item.id}
              item={item}
              onToggle={() => props.onToggleItem(item.id)}
            />
          ))}
        </div>
      )}
    </div>
  )
}

/** Only the activity belongs at the tail. The clock sits under the turn opener. */
export function TurnStatusLine(props: {
  activity: TurnActivity | undefined
  waiting: boolean
}): React.JSX.Element {
  let icon: React.ReactNode
  let label: string
  if (props.waiting) {
    icon = <Hand className="size-3.5 shrink-0 text-chat-warning" />
    label = translate('承認・回答を待っています')
  } else if (props.activity?.kind === 'thinking') {
    icon = <Brain className="size-3.5 shrink-0 animate-pulse text-chat-foreground-faint motion-reduce:animate-none" />
    label = translate('考え中…')
  } else if (props.activity?.kind === 'retrying') {
    icon = (
      <RefreshCw className="size-3.5 shrink-0 animate-spin text-chat-foreground-faint motion-reduce:animate-none" />
    )
    label = props.activity.text ? translate('再試行中： {text}', { text: props.activity.text }) : translate('再試行中…')
  } else {
    icon = (
      <Loader2 className="size-3.5 shrink-0 animate-spin text-chat-foreground-faint motion-reduce:animate-none" />
    )
    label = translate('作業中…')
  }
  return (
    // #138: the tail line carries only what the turn is doing now —
    // the clock under the opener carries how long it has taken, so
    // the two never repeat each other. Waiting/thinking/retrying
    // stay named here word for word. Motion stops under
    // reduced-motion settings; the words above remain the cue.
    // Spacing to the row above is the transcript's gap (#139),
    // not a negative margin here.
    <div
      className="turn-status flex items-center gap-1.5 text-[13px] text-chat-foreground-faint"
      aria-live="polite"
      aria-atomic="true"
    >
      {icon}
      <span className="min-w-0 flex-1 truncate">{label}</span>
    </div>
  )
}

/**
 * The agent's plan checklist above the composer (batch F, Orca's
 * plan surface): the latest TodoWrite / plan snapshot, collapsible,
 * with its progress in the header.
 */
export function PlanPanel(props: {
  entries: PlanEntry[]
  open: boolean
  onToggle: () => void
}): React.JSX.Element {
  const done = props.entries.filter((entry) => entry.status === 'completed').length
  return (
    <div className="plan-panel rounded-xl border border-border bg-card p-1.5">
      <button
        type="button"
        className="flex min-h-6.5 w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-[13px] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        onClick={props.onToggle}
      >
        <ListTodo className="size-4 shrink-0 text-chat-foreground-faint" />
        <span className="shrink-0 font-medium text-card-foreground">{translate('計画')}</span>
        <span className="shrink-0 text-xs text-muted-foreground">
          {done}/{props.entries.length} {translate('完了')}</span>
        <span className="flex-1" />
        {props.open ? (
          <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
        ) : (
          <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
        )}
      </button>
      {props.open &&
        props.entries.map((entry, index) => (
          <div
            key={index}
            className="flex items-start gap-2 px-2 py-0.5 text-[13px]"
          >
            {entry.status === 'completed' ? (
              <span className="mt-0.5 flex size-3.5 shrink-0 items-center justify-center rounded-full bg-status-success">
                <Check className="size-2.5 text-white" strokeWidth={3} />
              </span>
            ) : entry.status === 'in_progress' ? (
              <Loader2 className="mt-0.5 size-3.5 shrink-0 animate-spin text-chat-foreground-faint" />
            ) : (
              <Circle className="mt-0.5 size-3.5 shrink-0 text-chat-foreground-faint" />
            )}
            <span
              className={
                entry.status === 'completed'
                  ? 'text-muted-foreground line-through'
                  : 'text-card-foreground'
              }
            >
              {entry.content}
            </span>
          </div>
        ))}
    </div>
  )
}
