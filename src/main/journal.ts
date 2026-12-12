import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync
} from 'node:fs'
import { dirname, join } from 'node:path'
import { writeJsonFileAtomic } from './accounts'
import { botDir } from './bots'
import { FAILURE_KINDS, type FailureKind } from './failures'
import type { DispatchChat } from '../shared/dispatch-chat'
import {
  readBotMemoryUpdatedNote,
  readBotTidyUpNote,
  type BotMemoryUpdatedNote,
  type BotTidyUpNote
} from '../shared/memory-notes'
import { readTurnRecord, type TurnRecord } from '../shared/turns'
import { translate } from '../shared/locales'
import { t } from './i18n'

/**
 * Per-bot conversation persistence. Everything lives inside the bot's own
 * folder, next to bot.json:
 *
 * - `conversation.jsonl` — the main chat journal: one JSON object per line,
 *   appended as the conversation happens (user messages, the assistant
 *   text of each turn, system/error lines, one compact line per
 *   completed tool call, and worker dispatch lines — the task when a
 *   worker is dispatched and its result, or a pointer to it, when it
 *   finishes). Append-only, the way Orca's conversation journal is;
 *   rows are never rewritten.
 * - `session.json` — the provider session handles (Claude session id /
 *   Codex thread id) so a conversation can resume after an app restart.
 * - `threads/<threadId>.jsonl` + `threads/<threadId>.session.json` —
 *   separate conversations (Orca's multi-chat shape): each scheduled
 *   run executes in its own thread, a fresh conversation per run the
 *   way Orca bot automations default to `--runs-in new`, so a run
 *   never enters the main conversation's journal or provider session.
 *   A ConversationScope selects which conversation a call addresses;
 *   no scope is the main conversation.
 *
 * A plain JSONL file is used instead of Orca's SQLite journal: the rest of
 * Manta's per-bot state is already plain files in the bot folder, the
 * journal is only ever appended to and read back whole, and a file the
 * owner can open and read beats a database at this scale.
 *
 * Integrity contract (Orca's journal header, agent-session-journal-types.ts:
 * "Append-only rows are upcast on read, never rewritten; unreadable
 * versions/kinds must refuse writes rather than be skipped or compacted
 * away"). Translated to this format:
 * - A torn FINAL line (the file does not end with a newline and the last
 *   line does not parse) is a crash mid-append: it never became a row,
 *   so the next append first drops the fragment (the "lose at most the
 *   line being written" promise, made durable) and readers drop it
 *   silently, as before.
 * - Any other unreadable line — unparseable mid-file, or JSON that is
 *   not a journal message (a foreign kind, e.g. written by another
 *   format) — is corruption. Loading then keeps every readable line,
 *   surfaces ONE system marker where the damage starts (never silently
 *   drops history), and appendJournal refuses to write into the file
 *   again (JournalIntegrityError) rather than pile new rows onto a
 *   journal this build cannot read. The file itself is never rewritten
 *   or compacted; repair is the owner's, with the marker as the signpost.
 * The verdict is computed once per bot per process and cached: this
 * process is the journal's only writer, and its own appends are valid
 * by construction.
 */

