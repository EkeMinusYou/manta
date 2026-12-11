// Prompt suggestions (batch BP) — the generated next-prompt guess.
//
// Ported from Orca (MIT — see THIRD-PARTY-NOTICES.md):
//   - readPromptSuggestionText: agent-session-prompt-suggestion-text.ts
//   - the Codex prediction prompt + NO_PREDICTION sentinel:
//     codex-composer-predictions.ts
//   - the Claude capability line (the set_prompt_suggestions_paused
//     control, first shipped in Claude Code 2.1.280):
//     claude-cli-flag-support.ts
//
// Provenance is the feature: a suggestion is a text the AGENT
// generated after its last reply (Claude's CLI natively, Codex via a
// thread/sample request). Nothing else — in particular not the
// owner's own sent-prompt history, which is the ↑ recall's source
// (lib/prompt-suggestion in the renderer) and never a suggestion.

/** A guess is a short sentence; a longer one is not worth a frame to every reader. */
const MAX_PROMPT_SUGGESTION_LENGTH = 1000

function isJsonPayload(text: string): boolean {
  if (text[0] !== '{' && text[0] !== '[') {
    return false
  }
  try {
    JSON.parse(text)
    return true
  } catch {
    return false
  }
}

/** Trimmed text of an agent's guess at the next prompt, or null when it is not one: empty, too
 *  long, or a JSON payload such as a sampler's `{"suggestion":null}` for "no guess". */
export function readPromptSuggestionText(text: unknown): string | null {
  const trimmed = typeof text === 'string' ? text.trim() : ''
  if (!trimmed || trimmed.length > MAX_PROMPT_SUGGESTION_LENGTH || isJsonPayload(trimmed)) {
    return null
  }
  return trimmed
}

/** The sampler's answer when the user has said they are done: no suggestion. */
export const NO_PREDICTION = 'NO_PREDICTION'

/** The prompt Orca asks Codex to sample with after a finished turn (verbatim). */
export const PREDICTION_PROMPT = [
  'Do not call any tools and do not continue the task.',
  'Write the message the user is most likely to send you next, worded the way they write to',
  'you: a short, direct request of at most 20 words. Prefer a concrete next step that follows',
  'from your last reply. Reply with only that message, no quotes or preamble.',
  `Reply ${NO_PREDICTION} only if the user has said they are done.`
].join(' ')

/** Codex bounds a sample at 30 s itself; this only covers a reply that never comes. */
export const PREDICTION_SAMPLE_TIMEOUT_MS = 45_000

/**
 * The first Claude Code version whose CLI answers the
 * set_prompt_suggestions_paused control (Orca's
 * CLAUDE_PROMPT_SUGGESTIONS_PAUSE_CONTROL). Orca enables Claude
 * suggestions only where they can be paused — each one costs a
 * model request — and Manta keeps the same line.
 */
export const CLAUDE_PROMPT_SUGGESTIONS_MIN_VERSION = '2.1.280'

/** Whether a read CLI version (dotted, or null when unreadable) clears a minimum line. */
export function versionAtLeast(version: string | null, minimum: string): boolean {
  if (!version) return false
  const parts = (value: string): number[] =>
    value.split('.').map((part) => {
      const n = Number.parseInt(part, 10)
      return Number.isFinite(n) ? n : 0
    })
  const have = parts(version)
  const want = parts(minimum)
  for (let i = 0; i < Math.max(have.length, want.length); i++) {
    const a = have[i] ?? 0
    const b = want[i] ?? 0
    if (a !== b) return a > b
  }
  return true
}

/** Whether this Claude CLI may generate prompt suggestions at all (the version gate). */
export function claudeSuggestionsSupported(version: string | null): boolean {
  return versionAtLeast(version, CLAUDE_PROMPT_SUGGESTIONS_MIN_VERSION)
}
