/**
 * The item ask's answer grammar (batch BN-5, cluster C §3; ported
 * from Orca's BotItemQuickReplyRows + BotItemQuestionStep behavior
 * and its botItemPicksText, MIT — see THIRD-PARTY-NOTICES.md).
 *
 * One module for the three readers of an answer: the pane (which
 * options are held, in which order the rows render, what a digit
 * key presses), the item store (the comment text an answer posts
 * as), and the driver that pins both to the same reading.
 *
 * An answer is PARTIAL (batch BN-5): each question holds its own
 * entry — picked option indices and/or the typed Other… text — and
 * a question the owner skipped or never reached simply has no
 * entry. The posted text names only the answered questions.
 */

export type ItemAskQuestionShape = {
  prompt: string
  options: readonly { label: string }[]
  /** The recommended option's index, when the ask names one. */
  recommended?: number
  multi?: boolean
}

/** One question's held answer: picks (option indices) and/or text. */
export type ItemAskAnswerEntry = {
  picks: number[]
  other?: string
}

/** Whether an entry answers its question. */
export function itemAskEntryAnswered(entry: ItemAskAnswerEntry | undefined): boolean {
  if (!entry) return false
  return entry.picks.length > 0 || (entry.other?.trim() ?? '') !== ''
}

/** How many of the ask's questions the held answers answer. */
export function itemAskAnsweredCount(
  answers: readonly (ItemAskAnswerEntry | undefined)[]
): number {
  return answers.filter((entry) => itemAskEntryAnswered(entry)).length
}

/**
 * The display order of a question's options: the recommended one
 * first (Orca moves it to the head of the list and stars it), the
 * rest in the ask's own order. Returns option indices.
 */
export function itemAskOptionOrder(question: ItemAskQuestionShape): number[] {
  const all = question.options.map((_, index) => index)
  if (
    question.recommended === undefined ||
    question.recommended < 0 ||
    question.recommended >= all.length ||
    question.recommended === 0
  ) {
    return all
  }
  return [
    question.recommended,
    ...all.filter((index) => index !== question.recommended)
  ]
}

/**
 * One click on an option (Orca's quick-reply pick): a single-select
 * question holds just the clicked option — clicking the held one
 * again retracts it; a multi toggles the option in place, keeping
 * the ask's option order. A typed Other… text rides alongside.
 */
export function itemAskTogglePick(
  question: ItemAskQuestionShape,
  entry: ItemAskAnswerEntry | undefined,
  optionIndex: number
): ItemAskAnswerEntry {
  const picks = entry?.picks ?? []
  const other = entry?.other
  if (!question.multi) {
    return { picks: picks.includes(optionIndex) ? [] : [optionIndex], other }
  }
  const next = picks.includes(optionIndex)
    ? picks.filter((at) => at !== optionIndex)
    : [...picks, optionIndex].sort((a, b) => a - b)
  return { picks: next, other }
}

export type ItemAskDigitAction =
  | { kind: 'option'; index: number }
  | { kind: 'other' }
  | null

/**
 * What a digit key presses (Orca's quick-reply digits): 1–n pick
 * the options in DISPLAY order (recommended first), n+1 focuses
 * the Other… row, anything further does nothing.
 */
export function itemAskDigitAction(
  question: ItemAskQuestionShape,
  digit: number
): ItemAskDigitAction {
  const order = itemAskOptionOrder(question)
  if (digit >= 1 && digit <= order.length) {
    return { kind: 'option', index: order[digit - 1]! }
  }
  if (digit === order.length + 1) return { kind: 'other' }
  return null
}

/**
 * The comment text an answer posts as (Orca's botItemPicksText):
 * per answered question, the picked labels joined ', ' with the
 * typed text appended the same way; several questions read one
 * `prompt → text` line each, a single question posts its text bare.
 * Unanswered questions contribute no line.
 */
export function itemAskAnswerText(
  questions: readonly ItemAskQuestionShape[],
  answers: readonly (ItemAskAnswerEntry | undefined)[]
): string {
  const lines: string[] = []
  questions.forEach((question, index) => {
    const entry = answers[index]
    if (!itemAskEntryAnswered(entry)) return
    const parts = (entry!.picks ?? [])
      .map((at) => question.options[at]?.label)
      .filter((label): label is string => typeof label === 'string')
    const other = entry!.other?.trim() ?? ''
    if (other) parts.push(other)
    const text = parts.join(', ')
    lines.push(questions.length > 1 ? `${question.prompt} → ${text}` : text)
  })
  return lines.join('\n')
}

/**
 * The step model's open line: the first question neither answered
 * nor skipped, or -1 when every line is settled (Orca's question
 * step: only the first open line is expanded).
 */
export function itemAskFirstOpenIndex(
  total: number,
  answers: readonly (ItemAskAnswerEntry | undefined)[],
  skipped: readonly boolean[]
): number {
  for (let index = 0; index < total; index++) {
    if (itemAskEntryAnswered(answers[index])) continue
    if (skipped[index]) continue
    return index
  }
  return -1
}
