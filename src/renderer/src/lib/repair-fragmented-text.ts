// Display-time repair for assistant records fragmented by the
// pre-batch-R journal (batch U).
//
// Before batch R, SessionManager.journalEvent appended "\n\n" after
// every streamed text event — including per-delta events — so a reply
// stored in that era carries one paragraph break per delta INSIDE a
// single record's text (the owner's real example: "test\n\nです\n\n。
// \n\nよろしく\n\nお願いします\n\n！"). Batch R fixed the journaling
// and coalesced consecutive assistant RECORDS on replay, but a single
// damaged record still replays as fragments. The journal files are
// never rewritten; this repair runs at replay time, in the two
// builders that rebuild chat items from journal records
// (journalToChatItems and the main history loader), on assistant
// records only.
//
// The rule is deliberately conservative — it only removes a break
// that the old per-delta append can explain:
//   split the text on "\n\n" seams, then re-join a seam (drop the
//   break) when EITHER
//     - the right fragment is a lone punctuation/mark fragment (a
//       delta that was just "。" or "！" can never have been a
//       paragraph of its own), OR
//     - the left fragment does not end with a sentence-final
//       character (。！？.!?」) AND the right fragment does not
//       start a markdown structure (list marker, heading, code
//       fence, quote, table row) AND the left fragment does not
//       itself end with a markdown structure line — a paragraph
//       the author ended mid-sentence before a structure is that
//       structure's lead-in, and the break after a heading or a
//       list belongs to the structure, never to a delta seam.
//   Every other break is kept, so a genuine paragraph whose left side
//   ends a sentence survives untouched. A record containing a code
//   fence is returned unchanged wholesale: code layout is meaningful
//   and a fence's interior must never be re-flowed by a heuristic.
//
// This module is deliberately free of React and IPC so the driver
// can exercise the semantics directly (the conversation-tabs.ts
// precedent).

/** Characters that close a sentence (a paragraph may end with one). */
const SENTENCE_FINAL = /[。！？.!?」]$/

/** Punctuation/mark characters a lone-mark fragment may consist of. */
const PUNCTUATION_ONLY = /^[。！？、，,.!?・…―ー）)】」』]+$/

/**
 * A fragment that is nothing but a short run of punctuation — the
 * shape of a delta that carried only the sentence's closing mark.
 */
function isLonePunctuation(fragment: string): boolean {
  const trimmed = fragment.trim()
  return trimmed.length > 0 && trimmed.length <= 3 && PUNCTUATION_ONLY.test(trimmed)
}

/** Markdown structures a fragment may open with (never a delta seam). */
function startsMarkdownStructure(fragment: string): boolean {
  const head = fragment.replace(/^\s+/, '')
  return (
    /^#{1,6}(\s|$)/.test(head) ||
    /^```/.test(head) ||
    /^>/.test(head) ||
    /^\|/.test(head) ||
    /^[-*+]\s/.test(head) ||
    /^\d+[.)]\s/.test(head)
  )
}

/**
 * A fragment whose LAST line is itself a markdown structure (a
 * heading, a list item, a quote line, a table row): the break after
 * it belongs to the structure — a heading is always followed by its
 * body, a list by what comes after it — so joining would glue the
 * next paragraph into the structure's last line. The seam is kept
 * regardless of how the structure's text happens to end.
 */
function endsWithMarkdownStructure(fragment: string): boolean {
  const tail = fragment.replace(/\s+$/, '')
  const lastLine = tail.slice(tail.lastIndexOf('\n') + 1)
  return startsMarkdownStructure(lastLine)
}

/**
 * Repair one assistant record's text. Returns the text unchanged
 * when it carries no "\n\n" seam or contains a code fence.
 */
export function repairFragmentedAssistantText(text: string): string {
  if (!text.includes('\n\n')) return text
  if (text.includes('```')) return text
  const fragments = text.split('\n\n')
  const paragraphs: string[] = []
  for (const fragment of fragments) {
    if (paragraphs.length === 0 || fragment === '') {
      paragraphs.push(fragment)
      continue
    }
    const left = paragraphs[paragraphs.length - 1]
    const leftTail = left.replace(/\s+$/, '')
    const join =
      isLonePunctuation(fragment) ||
      (!SENTENCE_FINAL.test(leftTail) &&
        !startsMarkdownStructure(fragment) &&
        !endsWithMarkdownStructure(left))
    if (join) {
      paragraphs[paragraphs.length - 1] = left + fragment
    } else {
      paragraphs.push(fragment)
    }
  }
  return paragraphs.join('\n\n')
}