export interface JournalMessage {
  role: 'user' | 'assistant' | 'system' | 'tool' | 'worker'
  text: string
  /** ISO timestamp of when the line was recorded. */
  at: string
  /**
   * Worker entries (role 'worker') only: the dispatch this line belongs
   * to, and the dispatch's status at the time of the line ('running' on
   * the dispatch line, 'done' / 'failed' on the completion line). The
   * chat folds all lines of one dispatch into a single worker card,
   * whose live state comes from the dispatch record (see workers.ts);
   * these lines are the compact durable record of the task and its
   * result (or a pointer to the full result file). Optional and
   * additive — older readers simply ignore them.
   */
  dispatchId?: string
  workerStatus?: string
  /**
   * Worker entries only: the persistent worker the dispatch belongs
   * to (workers.ts's worker layer). The chat folds lines by dispatch
   * as before; this names the worker a follow-up would address.
   * Optional and additive — older readers simply ignore it.
   */
  workerId?: string
  /**
   * User entries that came from a schedule firing (schedules.ts) only:
   * the schedule's id and display name, so restored history can tag the
   * bubble the way the live chat did. Optional and additive — older
   * readers simply ignore them.
   */
  scheduleId?: string
  scheduleName?: string
  /**
   * Assistant/system entries that are a scheduled run's RESULT
   * delivered into the main conversation (batch AH, AE #9;
   * schedules.ts's results-to): scheduleId/scheduleName name the
   * automation, and this flag keeps the fold from coalescing the
   * delivery into a neighbouring assistant message — it is its own
   * attributed row, in the live chat and in restored history alike.
   */
  scheduleResult?: boolean
  /**
   * User entries that are a worker-completion wake (workers.ts) only:
   * the persistent worker whose task settled and that worker's
   * definition name, so restored history can tag the bubble the way
   * the live chat did. Optional and additive — older readers simply
   * ignore them.
   */
  workerWakeId?: string
  workerWakeName?: string
  workerWakeTaskId?: string
  /**
   * User entries that are a bot-item wake (items.ts) only: the item
   * whose handoff or owner comment woke the bot, by uid, its number
   * in the bot's store, and its title, so restored history can tag
   * the bubble the way the live chat did. Optional and additive —
   * older readers simply ignore them.
   */
  itemWakeUid?: string
  itemWakeNumber?: number
  itemWakeTitle?: string
  /**
   * Tool entries (role 'tool') only: the tool's display name, and whether
   * the call failed. One journal line is written per completed tool call,
   * with `text` holding the one-line summary — enough for restored history
   * to show what the bot did without replaying full tool output.
   */
  toolName?: string
  failed?: boolean
  /**
   * Tool entries only: the call's correlation id and its recorded
   * input / output — the same capped heads the live tool row showed
   * (input JSON capped at the approval detail's 2000 chars, output at
   * the tool detail cap of 4000), so a reopened conversation shows
   * what the tool was asked and what it returned, the way Orca's
   * conversation records carry a tool call's input and bounded
   * output payload. Optional and additive — older readers simply
   * ignore them.
   */
  toolCallId?: string
  toolInput?: string
  toolOutput?: string
  /**
   * System entries that record an approval decision (written when the
   * owner answers a tool-approval prompt): the tool that was asked
   * about and the decision taken ('allow' | 'deny' | 'allow_always' |
   * 'dismissed'). The line's `text` is the human-readable record; the
   * fields let a reader filter or restyle it. A record exists so a
   * reopened conversation shows what was approved — the live prompt
   * itself is transient. Optional and additive.
   */
  approvalTool?: string
  approvalDecision?: string
  /**
   * System entries that record an AskUserQuestion outcome: 'answered'
   * or 'dismissed'. The line's `text` carries the questions asked.
   * Optional and additive.
   */
  questionOutcome?: string
  /**
   * System entries only: this line stands where the bot's creation
   * kickoff turn went (sessions.ts's kickoff). The chat renders the
   * conversation's FIRST kickoff line as a bare timestamp and later
   * ones as a labeled divider (Orca's NativeChatBotCreatedRow, batch
   * BF). Lines journaled before the marker existed carry no flag in
   * the file; the read path recognises them by their exact text
   * instead (see KICKOFF_LINE_TEXTS — the journal's upcast-on-read
   * rule, batch BO). Optional and additive.
   */
  kickoff?: boolean
  /**
   * User entries only: this message is the host's auto-continue after
   * a usage limit reset (sessions.ts), not something the owner typed.
   * Optional and additive.
   */
  autoContinue?: boolean
  /**
   * User entries only: this turn was injected by the host itself, not
   * typed by the owner (batch AC) — the value names the injection:
   * 'compact' (the owner's /compact host command), 'compact-idle'
   * (the idle-compaction judge), 'import-update' (the owner's
   * import-update request, delivered as a host instruction) or
   * 'group' (a group room's host-constructed member prompt). The
   * wire shape stays a user turn — the agent API requires one — but
   * the chat renders these as a system notice, never as an owner
   * bubble (Orca's journal marks the same distinction with its
   * `command` / `from` fields). Optional and additive — older
   * records, written before the marker existed, keep rendering as
   * they always did.
   */
  hostTurn?: string
  /**
   * User entries only: the names of files staged into the bot home
   * that rode along with this message (batch F composer attachments).
   * Names only — the files themselves live under the bot's
   * attachments directory. Optional and additive.
   */
  attachments?: string[]
  /**
   * User entries only: this message was steered into the turn that
   * was already running (batch F queue steering), rather than
   * delivered as its own turn. Optional and additive.
   */
  steered?: boolean
  /**
   * Assistant entries only: the turn was stopped by the owner, so this
   * text is the partial reply as it stood when the stop landed. Optional
   * and additive — older readers simply ignore it.
   */
  stopped?: boolean
  /**
   * System entries for a failed turn only: the classified failure kind
   * (see failures.ts) and, for a usage limit, when it resets. The chat
   * restores its kind-specific guidance from these. Optional and
   * additive — older readers simply ignore them.
   */
  failureKind?: FailureKind
  failureResetsAt?: string
  /**
   * System entries only: the memory-updated receipt a turn end left
   * (batch AS; shared/memory-notes.ts) — what the turn's record
   * movements changed in the bot's MEMORY.md. The line's `text` is
   * the summary; the chat renders the note itself as the collapsible
   * receipt row. Optional and additive — older readers simply show
   * the text.
   */
  memoryUpdated?: BotMemoryUpdatedNote
  /**
   * System entries only (main conversation): the tidy-up line a
   * memory-upkeep run left (batch AS) — how much the run changed.
   * The line's `text` is the plain rendering; the chat renders the
   * note itself, its count opening the review dialog. Optional and
   * additive.
   */
  tidyUp?: BotTidyUpNote
  /**
   * User entries only (batch BJ): the id of the turn this message
   * opened (or, for a steered entry, the turn it joined). Written by
   * the session layer at delivery; the matching turn record line
   * (below) carries the same id, so the chat can attach the settled
   * header and the per-message operations to the right messages.
   * Entries written before turn records existed carry no id and
   * render exactly as before. Optional and additive.
   */
  turnId?: string
  /**
   * System entries only (batch BJ): the turn record — written once,
   * when the turn settles, by the session layer (shared/turns.ts).
   * The line's `text` is the settled status label as the plain
   * fallback rendering; the chat renders the record itself as the
   * turn's completion header. A turn that never settles (crash
   * mid-turn) leaves no record: absence is data, and no duration is
   * ever fabricated at display time. Optional and additive.
   */
  turn?: TurnRecord
}

/**
 * Which of a bot's conversations a journal / provider-state call
 * addresses. No scope (or no threadId) is the main conversation; a
 * threadId selects that thread's own journal stream and provider
 * session state under `threads/`.
 */
export interface ConversationScope {
  threadId?: string
  /**
   * The look-around run this conversation is (batch BG): set only on
   * a patrol thread's scope. The session launch turns it into the
   * MANTA_LOOK_RUN env the bot's CLI forwards on `bot suggest`, so
   * the host can tell a look's suggestions from any other call's.
   */
  lookRunId?: string
  /**
   * The conversation's identity as a worker-dispatch origin (batch
   * AO): the session launch turns it into the MANTA_CHAT env the
   * bot's CLI forwards, so a worker dispatched from this
   * conversation is recorded under it. Set by the SessionManager at
   * every scoped session's creation; the main conversation has no
   * scope and encodes as home.
   */
  dispatchChat?: DispatchChat
}

const THREAD_ID_RE = /^[a-z0-9][a-z0-9-]*$/

/** A host-generated thread id is a safe file name; anything else is refused. */
export function isValidThreadId(threadId: string): boolean {
  return threadId.length <= 80 && THREAD_ID_RE.test(threadId)
}

export function journalPath(botName: string, scope?: ConversationScope): string {
  if (scope?.threadId) {
    if (!isValidThreadId(scope.threadId)) {
      throw new Error(`Invalid thread id: ${scope.threadId}`)
    }
    return join(botDir(botName), 'threads', `${scope.threadId}.jsonl`)
  }
  return join(botDir(botName), 'conversation.jsonl')
}

