import { type BotMemoryUpdatedNote, type BotTidyUpNote } from '@shared/memory-notes'
import { type TurnRecord } from '@shared/turns'
import type { FailureInfo, JournalMessage, QuestionPrompt } from '@renderer/types'

export type DeliveryNotice =
  | { kind: 'worker'; names: string[]; dispatchId?: string }
  | { kind: 'item'; uid?: string; number?: number; title?: string }
  | { kind: 'schedule'; name: string }
  | { kind: 'continue' }

/** One row of the chat: a message bubble, or a tool call's activity row. */
export type ChatItem =
  | {
      kind: 'message'
      role: 'user' | 'assistant' | 'system'
      text: string
      /** System lines for a failed turn: the classified failure, when any. */
      failure?: FailureInfo
      /** System lines that report an error outside a classified turn failure. */
      tone?: 'error'
      /** User lines fired by a schedule: the schedule's display name. */
      scheduleName?: string
      /**
       * Lines that are a schedule run's delivered result (batch AH,
       * journal.ts's scheduleResult): an assistant line carrying the
       * run's final text, or a system line for a failed run. Always
       * its own row — history folding never merges it into a
       * neighbouring assistant bubble.
       */
      scheduleResult?: boolean
      /** Agent or service mail, retained as a turn input but never an owner bubble. */
      notice?: DeliveryNotice
      /**
       * System lines that are a turn end's memory receipt (batch AS;
       * journal.ts's memoryUpdated): rendered as the collapsible
       * receipt row, never as a plain system line.
       */
      memoryUpdated?: BotMemoryUpdatedNote
      /**
       * System lines that are an upkeep run's tidy-up line (batch
       * AS; journal.ts's tidyUp): rendered as the quiet line whose
       * count opens the tidy-up review dialog.
       */
      tidyUp?: BotTidyUpNote
      /**
       * User lines the host itself injected (batch AC; journal.ts's
       * hostTurn): rendered as a system notice, never as an owner
       * bubble, in every transcript surface.
       */
      hostTurn?: string
      /**
       * System lines that stand where the creation kickoff turn went
       * (journal.ts's kickoff; batch BF): the conversation's first
       * renders as a bare centered timestamp, later ones as a labeled
       * divider (Orca's NativeChatBotCreatedRow).
       */
      kickoff?: boolean
      /** When the line was recorded (ISO), for the hover timestamp. */
      at?: string
      /** User lines: names of the files that rode along (batch F). */
      attachments?: string[]
      /** User lines steered into the turn already running (batch F). */
      steered?: boolean
      /**
       * User lines: the turn this message opened — or, for a steered
       * line, the turn it joined (batch BJ; journal.ts's turnId). The
       * transcript groups the turn's rows by it and attaches the
       * settled turn record to the group.
       */
      turnId?: string
      /**
       * System lines that are a turn record (batch BJ; journal.ts's
       * turn): never rendered as a row — the transcript folds the
       * record into its turn group and renders the completion header
       * from it.
       */
      turnRecord?: TurnRecord
    }
  | {
      kind: 'tool'
      id: string
      tool: string
      summary: string
      detail?: string
      state: 'running' | 'completed' | 'failed'
      open: boolean
    }
  | {
      /**
       * A worker dispatch card. The card's data lives in the dispatches
       * state (loaded from the main process's records and kept current
       * by worker events); the chat item only marks where in the
       * conversation the dispatch belongs.
       */
      kind: 'worker'
      dispatchId: string
    }

export type ToolItem = Extract<ChatItem, { kind: 'tool' }>

/** Tool-row test for the tool-run fold (#124, lib/tool-run-fold). */
export function isToolChatItem(item: ChatItem): item is ToolItem {
  return item.kind === 'tool'
}

/** Empty assistant rows render nothing and never split a tool run. */
export function isEmptyAssistantChatItem(item: ChatItem): boolean {
  return (
    item.kind === 'message' &&
    item.role === 'assistant' &&
    !item.text.trim() &&
    !item.scheduleResult
  )
}

function systemItem(text: string, tone?: 'error'): ChatItem {
  return {
    kind: 'message',
    role: 'system',
    text,
    at: new Date().toISOString(),
    ...(tone ? { tone } : {})
  }
}

export function appendSystem(list: ChatItem[], text: string, tone?: 'error'): ChatItem[] {
  return [...list, systemItem(text, tone)]
}

