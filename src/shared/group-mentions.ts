/**
 * Group-chat mention parsing (batch AI, D2 — ported from Orca's
 * src/shared/bots/bot-group-mentions.ts; Orca is MIT-licensed,
 * Copyright (c) 2026 Lovecast Inc. — see THIRD-PARTY-NOTICES.md).
 *
 * One parser reads every mention in a group room: the send path
 * (who answers), the composer's draft audience, and the transcript
 * display all read mentions through here, as Orca's do. A mention
 * is a token: `@` at a word boundary, the longest member name it
 * spells, and a proper name end. Code (fenced, inline), block
 * quotes, quoted strings and file references are data, never an
 * address. `@everyone` addresses the whole room. An ambiguous name
 * (two members it could spell) and an unknown name in the leading
 * address list refuse the send — Orca's correction copy is the
 * refusal's message, applied by the caller.
 *
 * Adaptations from Orca, each forced by a Manta invariant or by
 * Manta's round mechanics (BENCHMARK §33):
 * - No remote members: the no-relay invariant means a room's
 *   members are always this host's bots, so Orca's remote-member
 *   keys and roster merging are dropped; the caller passes the
 *   room's members directly.
 * - No image references in draft text: Manta's composers carry
 *   attachments out of band, so Orca's `replaceImageReferences`
 *   pre-pass in the draft audience has nothing to strip.
 * - Reply prose arrives with its Markdown code still in place;
 *   `botGroupReplyMentions` blanks code spans with the same
 *   span-preserving regex family Orca uses for owner prose,
 *   where Orca's caller blanks them with a Markdown parser first.
 *   The blanking contract — offsets never move — is unchanged.
 */

export type GroupReplyModeShape =
  | { kind: 'all' }
  | { kind: 'mentions' }
  | { kind: 'bot'; botId: string }

export interface GroupMentionRoom {
  /** Member bot ids, in reply order. */
  memberIds: readonly string[]
  replyMode: GroupReplyModeShape
}

export interface GroupMentionMember {
  id: string
  name: string
}

export type BotGroupMention = {
  start: number
  end: number
  /** Part of the address list the text opens with. */
  leading: boolean
  match: 'member' | 'everyone' | 'ambiguous' | 'none'
  ids: readonly string[]
}

/** Why an audience computation refused: the caller turns the kind
 *  into Orca's correction copy. */
export class GroupMentionError extends Error {
  constructor(
    readonly kind: 'ambiguous' | 'unavailable' | 'replierNotMember'
  ) {
    super(`group mention refused: ${kind}`)
    this.name = 'GroupMentionError'
  }
}

