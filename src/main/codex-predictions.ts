// Codex composer predictions (batch BP).
//
// Ported from Orca's CodexComposerPredictions (MIT — see
// THIRD-PARTY-NOTICES.md; src/main/codex/structured/turns/
// codex-composer-predictions.ts), folded to one instance per
// session: Codex has no native prompt suggestions, so after each
// finished turn the host asks the thread to sample its own guess
// at the owner's next message — but only once a reader shows
// suggestions. A finished turn nobody was reading is remembered
// and sampled when a reader returns, while the session is idle.
//
// The request runs on the session's own app-server connection,
// under the bot's own account — the physical separation Manta
// keeps everywhere: a guess is that bot's agent spending that
// bot's usage.

import { AcpRpcError } from './acp'
import {
  NO_PREDICTION,
  PREDICTION_PROMPT,
  PREDICTION_SAMPLE_TIMEOUT_MS,
  readPromptSuggestionText
} from '../shared/prompt-suggestion'

/** The slice of a Codex session the sampler drives. */
export interface CodexPredictionHost {
  /** The app-server thread id, once the session has one. */
  readonly threadId: string | null
  /** Idle and live: no turn running, not disposed, transport up. */
  isPredictionIdle(): boolean
  /** The app-server request verb (the session's peer call). */
  requestSample(params: unknown, timeoutMs: number): Promise<unknown>
  /** Deliver (or clear, with null) the session's current suggestion. */
  setPromptSuggestion(suggestion: { id: string; text: string } | null): void
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

/** Orca's readCodexTurnId: `turn.id`, falling back to a flat `turnId`. */
function readTurnId(params: unknown): string | null {
  if (!isRecord(params)) return null
  const turn = isRecord(params['turn']) ? params['turn'] : null
  return nonEmptyString(turn?.['id']) ?? nonEmptyString(params['turnId'])
}

/** Orca's readCodexTurnStatus: `turn.status`, falling back to a flat `status`. */
function readTurnStatus(params: unknown): string | null {
  if (!isRecord(params)) return null
  const turn = isRecord(params['turn']) ? params['turn'] : null
  return nonEmptyString(turn?.['status']) ?? nonEmptyString(params['status'])
}

function readSampleText(result: unknown): { id: string; text: string } | null {
  if (!isRecord(result)) return null
  const suggestion = readPromptSuggestionText(result['text'])
  const responseId = result['responseId']
  if (typeof responseId !== 'string' || !suggestion || suggestion === NO_PREDICTION) {
    return null
  }
  return { id: responseId, text: suggestion }
}

/**
 * Whether the app-server refused the sample verb itself: a JSON-RPC
 * method-not-found (-32601, Manta's established missing-verb shape),
 * or Orca's refusal shape — a -32600 whose message names an
 * 'unknown variant' (isCodexMethodRefusal). Either means this
 * server has no thread/sample (Codex before 0.164) and asking again
 * this process is pointless.
 */
function isSampleRefusal(error: unknown): boolean {
  if (!(error instanceof AcpRpcError)) return false
  if (error.code === -32601) return true
  return error.code === -32600 && error.message.includes('unknown variant')
}

/** Asks Codex for its guess at the user's next prompt after each finished turn, once a reader shows it. */
export class CodexComposerPrediction {
  private readerWanted = false
  private sourceTurnId: string | null = null
  /** A finished turn nobody was reading, sampled once a reader returns. */
  private unreadTurnId: string | null = null
  private unsupported = false

  constructor(
    private readonly host: CodexPredictionHost,
    /** The host setting, read live at sample time (Orca's deps shape). */
    private readonly enabled: () => boolean
  ) {}

  interestChanged(wanted: boolean): void {
    this.readerWanted = wanted
    if (!wanted) return
    if (this.unreadTurnId && this.host.isPredictionIdle()) {
      const turnId = this.unreadTurnId
      this.sampleForReader(turnId)
    }
  }

  /** Observe one app-server notification (the session's thread filter already ran). */
  observe(method: string, params: unknown): void {
    if (method === 'turn/started') {
      this.sourceTurnId = null
      this.unreadTurnId = null
      this.host.setPromptSuggestion(null)
      return
    }
    if (method !== 'turn/completed' || readTurnStatus(params) !== 'completed') {
      return
    }
    const turnId = readTurnId(params)
    if (turnId) {
      this.sampleForReader(turnId)
    }
  }

  private sampleForReader(turnId: string): void {
    if (this.unsupported || !this.enabled()) {
      return
    }
    if (!this.readerWanted) {
      this.unreadTurnId = turnId
      return
    }
    this.unreadTurnId = null
    this.sourceTurnId = turnId
    void this.sample(turnId)
  }

  private async sample(turnId: string): Promise<void> {
    const threadId = this.host.threadId
    if (!threadId) return
    let result: unknown
    try {
      result = await this.host.requestSample(
        {
          threadId,
          expectedTurnId: turnId,
          prompt: PREDICTION_PROMPT,
          effort: 'low',
          threadSource: 'composer_predictions',
          turnTrigger: 'composer_predictions',
          responsesapiClientMetadata: { generation_trigger: 'composer_prediction' }
        },
        PREDICTION_SAMPLE_TIMEOUT_MS
      )
    } catch (error) {
      // Codex before 0.164 has no `thread/sample`; stop asking that process.
      if (isSampleRefusal(error)) {
        this.unsupported = true
      }
      return
    }
    const suggestion = readSampleText(result)
    // A send, a new turn or a teardown since the request makes the
    // guess stale. A reader that left meanwhile still gets it: the
    // renderer keeps the latest one and restates it when a reader
    // opens the conversation.
    if (!suggestion || this.sourceTurnId !== turnId || !this.host.isPredictionIdle()) {
      return
    }
    this.host.setPromptSuggestion(suggestion)
  }
}
