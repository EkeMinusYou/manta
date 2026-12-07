/**
 * Link previews (batch AI, D1 — ported from Orca's
 * native-chat-web-link-preview.ts and
 * native-chat-hover-preview-cache.ts; Orca is MIT-licensed,
 * Copyright (c) 2026 Lovecast Inc. — see THIRD-PARTY-NOTICES.md).
 *
 * The renderer side of the peek: which URLs may preview at all,
 * and a cache with Orca's budgets (fresh 10 minutes, 200 entries,
 * 20 MB of data URLs). The fetch itself runs in the main process
 * (guarded, cached again there); this layer only avoids asking
 * twice. Orca's runtime-environment routing has no Manta
 * counterpart (no relay), so every preview is local.
 */
import { linkPreviewSize, type LinkPreview } from '@shared/link-preview'

// Hosts only reachable on the user's own network never get a card; main refuses them anyway.
const PRIVATE_SUFFIXES = ['.localhost', '.local', '.internal', '.lan', '.home.arpa']

/** The http(s) URL a hover card may preview, without its fragment; null for anything else. */
export function previewableWebUrl(href: string | undefined): string | null {
  if (!href) {
    return null
  }
  let url: URL
  try {
    url = new URL(href)
  } catch {
    return null
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, '')
  if (
    (url.protocol !== 'https:' && url.protocol !== 'http:') ||
    url.username ||
    url.password ||
    !host.includes('.') ||
    /^[\d.]+$/.test(host) ||
    host.startsWith('[') ||
    PRIVATE_SUFFIXES.some((suffix) => host.endsWith(suffix))
  ) {
    return null
  }
  url.hash = ''
  return url.toString()
}

type Entry<T> = {
  promise: Promise<T | null>
  settledAt: number | null
  value?: T
  bytes: number
  /** Started before an `expire`, so its answer may predate the change. */
  expired?: boolean
  accepts?: () => boolean
}

/** One request per key at a time; answers stay fresh for `freshMs`, and empty answers retry on the next open.
 * With `budget`, the oldest answers go once the cache holds more than `maxBytes`. */
export function createHoverPreviewCache<T>({
  freshMs,
  maxEntries,
  budget
}: {
  freshMs: number
  maxEntries: number
  budget?: { maxBytes: number; sizeOf: (value: T) => number }
}): {
  read: (key: string) => T | null
  load: (key: string, fetch: () => Promise<T | null>, accepts?: () => boolean) => Promise<T | null>
  /** The next load asks again, even past one already under way; `read` keeps the old answer. */
  expire: (key: string) => void
} {
  const entries = new Map<string, Entry<T>>()
  let totalBytes = 0
  const remove = (key: string): void => {
    totalBytes -= entries.get(key)?.bytes ?? 0
    entries.delete(key)
  }
  const evictOldest = (keep: string): void => {
    while (entries.size > maxEntries || (budget && totalBytes > budget.maxBytes)) {
      const oldest = entries.keys().next().value
      if (oldest === undefined || oldest === keep) {
        return
      }
      remove(oldest)
    }
  }
  return {
    read: (key) => entries.get(key)?.value ?? null,
    expire: (key) => {
      const entry = entries.get(key)
      if (entry?.settledAt != null) {
        entry.settledAt = 0
      } else if (entry) {
        entry.expired = true
      }
    },
    load: (key, fetch, accepts) => {
      const cached = entries.get(key)
      if (
        cached &&
        !cached.expired &&
        (cached.settledAt !== null || cached.accepts?.() !== false) &&
        (cached.settledAt === null || Date.now() - cached.settledAt < freshMs)
      ) {
        return cached.promise
      }
      // A reread carries the last answer and its size, so `read` keeps painting it until a new
      // one arrives and the budget still counts it meanwhile.
      const entry: Entry<T> = {
        promise: Promise.resolve(null),
        settledAt: null,
        accepts,
        value: cached?.value,
        bytes: cached?.value === undefined ? 0 : cached.bytes
      }
      const forget = (): void => {
        if (entries.get(key) !== entry) {
          return
        }
        if (entry.value === undefined) {
          remove(key)
        } else {
          // A failed reread keeps the last answer, stale, so the next load asks again.
          entry.settledAt = 0
        }
      }
      entry.promise = fetch().then(
        (value) => {
          if (accepts?.() === false) {
            forget()
            return null
          }
          if (!value) {
            forget()
          } else if (entries.get(key) === entry) {
            entry.settledAt = Date.now()
            entry.value = value
            totalBytes -= entry.bytes
            entry.bytes = budget?.sizeOf(value) ?? 0
            totalBytes += entry.bytes
            // Re-insert as newest so the budget evicts older answers, not this one.
            entries.delete(key)
            entries.set(key, entry)
            evictOldest(key)
          }
          return value
        },
        (error: unknown) => {
          forget()
          throw error
        }
      )
      remove(key)
      entries.set(key, entry)
      totalBytes += entry.bytes
      evictOldest(key)
      return entry.promise
    }
  }
}

const previews = createHoverPreviewCache<LinkPreview>({
  freshMs: 10 * 60_000,
  maxEntries: 200,
  // Preview images are kept as data URLs; bound their total, not just their count.
  budget: { maxBytes: 20 * 1024 * 1024, sizeOf: linkPreviewSize }
})

async function fetchWebLinkPreview(url: string): Promise<LinkPreview | null> {
  const result = await window.manta.getLinkPreview(url)
  return result.kind === 'page' ? result.preview : null
}

export function readCachedWebLinkPreview(url: string): LinkPreview | null {
  return previews.read(url)
}

export function loadWebLinkPreview(url: string): Promise<LinkPreview | null> {
  return previews.load(url, () => fetchWebLinkPreview(url))
}