/**
 * Copy a conversation's journal into a thread's journal, truncated
 * THROUGH the end of one turn (batch BJ per-message fork): the lines
 * move byte for byte, up to and including the target turn's record
 * line — the branch reads exactly as the parent did at that turn's
 * end. When the turn has no record line (a journal written before
 * records existed), the copy runs through the turn's last own line.
 * The target is a fresh thread journal (it must not exist yet); the
 * copy never overwrites. Returns false when the source is missing or
 * the turn cannot be found in it.
 */
export function copyJournalPrefixToThread(
  botName: string,
  sourceScope: ConversationScope | undefined,
  threadId: string,
  throughTurnId: string
): boolean {
  const source = journalPath(botName, sourceScope)
  if (!existsSync(source)) return false
  const target = journalPath(botName, { threadId })
  if (existsSync(target)) return false
  const lines = readFileSync(source, 'utf8').split('\n')
  let through = -1
  let lastOwn = -1
  lines.forEach((line, index) => {
    if (!line.trim()) return
    let parsed: unknown
    try {
      parsed = JSON.parse(line)
    } catch {
      return
    }
    const message = toJournalMessage(parsed)
    if (!message) return
    if (message.turn?.turnId === throughTurnId) through = index
    if (message.turnId === throughTurnId) lastOwn = index
  })
  const end = through >= 0 ? through : lastOwn
  if (end < 0) return false
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, lines.slice(0, end + 1).join('\n') + '\n')
  return true
}

/**
 * Truncate a conversation's journal at a user turn (batch BJ rewind):
 * the current file is renamed aside with a stamp — never deleted,
 * the /clear archive posture — and a fresh journal is written from
 * the raw lines BEFORE the target turn's opener line, byte for byte.
 * The caller cuts the provider session FIRST (a refused provider cut
 * leaves the journal untouched) and drops the live session after.
 * Returns the target line's text and attachment names (what returns
 * to the composer), or null when the turn is not in the journal.
 */
export function rewindJournal(
  botName: string,
  scope: ConversationScope | undefined,
  targetTurnId: string
): { text: string; attachments?: string[] } | null {
  const path = journalPath(botName, scope)
  if (!existsSync(path)) return null
  const lines = readFileSync(path, 'utf8').split('\n')
  let targetIndex = -1
  let target: JournalMessage | null = null
  lines.forEach((line, index) => {
    if (targetIndex >= 0 || !line.trim()) return
    let parsed: unknown
    try {
      parsed = JSON.parse(line)
    } catch {
      return
    }
    const message = toJournalMessage(parsed)
    if (message && message.role === 'user' && message.turnId === targetTurnId) {
      targetIndex = index
      target = message
    }
  })
  if (targetIndex < 0 || !target) return null
  const found: JournalMessage = target
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const aside = path.replace(/\.jsonl$/, `-before-rewind-${stamp}.jsonl`)
  renameSync(path, aside)
  integrityVerdicts.delete(path)
  const prefix = lines.slice(0, targetIndex)
  writeFileSync(path, prefix.length > 0 ? prefix.join('\n') + '\n' : '')
  return {
    text: found.text,
    ...(found.attachments ? { attachments: found.attachments } : {})
  }
}

/** Thrown by appendJournal when the journal on disk is unreadable (see header). */
export class JournalIntegrityError extends Error {
  constructor(botName: string) {
    super(
      `Conversation journal for bot "${botName}" contains unreadable lines; ` +
        'refusing to append so the damage is not compounded.'
    )
    this.name = 'JournalIntegrityError'
  }
}

/** Corruption verdicts, cached per journal file (main or thread). */
const integrityVerdicts = new Map<string, boolean>()

export function appendJournal(
  botName: string,
  entry: JournalMessage,
  scope?: ConversationScope
): void {
  const path = journalPath(botName, scope)
  if (journalIsCorrupt(path)) throw new JournalIntegrityError(botName)
  // A single append write per line: readers tolerate a torn final line, so
  // a crash mid-append can lose at most the line being written.
  mkdirSync(dirname(path), { recursive: true })
  repairJsonlTail(path)
  appendFileSync(path, JSON.stringify(entry) + '\n')
}

/**
 * Make a JSONL file safe to append to after a crash mid-append. When
 * the file ends without a newline, its final segment is either a
 * complete line that lost only its terminator (terminate it) or a torn
 * fragment of the line being written (drop it — it never became a
 * row). Without this, the next append would glue onto the fragment and
 * corrupt two lines at once. Complete rows are never touched.
 */
export function repairJsonlTail(path: string): void {
  if (!existsSync(path)) return
  let raw: string
  try {
    raw = readFileSync(path, 'utf8')
  } catch {
    return
  }
  if (raw === '' || raw.endsWith('\n')) return
  const cut = raw.lastIndexOf('\n')
  const tail = cut >= 0 ? raw.slice(cut + 1) : raw
  let parses = true
  try {
    JSON.parse(tail)
  } catch {
    parses = false
  }
  if (parses) {
    appendFileSync(path, '\n')
  } else {
    writeFileSync(path, cut >= 0 ? raw.slice(0, cut + 1) : '')
  }
}

function journalIsCorrupt(path: string): boolean {
  let verdict = integrityVerdicts.get(path)
  if (verdict === undefined) {
    verdict = scanJournal(path).corruptCount > 0
    integrityVerdicts.set(path, verdict)
  }
  return verdict
}

function isJournalMessage(value: unknown): value is JournalMessage {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return (
    (record['role'] === 'user' ||
      record['role'] === 'assistant' ||
      record['role'] === 'system' ||
      record['role'] === 'tool' ||
      record['role'] === 'worker') &&
    typeof record['text'] === 'string'
  )
}

/**
 * The stored texts of the creation kickoff's system line
 * (sessions.ts's kickoffJournalLine), in every locale form the line
 * has ever been written in: a journal row stores the rendering of
 * the write-time locale, so the match set is the catalog key
 * resolved in both locales. The kickoff is the only writer of these
 * exact system lines, which is what makes recognising them safe.
 */
const KICKOFF_LINE_TEXTS: ReadonlySet<string> = new Set(
  (['ja', 'en'] as const).map((locale) =>
    translate(locale, 'Manta: 初回セットアップを開始します。')
  )
)

