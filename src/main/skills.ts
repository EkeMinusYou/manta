import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { accountDir } from './accounts'
import { botDir, type BotDefinition } from './bots'

/**
 * Skill discovery for the composer's skills picker (batch F, Orca's
 * slash-menu skills section). Skills are folders with a SKILL.md,
 * discovered in the places each CLI actually reads them from — scoped
 * to the bot's own account home and bot home, never the owner's real
 * home directory (Manta's physical account separation means the real
 * `~/.claude` is a different account's files). Selecting a skill in
 * the picker inserts its invocation into the draft (Claude `/name`,
 * Codex `$name` — the spellings Orca's picker inserts); the agent
 * itself runs the skill when the message is sent.
 */

export interface SkillInfo {
  name: string
  description?: string
  /** The text the picker inserts into the draft, e.g. `/review` or `$review`. */
  invoke: string
}

function skillRoots(bot: BotDefinition): string[] {
  const account = accountDir(bot.agent, bot.account)
  const home = botDir(bot.name)
  switch (bot.agent) {
    case 'claude-code':
      return [join(account, 'skills'), join(home, '.claude', 'skills')]
    case 'codex':
      return [join(account, 'skills'), join(home, '.codex', 'skills')]
    case 'antigravity':
      return [
        join(account, '.gemini', 'antigravity-cli', 'skills'),
        join(account, '.gemini', 'skills'),
        join(home, '.gemini', 'skills')
      ]
    default:
      return []
  }
}

function parseSkillFile(
  path: string,
  fallbackName: string
): Omit<SkillInfo, 'invoke'> | null {
  let name = fallbackName
  let description: string | undefined
  try {
    const raw = readFileSync(path, 'utf8').slice(0, 4096)
    if (raw.startsWith('---')) {
      const end = raw.indexOf('\n---', 3)
      const front = end > 0 ? raw.slice(3, end) : raw.slice(3)
      for (const line of front.split('\n')) {
        const nameMatch = /^name:\s*(.+)$/.exec(line.trim())
        if (nameMatch) name = nameMatch[1].trim().replace(/^["']|["']$/g, '')
        const descMatch = /^description:\s*(.+)$/.exec(line.trim())
        if (descMatch) description = descMatch[1].trim().replace(/^["']|["']$/g, '')
      }
    }
  } catch {
    return null
  }
  return { name, ...(description ? { description } : {}) }
}

export function listSkills(bot: BotDefinition): SkillInfo[] {
  const seen = new Set<string>()
  const skills: SkillInfo[] = []
  for (const root of skillRoots(bot)) {
    if (!existsSync(root)) continue
    let entries: string[]
    try {
      entries = readdirSync(root)
    } catch {
      continue
    }
    for (const entry of entries.sort()) {
      const skillFile = join(root, entry, 'SKILL.md')
      if (!existsSync(skillFile)) continue
      const parsed = parseSkillFile(skillFile, entry)
      if (!parsed || seen.has(parsed.name)) continue
      seen.add(parsed.name)
      skills.push({
        ...parsed,
        invoke: bot.agent === 'codex' ? `$${parsed.name}` : `/${parsed.name}`
      })
    }
  }
  return skills
}
