/**
 * Linked skill projects (batch BN-4): the shared contract for a bot's
 * `skillProjects` list — Orca's BOT_MAX_SKILL_PROJECTS cap and the
 * settings view shape (shared/bots/bot-skill-projects.ts +
 * main/bots/bot-skill-projects.ts).
 *
 * Manta's translation: Orca links host REPO ids; Manta has no host
 * project registry — its projects are the bot's own registered folder
 * records — so the list stores project PATHS, and the candidates the
 * picker offers are the bot's registered projects (BENCHMARK §73).
 */

export const BOT_MAX_SKILL_PROJECTS = 20

export interface BotSkillProjectSkill {
  name: string
  description?: string
  /** The SKILL.md the bot reads when the skill fits (listed mode). */
  skillFile: string
}

export interface BotSkillProjectView {
  /** The stored project path (the link's identity). */
  path: string
  /** The registered project's display name, or the folder base name. */
  name: string
  /** 'missing' when the path is no longer one of the bot's projects. */
  status: 'local' | 'missing'
  /** The folder the skills were found in (.agents/skills or .claude/skills). */
  skillsDir: string | null
  skills: BotSkillProjectSkill[]
}

/** Normalize a stored skillProjects value: strings, deduped, capped. */
export function normalizeSkillProjects(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  for (const entry of raw) {
    if (typeof entry !== 'string' || !entry) continue
    if (out.includes(entry)) continue
    out.push(entry)
    if (out.length >= BOT_MAX_SKILL_PROJECTS) break
  }
  return out
}
