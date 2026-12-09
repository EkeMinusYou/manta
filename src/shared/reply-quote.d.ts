/**
 * Reply quotes and selection quotes (batch AM — ported from Orca's
 * src/shared/native-chat/input/composer/native-chat-reply-quote.ts and
 * native-chat-quote-selection.ts; Orca is MIT-licensed,
 * Copyright (c) 2026 Lovecast Inc. — see THIRD-PARTY-NOTICES.md).
 *
 * A reply is not metadata: the sent text itself carries the quote, as
 * a Markdown blockquote headed "Replying to the earlier message from
 * <label>:" (or "…my earlier message:" for the owner's own words),
 * followed by the target's own words — nested quotes, Markdown
 * markers and code fences stripped — capped at 500 characters. The
 * transcript reads the prefix back (`replyQuoteOf`) and renders a
 * compact chip over the rest of the message. The wire format is
 * Orca's verbatim, head lines included: the agent reads them, and the
 * read-back parser keys on them, so they stay English in every
 * locale, exactly as Orca writes them.
 *
 * A selection quote is the simpler half of the same file: selected
 * transcript prose is formatted as a Markdown blockquote
 * (`formatSelectionQuote`) and appended to the draft
 * (`appendSelectionQuote`).
 */
/** How much of the replied-to message is quoted (Orca: 500). */
export declare const REPLY_EXCERPT_MAX_CHARS = 500;
export type ReplyQuoteAuthor = 'agent' | 'user';
export interface ReplyTarget {
    author: ReplyQuoteAuthor;
    /** The target message's own words, excerpted by `replyExcerpt`. */
    excerpt: string;
    /** For an agent target: the label the quote head names (the bot). */
    label: string | null;
}
export interface ReplyQuote {
    author: ReplyQuoteAuthor;
    /** For an agent target: the label parsed back out of the head line. */
    label: string | null;
    excerpt: string;
    /** The owner's words after the quote block (leading blank line off). */
    rest: string;
}
/**
 * The target's own words, quotable: lines that are themselves quotes
 * go away, Markdown markers and code fences are stripped, the rest
 * collapses to one flowing excerpt. Verbatim Orca.
 */
export declare function replyExcerpt(text: string): string;
/**
 * The message as sent when a reply target is set: the quote block, a
 * blank line, then the owner's text. Without a target the text goes
 * as written. (Orca gates the transform on chat-classified sends;
 * Manta's host commands never carry a reply target — the composer
 * drops the target when a command runs — so the gate is the same.)
 */
export declare function withReplyContext(text: string, target: ReplyTarget | null): string;
/**
 * Read a sent message's reply prefix back. Returns null for a plain
 * message, including one that merely starts with a quote the owner
 * typed by hand (no reply head line).
 */
export declare function replyQuoteOf(text: string): ReplyQuote | null;
/**
 * Format selected transcript prose as a Markdown blockquote: every
 * line gains a `> ` prefix (a bare `>` for blank lines), splitting on
 * any line break including U+2028/U+2029, and the block ends with a
 * blank line so the owner's own words start below it. Verbatim Orca.
 */
export declare function formatSelectionQuote(text: string): string;
/** Append a formatted quote to a draft, one blank line apart. */
export declare function appendSelectionQuote(draft: string, quote: string): string;
