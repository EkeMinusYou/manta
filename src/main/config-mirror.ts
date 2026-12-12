import { t } from './i18n'
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { accountDir, writeJsonFileAtomic, type AccountDefinition } from './accounts'
import type { AgentKind } from './bots'
import { stripBom } from '../shared/text-truncate'

/**
 * Config inheritance (batch L, docs finding F3): a Manta account home
 * no longer starts as a blank slate. Orca mirrors the owner's real
 * agent config into its managed account homes — for Codex,
 * `syncSystemConfigIntoManagedCodexHome` copies the system
 * `~/.codex/config.toml` into the managed home and keeps "the last
 * successfully synced settings until the source is healthy again",
 * surfacing a visible Accounts warning while the source is broken
 * (codex-accounts/managed-homes/codex-config-mirror.ts,
 * codex/configuration/settings/codex-config-mirror.ts). For Claude,
 * profile provisioning syncs `settings.json` and shares the owner's
 * authored content, while credential stores are on the runtime-state
 * exclusion list and are NEVER shared
 * (claude-accounts/profiles/setup/claude-profile-provisioning.ts:
 * `.credentials.json` is excluded; the Keychain is not a file at all).
 *
 * Manta's translation, per provider:
 * - codex: `config.toml` from the real Codex home, verbatim.
 * - claude-code: `settings.json` plus the authored content entries
 *   `CLAUDE.md`, `commands/`, `agents/`, `skills/` from the real
 *   Claude home. `.claude.json` is NOT mirrored: it carries the real
 *   login's identity record (oauthAccount), and an account's own
 *   login must stay its own (DESIGN.md §2) — a recorded narrowing of
 *   Orca's profile state copy, which exists for same-person profile
 *   swaps, not for separated accounts.
 * - antigravity: Orca seeds the owner's rules and skills into the
 *   home it owns for agy (antigravity-chat-user-skills.ts); Manta
 *   mirrors `GEMINI.md` (the user rules file) the same way. agy's
 *   `settings.json` is deliberately NOT mirrored: in Manta it is the
 *   sign-in method projection (agy-auth.ts), and the real home's
 *   copy could fight it.
 *
 * Sync points: account creation, an explicit refresh (the account
 * card's button / `accounts:refreshConfig`), and a boot pass over
 * every account. The mirror never touches credential files, and a
 * broken source never overwrites a good mirror: the previous copy
 * stays and the account carries a warning until the source is
 * healthy again (Orca's health semantics). The state lives in
 * `<account>/config-sync.json` — a Manta bookkeeping file the CLIs
 * do not read.
 */

export interface ConfigSyncState {
  provider: AgentKind
  /** When the last sync pass ran, ISO. */
  syncedAt: string
  /** What the last pass copied (entry names), empty when nothing was there. */
  mirrored: string[]
  /**
   * The health warning to show on the account card, or null when the
   * source is healthy (or simply absent with nothing mirrored yet).
   */
  warning: string | null
}

interface MirrorEntry {
  /** Name inside both homes. */
  name: string
  kind: 'file' | 'dir'
  /** A broken source of this entry fails the whole sync (codex's config). */
  required?: boolean
  /** Contents must parse as this format for the mirror to count as healthy. */
  format?: 'toml' | 'json'
}

const MIRROR_SETS: Record<AgentKind, MirrorEntry[]> = {
  codex: [{ name: 'config.toml', kind: 'file', required: true, format: 'toml' }],
  'claude-code': [
    { name: 'settings.json', kind: 'file', format: 'json' },
    { name: 'CLAUDE.md', kind: 'file' },
    { name: 'commands', kind: 'dir' },
    { name: 'agents', kind: 'dir' },
    { name: 'skills', kind: 'dir' }
  ],
  'opencode-go': [],
  antigravity: [{ name: 'GEMINI.md', kind: 'file' }]
}

/**
 * The owner's real config home for a provider — the source of the
 * mirror. The app process itself is never redirected (only agent
 * children get accountEnv), so homedir() is the real home; an
 * explicit CLAUDE_CONFIG_DIR / CODEX_HOME in the app's own
 * environment is the owner's own choice of real home and wins.
 */
export function realConfigHome(provider: AgentKind): string {
  switch (provider) {
    case 'claude-code':
      return process.env['CLAUDE_CONFIG_DIR'] ?? join(homedir(), '.claude')
    case 'codex':
      return process.env['CODEX_HOME'] ?? join(homedir(), '.codex')
    case 'opencode-go':
      return join(homedir(), '.config', 'opencode')
    case 'antigravity':
      return join(homedir(), '.gemini')
  }
}

function statePath(provider: AgentKind, name: string): string {
  return join(accountDir(provider, name), 'config-sync.json')
}