/** Normalise one parsed line into a JournalMessage, or null when it is not one. */
function toJournalMessage(parsed: unknown): JournalMessage | null {
  if (!isJournalMessage(parsed)) return null
  const message: JournalMessage = {
    role: parsed.role,
    text: parsed.text,
    at: typeof parsed.at === 'string' ? parsed.at : ''
  }
  if (typeof parsed.toolName === 'string') message.toolName = parsed.toolName
  if (typeof parsed.failed === 'boolean') message.failed = parsed.failed
  if (typeof parsed.toolCallId === 'string' && parsed.toolCallId) {
    message.toolCallId = parsed.toolCallId
  }
  if (typeof parsed.toolInput === 'string' && parsed.toolInput) {
    message.toolInput = parsed.toolInput
  }
  if (typeof parsed.toolOutput === 'string' && parsed.toolOutput) {
    message.toolOutput = parsed.toolOutput
  }
  if (typeof parsed.approvalTool === 'string' && parsed.approvalTool) {
    message.approvalTool = parsed.approvalTool
  }
  if (typeof parsed.approvalDecision === 'string' && parsed.approvalDecision) {
    message.approvalDecision = parsed.approvalDecision
  }
  if (typeof parsed.questionOutcome === 'string' && parsed.questionOutcome) {
    message.questionOutcome = parsed.questionOutcome
  }
  if (typeof parsed.autoContinue === 'boolean') message.autoContinue = parsed.autoContinue
  if (parsed.kickoff === true) message.kickoff = true
  // Upcast on read (batch BO): a creation kickoff line journaled
  // before the kickoff marker existed (batch BF) carries no flag in
  // the file. The journal's rows are never rewritten (see the header
  // contract), so the marker is restored here instead — an unflagged
  // system line whose text is exactly a kickoff line is a kickoff
  // line, both the first send and the retry. The import kickoff's
  // line is a different text and stays unflagged by design.
  if (
    message.kickoff !== true &&
    message.role === 'system' &&
    KICKOFF_LINE_TEXTS.has(message.text)
  ) {
    message.kickoff = true
  }
  if (typeof parsed.hostTurn === 'string' && parsed.hostTurn) {
    message.hostTurn = parsed.hostTurn
  }
  if (Array.isArray(parsed.attachments)) {
    const names = parsed.attachments.filter(
      (entry): entry is string => typeof entry === 'string' && entry.length > 0
    )
    if (names.length > 0) message.attachments = names
  }
  if (typeof parsed.steered === 'boolean') message.steered = parsed.steered
  if (typeof parsed.stopped === 'boolean') message.stopped = parsed.stopped
  if (
    typeof parsed.failureKind === 'string' &&
    (FAILURE_KINDS as readonly string[]).includes(parsed.failureKind)
  ) {
    message.failureKind = parsed.failureKind as FailureKind
  }
  if (typeof parsed.failureResetsAt === 'string' && parsed.failureResetsAt) {
    message.failureResetsAt = parsed.failureResetsAt
  }
  if (typeof parsed.dispatchId === 'string' && parsed.dispatchId) {
    message.dispatchId = parsed.dispatchId
  }
  if (typeof parsed.workerStatus === 'string' && parsed.workerStatus) {
    message.workerStatus = parsed.workerStatus
  }
  if (typeof parsed.scheduleId === 'string' && parsed.scheduleId) {
    message.scheduleId = parsed.scheduleId
  }
  if (typeof parsed.scheduleName === 'string' && parsed.scheduleName) {
    message.scheduleName = parsed.scheduleName
  }
  if (parsed.scheduleResult === true) {
    message.scheduleResult = true
  }
  if (typeof parsed.workerId === 'string' && parsed.workerId) {
    message.workerId = parsed.workerId
  }
  if (typeof parsed.workerWakeId === 'string' && parsed.workerWakeId) {
    message.workerWakeId = parsed.workerWakeId
    if (typeof parsed.workerWakeTaskId === 'string' && parsed.workerWakeTaskId) {
      message.workerWakeTaskId = parsed.workerWakeTaskId
    }
  }
  if (typeof parsed.workerWakeName === 'string' && parsed.workerWakeName) {
    message.workerWakeName = parsed.workerWakeName
  }
  const memoryUpdated = readBotMemoryUpdatedNote(parsed.memoryUpdated)
  if (memoryUpdated) message.memoryUpdated = memoryUpdated
  const tidyUp = readBotTidyUpNote(parsed.tidyUp)
  if (tidyUp) message.tidyUp = tidyUp
  if (typeof parsed.turnId === 'string' && parsed.turnId) {
    message.turnId = parsed.turnId
  }
  const turn = readTurnRecord(parsed.turn)
  if (turn) message.turn = turn
  if (typeof parsed.itemWakeUid === 'string' && parsed.itemWakeUid) {
    message.itemWakeUid = parsed.itemWakeUid
  }
  if (typeof parsed.itemWakeNumber === 'number') {
    message.itemWakeNumber = parsed.itemWakeNumber
  }
  if (typeof parsed.itemWakeTitle === 'string' && parsed.itemWakeTitle) {
    message.itemWakeTitle = parsed.itemWakeTitle
  }
  return message
}

interface JournalScan {
  /** Every readable message, in file order. */
  messages: JournalMessage[]
  /** Unreadable lines that are NOT a torn final line (see header). */
  corruptCount: number
  /** Index into `messages` where the first corrupt line sits. */
  firstCorruptAt: number
}

/**
 * Read and classify the whole journal. A torn final line (unterminated
 * and unparseable) is the only line dropped without a word; every other
 * unreadable line counts as corruption (see the header contract).
 */
function scanJournal(path: string): JournalScan {
  const scan: JournalScan = { messages: [], corruptCount: 0, firstCorruptAt: -1 }
  if (!existsSync(path)) return scan
  let raw: string
  try {
    raw = readFileSync(path, 'utf8')
  } catch {
    return scan
  }
  const lines = raw.split('\n')
  const tornTailIndex = raw.endsWith('\n') || raw === '' ? -1 : lines.length - 1
  const noteCorrupt = (): void => {
    if (scan.corruptCount === 0) scan.firstCorruptAt = scan.messages.length
    scan.corruptCount += 1
  }
  lines.forEach((line, index) => {
    if (!line.trim()) return
    let parsed: unknown
    try {
      parsed = JSON.parse(line)
    } catch {
      if (index !== tornTailIndex) noteCorrupt()
      return
    }
    const message = toJournalMessage(parsed)
    if (message) scan.messages.push(message)
    else noteCorrupt()
  })
  return scan
}

