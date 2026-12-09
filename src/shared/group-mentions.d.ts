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
export type GroupReplyModeShape = {
    kind: 'all';
} | {
    kind: 'mentions';
} | {
    kind: 'bot';
    botId: string;
};
export interface GroupMentionRoom {
    /** Member bot ids, in reply order. */
    memberIds: readonly string[];
    replyMode: GroupReplyModeShape;
}
export interface GroupMentionMember {
    id: string;
    name: string;
}
export type BotGroupMention = {
    start: number;
    end: number;
    /** Part of the address list the text opens with. */
    leading: boolean;
    match: 'member' | 'everyone' | 'ambiguous' | 'none';
    ids: readonly string[];
};
/** Why an audience computation refused: the caller turns the kind
 *  into Orca's correction copy. */
export declare class GroupMentionError extends Error {
    readonly kind: 'ambiguous' | 'unavailable' | 'replierNotMember';
    constructor(kind: 'ambiguous' | 'unavailable' | 'replierNotMember');
}
/** Every `@` in `text` that could address someone: the longest member name it spells, `@everyone`,
 *  or `none` with the unmatched `@word`. Send, draft and display all read mentions through this. */
export declare function botGroupMentions(text: string, members: readonly GroupMentionMember[], everyone: readonly string[], nameEnd?: RegExp): BotGroupMention[];
/** The other members a member's reply hands off to, each with where it is first named: every
 *  `@Name` outside quoted strings and quoted history, in order. `@everyone` and an ambiguous
 *  name reach no one; the speaker never itself. */
export declare function botGroupReplyMentions(prose: string, room: GroupMentionRoom, members: readonly GroupMentionMember[], speakerId: string): {
    id: string;
    start: number;
}[];
/** A leading address list must name members; a later member `@` also addresses it, and an unknown
 *  `@word` past the leading list stays plain text. Throws GroupMentionError on a refusal. */
export declare function botGroupAudience(text: string, room: GroupMentionRoom, members: readonly GroupMentionMember[]): string[];
/** Who a draft reaches; `addressed` once it mentions someone. A mention still being typed at the
 *  end reaches no one yet. */
export declare function botGroupDraftAudience(draft: string, room: GroupMentionRoom, members: readonly GroupMentionMember[]): {
    ids: string[];
    addressed: boolean;
} | 'invalid';
/** The one bot a draft reaches, whose model and permissions the composer can show. */
export declare function botGroupSingleRecipient(draft: string, room: GroupMentionRoom, members: readonly GroupMentionMember[]): string | null;
export type BotGroupMentionSegment = {
    text: string;
    mention: boolean;
};
/** Splits text at the `@Name` / `@everyone` mentions sending would read, quoted prose included;
 *  outside a group (`everyone` false) only the names. */
export declare function botGroupMentionSegments(text: string, names: readonly string[], everyone?: boolean): BotGroupMentionSegment[];