export function readConfigSyncState(
  provider: AgentKind,
  name: string
): ConfigSyncState | null {
  const file = statePath(provider, name)
  if (!existsSync(file)) return null
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as ConfigSyncState
    if (parsed.provider !== provider) return null
    return {
      provider,
      syncedAt: typeof parsed.syncedAt === 'string' ? parsed.syncedAt : '',
      mirrored: Array.isArray(parsed.mirrored) ? parsed.mirrored : [],
      warning: typeof parsed.warning === 'string' ? parsed.warning : null
    }
  } catch {
    return null
  }
}

/**
 * A light structural check that a source file is not broken: JSON
 * must parse; TOML must at least not be empty/binary garbage (Manta
 * carries no TOML parser; the check is the same "is it readable
 * text" gate Orca's definitive-absence read applies before its own
 * parse — a config the CLI itself rejects still surfaces through
 * real failures, never through this mirror).
 */
function sourceLooksBroken(entry: MirrorEntry, raw: Buffer): string | null {
  if (entry.format === 'json') {
    try {
      // A BOM-prefixed settings.json is valid to the CLI that owns
      // it, so it is not "broken" here either (Orca 3fd922cff).
      JSON.parse(stripBom(raw.toString('utf8')))
      return null
    } catch {
      return t('JSON として読めません')
    }
  }
  if (entry.format === 'toml') {
    const text = raw.toString('utf8')
    if (text.includes('\u0000')) return t('テキストとして読めません')
  }
  return null
}

/**
 * Run one mirror pass for an account and record the outcome. Never
 * throws: a sync failure is a warning on the account, not an app
 * failure (Orca's safeSync shape). Returns the recorded state.
 */
export function syncAccountConfig(
  provider: AgentKind,
  name: string
): ConfigSyncState {
  const sourceHome = realConfigHome(provider)
  const targetHome = accountDir(provider, name)
  const previous = readConfigSyncState(provider, name)
  const mirrored: string[] = []
  let warning: string | null = null

  for (const entry of MIRROR_SETS[provider]) {
    const source = join(sourceHome, entry.name)
    const target = join(targetHome, entry.name)
    if (!existsSync(source)) {
      // Absent source: nothing to mirror. It becomes a health
      // warning only when an earlier pass DID mirror this entry —
      // the source went away under a live mirror (Orca: "keeps the
      // last successfully synced settings until the source is
      // healthy again").
      if (previous?.mirrored.includes(entry.name) && existsSync(target)) {
        warning ??= t('元の設定ファイル（{source}）が見つからないため、前回同期した設定を使い続けています。', { source: source })
      }
      continue
    }
    try {
      if (entry.kind === 'file') {
        const raw = readFileSync(source)
        const broken = sourceLooksBroken(entry, raw)
        if (broken) throw new Error(broken)
        mkdirSync(targetHome, { recursive: true })
        // Write through the atomic shape (tmp + rename), so a crash
        // mid-copy never leaves a torn config behind.
        const tmp = `${target}.tmp-${process.pid}`
        writeFileSync(tmp, raw)
        renameSync(tmp, target)
      } else {
        if (!statSync(source).isDirectory()) continue
        cpSync(source, target, { recursive: true, force: true })
      }
      mirrored.push(entry.name)
    } catch (error) {
      // Broken source: the previous mirror (if any) stays untouched
      // and the account warns until the source is healthy again.
      const detail = error instanceof Error ? error.message : String(error)
      warning ??= t('元の設定（{source}）を同期できませんでした（{detail}）。前回同期した設定を使い続けています。', { source: source, detail: detail })
      if (previous?.mirrored.includes(entry.name)) mirrored.push(entry.name)
      if (entry.required && !existsSync(target)) {
        // Nothing mirrored and nothing to fall back on: still just
        // the warning — the account works with the CLI's defaults.
      }
    }
  }

  const state: ConfigSyncState = {
    provider,
    syncedAt: new Date().toISOString(),
    mirrored,
    warning
  }
  try {
    mkdirSync(targetHome, { recursive: true })
    writeJsonFileAtomic(statePath(provider, name), state)
  } catch {
    // Recording the state is bookkeeping; a failed write must not
    // fail the sync's callers.
  }
  return state
}

/** The boot/refresh pass over every account (index.ts, login end). */
export function syncAllAccountConfigs(
  accounts: Pick<AccountDefinition, 'provider' | 'name'>[]
): void {
  for (const account of accounts) {
    try {
      syncAccountConfig(account.provider, account.name)
    } catch {
      // syncAccountConfig already swallows its own failures; this is
      // belt-and-braces for the boot path.
    }
  }
}
