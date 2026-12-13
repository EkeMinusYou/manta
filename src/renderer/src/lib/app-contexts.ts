import { createContext } from 'react'
import { type UsagePercentageDisplay } from '@shared/usage-display'
import type { ChatBehaviorSettings } from '@renderer/types'

/**
 * Assistant replies render as Markdown (react-markdown + remark-gfm, the
 * same stack Orca uses). Raw HTML in the reply is never rendered as HTML
 * and link URLs go through react-markdown's protocol sanitization, so an
 * agent's output cannot inject markup into the window; links open
 * externally like the login panel's.
 */
/**
 * The chat behaviour settings, shared with every transcript surface
 * through context (batch R): the fallback below mirrors main's
 * defaults for the moment before the stored settings load; App
 * provides the loaded value.
 */
export const DEFAULT_CHAT_BEHAVIOR: ChatBehaviorSettings = {
  inheritShellEnvironment: true,
  shellEnvAllowlist: [],
  scrollToLatestOnSend: true,
  markNewMessages: true,
  autoNameChats: true,
  composerSpellcheck: false,
  composerMarkdown: true,
  inlineVisuals: true,
  linkPreviews: true,
  promptSuggestions: true,
  turnActivityDisplay: 'full',
  confirmCloseRunningConversation: true,
  confirmDeleteAutomation: true,
  confirmDeleteChat: true
}

export const ChatBehaviorContext = createContext<ChatBehaviorSettings>(DEFAULT_CHAT_BEHAVIOR)

/**
 * The write side of the chat behavior (batch BN-5, cluster C §4):
 * surfaces far from the settings page — the automation
 * delete-confirm's "don't ask again" — flip a flag through the
 * same handler the settings page uses. A no-op outside the App
 * provider.
 */
export const ChatBehaviorChangeContext = createContext<
  (patch: Partial<ChatBehaviorSettings>) => void
>(() => {})

/**
 * The usage percentage display mode (batch AQ; Orca's
 * `usagePercentageDisplay`): every usage surface — the bottom
 * strip, its popover, the header account menu's line, Settings →
 * Accounts — renders a window's percent through this one choice,
 * 'used' or 'remaining'. The value is a host setting (settings.ts);
 * App owns it and provides it here. Reads always yield USED
 * percent; only the rendering turns (shared/usage-display), and
 * health tones always follow the used percent.
 */
export const UsageDisplayContext = createContext<{
  display: UsagePercentageDisplay
  onChangeDisplay: (mode: UsagePercentageDisplay) => void
}>({ display: 'used', onChangeDisplay: () => {} })