/**
 * Read the whole journal back for display. Readable lines all survive;
 * when the file is corrupt, one system marker is spliced in where the
 * damage starts so the owner sees that history is missing and that
 * recording has stopped (appendJournal refuses — see the header). The
 * marker is synthesised here and never written to the file.
 */
export function loadJournal(botName: string, scope?: ConversationScope): JournalMessage[] {
  const path = journalPath(botName, scope)
  const scan = scanJournal(path)
  integrityVerdicts.set(path, scan.corruptCount > 0)
  if (scan.corruptCount === 0) return scan.messages
  const marker: JournalMessage = {
    role: 'system',
    text:
      t('会話履歴の一部が読み取れませんでした（読み取れない行が {corruptCount} 行あります）。履歴をこれ以上壊さないため、このファイルへの記録を停止しています。', { corruptCount: scan.corruptCount }),
    at: ''
  }
  const messages = [...scan.messages]
  messages.splice(scan.firstCorruptAt, 0, marker)
  return messages
}

/**
 * Batch AK: the bot's newest assistant line across its home journal
 * and every side-chat journal — the sidebar row's subtitle, the way
 * Orca's bot row carries the agent's latest activity text. Read from
 * the journal tails only; corrupt or torn lines are skipped (the row
 * is a preview, not the record — loadJournal owns the integrity
 * surface). Returns null when the bot has never replied.
 */
export function latestAssistantLine(
  botName: string,
  threadIds: readonly string[]
): { text: string; at: number } | null {
  let best: { text: string; at: number } | null = null
  const scopes: (ConversationScope | undefined)[] = [
    undefined,
    ...threadIds.filter(isValidThreadId).map((threadId) => ({ threadId }))
  ]
  for (const scope of scopes) {
    const path = journalPath(botName, scope)
    if (!existsSync(path)) continue
    let raw: string
    try {
      raw = readFileSync(path, 'utf8')
    } catch {
      continue
    }
    const lines = raw.split('\n')
    for (let index = lines.length - 1; index >= 0; index -= 1) {
      const line = lines[index]?.trim()
      if (!line) continue
      let parsed: unknown
      try {
        parsed = JSON.parse(line)
      } catch {
        continue
      }
      const message = toJournalMessage(parsed)
      if (!message || message.role !== 'assistant' || !message.text.trim()) continue
      const at = Date.parse(message.at)
      const atMs = Number.isNaN(at) ? 0 : at
      if (!best || atMs >= best.at) {
        best = { text: message.text, at: atMs }
      }
      break
    }
  }
  return best
}

/** The provider-side conversation handles a bot's sessions resume from. */
export interface ProviderSessionState {
  claudeSessionId?: string
  codexThreadId?: string
  /**
   * Antigravity's ACP session id (the print-mode era stored a
   * `--conversation` id in this slot; an id the ACP agent does not
   * know is simply forgotten on the next session open).
   */
  agyConversationId?: string
  goSessionId?: string
  goAccount?: string
  /**
   * A legacy side chat's fork seed (batch AG, AE #5): the HOME
   * conversation's provider session this chat branches from. The
   * seed lives in its own field — never in the plain id fields —
   * so a chat session can never resume the parent's session
   * directly; its first launch forks from the seed (Claude:
   * resume + forkSession; Codex: thread/fork) and the learned
   * branch id replaces the seed. A seed whose source the provider
   * has forgotten is cleared the same way a forgotten stored id
   * is, and the chat starts fresh (its journal still carries the
   * forked transcript).
   */
  forkFromClaudeSessionId?: string
  forkFromCodexThreadId?: string
}

export function sessionStatePath(botName: string, scope?: ConversationScope): string {
  if (scope?.threadId) {
    if (!isValidThreadId(scope.threadId)) {
      throw new Error(`Invalid thread id: ${scope.threadId}`)
    }
    return join(botDir(botName), 'threads', `${scope.threadId}.session.json`)
  }
  return join(botDir(botName), 'session.json')
}

export function loadProviderSession(
  botName: string,
  scope?: ConversationScope
): ProviderSessionState {
  const path = sessionStatePath(botName, scope)
  if (!existsSync(path)) return {}
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
    const state: ProviderSessionState = {}
    if (typeof parsed['claudeSessionId'] === 'string' && parsed['claudeSessionId']) {
      state.claudeSessionId = parsed['claudeSessionId']
    }
    if (typeof parsed['codexThreadId'] === 'string' && parsed['codexThreadId']) {
      state.codexThreadId = parsed['codexThreadId']
    }
    if (typeof parsed['goSessionId'] === 'string' && parsed['goSessionId']) {
      state.goSessionId = parsed['goSessionId']
      if (typeof parsed['goAccount'] === 'string') state.goAccount = parsed['goAccount']
    }
    if (typeof parsed['agyConversationId'] === 'string' && parsed['agyConversationId']) {
      state.agyConversationId = parsed['agyConversationId']
    }
    if (
      typeof parsed['forkFromClaudeSessionId'] === 'string' &&
      parsed['forkFromClaudeSessionId']
    ) {
      state.forkFromClaudeSessionId = parsed['forkFromClaudeSessionId']
    }
    if (
      typeof parsed['forkFromCodexThreadId'] === 'string' &&
      parsed['forkFromCodexThreadId']
    ) {
      state.forkFromCodexThreadId = parsed['forkFromCodexThreadId']
    }
    return state
  } catch {
    return {}
  }
}

/**
 * Merge a patch into the stored provider session state. A key set to
 * `undefined` is removed (used when a provider reports it no longer knows
 * the stored session and the handle must be forgotten).
 */
