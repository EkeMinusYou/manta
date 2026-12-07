// Composer prompt suggestions (batch AG, AE #15).
//
// Orca's native chat shows a prompt suggestion in the empty
// composer: ghost text the owner can accept with Tab (or the badge
// at its end) to fill the input — never to send. Orca's suggestion
// arrives from the agent session; Manta's port derives it from the
// conversation's own sent-prompt history — the same derivation the
// composer's ↑ recall walks (batch F), so the suggestion and the
// recall can never disagree about what the owner has sent here.
//
// The derivation reads a structural slice of a chat item (the
// renderer's ChatItem satisfies it): owner lines only, skipping
// the host's own injections (schedule runs, worker/item wakes,
// auto-continues and host turns are not prompts the owner chose),
// with consecutive duplicates collapsed — the shape the recall
// shipped with.

/** The slice of a chat item the derivation reads. */
export interface PromptHistoryItem {
  kind: string
  role?: string
  text?: string
  scheduleName?: string
  workerWakeName?: string
  itemWakeNumber?: number
  autoContinue?: boolean
  hostTurn?: string
}

/** The owner's sent prompts in a conversation, oldest first. */
export function sentPromptsFromItems(
  items: readonly PromptHistoryItem[]
): string[] {
  const prompts: string[] = []
  for (const item of items) {
    if (item.kind !== 'message' || item.role !== 'user') continue
    if (
      item.scheduleName ||
      item.workerWakeName ||
      item.itemWakeNumber !== undefined ||
      item.autoContinue ||
      item.hostTurn
    ) {
      continue
    }
    const text = (item.text ?? '').trim()
    if (!text) continue
    if (prompts[prompts.length - 1] !== text) prompts.push(text)
  }
  return prompts
}

/**
 * The suggestion for an empty composer: the newest prompt the
 * owner sent in THIS conversation, or null when there is none.
 */
export function latestPromptSuggestion(
  items: readonly PromptHistoryItem[]
): string | null {
  const prompts = sentPromptsFromItems(items)
  return prompts.length > 0 ? prompts[prompts.length - 1] : null
}
