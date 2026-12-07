// Composer drafts (batch AG, AE #6): one draft slot per
// CONVERSATION, not per bot.
//
// Batches up to AF kept a single draft per bot (localStorage
// `manta.composer.drafts`, keyed by bot name), so half a message
// typed in the home conversation followed the owner into every
// side chat of that bot — and the side/group/worker composers kept
// no draft at all. Orca keys its native-chat drafts by the
// conversation surface they belong to; Manta's keys now do the
// same:
//
// - a bot conversation (main, side chat, worker): the tab's
//   unread key, `tabUnreadKey(botName, tab)` — one namespace the
//   tabs already own, so a draft's home is exactly the tab's home.
// - a group room: `group:<roomId>`. A room is one conversation
//   shared by its member bots, so its draft is the room's, not any
//   one bot's.
//
// The old store's shape is migrated DESTRUCTIVELY on load (the
// no-compat rule): a bare bot-name key was the main composer's
// draft, and the main composer was the only composer — so it
// becomes that bot's main-conversation draft. Keys in the new
// shapes pass through; anything else is dropped.

import { tabUnreadKey, type ConversationTabId } from './conversation-tabs'

/** The draft key of one of a bot's conversations. */
export function botDraftKey(botName: string, tab: ConversationTabId): string {
  return tabUnreadKey(botName, tab)
}

/** The draft key of a group room. */
export function groupDraftKey(groupId: string): string {
  return `group:${groupId}`
}

/** A stored draft record: draft key → text. */
export type ComposerDrafts = Record<string, string>

/**
 * Parse the persisted draft record, migrating the pre-AG shape
 * (bot name → text) into per-conversation keys as described above.
 * Non-string values and unrecognizable keys are dropped.
 */
export function parseComposerDrafts(raw: unknown): ComposerDrafts {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {}
  const out: ComposerDrafts = {}
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value !== 'string' || !value) continue
    if (key.includes('\n') || key.startsWith('group:')) {
      out[key] = value
    } else {
      // A bare key is a pre-AG per-bot draft: the main conversation's.
      out[botDraftKey(key, 'main')] = value
    }
  }
  return out
}