/**
 * ─── Send queue persistence (`queue.jsonl`) ──────────────────────────
 *
 * Orca persists pending sends as write-ahead journal rows: a submission
 * accepted for later handover, with no handover recorded yet, IS still
 * queued — a restart folds the rows and the queue is simply still there
 * (agent-session-journal-types.ts, AgentJournalSubmission). Manta's
 * send queue used to live only in SessionManager memory, so a restart
 * silently dropped every waiting message. It is now journaled the same
 * way, in an append-only event log next to the conversation journal:
 *
 * - `queued`      — a message entered the queue (id, text, schedule tag)
 * - `handed-over` — the queue's front was dispatched to the agent
 * - `removed`     — the owner took one message out of the queue
 * - `held`        — a stop held the queue
 * - `released`    — the hold was released (owner action, or a new send)
 * - `cleared`     — the queue was dropped wholesale (session disposal:
 *                   queued messages must not leak into a replacement
 *                   session, e.g. after an account switch)
 * - `continue-scheduled` / `continue-fired` / `continue-cancelled` —
 *                   a usage-limit auto-continue intent (sessions.ts):
 *                   the stopped work is to resume at `fireAt` on the
 *                   same account. The intent lives in this log so it
 *                   survives a restart like the queue does; scheduling
 *                   a new intent supersedes an unfired older one, and
 *                   `cleared` drops it with the queue.
 *
 * Every mutation appends its row BEFORE the in-memory change, so the
 * log is never behind the state it describes. Loading folds the rows:
 * queued minus handed-over/removed/cleared, in file order, plus the
 * last hold state. Rows are never rewritten. The fold tolerates a torn
 * final line like the conversation journal's reader; other malformed
 * rows are skipped (this log is single-writer bookkeeping — the
 * integrity contract above belongs to the conversation journal).
 */
export interface PersistedQueuedMessage {
  compactRetry?: string
  id: string
  text: string
  /** The schedule that fired this message, when it came from one. */
  schedule?: { id: string; name: string }
  /** The worker whose completion woke the bot with this message, when it is one. */
  worker?: { id: string; name: string; taskId?: string }
  /** The bot item whose handoff or owner comment woke the bot, when it is one. */
  item?: { uid: string; number: number; title: string }
  /** This message is a usage-limit auto-continue, when it is one. */
  autoContinue?: boolean
  /** This message is a host-injected turn (batch AC), when it is one. */
  hostTurn?: string
  /**
   * Files staged into the bot home that ride along with this message
   * (batch F composer attachments). Paths are absolute and always
   * under the bot's own attachments directory; the row survives a
   * restart so a queued message keeps its files.
   */
  attachments?: { name: string; mimeType: string; path: string }[]
  /** This message was steered into a running turn (batch F queue steering). */
  steered?: boolean
}

/** A pending usage-limit auto-continue intent (see the header). */
export interface PendingContinue {
  id: string
  /** The stopped work's continuation message, delivered at fire time. */
  text: string
  /** ISO timestamp of the usage limit's reset — when to fire. */
  fireAt: string
}

export type SendQueueEvent =
  | { kind: 'queued'; message: PersistedQueuedMessage }
  | { kind: 'sending' | 'refused'; id: string }
  | { kind: 'handed-over'; id: string }
  | { kind: 'removed'; id: string }
  /** In-place edit of a waiting message's text (batch F, Orca's queue edit). */
  | { kind: 'edited'; id: string; text: string }
  /** The waiting queue's new order, as message ids (batch F drag reorder). */
  | { kind: 'reordered'; ids: string[] }
  | { kind: 'held' }
  | { kind: 'released' }
  | { kind: 'cleared' }
  | { kind: 'continue-scheduled'; intent: PendingContinue }
  | { kind: 'continue-fired'; id: string }
  | { kind: 'continue-cancelled'; id: string }

export function queuePath(botName: string): string {
  return join(botDir(botName), 'queue.jsonl')
}

export function appendQueueEvent(botName: string, event: SendQueueEvent): void {
  const row: Record<string, unknown> = { kind: event.kind, at: new Date().toISOString() }
  if (event.kind === 'queued') {
    row['id'] = event.message.id
    row['text'] = event.message.text
    if (event.message.schedule) {
      row['scheduleId'] = event.message.schedule.id
      row['scheduleName'] = event.message.schedule.name
    }
    if (event.message.worker) {
      row['workerId'] = event.message.worker.id
      row['workerName'] = event.message.worker.name
      if (event.message.worker.taskId) row['workerTaskId'] = event.message.worker.taskId
    }
    if (event.message.item) {
      row['itemUid'] = event.message.item.uid
      row['itemNumber'] = event.message.item.number
      row['itemTitle'] = event.message.item.title
    }
    if (event.message.autoContinue) row['autoContinue'] = true
    if (event.message.hostTurn) row['hostTurn'] = event.message.hostTurn
    if (event.message.compactRetry) row['compactRetry'] = event.message.compactRetry
    if (event.message.steered) row['steered'] = true
    if (event.message.attachments && event.message.attachments.length > 0) {
      row['attachments'] = event.message.attachments
    }
  } else if (event.kind === 'edited') {
    row['id'] = event.id
    row['text'] = event.text
  } else if (event.kind === 'reordered') {
    row['ids'] = event.ids
  } else if (
    event.kind === 'sending' ||
    event.kind === 'refused' ||
    event.kind === 'handed-over' ||
    event.kind === 'removed' ||
    event.kind === 'continue-fired' ||
    event.kind === 'continue-cancelled'
  ) {
    row['id'] = event.id
  } else if (event.kind === 'continue-scheduled') {
    row['id'] = event.intent.id
    row['text'] = event.intent.text
    row['fireAt'] = event.intent.fireAt
  }
  repairJsonlTail(queuePath(botName))
  appendFileSync(queuePath(botName), JSON.stringify(row) + '\n')
}

/** Replay legacy combined entries exactly as originally submitted. */
function combineQueuedMessages(
  queue: PersistedQueuedMessage[], ids: string[], id: string
): { queue: PersistedQueuedMessage[]; message: PersistedQueuedMessage } | null {
  const selected = new Set(ids)
  const items = queue.filter((entry) => selected.has(entry.id))
  if (!items.length || items.length !== ids.length ||
      items.some((entry, i) => entry.id !== ids[i] || entry.worker || entry.item ||
        entry.schedule || entry.autoContinue || entry.hostTurn)) return null
  const attachments = items.flatMap((entry) => entry.attachments ?? [])
  const message = {
    id,
    text: items.map((entry) => entry.text).join('\n\n'),
    ...(attachments.length ? { attachments } : {})
  }
  const remaining = queue.filter((entry) => !selected.has(entry.id))
  remaining.splice(queue.indexOf(items[0]), 0, message)
  return { queue: remaining, message }
}

