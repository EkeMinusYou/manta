/**
 * The ask card's decision rules (batch BN-5, cluster C §3; ported
 * from Orca's shared/native-chat/input/questions/
 * native-chat-ask-card-rules.ts, MIT — see THIRD-PARTY-NOTICES.md).
 *
 * Pure functions over the card's held state, shared by the renderer
 * and its driver: which option a click holds, what the confirm
 * button does and says, and when a question counts as answered.
 * Manta's state shape is label-based (the answers payload is keyed
 * by question text and carries labels), where Orca's is
 * index-based; the rules are the same, read over labels. A typed
 * answer is a selection of its own — the TYPED sentinel below —
 * and picking an option replaces it (the typed text is kept, so
 * re-picking the typed row restores it), exactly Orca's rule.
 */

/** The selection marker for a question answered by typed text. The
 * NUL prefix keeps it out of every real option label's reach. */
export const TYPED_ANSWER = '\u0000typed'

export type AskQuestionShape = {
  multiSelect?: boolean
  options: readonly { label: string; preview?: string }[]
  required?: boolean
}

/** Whether a question's held selection answers it. */
export function askSelectionAnswered(
  question: AskQuestionShape,
  selection: readonly string[] | undefined,
  typedText: string | undefined,
  allowTyped: boolean
): boolean {
  const held = selection ?? []
  if (held.some((entry) => entry !== TYPED_ANSWER)) return true
  if (held.includes(TYPED_ANSWER) && allowTyped) {
    return (typedText ?? '').trim() !== '' || askAcceptsEmptyAnswer(question)
  }
  return false
}

/** A question with no options accepts an empty typed answer. */
export function askAcceptsEmptyAnswer(question: AskQuestionShape): boolean {
  return question.options.length === 0
}

/**
 * One click on an option row (Orca's toggleAskOption, over labels):
 * a single-select question holds just the clicked label; clicking
 * the held label again retracts it. A multi-select question toggles
 * the label in place, keeping option order. Either way a held typed
 * answer is replaced by an option pick.
 */
export function toggleAskOption(
  question: AskQuestionShape,
  selection: readonly string[] | undefined,
  label: string
): string[] {
  const held = (selection ?? []).filter((entry) => entry !== TYPED_ANSWER)
  if (!question.multiSelect) {
    return held.includes(label) ? [] : [label]
  }
  const next = held.includes(label)
    ? held.filter((entry) => entry !== label)
    : [...held, label]
  const order = new Map(question.options.map((option, index) => [option.label, index]))
  return next.sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0))
}

/** Hold the typed answer as the question's selection. */
export function selectTypedAnswer(
  question: AskQuestionShape,
  selection: readonly string[] | undefined
): string[] {
  if (question.multiSelect) {
    const held = (selection ?? []).filter((entry) => entry !== TYPED_ANSWER)
    return [...held, TYPED_ANSWER]
  }
  return [TYPED_ANSWER]
}

/** A question whose options carry previews (Orca's
 * askQuestionShowsPreviews): on such a question a pick only
 * selects — the card shows the preview instead of advancing, and
 * the free-text field is not offered. */
export function askQuestionShowsPreviews(question: AskQuestionShape): boolean {
  return question.options.some(
    (option) => option.preview !== undefined && option.preview !== ''
  )
}

export type AskConfirmAction = 'proceed' | 'cancel' | 'stay'

/**
 * What the card's confirm button does (Orca's askConfirmAction):
 * proceed while the current question is answered or skippable;
 * stay while a required question is unanswered — except on the
 * last step with nothing answered anywhere, which cancels (Manta's
 * panel always carries its own dismiss control, so that case reads
 * as 'cancel' = the dismiss path, never a dead button).
 */
export function askConfirmAction(args: {
  currentAnswered: boolean
  currentRequired: boolean
  isLastStep: boolean
  anyAnswered: boolean
}): AskConfirmAction {
  if (args.currentAnswered) return 'proceed'
  if (!args.currentRequired) return 'proceed'
  if (args.isLastStep && !args.anyAnswered) return 'cancel'
  return 'stay'
}

export type AskConfirmLabel = 'submit' | 'next' | 'skip'

/** The confirm button's label (Orca's askConfirmLabel). */
export function askConfirmLabel(args: {
  isLastStep: boolean
  currentAnswered: boolean
}): AskConfirmLabel {
  if (!args.currentAnswered) return 'skip'
  return args.isLastStep ? 'submit' : 'next'
}

/** The typed text a question submits, or null when it holds none. */
export function askTypedText(
  selection: readonly string[] | undefined,
  typedText: string | undefined,
  allowTyped: boolean
): string | null {
  if (!allowTyped) return null
  if (!(selection ?? []).includes(TYPED_ANSWER)) return null
  return typedText ?? ''
}
