import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type {
  CanUseTool,
  McpServerConfig,
  Options,
  PermissionResult,
  PermissionUpdate,
  Query,
  SDKMessage,
  SDKUserMessage
} from '@anthropic-ai/claude-agent-sdk'

export type {
  CanUseTool as ClaudeCanUseTool,
  McpServerConfig as ClaudeSdkMcpServerConfig,
  Options as ClaudeSdkOptions,
  PermissionResult as ClaudePermissionResult,
  PermissionUpdate as ClaudePermissionUpdate,
  Query as ClaudeSdkQuery,
  SDKMessage as ClaudeSdkMessage,
  SDKUserMessage as ClaudeSdkUserMessage
}

/**
 * The slice of the Claude Agent SDK module Manta calls: `query`, and
 * nothing else. The real module is loaded lazily (it is ESM-only, and
 * the main bundle is CommonJS — the dynamic import below is the one
 * place that crosses that boundary), so type-only imports elsewhere
 * never pull it into the bundle.
 */
export interface ClaudeAgentSdkModule {
  query: (params: {
    prompt: string | AsyncIterable<SDKUserMessage>
    options?: Options
  }) => Query
}

type SdkLoader = () => Promise<ClaudeAgentSdkModule>

let loaderOverride: SdkLoader | null = null
let cachedModule: Promise<ClaudeAgentSdkModule> | null = null

/**
 * Driver seam: the equivalent of Orca's `queryImpl` parameter on its
 * connection opener, as a module-level injection so the VM-side
 * drivers can substitute a scripted fake SDK without the real package
 * (or a real CLI) being involved. Passing null restores the real
 * loader. Not used by the app itself.
 */
export function setClaudeAgentSdkLoader(loader: SdkLoader | null): void {
  loaderOverride = loader
  cachedModule = null
}

/** Load the Claude Agent SDK, once, on first use (Orca's lazy shape). */
export function loadClaudeAgentSdk(): Promise<ClaudeAgentSdkModule> {
  if (loaderOverride) return loaderOverride()
  cachedModule ??= import('@anthropic-ai/claude-agent-sdk').then(
    (module) => module as unknown as ClaudeAgentSdkModule
  )
  return cachedModule
}

/**
 * The user-message inbox behind one SDK query: an async iterable the
 * host pushes SDKUserMessages into as turns are sent, and the SDK
 * drains as it writes them to the CLI. Adapted from Orca's
 * claude-agent-sdk-user-message-queue (MIT — see
 * THIRD-PARTY-NOTICES.md), minus the relay/write-tracking machinery
 * Manta has no counterpart for: a push resolves nothing, because
 * Manta's journal — not the transport — is the record of what was
 * dispatched, and SessionManager already serializes sends.
 *
 * `fail` is how a dead transport tells the generator to throw (the
 * reader loop on the other side of the query sees the same failure);
 * `end` closes the generator so the SDK sees stdin EOF.
 */
export interface ClaudeUserMessageQueue {
  messages: AsyncIterable<SDKUserMessage>
  push: (message: SDKUserMessage) => void
  fail: (error: Error) => void
  end: () => void
}

export function createClaudeUserMessageQueue(): ClaudeUserMessageQueue {
  const queued: SDKUserMessage[] = []
  let wake: (() => void) | null = null
  let ended = false
  let failure: Error | null = null

  const notify = (): void => {
    const pending = wake
    wake = null
    pending?.()
  }

  const messages: AsyncIterable<SDKUserMessage> = {
    [Symbol.asyncIterator](): AsyncIterator<SDKUserMessage> {
      return {
        async next(): Promise<IteratorResult<SDKUserMessage>> {
          for (;;) {
            const message = queued.shift()
            if (message) return { done: false, value: message }
            if (failure) throw failure
            if (ended) return { done: true, value: undefined }
            await new Promise<void>((resolve) => {
              wake = resolve
            })
          }
        },
        async return(): Promise<IteratorResult<SDKUserMessage>> {
          ended = true
          notify()
          return { done: true, value: undefined }
        }
      }
    }
  }

  return {
    messages,
    push(message: SDKUserMessage): void {
      // A push after the queue closed is a send racing a teardown; the
      // session layer treats the query as gone in that state, so the
      // message has nowhere to go and is dropped rather than thrown.
      if (ended || failure) return
      queued.push(message)
      notify()
    },
    fail(error: Error): void {
      if (ended || failure) return
      failure = error
      notify()
    },
    end(): void {
      if (ended) return
      ended = true
      notify()
    }
  }
}

/**
 * Whether the account's Claude config dir holds a transcript for the
 * given provider session id — the launch-time resume validation Orca
 * performs (claudeLaunchResumesTranscript) before it lets a launch
 * resume: transcripts live at <configDir>/projects/<cwd-bucket>/<id>.jsonl,
 * and the session id is a UUID, so scanning the bucket folders for the
 * file is exact. A stored id with no transcript is one the provider
 * has forgotten (or another account's), and resuming it would fail
 * the turn; the caller drops it and starts fresh instead.
 */
export function claudeTranscriptExists(claudeConfigDir: string, sessionId: string): boolean {
  const projectsDir = join(claudeConfigDir, 'projects')
  let buckets: string[]
  try {
    buckets = readdirSync(projectsDir)
  } catch {
    return false
  }
  return buckets.some((bucket) => existsSync(join(projectsDir, bucket, `${sessionId}.jsonl`)))
}