// Before owner-only queue actions, steerQueued logged "removed" then
// synchronously steered the text without the worker/item tag. Recover only
// that handoff, never classify an owner's paste from a prompt prefix.
function sameHandoff(
  text: string,
  at: string,
  removed: PersistedQueuedMessage,
  removedAt: string
): boolean {
  const delay = Date.parse(at) - Date.parse(removedAt)
  return delay >= 0 && delay <= 1000 && text === removed.text
}

/** A display-only projection. The provider journal remains byte-for-byte intact. */
export function loadHomeHistory(botName: string): JournalMessage[] {
  const rows = loadJournal(botName)
  const candidates = new Map<string, JournalMessage[]>()
  for (const row of rows) {
    if (
      row.role !== 'user' || !row.steered || !row.text.startsWith('[Manta: ') ||
      row.workerWakeId || row.workerWakeName || row.itemWakeUid ||
      row.itemWakeNumber !== undefined || row.scheduleId || row.scheduleName ||
      row.hostTurn || row.autoContinue || row.attachments?.length
    ) continue
    const matches = candidates.get(row.text) ?? []
    matches.push(row)
    candidates.set(row.text, matches)
  }
  if (candidates.size) {
    loadSendQueue(botName, (message, at) => {
      const matches = candidates.get(message.text)
      if (!matches) return
      const index = matches.findIndex((row) => sameHandoff(row.text, row.at, message, at))
      if (index < 0) return
      const [row] = matches.splice(index, 1)
      if (message.worker) {
        row.workerWakeId = message.worker.id
        row.workerWakeName = message.worker.name
        if (message.worker.taskId) row.workerWakeTaskId = message.worker.taskId
      } else if (message.item) {
        row.itemWakeUid = message.item.uid
        row.itemWakeNumber = message.item.number
        row.itemWakeTitle = message.item.title
      }
    })
  }
  return rows
}

/** Fold the queue event log back into the waiting queue and its hold state. */
export function loadSendQueue(
  botName: string,
  onLegacyWake?: (message: PersistedQueuedMessage, at: string) => void
): {
  items: PersistedQueuedMessage[]
  held: boolean
  uncertainBatch?: string
} {
  let pendingBatch: string | undefined
  const result: { items: PersistedQueuedMessage[]; held: boolean } = { items: [], held: false }
  const path = queuePath(botName)
  if (!existsSync(path)) return result
  let raw: string
  try {
    raw = readFileSync(path, 'utf8')
  } catch {
    return result
  }
  let removedWake: { message: PersistedQueuedMessage; at: string } | undefined
  const lines = raw.split('\n')
  lines.forEach((line) => {
    if (!line.trim()) return
    let parsed: unknown
    try {
      parsed = JSON.parse(line)
    } catch {
      // Unparseable row (a torn final line above all): skip it.
      return
    }
    if (!isRecordLike(parsed)) return
    const kind = parsed['kind']
    const id = typeof parsed['id'] === 'string' ? parsed['id'] : ''
    const at = typeof parsed['at'] === 'string' ? parsed['at'] : ''
    const preceding = removedWake
    removedWake = undefined
    switch (kind) {
      case 'queued': {
        const text = parsed['text']
        if (!id || typeof text !== 'string') return
        const message: PersistedQueuedMessage = { id, text }
        if (
          typeof parsed['scheduleId'] === 'string' &&
          typeof parsed['scheduleName'] === 'string'
        ) {
          message.schedule = { id: parsed['scheduleId'], name: parsed['scheduleName'] }
        }
        if (
          typeof parsed['workerId'] === 'string' &&
          typeof parsed['workerName'] === 'string'
        ) {
          message.worker = { id: parsed['workerId'], name: parsed['workerName'] }
          if (typeof parsed['workerTaskId'] === 'string') message.worker.taskId = parsed['workerTaskId']
        }
        if (
          typeof parsed['itemUid'] === 'string' &&
          typeof parsed['itemNumber'] === 'number' &&
          typeof parsed['itemTitle'] === 'string'
        ) {
          message.item = {
            uid: parsed['itemUid'],
            number: parsed['itemNumber'],
            title: parsed['itemTitle']
          }
        }
        if (parsed['autoContinue'] === true) message.autoContinue = true
        if (typeof parsed['hostTurn'] === 'string' && parsed['hostTurn']) {
          message.hostTurn = parsed['hostTurn']
        }
        if (parsed['steered'] === true) message.steered = true
        if (Array.isArray(parsed['attachments'])) {
          const attachments = parsed['attachments'].filter(
            (entry): entry is { name: string; mimeType: string; path: string } =>
              isRecordLike(entry) &&
              typeof entry['name'] === 'string' &&
              typeof entry['mimeType'] === 'string' &&
              typeof entry['path'] === 'string'
          )
          if (attachments.length > 0) message.attachments = attachments
        }
        // Interrupt-steer requeued immediately, then delivered only after
        // the active turn ended. Carry the origin through that second hop.
        if (
          preceding && message.steered && text.startsWith('[Manta: ') &&
          !message.worker && !message.item && !message.schedule && !message.autoContinue &&
          !message.attachments?.length && !message.hostTurn &&
          sameHandoff(text, at, preceding.message, preceding.at)
        ) {
          if (preceding.message.worker) message.worker = preceding.message.worker
          if (preceding.message.item) message.item = preceding.message.item
        }
        if (typeof parsed['compactRetry'] === 'string' && parsed['compactRetry']) {
          message.compactRetry = parsed['compactRetry']
          result.items.unshift(message)
        } else {
          result.items.push(message)
        }
        break
      }
      case 'sending':
        pendingBatch = id
        break
      case 'refused':
        if (pendingBatch === id) pendingBatch = undefined
        break
      case 'combined': {
        const ids = parsed['ids']
        if (!id || !Array.isArray(ids) || !ids.every((value) => typeof value === 'string')) break
        const batch = combineQueuedMessages(result.items, ids, id)
        if (!batch) break
        result.items = batch.queue
        if (parsed['pending'] === true) pendingBatch = id
        break
      }
      case 'edited': {
        const text = parsed['text']
        const item = result.items.find((entry) => entry.id === id)
        if (item && typeof text === 'string') {
          item.text = text
          delete item.compactRetry
        }
        break
      }
      case 'reordered': {
        const ids = parsed['ids']
        if (Array.isArray(ids)) {
          const byId = new Map(result.items.map((item) => [item.id, item]))
          const next: PersistedQueuedMessage[] = []
          for (const entry of ids) {
            if (typeof entry !== 'string') continue
            const item = byId.get(entry)
            if (item) {
              next.push(item)
              byId.delete(entry)
            }
          }
          // Anything the reorder row did not name keeps its relative
          // place at the tail — a reorder written by an older build
          // must never drop a waiting message.
          for (const item of result.items) {
            if (byId.has(item.id)) next.push(item)
          }
          result.items = next
        }
        break
      }
      case 'handed-over':
      case 'removed': {
        const message = result.items.find((item) => item.id === id)
        if (message && (message.worker || message.item)) {
          if (kind === 'removed') removedWake = { message, at }
          if (kind === 'removed' || message.steered) onLegacyWake?.(message, at)
        }
        result.items = result.items.filter((item) => item.id !== id)
        break
      }
      case 'held':
        result.held = true
        break
      case 'released':
        pendingBatch = undefined
        result.held = false
        break
      case 'cleared':
        result.items = []
        result.held = false
        break
      default:
        break
    }
  })
  // Crash between the native request and its receipt: keep the draft
  // available, but never replay a possibly accepted message automatically.
  if (pendingBatch && result.items.some((entry) => entry.id === pendingBatch)) {
    return { ...result, held: true, uncertainBatch: pendingBatch }
  }
  return result
}

