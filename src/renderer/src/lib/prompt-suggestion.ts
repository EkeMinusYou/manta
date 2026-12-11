// Sent-prompt history derivation (batch F recall; batch AG ghost).
//
// The owner's sent prompts in a conversation, read off the visible
// items: owner lines only, skipping the host's own injections
// (schedule runs, worker/item wakes, auto-continues and host turns
// are not prompts the owner chose), with consecutive duplicates
// collapsed.
//
// Batch BP: this derivation is the ↑ recall's source, and only
// that. Batch AG also ghosted its newest entry as the composer's
// prompt suggestion — a provenance error (Orca's suggestion is a
// text the agent generates after its reply, never a replay of the
// owner's own words), so the ghost's source is now the generated
// suggestion the main process forwards, and when generation is
// unavailable the composer shows nothing, as Orca's does.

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
