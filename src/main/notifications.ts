import type { BotDefinition, BotNotifications } from './bots'
import { getNotificationSettings } from './settings'
import { t } from './i18n'

/**
 * Desktop notifications, ported from Orca's bot notification model
 * (shared/bot-notifications.ts, main/bots/bot-item-question-notice.ts,
 * main/bots/bot-owner-notice-copy.ts, main/dock/unread-badge.ts; MIT).
 *
 * The model is quiet by default (the docs sweep's S6): the dock
 * badge below is the always-on signal, and a native notification is
 * raised only for news the bot's owner opted into per bot (the
 * record's notification toggles — every one starts off). This module
 * is the electron-free core: the decision (which news, whether the
 * bot's toggles allow it, what the notice says) and the attention
 * state behind the badge. index.ts wires it to Electron's
 * Notification and app.dock.
 */

/** News about a bot, in Orca's agent-session-attention shapes. */
export type BotNews =
  /** The bot — or one of its workers — is blocked on the owner (an approval or a question). */
  | { kind: 'blocked' }
  /**
   * A turn, thread, automation run or worker task completed.
   * `quiet` marks a completion with nothing to show (a main-chat
   * turn that produced no text and no tool calls): quiet completions
   * are not news and never notify.
   */
  | { kind: 'completed'; quiet: boolean }
  /** A turn, run or task could not finish. */
  | { kind: 'failed' }

/** Which per-bot toggle governs a piece of news (Orca's mapping). */
export function notificationToggleForNews(news: BotNews): keyof BotNotifications {
  switch (news.kind) {
    case 'blocked':
      return 'needsPermission'
    case 'completed':
      return 'taskComplete'
    case 'failed':
      return 'couldNotFinish'
  }
}

/**
 * Whether this news may raise a notification for this bot: the bot
 * exists, is not paused (a paused bot's news waits silently — Orca's
 * gate), is not muted (the owner's per-bot mute silences delivery
 * regardless of the toggles; the badge/attention state does not pass
 * through here and is unaffected), the news is not a quiet
 * completion, and the owner opted into its toggle for this bot.
 */
export function shouldNotifyBot(bot: BotDefinition | null, news: BotNews): boolean {
  if (!bot || bot.paused) return false
  if (bot.notificationsMuted) return false
  if (news.kind === 'completed' && news.quiet) return false
  return bot.notifications[notificationToggleForNews(news)] === true
}

/**
 * The sound a notification carries (batch R; Orca's §11 sound
 * rows), resolved from the global settings: a custom sound file
 * wins; 'none' is silence; 'default' (and anything unset) is null —
 * the OS default. A system sound NAME passes through for Electron
 * to resolve.
 */
export function notificationSound(): string | null {
  const settings = getNotificationSettings()
  if (settings.customSoundPath) return settings.customSoundPath
  if (settings.soundId === 'none') return 'none'
  if (settings.soundId === 'default') return null
  return settings.soundId
}

/** The notice text for a piece of news (Orca's owner-notice copy, Manta's wording). */
export function noticeCopy(bot: BotDefinition, news: BotNews): { title: string; body: string } {
  switch (news.kind) {
    case 'blocked':
      return { title: bot.name, body: t('承認または回答が必要です') }
    case 'completed':
      return { title: bot.name, body: t('タスクが完了しました') }
    case 'failed':
      return { title: bot.name, body: t('完了できませんでした') }
  }
}

export interface NotificationPorts {
  /**
   * Show (or replace) the native notification under `key` for a bot.
   * `sound` is notificationSound()'s resolution: null = the OS
   * default, 'none' = silent, anything else a sound name or a
   * custom file's path.
   */
  show: (
    key: string,
    notice: { botName: string; title: string; body: string; sound: string | null }
  ) => void
  /** Set the dock badge to a count of bots needing the owner (0 clears it). */
  setBadge: (count: number) => void
  /** Read a bot's current record (null when it no longer exists). */
  botByName: (name: string) => BotDefinition | null
  /** Whether the app's window is focused (the suppress-when-focused gate). */
  isFocused?: () => boolean
}

/**
 * The attention state behind the dock badge, plus the notification
 * decisions. A bot needs the owner while it has an open prompt
 * (approval or question, its own or a worker's) or an unseen
 * failure; the failure half clears when the owner next sends the bot
 * a message (they have taken the conversation over). The badge
 * counts bots, not prompts — Orca's unread-badge shape.
 */
export class BotNotificationService {
  /** botName → number of open prompts (bot sessions + worker prompts). */
  private openPrompts = new Map<string, number>()
  /** Bots with a failure the owner has not yet superseded with a message. */
  private unseenFailures = new Set<string>()
  /** botName → its bot items currently in Needs you (items.ts syncs the count). */
  private itemAttention = new Map<string, number>()
  /** botName → its pending bot proposals (proposals.ts syncs the count, batch I). */
  private proposalAttention = new Map<string, number>()
  private suggestionAttention = new Map<string, number>()
  private badgeCount = -1

  constructor(private ports: NotificationPorts) {}

  /** A prompt opened for a bot: badge it, and notify when opted in. */
  promptOpened(botName: string): void {
    this.openPrompts.set(botName, (this.openPrompts.get(botName) ?? 0) + 1)
    this.syncBadge()
    this.notify(botName, { kind: 'blocked' })
  }