const EVERYONE = '@everyone'
const MENTION_START = /(^|[^\p{L}\p{N}_.@])@/gu
const MENTION_END = /^(?:$|[\s,:;!?)]|\.(?:\s|$))/u
const LEADING_GAP = /^[\s,:!?]*$/u
// A member's reply addresses `@Name` wherever the name is not run into more word characters.
const REPLY_MENTION_END = /^(?![\p{L}\p{N}_])/u
const QUOTED_ROOM_HISTORY = /<quoted_room_history>[\s\S]*?(?:<\/quoted_room_history>|(?![\s\S]))/gu
// A parsed reply's code and block quotes come blanked already; its quoted strings stay data.
const QUOTED_STRINGS = /\u201c[^\u201d]*\u201d|"[^"\n]*"/gu
// Code and quoted prose is data, never an address; blanked to keep every offset in place.
const UNADDRESSED_PROSE =
  /```[\s\S]*?(?:```|(?![\s\S]))|~~~[\s\S]*?(?:~~~|(?![\s\S]))|`[^`\n]*`|^[ \t]*>.*$|\u201c[^\u201d]*\u201d|"[^"\n]*"/gmu
// A file's `@path`, as drops and attachments write it, is data too. A quoted one is blanked first,
// so a stray quote before it never pairs with its opening quote.
const QUOTED_FILE_REFERENCES = /@"(?:\\"|[^"])*"|@'[^']*'/
const QUOTED_FILE_REFERENCES_GLOBAL = new RegExp(QUOTED_FILE_REFERENCES.source, 'gu')
// A rooted one shares a left-to-right pass with prose, so whichever span opens first owns its
// closing quote or backtick.
const withFileReferences = (unaddressed: RegExp) =>
  new RegExp(`@(?:[\\\\/~]|[a-zA-Z]:[\\\\/])\\S*|${unaddressed.source}`, 'gmu')
const UNADDRESSED_TEXT = withFileReferences(UNADDRESSED_PROSE)
const UNADDRESSED_REPLY = withFileReferences(QUOTED_STRINGS)
// The code half of UNADDRESSED_PROSE, for reply prose whose quotes
// are read by the UNADDRESSED_REPLY pass instead (Orca's split).
const REPLY_CODE_SPANS =
  /```[\s\S]*?(?:```|(?![\s\S]))|~~~[\s\S]*?(?:~~~|(?![\s\S]))|`[^`\n]*`|^[ \t]*>.*$/gmu
const blank = (span: string) => ' '.repeat(span.length)

/** Every `@` in `text` that could address someone: the longest member name it spells, `@everyone`,
 *  or `none` with the unmatched `@word`. Send, draft and display all read mentions through this. */
export function botGroupMentions(
  text: string,
  members: readonly GroupMentionMember[],
  everyone: readonly string[],
  nameEnd = MENTION_END
): BotGroupMention[] {
  const mentions: BotGroupMention[] = []
  let leadingEnd: number | null = 0
  for (const found of text.matchAll(MENTION_START)) {
    const start = found.index + found[1].length
    // Matches never overlap: an `@` inside a name already matched is part of that name.
    if (start < (mentions.at(-1)?.end ?? 0)) {
      continue
    }
    const rest = text.slice(start)
    const leading: boolean = leadingEnd !== null && LEADING_GAP.test(text.slice(leadingEnd, start))
    const named = members.filter(
      (bot) =>
        rest.slice(1, 1 + bot.name.length).toLocaleLowerCase() === bot.name.toLocaleLowerCase() &&
        nameEnd.test(rest.slice(1 + bot.name.length))
    )
    const longest = Math.max(0, ...named.map((bot) => bot.name.length))
    const best = named.filter((bot) => bot.name.length === longest)
    const broadcast = /^@everyone/iu.test(rest) && nameEnd.test(rest.slice(EVERYONE.length))
    // A member name spelled here (`Everyone Helper`) wins; one named exactly `Everyone` is ambiguous.
    const clash = broadcast && longest === EVERYONE.length - 1
    const mention: BotGroupMention =
      broadcast && best.length === 0
        ? { start, end: start + EVERYONE.length, leading, match: 'everyone', ids: everyone }
        : best.length > 0
          ? {
              start,
              end: start + 1 + longest,
              leading,
              match: best.length > 1 || clash ? 'ambiguous' : 'member',
              ids: best.map((bot) => bot.id)
            }
          : {
              start,
              // Up to the next `@`, so an unknown name never swallows a mention right after it.
              end: start + (/^@[^\s@]*/u.exec(rest)?.[0].length ?? 1),
              leading,
              match: 'none',
              ids: []
            }
    mentions.push(mention)
    leadingEnd = leading ? mention.end : null
  }
  return mentions
}

function roomMentions(
  text: string,
  room: GroupMentionRoom,
  members: readonly GroupMentionMember[],
  nameEnd?: RegExp,
  unaddressed = UNADDRESSED_TEXT
): BotGroupMention[] {
  return botGroupMentions(
    text.replace(QUOTED_FILE_REFERENCES_GLOBAL, blank).replace(unaddressed, blank),
    members,
    room.memberIds,
    nameEnd
  )
}

/** The other members a member's reply hands off to, each with where it is first named: every
 *  `@Name` outside quoted strings and quoted history, in order. `@everyone` and an ambiguous
 *  name reach no one; the speaker never itself. */
export function botGroupReplyMentions(
  prose: string,
  room: GroupMentionRoom,
  members: readonly GroupMentionMember[],
  speakerId: string
): { id: string; start: number }[] {
  const codeBlanked = prose.replace(REPLY_CODE_SPANS, blank)
  const unquoted = codeBlanked.replace(QUOTED_ROOM_HISTORY, blank)
  const named = new Map<string, number>()
  for (const mention of roomMentions(unquoted, room, members, REPLY_MENTION_END, UNADDRESSED_REPLY)) {
    const [id] = mention.ids
    if (
      mention.match === 'member' &&
      id !== undefined &&
      room.memberIds.includes(id) &&
      id !== speakerId &&
      !named.has(id)
    ) {
      named.set(id, mention.start)
    }
  }
  return [...named].map(([id, start]) => ({ id, start }))
}

/** Who the room's reply mode reaches when no one is mentioned. */
function replyModeAudience(room: GroupMentionRoom): string[] {
  const { replyMode } = room
  return replyMode.kind === 'all'
    ? [...room.memberIds]
    : replyMode.kind === 'bot' && room.memberIds.includes(replyMode.botId)
      ? [replyMode.botId]
      : []
}

const unique = (mentions: readonly BotGroupMention[]) => [
  ...new Set(mentions.flatMap((mention) => mention.ids))
]

/** A leading address list must name members; a later member `@` also addresses it, and an unknown
 *  `@word` past the leading list stays plain text. Throws GroupMentionError on a refusal. */
export function botGroupAudience(
  text: string,
  room: GroupMentionRoom,
  members: readonly GroupMentionMember[]
): string[] {
  const mentions = roomMentions(text, room, members)
  if (mentions.some((mention) => mention.match === 'ambiguous')) {
    throw new GroupMentionError('ambiguous')
  }
  if (mentions.some((mention) => mention.leading && mention.match === 'none')) {
    throw new GroupMentionError('unavailable')
  }
  const targets = unique(mentions)
  if (targets.length > 0) {
    return targets
  }
  const fallback = replyModeAudience(room)
  if (room.replyMode.kind === 'bot' && fallback.length === 0) {
    throw new GroupMentionError('replierNotMember')
  }
  return fallback
}

/** Who a draft reaches; `addressed` once it mentions someone. A mention still being typed at the
 *  end reaches no one yet. */
export function botGroupDraftAudience(
  draft: string,
  room: GroupMentionRoom,
  members: readonly GroupMentionMember[]
): { ids: string[]; addressed: boolean } | 'invalid' {
  const mentions = roomMentions(draft, room, members).filter(
    (mention) => !(mention.match === 'none' && mention.end === draft.length)
  )
  if (
    mentions.some(
      (mention) => mention.match === 'ambiguous' || (mention.leading && mention.match === 'none')
    )
  ) {
    return 'invalid'
  }
  const ids = unique(mentions)
  return ids.length > 0
    ? { ids, addressed: true }
    : { ids: replyModeAudience(room), addressed: false }
}

/** The one bot a draft reaches, whose model and permissions the composer can show. */
export function botGroupSingleRecipient(
  draft: string,
  room: GroupMentionRoom,
  members: readonly GroupMentionMember[]
): string | null {
  const audience = botGroupDraftAudience(draft, room, members)
  return audience !== 'invalid' && audience.ids.length === 1 ? audience.ids[0] : null
}

export type BotGroupMentionSegment = { text: string; mention: boolean }

/** Splits text at the `@Name` / `@everyone` mentions sending would read, quoted prose included;
 *  outside a group (`everyone` false) only the names. */
export function botGroupMentionSegments(
  text: string,
  names: readonly string[],
  everyone = true
): BotGroupMentionSegment[] {
  const named = names.filter((name) => name.length > 0).map((name) => ({ id: name, name }))
  const segments: BotGroupMentionSegment[] = []
  let cursor = 0
  for (const { start, end, match } of botGroupMentions(text, named, [])) {
    if (match === 'none' || (match === 'everyone' && !everyone)) {
      continue
    }
    if (start > cursor) {
      segments.push({ text: text.slice(cursor, start), mention: false })
    }
    segments.push({ text: text.slice(start, end), mention: true })
    cursor = end
  }
  if (cursor < text.length) {
    segments.push({ text: text.slice(cursor), mention: false })
  }
  return segments
}
