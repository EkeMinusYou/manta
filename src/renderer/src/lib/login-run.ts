import type { LoginTarget } from '@renderer/types'

export interface LoginRun {
  goCredential?: 'console' | 'key'
  target: LoginTarget
  active: boolean
  url: string | null
  /**
   * The bot whose chat started this run — its chat's sign-in action,
   * or a creation flow's fresh-login auto-start for that bot — or
   * null when the Accounts page started it (batch BF, BE §K3-2).
   * Runs are keyed by account, and bots share accounts: without the
   * scope, a finished run docked its card into EVERY bot on the
   * account, so a brand-new bot opened with another context's
   * completed sign-in card filling its first conversation. The
   * chat-docked panel renders only in the bot that started the run;
   * the Accounts page renders its runs regardless of scope.
   */
  startedByBot?: string | null
  /**
   * A device-auth user code the run's output carried (batch BN-3):
   * rendered as a copyable chip beside the sign-in URL, in Orca's
   * HostAccountSignInPrompt shape. No Manta login flow asks for
   * device auth today, so the producer is dormant unless a CLI
   * prints a device prompt.
   */
  userCode?: string | null
  /**
   * The finished run's outcome line (batch AA): the 'done' event's
   * message, kept on the run so the panel renders it persistently —
   * a gate failure (e.g. the Antigravity keychain refusal) used to
   * land only in bot chats, leaving the panel's bland "finished"
   * title as the click's only visible answer. Null while a run is
   * live or before any run finished.
   */
  message: string | null
  /** The finished run's success flag, for the outcome line's tone. */
  ok: boolean | null
}

export const NEW_ACCOUNT = '__new__'

export function loginKeyOf(target: LoginTarget): string {
  return `${target.provider}/${target.name}`
}
