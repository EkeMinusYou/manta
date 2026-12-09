/*
 * A bot's setup completion, as the facts the first screen's checklist
 * is derived from (batch AX, SW-17): the bot exists, its agent CLI is
 * installed, its account is signed in, and its first message has been
 * handled. The first screen maps these facts to its three steps
 * (create / start / first message — install and sign-in fold into
 * "start", Orca's bot-setup-steps shape); the bot settings root maps
 * them to its setup-progress header. One derivation, no parallel
 * tracking: both surfaces read the same facts from the same inputs.
 */

export type BotSetupFacts = {
  /** The bot record exists (always true wherever this is read). */
  created: boolean
  /** The agent CLI's availability; null while the check is running. */
  cliInstalled: boolean | null
  /** The bot's account is signed in. */
  signedIn: boolean
  /** The first message has been handled (the first run is over). */
  firstReplyDone: boolean
}

export function botSetupFacts(input: {
  cliInstalled: boolean | null
  signedIn: boolean
  firstRun: boolean
}): BotSetupFacts {
  return {
    created: true,
    cliInstalled: input.cliInstalled,
    signedIn: input.signedIn,
    firstReplyDone: !input.firstRun
  }
}

/** Completed facts out of the total; an unchecked CLI counts as open. */
export function botSetupProgress(facts: BotSetupFacts): {
  done: number
  total: number
  complete: boolean
} {
  const total = 4
  const done =
    (facts.created ? 1 : 0) +
    (facts.cliInstalled === true ? 1 : 0) +
    (facts.signedIn ? 1 : 0) +
    (facts.firstReplyDone ? 1 : 0)
  return { done, total, complete: done === total }
}