/**
 * A turn that ends (or a process that exits) with a tool row still marked
 * running means the call's result never arrived; show it as failed rather
 * than spinning forever.
 */
export function closeRunningTools(list: ChatItem[]): ChatItem[] {
  if (!list.some((item) => item.kind === 'tool' && item.state === 'running')) return list
  return list.map((item) =>
    item.kind === 'tool' && item.state === 'running' ? { ...item, state: 'failed' } : item
  )
}

/**
 * Turn grouping over a transcript's rows (batch BJ): a group starts
 * at a user row whose turnId differs from the running group's (a
 * steered row carries the running turn's id and stays inside it; an
 * interrupt-steer's opener carries a fresh id and starts its own).
 * The group's record row never renders — it settles the group. When
 * a settled group is collapsed, its detail rows hide (Orca's rule:
 * intermediate work folds away, the final answer stays): tool rows
 * and runs, non-final assistant segments, and mid-turn record lines
 * are detail; the opener, steered rows, worker cards, failure
 * guidance, memory receipts, and the final assistant message stay.
 * Host-opened groups render no header (Manta draws host turns as
 * notices, batch AC) and never collapse.
 */
export interface TurnGroup {
  turnId: string
  openerIndex: number
  record?: TurnRecord
  finalAssistantIndex: number
  hostOpened: boolean
}

interface TurnGrouping {
  /** The group each row belongs to, by row index (groupless rows absent). */
  groupByRow: Map<number, TurnGroup>
  /** Rows hidden while their group is collapsed. */
  detailRows: Set<number>
  /** The record rows themselves: folded into their group, never rendered. */
  recordRows: Set<number>
}

export function groupTurnRows(
  rows: readonly {
    kind: string
    role?: string
    turnId?: string
    turnRecord?: TurnRecord
    hostTurn?: string
    notice?: DeliveryNotice
    failure?: unknown
    memoryUpdated?: unknown
    tidyUp?: unknown
    scheduleResult?: boolean
  }[]
): TurnGrouping {
  const groupByRow = new Map<number, TurnGroup>()
  const detailRows = new Set<number>()
  const recordRows = new Set<number>()
  let current: TurnGroup | null = null
  rows.forEach((row, index) => {
    if (row.kind === 'message' && row.turnRecord) {
      recordRows.add(index)
      if (current && row.turnRecord.turnId === current.turnId) {
        current.record = row.turnRecord
        groupByRow.set(index, current)
        // The record settles the group: rows after it (a fork
        // divider, a compaction seam, a memory receipt) belong to
        // no turn and always render.
        current = null
      }
      return
    }
    if (
      row.kind === 'message' &&
      (row.role === 'user' || row.notice || row.hostTurn) &&
      row.turnId &&
      row.turnId !== current?.turnId
    ) {
      current = {
        turnId: row.turnId,
        openerIndex: index,
        finalAssistantIndex: -1,
        hostOpened: row.hostTurn !== undefined
      }
    }
    if (!current) return
    groupByRow.set(index, current)
    if (index === current.openerIndex) return
    if (row.kind === 'tool' || row.kind === 'toolrun') {
      detailRows.add(index)
      return
    }
    if (row.kind === 'message') {
      if (row.role === 'assistant' && !row.scheduleResult) {
        current.finalAssistantIndex = index
        return
      }
      if (row.role === 'system' && !row.notice && !row.failure && !row.memoryUpdated && !row.tidyUp) {
        detailRows.add(index)
      }
    }
  })
  // Second pass: a group's non-final assistant rows are detail.
  groupByRow.forEach((group, index) => {
    if (index === group.openerIndex || recordRows.has(index)) return
    const row = rows[index]
    if (
      row &&
      row.kind === 'message' &&
      row.role === 'assistant' &&
      !row.scheduleResult &&
      index !== group.finalAssistantIndex
    ) {
      detailRows.add(index)
    }
  })
  return { groupByRow, detailRows, recordRows }
}

export interface PendingApproval {
  requestId: string
  toolName: string
  summary: string
  detail: string
  /** Scope label for the 常に許可 action, when the prompt offers one. */
  alwaysAllowLabel?: string
  /** Sanitized AI-review note when the request fell back to the owner (issue #167). */
  reviewNote?: string
}

export interface PendingQuestion {
  requestId: string
  questions: QuestionPrompt[]
}
