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

import { truncateGraphemes } from './text-truncate'

/** How much of the replied-to message is quoted (Orca: 500). */
export const REPLY_EXCERPT_MAX_CHARS = 500

export type ReplyQuoteAuthor = 'agent' | 'user'

export interface ReplyTarget {
  author: ReplyQuoteAuthor
  /** The target message's own words, excerpted by `replyExcerpt`. */
  excerpt: string
  /** For an agent target: the label the quote head names (the bot). */
  label: string | null
}

export interface ReplyQuote {
  author: ReplyQuoteAuthor
  /** For an agent target: the label parsed back out of the head line. */
  label: string | null
  excerpt: string
  /** The owner's words after the quote block (leading blank line off). */
  rest: string
}

const AGENT_HEAD = /^> Replying to the earlier message from (.*):$/
const USER_HEAD = /^> Replying to my earlier message:$/

/**
 * The target's own words, quotable: lines that are themselves quotes
 * go away, Markdown markers and code fences are stripped, the rest
 * collapses to one flowing excerpt. Verbatim Orca.
 */
export function replyExcerpt(text: string): string {
  const kept: string[] = []
  let inFence = false
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence
      continue
    }
    if (inFence) continue
    const trimmed = line.trim()
    if (trimmed === '' || trimmed.startsWith('>')) continue
    kept.push(trimmed)
  }
  const joined = kept
    .join(' ')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__)(.*?)\1/g, '$2')
    .replace(/(\*|_)(.*?)\1/g, '$2')
    .replace(/~~(.*?)~~/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
  if (joined.length <= REPLY_EXCERPT_MAX_CHARS) return joined
  // Grapheme-safe cut (Orca 957c47801, daily watch 2026-12-10): a raw
  // slice can split an emoji's surrogate pair and render U+FFFD.
  return `${truncateGraphemes(joined, REPLY_EXCERPT_MAX_CHARS - 1).trimEnd()}…`
}

function quoteBlockLines(excerpt: string): string[] {
  return excerpt === '' ? ['>'] : [`> ${excerpt}`]
}

/**
 * The message as sent when a reply target is set: the quote block, a
 * blank line, then the owner's text. Without a target the text goes
 * as written. (Orca gates the transform on chat-classified sends;
 * Manta's host commands never carry a reply target — the composer
 * drops the target when a command runs — so the gate is the same.)
 */
export function withReplyContext(
  text: string,
  target: ReplyTarget | null
): string {
  if (!target) return text
  const head =
    target.author === 'agent'
      ? `> Replying to the earlier message from ${target.label ?? ''}:`
      : '> Replying to my earlier message:'
  return [head, ...quoteBlockLines(target.excerpt), '', text].join('\n')
}

/**
 * Read a sent message's reply prefix back. Returns null for a plain
 * message, including one that merely starts with a quote the owner
 * typed by hand (no reply head line).
 */
export function replyQuoteOf(text: string): ReplyQuote | null {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const first = lines[0] ?? ''
  const agentMatch = AGENT_HEAD.exec(first)
  const isUser = USER_HEAD.test(first)
  if (!agentMatch && !isUser) return null
  const excerptLines: string[] = []
  let index = 1
  while (index < lines.length) {
    const line = lines[index] ?? ''
    if (line === '>') excerptLines.push('')
    else if (line.startsWith('> ')) excerptLines.push(line.slice(2))
    else break
    index += 1
  }
  const rest = lines.slice(index).join('\n').replace(/^\n+/, '')
  return {
    author: agentMatch ? 'agent' : 'user',
    label: agentMatch ? (agentMatch[1] ?? null) : null,
    excerpt: excerptLines.join('\n').trim(),
    rest
  }
}

/**
 * Format selected transcript prose as a Markdown blockquote: every
 * line gains a `> ` prefix (a bare `>` for blank lines), splitting on
 * any line break including U+2028/U+2029, and the block ends with a
 * blank line so the owner's own words start below it. Verbatim Orca.
 */
export function formatSelectionQuote(text: string): string {
  const lines = text
    .replace(/\r\n?/g, '\n')
    .split(/\n|\u2028|\u2029/)
    .map((line) => (line.trim() === '' ? '>' : `> ${line}`))
  return `${lines.join('\n')}\n\n`
}

/** Append a formatted quote to a draft, one blank line apart. */
export function appendSelectionQuote(draft: string, quote: string): string {
  const base = draft.replace(/\s+$/, '')
  return base === '' ? quote : `${base}\n\n${quote}`
}