function isRecordLike(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Fold the queue log's auto-continue rows: the latest scheduled intent
 * that was neither fired, cancelled, nor dropped by a `cleared` row —
 * or null when no continuation is pending. Scheduling a new intent
 * supersedes an unfired older one (each limit stop names a newer
 * reset than the stop before it).
 */
export function loadPendingContinue(botName: string): PendingContinue | null {
  const path = queuePath(botName)
  if (!existsSync(path)) return null
  let raw: string
  try {
    raw = readFileSync(path, 'utf8')
  } catch {
    return null
  }
  let pending: PendingContinue | null = null
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue
    let parsed: unknown
    try {
      parsed = JSON.parse(line)
    } catch {
      continue
    }
    if (!isRecordLike(parsed)) continue
    const id = typeof parsed['id'] === 'string' ? parsed['id'] : ''
    switch (parsed['kind']) {
      case 'continue-scheduled': {
        const text = parsed['text']
        const fireAt = parsed['fireAt']
        if (id && typeof text === 'string' && typeof fireAt === 'string') {
          pending = { id, text, fireAt }
        }
        break
      }
      case 'continue-fired':
      case 'continue-cancelled':
        if (pending && pending.id === id) pending = null
        break
      case 'cleared':
        pending = null
        break
      default:
        break
    }
  }
  return pending
}

export function saveProviderSession(
  botName: string,
  patch: Partial<ProviderSessionState>,
  scope?: ConversationScope
): ProviderSessionState {
  const next: ProviderSessionState = { ...loadProviderSession(botName, scope) }
  if ('claudeSessionId' in patch) {
    if (patch.claudeSessionId) next.claudeSessionId = patch.claudeSessionId
    else delete next.claudeSessionId
  }
  if ('codexThreadId' in patch) {
    if (patch.codexThreadId) next.codexThreadId = patch.codexThreadId
    else delete next.codexThreadId
  }
  if ('agyConversationId' in patch) {
    if (patch.agyConversationId) next.agyConversationId = patch.agyConversationId
    else delete next.agyConversationId
  }
  if ('goSessionId' in patch) {
    if (patch.goSessionId) next.goSessionId = patch.goSessionId
    else delete next.goSessionId
    if (patch.goSessionId && patch.goAccount) next.goAccount = patch.goAccount
    else delete next.goAccount
  }
  if ('forkFromClaudeSessionId' in patch) {
    if (patch.forkFromClaudeSessionId) {
      next.forkFromClaudeSessionId = patch.forkFromClaudeSessionId
    } else delete next.forkFromClaudeSessionId
  }
  if ('forkFromCodexThreadId' in patch) {
    if (patch.forkFromCodexThreadId) {
      next.forkFromCodexThreadId = patch.forkFromCodexThreadId
    } else delete next.forkFromCodexThreadId
  }
  const path = sessionStatePath(botName, scope)
  mkdirSync(dirname(path), { recursive: true })
  writeJsonFileAtomic(path, next)
  return next
}

/**
 * Archive the main conversation for a `/clear` (batch F slash commands):
 * the conversation journal and the send-queue log are renamed aside
 * with a shared timestamp stamp — never deleted — and the provider
 * session handles are forgotten, so the bot starts a genuinely fresh
 * conversation while the old one stays on disk under the bot's folder
 * (`conversation-archive-<stamp>.jsonl`). The integrity verdict cache
 * is dropped for the archived path so the fresh journal is scanned on
 * its own merits. Returns the stamp, or null when there was nothing
 * to archive.
 */
export function archiveConversation(botName: string): string | null {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const dir = botDir(botName)
  let archived = false
  const journal = journalPath(botName)
  if (existsSync(journal)) {
    renameSync(journal, join(dir, `conversation-archive-${stamp}.jsonl`))
    integrityVerdicts.delete(journal)
    archived = true
  }
  const queue = queuePath(botName)
  if (existsSync(queue)) {
    renameSync(queue, join(dir, `queue-archive-${stamp}.jsonl`))
    archived = true
  }
  saveProviderSession(botName, {
    claudeSessionId: undefined,
    codexThreadId: undefined,
    goSessionId: undefined,
    agyConversationId: undefined
  })
  return archived ? stamp : null
}
