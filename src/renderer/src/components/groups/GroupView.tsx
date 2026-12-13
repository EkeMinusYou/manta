import { memo, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { ArrowUp, Bot, Check, Paperclip, Trash2, Users } from 'lucide-react'
import { BotAvatar } from '@renderer/components/bot-avatar'
import { LinkifiedText } from '@renderer/components/LinkPeek'
import { botGroupDraftAudience, botGroupMentionSegments } from '@shared/group-mentions'
import {
  appendSelectionQuote,
  formatSelectionQuote,
  replyExcerpt,
  replyQuoteOf,
  withReplyContext,
  type ReplyTarget
} from '@shared/reply-quote'
import { matchMentionTrigger } from '@shared/composer-autocomplete'
import {
  nativeChatRoomNameMatches,
  rankNativeChatRoomMembers,
  type NativeChatMentionHit
} from '@shared/room-mentions'
import { BOT_GROUP_FILTER_FROM, BOT_GROUP_NAME_MAX_LENGTH } from '@shared/group-pick'
import { botGroupFaces, BOT_GROUP_FACE_GAP, BOT_GROUP_FACE_SLOT } from '@shared/group-faces'
import { Button } from '@renderer/components/ui/button'
import { useScreenScroll } from '@renderer/use-screen-scroll'
import { AttachmentChips } from '@renderer/components/AttachmentChips'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@renderer/components/ui/dropdown-menu'
import { Input } from '@renderer/components/ui/input'
import { Label } from '@renderer/components/ui/label'
import { Textarea } from '@renderer/components/ui/textarea'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@renderer/components/ui/dialog'
import { cn } from '@renderer/lib/class-names'
import { t as translate } from '@renderer/lib/i18n'
import { type ComposerDraftStore } from '@renderer/lib/composer-drafts'
import { useComposerDraft } from '@renderer/lib/use-composer-draft'
import { isComposerComposing } from '@renderer/lib/composer-keydown'
import type {
  ApprovalDecision,
  BotSummary,
  BotGroupSummary,
  ComposerCatalog,
  CreateGroupInput,
  GroupJournalLine,
  QuestionAnswers
} from '@renderer/types'
import type { PendingApproval, PendingQuestion } from '@renderer/lib/chat-item'
import {
  MarkdownMessage,
  ReplyQuoteChip,
  MessageActions,
  MemoryUpdatedRow
} from '@renderer/components/chat/ChatRows'
import { ChatBehaviorContext } from '@renderer/lib/app-contexts'
import { useFindInChat, findRowClass } from '@renderer/lib/find-in-chat'
import { FindBar } from '@renderer/components/chat/FindBar'
import {
  applyComposerMarkdownKey,
  ComposerBackdrop,
  SelectionQuotePopover,
  DropAttachOverlay
} from '@renderer/components/composer/ComposerParts'
import { QuestionPanel, ApprovalCard } from '@renderer/components/chat/Gates'
import { FormSelect } from '@renderer/components/settings/SettingsPrimitives'
import { ModelEffortChips } from '@renderer/components/composer/ComposerPickers'
import { handleComposerPaste, useFileDrop } from '@renderer/lib/use-file-drop'
import { useComposerComposition } from '@renderer/lib/use-composer-composition'

/**
 * A group's overlapping member faces (batch AU, SW-12; Orca's
 * BotGroupFaces over the shared/group-faces layout): up to three
 * members, then two faces and a "+N" circle, each face cut out of
 * the next by a gap ring in the surface color — the caller sets
 * `--group-face-ring` to the color behind the cluster (panel:
 * sidebar, room header: background, menu: popover).
 */
export function GroupFaces(props: {
  members: BotSummary[]
  /** The slot's side in px (Orca's panel header slot is 36). */
  size?: number
  avatarSrcFor?: (bot: BotSummary) => string | null
  className?: string
}): React.JSX.Element {
  const size = props.size ?? 36
  const faces = botGroupFaces(
    props.members,
    (bot) => bot.id,
    size / BOT_GROUP_FACE_SLOT
  )
  return (
    <span
      className={cn('relative block shrink-0', props.className)}
      style={{ width: size, height: size }}
      data-group-faces=""
    >
      {faces.map((face) => (
        <span
          key={face.key}
          className="absolute overflow-hidden rounded-full"
          style={{
            left: face.x,
            top: face.y,
            width: face.size,
            height: face.size,
            boxShadow: `0 0 0 ${BOT_GROUP_FACE_GAP}px var(--group-face-ring, transparent)`
          }}
        >
          {'member' in face.face ? (
            <BotAvatar
              name={face.face.member.name}
              avatar={face.face.member.avatar}
              uploadSrc={props.avatarSrcFor?.(face.face.member)}
              color={face.face.member.avatarColor}
              className="size-full rounded-full"
            />
          ) : (
            <span
              className="flex size-full items-center justify-center bg-muted font-medium text-muted-foreground"
              style={{ fontSize: face.font }}
            >
              +{face.face.more}
            </span>
          )}
        </span>
      ))}
    </span>
  )
}

/**
 * The members dropdown shared by the room header and the group
 * panel header (batch AU, SW-12; Orca's BotGroupPanelHeader cluster
 * menu): a Members label with the count, one row per member (its
 * face, name and purpose — the row opens the member's home), and
 * the manage-members entry at the foot.
 */
export function GroupMembersMenu(props: {
  group: BotGroupSummary
  members: BotSummary[]
  avatarSrcFor?: (bot: BotSummary) => string | null
  onOpenMemberHome: (botId: string) => void
  onManageMembers: () => void
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{props.children}</DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuLabel>
          {translate('メンバー {count}', { count: props.members.length })}
        </DropdownMenuLabel>
        <div className="scrollbar-sleek max-h-[16.5rem] overflow-y-auto">
          {props.members.map((bot) => (
            <DropdownMenuItem
              key={bot.id}
              onSelect={() => props.onOpenMemberHome(bot.id)}
            >
              <BotAvatar
                name={bot.name}
                avatar={bot.avatar}
                uploadSrc={props.avatarSrcFor?.(bot)}
                color={bot.avatarColor}
                className="size-7 shrink-0 rounded-full text-sm"
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] leading-5">{bot.name}</span>
                {bot.purpose && (
                  <span className="block truncate text-xs leading-4 text-muted-foreground">
                    {bot.purpose}
                  </span>
                )}
              </span>
            </DropdownMenuItem>
          ))}
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={props.onManageMembers}>
          <Users />
          {translate('メンバーを管理…')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * Member management for an existing group (batch AU, SW-12; Orca's
 * BotGroupMembersDialog edit shape): the room's faces, its name,
 * and the member pick rows. Saving sends ONE updateGroup patch
 * (name + members) — the store validates it (a name, at least two
 * existing bots) and the refusal lands on the dialog's error line.
 * Removing the bot the reply mode names turns the mode
 * mentions-only (the store's rule, batch AU); the dialog says so
 * before it happens. Delete lives at the footer's left, as Orca's
 * does. Creation keeps the root's existing dialog — this one edits.
 */
export function GroupMembersDialog(props: {
  group: BotGroupSummary
  bots: BotSummary[]
  avatarSrcFor?: (bot: BotSummary) => string | null
  onClose: () => void
  onSave: (patch: { name: string; memberBotIds: string[] }) => Promise<void>
  onDelete: () => void
}): React.JSX.Element {
  const { group } = props
  const [name, setName] = useState(group.name)
  const [selected, setSelected] = useState<string[]>(group.memberBotIds)
  const [query, setQuery] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const picked = selected
    .map((id) => props.bots.find((bot) => bot.id === id))
    .filter((bot): bot is BotSummary => bot !== undefined)
  const replyBotId = group.replyMode.kind === 'bot' ? group.replyMode.botId : null
  const removedDefault = replyBotId !== null && !selected.includes(replyBotId)
  const removedDefaultName =
    replyBotId !== null
      ? (props.bots.find((bot) => bot.id === replyBotId)?.name ?? '')
      : ''
  const missing =
    name.trim() === ''
      ? translate('名前を入力してください')
      : selected.length < 2
        ? translate('Bot を2つ以上選んでください')
        : null
  const unchanged =
    name.trim() === group.name &&
    selected.length === group.memberBotIds.length &&
    selected.every((id, index) => id === group.memberBotIds[index])
  const shownBots = query.trim()
    ? props.bots.filter((bot) =>
        bot.name.toLowerCase().includes(query.trim().toLowerCase())
      )
    : props.bots
  const toggle = (bot: BotSummary): void => {
    setSelected((prev) =>
      prev.includes(bot.id) ? prev.filter((id) => id !== bot.id) : [...prev, bot.id]
    )
  }
  const save = async (): Promise<void> => {
    if (saving || missing || unchanged) return
    setSaving(true)
    try {
      await props.onSave({ name: name.trim(), memberBotIds: selected })
      props.onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
      setSaving(false)
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) props.onClose()
      }}
    >
      <DialogContent className="group-members-dialog sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{translate('メンバーを管理')}</DialogTitle>
          <DialogDescription>
            {translate('グループの Bot は1つの部屋を共有します。')}
          </DialogDescription>
        </DialogHeader>
        <div className="flex h-32 items-center justify-center">
          <GroupFaces
            members={picked}
            size={96}
            avatarSrcFor={props.avatarSrcFor}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="group-members-name" className="sr-only">
            {translate('名前')}
          </Label>
          <Input
            id="group-members-name"
            value={name}
            autoComplete="off"
            spellCheck={false}
            maxLength={BOT_GROUP_NAME_MAX_LENGTH}
            placeholder={translate('グループ名を入力')}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') void save()
            }}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <Label id="group-members-label">{translate('メンバー')}</Label>
            <span className="text-xs text-muted-foreground tabular-nums">
              {selected.length > 0
                ? translate('{count} 件選択中', { count: selected.length })
                : null}
            </span>
          </div>
          {props.bots.length > BOT_GROUP_FILTER_FROM && (
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={translate('ボットを検索')}
              aria-label={translate('ボットを検索')}
              className="h-8 text-[13px]"
            />
          )}
          <div
            role="group"
            aria-labelledby="group-members-label"
            className="scrollbar-sleek flex max-h-64 flex-col gap-0.5 overflow-y-auto"
          >
            {shownBots.map((bot) => {
              const on = selected.includes(bot.id)
              return (
                <button
                  key={bot.id}
                  type="button"
                  aria-pressed={on}
                  disabled={saving}
                  onClick={() => toggle(bot)}
                  className={cn(
                    'flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-left focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none',
                    on ? 'bg-accent' : 'hover:bg-accent/50'
                  )}
                >
                  <BotAvatar
                    name={bot.name}
                    avatar={bot.avatar}
                    uploadSrc={props.avatarSrcFor?.(bot)}
                    color={bot.avatarColor}
                    className="size-8 shrink-0 rounded-full"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] leading-5 text-foreground">
                      {bot.name}
                    </span>
                    {bot.purpose && (
                      <span className="block truncate text-xs leading-4 text-muted-foreground">
                        {bot.purpose}
                      </span>
                    )}
                  </span>
                  {on && <Check className="size-4 shrink-0 text-foreground" />}
                </button>
              )
            })}
            {shownBots.length === 0 && (
              <p className="px-2 py-1.5 text-xs text-muted-foreground">
                {translate('一致する Bot がありません')}
              </p>
            )}
          </div>
        </div>
        {removedDefault && (
          <p className="text-xs text-muted-foreground">
            {translate('「{name}」を外すと、応答はメンションのみになります', {
              name: removedDefaultName
            })}
          </p>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter className="items-center">
          <Button
            variant="ghost"
            size="sm"
            className="mr-auto text-destructive hover:text-destructive"
            disabled={saving}
            onClick={props.onDelete}
          >
            {translate('グループを削除')}
          </Button>
          {missing && !unchanged && (
            <span className="mr-auto text-xs text-muted-foreground">{missing}</span>
          )}
          <Button variant="ghost" size="sm" onClick={props.onClose} disabled={saving}>
            {translate('キャンセル')}
          </Button>
          <Button
            size="sm"
            onClick={() => void save()}
            disabled={saving || missing !== null || unchanged}
          >
            {saving ? translate('保存中…') : translate('保存')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * The room's approval dock (batch AU, SW-13; Orca's
 * BotGroupApprovalDock): above the group composer, the members'
 * parked prompts — one member's first prompt at a time, with a
 * member picker while more than one member waits. Approvals lead
 * (the needs-you fold's rule; Manta keeps approvals and questions
 * in separate lists, so no cross-kind order exists to read).
 * Resolving goes through the room's own handlers — the same ones
 * the transcript cards use; the cards stay in the transcript too.
 */
function GroupApprovalDock(props: {
  members: BotSummary[]
  approvals: (PendingApproval & { botName: string })[]
  questions: (PendingQuestion & { botName: string })[]
  onApproval: (botName: string, requestId: string, decision: ApprovalDecision) => void
  onAnswerQuestion: (
    botName: string,
    requestId: string,
    answers: QuestionAnswers
  ) => void
  onDismissQuestion: (botName: string, requestId: string) => void
}): React.JSX.Element | null {
  const waiting = props.members
    .map((bot) => ({
      bot,
      approval: props.approvals.find((entry) => entry.botName === bot.name),
      question: props.questions.find((entry) => entry.botName === bot.name)
    }))
    .filter((entry) => entry.approval || entry.question)
  const [selectedName, setSelectedName] = useState<string | null>(null)
  const member = waiting.find((entry) => entry.bot.name === selectedName) ?? waiting[0]
  if (!member) return null
  return (
    <div className="shrink-0 px-3 pb-2" data-group-approval-dock="">
      <div className="mx-auto flex w-full max-w-(--chat-content-max-width) flex-col">
        {waiting.length > 1 ? (
          <FormSelect
            size="sm"
            value={member.bot.name}
            onValueChange={setSelectedName}
            options={waiting.map((entry) => ({
              value: entry.bot.name,
              label: translate('{name} · 対応待ち', { name: entry.bot.name })
            }))}
          />
        ) : (
          <div className="pb-1 text-xs text-muted-foreground">
            {translate('{name} · 対応待ち', { name: member.bot.name })}
          </div>
        )}
        {member.approval ? (
          <ApprovalCard
            key={member.approval.requestId}
            approval={member.approval}
            botName={member.bot.name}
            onRespond={(requestId, decision) =>
              props.onApproval(member.bot.name, requestId, decision)
            }
          />
        ) : member.question ? (
          <QuestionPanel
            pending={member.question}
            onAnswer={(requestId, answers) =>
              props.onAnswerQuestion(member.bot.name, requestId, answers)
            }
            onDismiss={(requestId) =>
              props.onDismissQuestion(member.bot.name, requestId)
            }
          />
        ) : null}
      </div>
    </div>
  )
}

/**
 * A group chat room (batch K, G15): the shared transcript, member
 * replies attributed by bot, the members' parked prompts answered
 * here, and the room's composer. Each member answers in its own
 * session on its own account; the room is the shared context.
 */
/**
 * A mention candidate's name with its matched ranges strong (batch
 * BN-6; Orca's room-mention hit highlighting).
 */
function highlightMentionName(
  name: string,
  hits: readonly NativeChatMentionHit[]
): React.ReactNode {
  if (hits.length === 0) return name
  const parts: React.ReactNode[] = []
  let cursor = 0
  hits.forEach((hit, index) => {
    if (hit.start > cursor) parts.push(name.slice(cursor, hit.start))
    parts.push(
      <strong key={index} className="font-semibold">
        {name.slice(hit.start, hit.start + hit.length)}
      </strong>
    )
    cursor = hit.start + hit.length
  })
  if (cursor < name.length) parts.push(name.slice(cursor))
  return parts
}

/** Stable empty transcript inputs (#127): a fresh `[]` per shell
 * render would bust GroupTranscript's memo on the presence render
 * alone (the caller's `?? []` for an unloaded room). */
const EMPTY_GROUP_LINES: GroupJournalLine[] = []

const EMPTY_GROUP_APPROVALS: (PendingApproval & { botName: string })[] = []

/**
 * The group room's transcript rows (#127): memoized so the room
 * view — which subscribes to the draft for its audience label —
 * never re-walks a long history per keystroke. Props are the
 * stable arrays/primitives the room already holds.
 */
const GroupTranscript = memo(function GroupTranscript(props: {
  lines: GroupJournalLine[]
  approvals: (PendingApproval & { botName: string })[]
  bots: BotSummary[]
  memberBotIds: string[]
  findCurrentRow: number | null
  linkPreviews: boolean
  lastAssistantLineIndex: number
  onOpenMemory?: (botName: string) => void
  onApproval: (
    botName: string,
    requestId: string,
    decision: ApprovalDecision
  ) => void
  onSetReplyTarget: React.Dispatch<React.SetStateAction<ReplyTarget | null>>
}): React.JSX.Element {
  const memberBots = props.memberBotIds
    .map((id) => props.bots.find((bot) => bot.id === id))
    .filter((bot): bot is BotSummary => bot !== undefined)
  const memberName = (botId?: string): string =>
    props.bots.find((bot) => bot.id === botId)?.name ?? 'Bot'
  return (
    <>
    {props.lines.length === 0 && (
      <div className="chat-empty flex flex-col items-center gap-1 py-16 text-center">
        <p className="text-sm text-chat-foreground">
          {translate('グループチャットです。メンバー全員に同じ話題を聞けます。')}</p>
      </div>
    )}
    {props.lines.map((line, index) =>
      line.role === 'user' ? (
        // A sent reply reads its quote back as the chip over
        // the rest of the message (batch AU, OD-2), the same
        // read-back the home transcript does; the rest keeps
        // the room's mention highlighting.
        (() => {
          const quote = replyQuoteOf(line.text)
          const bodyText = quote ? quote.rest : line.text
          return (
        <div
          key={index}
          data-find-current={props.findCurrentRow === index || undefined}
          className={cn(
            'group relative flex w-full flex-col items-end',
            findRowClass(props.findCurrentRow === index)
          )}
        >
          <div className="min-w-0 max-w-[80%] rounded-xl border border-chat-user-border bg-chat-user-surface px-3.5 py-2.5 text-sm text-chat-foreground-strong">
            {quote && (
              <ReplyQuoteChip
                author={quote.author}
                label={quote.label}
                excerpt={quote.excerpt}
              />
            )}
            <div className="break-words whitespace-pre-wrap" data-quote-source>
              {botGroupMentionSegments(
                bodyText,
                memberBots.map((bot) => bot.name)
              ).map((segment, segmentIndex) =>
                segment.mention ? (
                  <span
                    key={segmentIndex}
                    className="rounded bg-foreground/10 px-0.5 font-medium"
                  >
                    {segment.text}
                  </span>
                ) : (
                  <span key={segmentIndex}>
                    <LinkifiedText
                      text={segment.text}
                      enabled={props.linkPreviews}
                    />
                  </span>
                )
              )}
            </div>
            {line.attachments && line.attachments.length > 0 && (
              <div className="message-attachments mt-1.5 flex flex-wrap gap-1">
                {line.attachments.map((name) => (
                  <span
                    key={name}
                    className="flex items-center gap-1 rounded-md bg-foreground/5 px-1.5 py-0.5 text-xs text-chat-foreground-faint"
                  >
                    <Paperclip className="size-3" />
                    {name}
                  </span>
                ))}
              </div>
            )}
          </div>
          <MessageActions text={line.text} at={line.at} align="end" />
        </div>
          )
        })()
      ) : line.role === 'assistant' ? (
        <div
          key={index}
          data-find-current={props.findCurrentRow === index || undefined}
          className={cn(
            'group relative flex max-w-full flex-col gap-1',
            findRowClass(props.findCurrentRow === index)
          )}
        >
          <span className="flex items-center gap-1.5 text-xs text-chat-foreground-faint">
            <Bot className="size-3" />
            {line.botName ?? memberName(line.botId)}
          </span>
          <div
            className="text-sm leading-relaxed text-chat-foreground select-text"
            data-quote-source
          >
            <MarkdownMessage text={line.text} />
          </div>
          <MessageActions
            text={line.text}
            at={line.at}
            alwaysVisible={index === props.lastAssistantLineIndex}
            scrollToTop
            onReply={() =>
              props.onSetReplyTarget({
                author: 'agent',
                label: line.botName ?? memberName(line.botId),
                excerpt: replyExcerpt(line.text)
              })
            }
          />
        </div>
      ) : line.memoryUpdated ? (
        <div
          key={index}
          data-find-current={props.findCurrentRow === index || undefined}
          className={cn(
            'flex max-w-full flex-col gap-1',
            findRowClass(props.findCurrentRow === index)
          )}
        >
          <span className="flex items-center gap-1.5 text-xs text-chat-foreground-faint">
            <Bot className="size-3" />
            {line.botName ?? memberName(line.botId)}
          </span>
          <MemoryUpdatedRow
            note={line.memoryUpdated}
            onOpenMemory={() =>
              line.botName && props.onOpenMemory?.(line.botName)
            }
          />
        </div>
      ) : (
        <div
          key={index}
          data-find-current={props.findCurrentRow === index || undefined}
          className={cn(
            'mx-auto max-w-[90%] text-center text-xs text-chat-foreground-faint',
            findRowClass(props.findCurrentRow === index)
          )}
        >
          {line.text}
        </div>
      )
    )}
    {props.approvals.map((approval) => (
      <ApprovalCard
        key={approval.requestId}
        approval={approval}
        botName={approval.botName}
        onRespond={(requestId, decision) =>
          props.onApproval(approval.botName, requestId, decision)
        }
      />
    ))}
    </>
  )
})

export function GroupView(props: {
  group: BotGroupSummary
  bots: BotSummary[]
  lines: GroupJournalLine[]
  approvals: (PendingApproval & { botName: string })[]
  questions: (PendingQuestion & { botName: string })[]
  catalogs: Record<string, ComposerCatalog | null>
  /**
   * This room's scoped draft store + key (batch AG keys in the
   * #127 store): this view subscribes (its header label and
   * recipient row read the draft), but the transcript below is a
   * memoized child, so a keystroke never re-walks the history.
   */
  draftStore: ComposerDraftStore
  draftKey: string
  onMemberModel: (botName: string, model: string) => void
  onMemberEffort: (botName: string, effort: string) => void
  onMemberMode: (botName: string, choice: string | null) => void
  onSend: (text: string, sourcePaths: string[]) => void
  onApproval: (
    botName: string,
    requestId: string,
    decision: ApprovalDecision
  ) => void
  onAnswerQuestion: (
    botName: string,
    requestId: string,
    answers: QuestionAnswers
  ) => void
  onDismissQuestion: (botName: string, requestId: string) => void
  onReplyMode: (mode: CreateGroupInput['replyMode']) => void
  onDelete: () => void
  /** A member receipt's open-memory action (batch AS). */
  onOpenMemory?: (botName: string) => void
  /** Batch AU (SW-12): the members dialog opens from the room header's cluster menu. */
  onManageMembers: () => void
  /** Batch AU (SW-12): a member row in the cluster menu opens that member's home. */
  onOpenMemberHome: (botId: string) => void
  avatarSrcFor?: (bot: BotSummary) => string | null
}): React.JSX.Element {
  const draft = useComposerDraft(props.draftStore, props.draftKey)
  const setDraft = (value: string): void => props.draftStore.set(props.draftKey, value)
  // Pending group attachments (batch Y): SOURCE paths + display
  // names, not staged rows — the room owns no folder, and each
  // responder's staged copy is made from the source at delivery.
  const [pendingFiles, setPendingFiles] = useState<{ path: string; name: string }[]>([])
  // Mention completion (batch AM): the caret position drives the
  // @ query; the menu mirrors the main composer's slash picker.
  const [caret, setCaret] = useState<number | null>(null)
  const [mentionIndex, setMentionIndex] = useState(0)
  const [mentionDismissed, setMentionDismissed] = useState<string | null>(null)
  const [composing, setComposing] = useState(false)
  const { liveComposition, compositionHandlers } = useComposerComposition(setComposing, setDraft)
  // The composer's reply target (batch AU, OD-2): the room gains
  // the home composer's reply machinery — the quote rides as
  // context in the sent text, never as an address: the mention
  // parser blanks blockquote lines, so who answers stays the
  // mentions in the owner's own words, else the room's reply mode
  // (the owner's 2026-12-08 decision, Orca's rule).
  const [replyTarget, setReplyTarget] = useState<ReplyTarget | null>(null)
  useEffect(() => {
    setReplyTarget(null)
  }, [props.group.id])
  // Stable transcript callbacks (#127 measurement): the App-side
  // inline wrappers recreate on every shell render, which would
  // bust GroupTranscript's memo on the empty→non-empty presence
  // render alone. Route through a latest-props ref so identity
  // stays stable while behavior always calls the current handler.
  const latestGroupPropsRef = useRef(props)
  latestGroupPropsRef.current = props
  const transcriptApproval = useCallback(
    (botName: string, requestId: string, decision: ApprovalDecision): void => {
      latestGroupPropsRef.current.onApproval(botName, requestId, decision)
    },
    []
  )
  const transcriptOpenMemory = useCallback(
    (botName: string): void => {
      latestGroupPropsRef.current.onOpenMemory?.(botName)
    },
    []
  )
  const backdropInnerRef = useRef<HTMLDivElement | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const { scrollRef, attach } = useScreenScroll(`group:${props.group.id}`, true)
  const behavior = useContext(ChatBehaviorContext)
  // Find in this room (batch R): frontmost while mounted.
  const find = useFindInChat(
    props.lines.map((line) => line.text),
    true
  )
  const memberName = (botId?: string): string =>
    props.bots.find((bot) => bot.id === botId)?.name ?? 'Bot'
  const lastAssistantLineIndex = props.lines.reduce(
    (acc, line, index) => (line.role === 'assistant' && line.text ? index : acc),
    -1
  )
  // The room's members and the mention shapes the parser reads
  // (batch AI): draft, send and display all read mentions through
  // the one parser in shared/group-mentions.ts — the same reading
  // the main send path runs.
  const memberBots = props.group.memberBotIds
    .map((id) => props.bots.find((bot) => bot.id === id))
    .filter((bot): bot is BotSummary => bot !== undefined)
  const memberShapes = memberBots.map((bot) => ({ id: bot.id, name: bot.name }))
  const roomShape = {
    memberIds: props.group.memberBotIds,
    replyMode: props.group.replyMode
  }
  const send = (): void => {
    const text = draft.trim()
    if (!text) return
    // The reply target composes first (batch AU, OD-2): the quote
    // head and excerpt are blockquote lines, which the parser
    // blanks, so the audience reading of the composed text is the
    // draft's own reading — a quote never retargets the room.
    const composed = withReplyContext(text, replyTarget)
    // A draft whose mentions the parser refuses (ambiguous, or an
    // unknown name in the leading address list) never sends; the
    // composer shows the correction hint instead (Orca's shape).
    if (botGroupDraftAudience(composed, roomShape, memberShapes) === 'invalid') return
    const paths = pendingFiles.map((file) => file.path)
    setDraft('')
    setPendingFiles([])
    setReplyTarget(null)
    props.onSend(composed, paths)
  }
  // File drop (batch Y): the room surface is a drop target like
  // the other composers; dropped files join the draft as source
  // paths (a file with no local path cannot be staged per member
  // later, so it never becomes a chip).
  const drop = useFileDrop((files) => {
    const additions: { path: string; name: string }[] = []
    for (const file of files) {
      let path = ''
      try {
        path = window.manta.getPathForFile(file)
      } catch {
        path = ''
      }
      if (path) additions.push({ path, name: file.name })
    }
    if (additions.length > 0) {
      setPendingFiles((prev) => [
        ...prev.filter((entry) => !additions.some((a) => a.path === entry.path)),
        ...additions
      ])
    }
  })
  const mode = props.group.replyMode
  // Who would answer the current draft — the same parser reading
  // the send path runs (batch AI: mentions narrow first, then the
  // reply mode; an invalid reading blocks the send). Model and
  // effort belong to one bot, so the chips show only while exactly
  // one member would answer (Orca's group composer rule), and they
  // edit that member's conversation in this room — never a
  // room-wide setting.
  const draftAudience = botGroupDraftAudience(draft, roomShape, memberShapes)
  const mentionInvalid = draftAudience === 'invalid'
  const audience =
    draftAudience === 'invalid'
      ? []
      : draftAudience.ids
          .map((id) => memberBots.find((bot) => bot.id === id))
          .filter((bot): bot is BotSummary => bot !== undefined)
  const recipient = audience.length === 1 ? audience[0]! : null
  // The reply-mode trigger's label is draft-derived (batch BN-5,
  // cluster C §5; Orca's group reply-mode picker): while the
  // draft names a different audience than the stored mode would
  // wake, the trigger shows who the draft would actually wake.
  // The stored mode and the commit behavior stay untouched.
  const modeAudienceIds =
    mode.kind === 'all'
      ? props.group.memberBotIds
      : mode.kind === 'bot'
        ? [mode.botId]
        : []
  const draftAudienceIds =
    draft.trim() !== '' && draftAudience !== 'invalid' ? draftAudience.ids : null
  const replyModeDisplayLabel =
    draftAudienceIds === null ||
    (draftAudienceIds.length === modeAudienceIds.length &&
      draftAudienceIds.every((id) => modeAudienceIds.includes(id)))
      ? undefined
      : draftAudienceIds.length === 0
        ? translate('メンションのみ')
        : draftAudienceIds.length === props.group.memberBotIds.length
          ? translate('全員が応答')
          : draftAudienceIds.length === 1
            ? translate('{value} のみ', { value: memberName(draftAudienceIds[0]) })
            : draftAudienceIds.map((id) => memberName(id)).join('、')
  const recipientCatalog = recipient
    ? (props.catalogs[recipient.name] ?? null)
    : null
  // The mention being typed at the caret (batch AM; the trigger and
  // ranking are Orca's room-mention grammar since batch BN-6): an
  // `@` token ending at the caret — one word, or several while a
  // member's name still matches them — ranked by tier (exact, name
  // start, later word start, detail-only), with paused members
  // listed last, muted and unpickable. Completing inserts the full
  // name, which the parser always reads unambiguously.
  const rankableMembers = memberBots.map((bot) => ({
    name: bot.name,
    key: bot.id,
    detail: bot.purpose ?? undefined,
    unavailable: bot.paused ? 'paused' : undefined
  }))
  const mentionQuery = ((): { start: number; query: string } | null => {
    if (caret === null) return null
    const before = draft.slice(0, caret)
    return matchMentionTrigger(before, (query) =>
      nativeChatRoomNameMatches(rankableMembers, query)
    )
  })()
  const mentionCandidates: {
    name: string
    bot: BotSummary | null
    hits: readonly NativeChatMentionHit[]
    unavailable: boolean
  }[] = (() => {
    if (!mentionQuery) return []
    const members = rankNativeChatRoomMembers(
      rankableMembers,
      mentionQuery.query
    ).matches.map((match) => ({
      name: match.name,
      bot: memberBots.find((bot) => bot.id === match.value) ?? null,
      hits: match.nameHits,
      unavailable: match.unavailable
    }))
    if ('everyone'.startsWith(mentionQuery.query.toLowerCase())) {
      members.push({ name: 'everyone', bot: null, hits: [], unavailable: false })
    }
    return members
  })()
  const mentionOpen =
    mentionQuery !== null &&
    mentionCandidates.length > 0 &&
    mentionDismissed !== draft.slice(0, caret ?? 0)
  const pickMention = (candidate: { name: string; unavailable?: boolean }): void => {
    if (candidate.unavailable) return
    if (!mentionQuery || caret === null) return
    const insert = `@${candidate.name} `
    const next = draft.slice(0, mentionQuery.start) + insert + draft.slice(caret)
    setDraft(next)
    const nextCaret = mentionQuery.start + insert.length
    setCaret(nextCaret)
    setMentionIndex(0)
    requestAnimationFrame(() => {
      const el = textareaRef.current
      if (el) {
        el.focus()
        el.setSelectionRange(nextCaret, nextCaret)
      }
    })
  }
  return (
    <div className="relative flex min-h-0 flex-1 flex-col" {...drop.dropProps}>
      {drop.dragActive && <DropAttachOverlay />}
      <div className="flex h-11 shrink-0 items-center gap-1.5 border-b border-border bg-background px-3 [--group-face-ring:var(--background)]">
        <GroupMembersMenu
          group={props.group}
          members={memberBots}
          avatarSrcFor={props.avatarSrcFor}
          onOpenMemberHome={props.onOpenMemberHome}
          onManageMembers={props.onManageMembers}
        >
          <button
            type="button"
            aria-label={translate('メンバー')}
            title={translate('メンバー')}
            className="shrink-0 rounded-full focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
          >
            <GroupFaces
              members={memberBots}
              size={28}
              avatarSrcFor={props.avatarSrcFor}
            />
          </button>
        </GroupMembersMenu>
        <span className="min-w-0 truncate text-sm font-medium text-foreground">
          {props.group.name}
        </span>
        <span className="flex-1" />
        <FormSelect
          size="sm"
          value={mode.kind === 'bot' ? `bot:${mode.botId}` : mode.kind}
          displayLabel={replyModeDisplayLabel}
          onValueChange={(value) => {
            if (value === 'all') props.onReplyMode({ kind: 'all' })
            else if (value === 'mentions') props.onReplyMode({ kind: 'mentions' })
            else if (value.startsWith('bot:')) {
              props.onReplyMode({ kind: 'bot', botId: value.slice(4) })
            }
          }}
          options={[
            { value: 'all', label: translate('全員が応答') },
            { value: 'mentions', label: translate('メンションのみ') },
            ...props.group.memberBotIds.map((id) => ({
              value: `bot:${id}`,
              label: translate('{value} のみ', { value: memberName(id) })
            }))
          ]}
        />
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={translate('グループを削除')}
          title={translate('グループを削除')}
          className="text-muted-foreground"
          onClick={props.onDelete}
        >
          <Trash2 />
        </Button>
      </div>
      <SelectionQuotePopover
        containerRef={scrollRef as React.RefObject<HTMLElement | null>}
        onAdd={(text) =>
          setDraft(
            appendSelectionQuote(
              props.draftStore.get(props.draftKey),
              formatSelectionQuote(text)
            )
          )
        }
      />
      <div className="relative min-h-0 flex-1">
        {find.open && <FindBar find={find} />}
        <div ref={attach} className="scrollbar-sleek h-full overflow-y-auto">
          <div className="mx-auto flex w-full max-w-(--chat-content-max-width) flex-col gap-4 px-4 pt-4 pb-6">
            <GroupTranscript
              lines={props.lines.length === 0 ? EMPTY_GROUP_LINES : props.lines}
              approvals={
                props.approvals.length === 0 ? EMPTY_GROUP_APPROVALS : props.approvals
              }
              bots={props.bots}
              memberBotIds={props.group.memberBotIds}
              findCurrentRow={find.currentRow}
              linkPreviews={behavior.linkPreviews}
              lastAssistantLineIndex={lastAssistantLineIndex}
              onOpenMemory={transcriptOpenMemory}
              onApproval={transcriptApproval}
              onSetReplyTarget={setReplyTarget}
            />
          </div>
        </div>
      </div>
      <GroupApprovalDock
        members={memberBots}
        approvals={props.approvals}
        questions={props.questions}
        onApproval={props.onApproval}
        onAnswerQuestion={props.onAnswerQuestion}
        onDismissQuestion={props.onDismissQuestion}
      />
      <div className="shrink-0 px-3 pb-3">
        <div className="relative mx-auto flex w-full max-w-(--chat-content-max-width) flex-col gap-1 rounded-xl border border-border bg-card p-1.5">
          {replyTarget && (
            <ReplyQuoteChip
              author={replyTarget.author}
              label={replyTarget.label}
              excerpt={replyTarget.excerpt}
              onClear={() => setReplyTarget(null)}
            />
          )}
          {mentionOpen && (
            <div className="mention-picker scrollbar-sleek absolute inset-x-0 bottom-full z-10 mb-2 max-h-72 overflow-y-auto rounded-xl border border-border bg-popover p-1 shadow-md">
              {mentionCandidates.map((candidate, candidateIndex) => (
                <button
                  key={candidate.name}
                  type="button"
                  aria-disabled={candidate.unavailable}
                  className={cn(
                    'flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px]',
                    candidateIndex === mentionIndex && 'bg-accent',
                    candidate.unavailable && 'opacity-50'
                  )}
                  onMouseEnter={() => setMentionIndex(candidateIndex)}
                  onMouseDown={(e) => {
                    e.preventDefault()
                    pickMention(candidate)
                  }}
                >
                  {candidate.bot ? (
                    <BotAvatar
                      name={candidate.bot.name}
                      avatar={candidate.bot.avatar}
                      color={candidate.bot.avatarColor}
                      className="size-5 shrink-0 rounded-full"
                    />
                  ) : (
                    <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-foreground/5">
                      <Users className="size-3" />
                    </span>
                  )}
                  <span className="shrink-0 font-medium text-popover-foreground">
                    @
                    {highlightMentionName(candidate.name, candidate.hits)}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-muted-foreground">
                    {candidate.bot ? candidate.bot.purpose : translate('部屋の全員')}
                  </span>
                  {candidate.unavailable && (
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {translate('一時停止中')}
                    </span>
                  )}
                </button>
              ))}
            </div>
          )}
          <AttachmentChips
            attachments={pendingFiles}
            onRemove={(path) =>
              setPendingFiles((prev) => prev.filter((entry) => entry.path !== path))
            }
          />
          <div className="flex items-end gap-1.5">
            <div className="relative min-w-0 flex-1">
              {behavior.composerMarkdown && (
                <ComposerBackdrop
                  text={liveComposition?.text ?? draft}
                  metricsClassName="px-3 py-2 text-base md:text-sm"
                  barLeft={-8}
                  innerRef={backdropInnerRef}
                  composing={liveComposition}
                />
              )}
              <Textarea
                ref={textareaRef}
                value={draft}
                spellCheck={behavior.composerSpellcheck}
                onChange={(e) => {
                  setDraft(e.target.value)
                  setCaret(e.target.selectionStart)
                  setMentionIndex(0)
                }}
                onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
                onScroll={(e) => {
                  const inner = backdropInnerRef.current
                  if (inner) {
                    inner.style.transform = `translateY(${-e.currentTarget.scrollTop}px)`
                  }
                }}
                {...compositionHandlers}
                onPaste={(e) => {
                  void handleComposerPaste(e, {
                    botName: null,
                    onAttachments: () => {},
                    onSourcePaths: (files) =>
                      setPendingFiles((prev) => [
                        ...prev.filter(
                          (entry) => !files.some((file) => file.path === entry.path)
                        ),
                        ...files
                      ])
                  })
                }}
                style={
                  behavior.composerMarkdown
                    ? {
                        color: 'transparent',
                        caretColor: 'var(--chat-foreground-strong)'
                      }
                    : undefined
                }
                onKeyDown={(e) => {
                  if (isComposerComposing(e, composing)) return
                  if (mentionOpen) {
                    if (e.key === 'ArrowDown') {
                      e.preventDefault()
                      setMentionIndex((index) =>
                        mentionCandidates.length === 0
                          ? 0
                          : (index + 1) % mentionCandidates.length
                      )
                      return
                    }
                    if (e.key === 'ArrowUp') {
                      e.preventDefault()
                      setMentionIndex((index) =>
                        mentionCandidates.length === 0
                          ? 0
                          : (index - 1 + mentionCandidates.length) %
                            mentionCandidates.length
                      )
                      return
                    }
                    if (e.key === 'Enter' || e.key === 'Tab') {
                      e.preventDefault()
                      const candidate =
                        mentionCandidates[mentionIndex] ?? mentionCandidates[0]
                      if (candidate) pickMention(candidate)
                      return
                    }
                    if (e.key === 'Escape') {
                      e.preventDefault()
                      setMentionDismissed(draft.slice(0, caret ?? 0))
                      return
                    }
                  }
                  if (
                    behavior.composerMarkdown &&
                    applyComposerMarkdownKey(e, draft, setDraft)
                  ) {
                    return
                  }
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    send()
                  }
                }}
                placeholder={translate('{name} に送信（@Bot名 でメンション）', { name: props.group.name })}
                aria-label={translate('グループへのメッセージ')}
                className="max-h-40 min-h-9 w-full field-sizing-content resize-none border-0 bg-transparent shadow-none focus-visible:ring-0"
                rows={1}
              />
            </div>
            <Button
              size="icon-sm"
              aria-label={translate('送信')}
              title={translate('送信')}
              disabled={!draft.trim() || props.group.busy || mentionInvalid}
              onClick={send}
            >
              <ArrowUp />
            </Button>
          </div>
          {mentionInvalid && (
            <div className="flex items-center gap-1.5 px-0.5">
              <span className="truncate text-2xs text-destructive">
                {translate('メンションを修正')}</span>
            </div>
          )}
          {recipient && recipientCatalog && (
            <div className="flex items-center gap-1.5 px-0.5">
              <ModelEffortChips
                catalog={recipientCatalog}
                botModel={recipient.model}
                botEffort={recipient.effort}
                subject={recipient.name}
                agent={recipient.agent}
                onModel={(model) => props.onMemberModel(recipient.name, model)}
                onEffort={(effort) => props.onMemberEffort(recipient.name, effort)}
                onMode={(choice) => props.onMemberMode(recipient.name, choice)}
              />
              <span className="truncate text-2xs text-muted-foreground">
                {recipient.name} {translate('が応答します')}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
