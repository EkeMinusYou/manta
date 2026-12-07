import { t } from './i18n'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeJsonFileAtomic } from './accounts'
import { botDir } from './bots'

/**
 * A stored "always allow" rule for one bot, in the shape of the rules
 * Claude Code itself suggests in a can_use_tool request (an addRules
 * permission update): a tool name, plus an optional rule content that
 * scopes the rule to one subject — a command for Bash, a path for the
 * file tools. A rule without ruleContent covers the whole tool.
 *
 * Rules live in the bot folder's permissions.json and are evaluated by
 * the host before prompting (see sessions.ts): a matching call is
 * allowed without asking. The file is re-read for every request, so a
 * revocation in the UI takes effect on the very next tool call.
 */
export interface PermissionRule {
  toolName: string
  ruleContent?: string
}

function rulesPath(botName: string): string {
  return join(botDir(botName), 'permissions.json')
}

function isRule(value: unknown): value is PermissionRule {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  return (
    typeof record['toolName'] === 'string' &&
    record['toolName'] !== '' &&
    (record['ruleContent'] === undefined || typeof record['ruleContent'] === 'string')
  )
}

/** The bot's stored always-allow rules; a missing or malformed file reads as none. */
export function loadPermissionRules(botName: string): PermissionRule[] {
  const file = rulesPath(botName)
  if (!existsSync(file)) return []
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as { rules?: unknown }
    if (!Array.isArray(parsed.rules)) return []
    return parsed.rules.filter(isRule).map((rule) =>
      rule.ruleContent
        ? { toolName: rule.toolName, ruleContent: rule.ruleContent }
        : { toolName: rule.toolName }
    )
  } catch {
    return []
  }
}

function savePermissionRules(botName: string, rules: PermissionRule[]): PermissionRule[] {
  writeJsonFileAtomic(rulesPath(botName), { rules })
  return rules
}

/** Add rules (duplicates by tool name + content are kept once); returns the full list. */
export function addPermissionRules(
  botName: string,
  additions: PermissionRule[]
): PermissionRule[] {
  const rules = loadPermissionRules(botName)
  for (const addition of additions) {
    if (!isRule(addition)) continue
    const rule = addition.ruleContent
      ? { toolName: addition.toolName, ruleContent: addition.ruleContent }
      : { toolName: addition.toolName }
    if (
      !rules.some(
        (existing) =>
          existing.toolName === rule.toolName && existing.ruleContent === rule.ruleContent
      )
    ) {
      rules.push(rule)
    }
  }
  return savePermissionRules(botName, rules)
}

/** Remove the rule at `index`; returns the full list afterwards. */
export function removePermissionRule(botName: string, index: number): PermissionRule[] {
  const rules = loadPermissionRules(botName)
  if (index < 0 || index >= rules.length) return rules
  rules.splice(index, 1)
  return savePermissionRules(botName, rules)
}

/**
 * The string a rule's content is matched against for a tool call: the
 * command for Bash, the file path for the file tools, and so on. Tools
 * without a single obvious subject return null — a content-scoped rule
 * can never match them (a tool-wide rule still can).
 */
export function ruleSubject(
  toolName: string,
  input: Record<string, unknown>
): string | null {
  const pick = (key: string): string | null =>
    typeof input[key] === 'string' && input[key] !== '' ? (input[key] as string) : null
  switch (toolName) {
    case 'Bash':
      return pick('command')
    case 'Read':
    case 'Write':
    case 'Edit':
    case 'NotebookEdit':
      return pick('file_path')
    case 'WebFetch':
      return pick('url')
    case 'WebSearch':
      return pick('query')
    case 'Glob':
    case 'Grep':
      return pick('pattern')
    default:
      return null
  }
}

/**
 * Whether a stored rule covers this call. Matching is deliberately
 * conservative, mirroring Claude Code's own rule semantics: the tool
 * name must be equal; a content rule matches its subject exactly, or as
 * a prefix when the content ends with the `:*` wildcard marker.
 */
export function ruleMatches(
  rule: PermissionRule,
  toolName: string,
  input: Record<string, unknown>
): boolean {
  if (rule.toolName !== toolName) return false
  if (!rule.ruleContent) return true
  const subject = ruleSubject(toolName, input)
  if (subject === null) return false
  if (rule.ruleContent.endsWith(':*')) {
    return subject.startsWith(rule.ruleContent.slice(0, -2))
  }
  return subject === rule.ruleContent
}

/** The first stored rule covering this call, if any. */
export function findMatchingRule(
  rules: PermissionRule[],
  toolName: string,
  input: Record<string, unknown>
): PermissionRule | null {
  return rules.find((rule) => ruleMatches(rule, toolName, input)) ?? null
}

/** One-line human description of a rule's scope, for the UI. */
export function ruleLabel(rule: PermissionRule): string {
  return rule.ruleContent ? `${rule.toolName}: ${rule.ruleContent}` : t('{toolName}（全体）', { toolName: rule.toolName })
}