  /** A prompt closed for a bot (answered, dismissed, or its run ended). */
  promptClosed(botName: string): void {
    const count = (this.openPrompts.get(botName) ?? 0) - 1
    if (count <= 0) this.openPrompts.delete(botName)
    else this.openPrompts.set(botName, count)
    this.syncBadge()
  }

  /**
   * A unit of work settled for a bot: a main-chat turn, a scheduled
   * run, or a worker task. A failure joins the badge until the
   * owner's next message; a completion is notification-only news.
   */
  workSettled(botName: string, news: Extract<BotNews, { kind: 'completed' | 'failed' }>): void {
    if (news.kind === 'failed') {
      this.unseenFailures.add(botName)
      this.syncBadge()
    }
    this.notify(botName, news)
  }

  /** The owner sent the bot a message: its unseen failure is superseded. */
  ownerMessaged(botName: string): void {
    if (this.unseenFailures.delete(botName)) this.syncBadge()
  }

  /**
   * A bot's Needs you item count, synced from its item store
   * (items.ts): items are durable, so the count is set, not
   * incremented — seeded at startup and after every item mutation.
   * A rise is blocked news (notified when opted in); the badge
   * follows the count either way.
   */
  setItemAttention(botName: string, count: number): void {
    const before = this.itemAttention.get(botName) ?? 0
    if (count <= 0) this.itemAttention.delete(botName)
    else this.itemAttention.set(botName, count)
    this.syncBadge()
    if (count > before) this.notify(botName, { kind: 'blocked' })
  }

  /** The startup seed of setItemAttention: badge only, never a notification. */
  seedItemAttention(botName: string, count: number): void {
    if (count <= 0) this.itemAttention.delete(botName)
    else this.itemAttention.set(botName, count)
    this.syncBadge()
  }

  /**
   * A bot's pending bot-proposal count, synced from the proposal
   * store (proposals.ts): a proposal is durable owner-facing news
   * exactly like a Needs you item — the count is set, not
   * incremented; a rise is blocked news; the badge follows either
   * way. The seed variant is badge-only, as with items.
   */
  setProposalAttention(botName: string, count: number): void {
    const before = this.proposalAttention.get(botName) ?? 0
    if (count <= 0) this.proposalAttention.delete(botName)
    else this.proposalAttention.set(botName, count)
    this.syncBadge()
    if (count > before) this.notify(botName, { kind: 'blocked' })
  }

  /** The startup seed of setProposalAttention: badge only, never a notification. */
  seedProposalAttention(botName: string, count: number): void {
    if (count <= 0) this.proposalAttention.delete(botName)
    else this.proposalAttention.set(botName, count)
    this.syncBadge()
  }

  /**
   * A bot's unseen look-around suggestion count, synced from the
   * patrol store (look-around.ts, batch BG): unseen suggestions are
   * owner-facing news exactly like proposals — the count is set, not
   * incremented; a rise is blocked news; the badge follows either
   * way. The seed variant is badge-only, as with items.
   */
  setSuggestionAttention(botName: string, count: number): void {
    const before = this.suggestionAttention.get(botName) ?? 0
    if (count <= 0) this.suggestionAttention.delete(botName)
    else this.suggestionAttention.set(botName, count)
    this.syncBadge()
    if (count > before) this.notify(botName, { kind: 'blocked' })
  }

  /** The startup seed of setSuggestionAttention: badge only, never a notification. */
  seedSuggestionAttention(botName: string, count: number): void {
    if (count <= 0) this.suggestionAttention.delete(botName)
    else this.suggestionAttention.set(botName, count)
    this.syncBadge()
  }

  /** Bots currently needing the owner (the badge count). */
  attentionCount(): number {
    const names = new Set<string>([
      ...this.openPrompts.keys(),
      ...this.unseenFailures,
      ...this.itemAttention.keys(),
      ...this.proposalAttention.keys(),
      ...this.suggestionAttention.keys()
    ])
    return names.size
  }

  private notify(botName: string, news: BotNews): void {
    // The global gates (batch R; Orca's §11 pane): the master
    // switch silences delivery host-wide, and suppress-when-focused
    // holds delivery while the owner is looking at the app. The
    // badge never passes through here — attention state is not
    // delivery.
    const global = getNotificationSettings()
    if (!global.master) return
    if (global.suppressWhenFocused && this.ports.isFocused?.()) return
    const bot = this.ports.botByName(botName)
    if (!shouldNotifyBot(bot, news)) return
    const copy = noticeCopy(bot!, news)
    this.ports.show(`${botName}:${news.kind}`, {
      botName,
      title: copy.title,
      body: copy.body,
      sound: notificationSound()
    })
  }

  /**
   * The owner's test notification (batch R; Orca's §11 "send test
   * notification"): an explicit action, so it bypasses the per-bot
   * toggles and the focus gate — but the master switch still owns
   * delivery, and the chosen sound applies so the owner hears what
   * they picked.
   */
  sendTestNotification(): void {
    if (!getNotificationSettings().master) return
    this.ports.show('manta:test', {
      botName: '',
      title: 'Manta',
      body: t('テスト通知です。通知はこのように届きます。'),
      sound: notificationSound()
    })
  }

  private syncBadge(): void {
    // The Dock badge has its own toggle (batch R): off reads as a
    // permanent zero to the port, whatever the attention state says.
    const count = getNotificationSettings().dockBadge ? this.attentionCount() : 0
    if (count === this.badgeCount) return
    this.badgeCount = count
    this.ports.setBadge(count)
  }
}
