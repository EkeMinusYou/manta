import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync
} from 'node:fs'
import { join } from 'node:path'
import { accountDir } from './accounts'
import { botDir, type BotDefinition } from './bots'
import { findProjectByPath, resolveBoundProject } from './projects'
import type {
  BotSkillProjectSkill,
  BotSkillProjectView
} from '../shared/bot-skill-projects'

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

/**
 * One skill row for the bot's Skills surface (batch K, G11 — Orca's
 * BotSkillsSection): where the skill lives decides what switching it
 * off means. A skill in the BOT's own folders is the bot's: disabling
 * moves its folder out of the scanned root (into the root's
 * `.disabled/` subfolder, which neither Manta's discovery nor the
 * agent's own scan treats as a skill), so the agent really loses it.
 * A skill in the ACCOUNT's folders is the account's own — other bots
 * and the owner's terminal agent share it — so the surface lists it
 * read-only as far as the agent's discovery goes; the bot record's
 * disabledSkills still hides it from this bot's composer picker.
 */
export interface SkillSurfaceRow extends SkillInfo {
  /** 'bot' for the bot's own folders, 'account' for the account's. */
  source: 'bot' | 'account'
  /** The folder the skill was found in (its root's child). */
  folder: string
  /** False when switched off for this bot (moved out, or record-hidden). */
  enabled: boolean
}

const DISABLED_DIR = '.disabled'

function discoverSkillRows(bot: BotDefinition): SkillSurfaceRow[] {
  const home = botDir(bot.name)
  const rows: SkillSurfaceRow[] = []
  const seen = new Set<string>()
  for (const root of skillRoots(bot)) {
    const source: 'bot' | 'account' = root.startsWith(home) ? 'bot' : 'account'
    const spots: { dir: string; enabled: boolean }[] = [
      { dir: root, enabled: true },
      { dir: join(root, DISABLED_DIR), enabled: false }
    ]
    for (const spot of spots) {
      if (!existsSync(spot.dir)) continue
      let entries: string[]
      try {
        entries = readdirSync(spot.dir)
      } catch {
        continue
      }
      for (const entry of entries.sort()) {
        if (entry === DISABLED_DIR) continue
        const folder = join(spot.dir, entry)
        const skillFile = join(folder, 'SKILL.md')
        if (!existsSync(skillFile)) continue
        const parsed = parseSkillFile(skillFile, entry)
        if (!parsed || seen.has(parsed.name)) continue
        seen.add(parsed.name)
        rows.push({
          ...parsed,
          invoke: bot.agent === 'codex' ? `$${parsed.name}` : `/${parsed.name}`,
          source,
          folder,
          enabled: spot.enabled && !(bot.disabledSkills ?? []).includes(parsed.name)
        })
      }
    }
  }
  return rows
}

/** The bot's Skills surface: every discovered skill with its state. */
export function listSkillSurface(bot: BotDefinition): SkillSurfaceRow[] {
  return discoverSkillRows(bot)
}

/**
 * Switch one of the bot's own skills on or off by moving its folder
 * between the scanned root and the root's `.disabled/` subfolder.
 * Returns the updated surface. Account-folder skills refuse: they are
 * not this bot's to move (the record-level picker hide is the bot
 * settings' separate switch — updateBotDisabledSkills).
 */
export function setBotSkillEnabled(
  bot: BotDefinition,
  name: string,
  enabled: boolean
): SkillSurfaceRow[] {
  const row = discoverSkillRows(bot).find((candidate) => candidate.name === name)
  if (!row) throw new Error(`Unknown skill: ${name}`)
  if (row.source !== 'bot') {
    throw new Error(
      `Skill "${name}" lives in the account's folders; it belongs to the account, not this bot.`
    )
  }
  const folderName = row.folder.split('/').pop()!
  const inDisabled = row.folder.includes(`/${DISABLED_DIR}/`)
  if (enabled && !inDisabled) return discoverSkillRows(bot)
  if (!enabled && inDisabled) return discoverSkillRows(bot)
  if (enabled) {
    // folder = <root>/.disabled/<name> → back to <root>/<name>.
    const root = row.folder.slice(
      0,
      row.folder.length - folderName.length - DISABLED_DIR.length - 2
    )
    renameSync(row.folder, join(root, folderName))
  } else {
    // folder = <root>/<name> → <root>/.disabled/<name>.
    const root = row.folder.slice(0, row.folder.length - folderName.length - 1)
    const disabledDir = join(root, DISABLED_DIR)
    mkdirSync(disabledDir, { recursive: true })
    renameSync(row.folder, join(disabledDir, folderName))
  }
  return discoverSkillRows(bot)
}

/**
 * Linked skill projects (batch BN-4 — Orca's bot-skill-projects.ts):
 * a linked project's skills live in `.agents/skills`, else
 * `.claude/skills`, one folder per skill with a SKILL.md. Orca loads
 * them into a per-bot symlink folder its session launches add as a
 * skills root; Manta's launches expose no additional skills-root
 * parameter, so linked skills travel the way Orca's listed agents
 * (BOT_AGENTS_LISTING_LINKED_SKILLS — antigravity among them) get
 * them: the bot's instructions carry the list, and the bot reads a
 * SKILL.md when it fits. They never enter the composer picker
 * (listSkills below is unchanged), exactly as in Orca's listed mode.
 */
const SKILL_PROJECT_FOLDERS = ['.agents', '.claude'] as const

/** One linked project's admitted skills, scanned in place. */
export function scanSkillProject(projectPath: string): {
  skillsDir: string
  skills: BotSkillProjectSkill[]
} | null {
  for (const folder of SKILL_PROJECT_FOLDERS) {
    const skillsDir = join(projectPath, folder, 'skills')
    if (!existsSync(skillsDir)) continue
    let entries: string[]
    try {
      entries = readdirSync(skillsDir)
    } catch {
      continue
    }
    const skills: BotSkillProjectSkill[] = []
    const seen = new Set<string>()
    for (const entry of entries.sort()) {
      const skillFile = join(skillsDir, entry, 'SKILL.md')
      if (!existsSync(skillFile)) continue
      const parsed = parseSkillFile(skillFile, entry)
      if (!parsed || seen.has(parsed.name)) continue
      seen.add(parsed.name)
      skills.push({
        name: parsed.name,
        ...(parsed.description ? { description: parsed.description } : {}),
        skillFile
      })
    }
    if (skills.length > 0) return { skillsDir, skills }
  }
  return null
}

/**
 * The Skills page's linked-project rows, from the same scan the
 * instructions use. Extra paths (the link picker's candidates) are
 * appended after the linked ones so the picker can show each
 * candidate's skill count from the same scan.
 */
export function listSkillProjectViews(
  bot: BotDefinition,
  extraPaths: string[] = []
): BotSkillProjectView[] {
  const viewFor = (path: string): BotSkillProjectView => {
    // A link names a registry project's folder (batch BX): the
    // registry is the resolution basis — BT's per-bot reference
    // list, which used to gate this, no longer exists.
    const registered = findProjectByPath(path)
    const scanned = registered ? scanSkillProject(path) : null
    return {
      path,
      name: registered
        ? (registered.displayName ?? registered.name)
        : (path.split('/').pop() ?? path),
      status: registered ? ('local' as const) : ('missing' as const),
      skillsDir: scanned?.skillsDir ?? null,
      skills: scanned?.skills ?? []
    }
  }
  const linked = bot.skillProjects ?? []
  const views = linked.map(viewFor)
  for (const path of extraPaths) {
    if (!linked.includes(path)) views.push(viewFor(path))
  }
  return views
}

/**
 * The project skills the bot's instructions list: the bound
 * project's skills first (batch BX — Orca's mergeBotEffectiveSkill
 * RepoIds puts the bound project's repos ahead of the bot's own
 * skillProjects), then the manual skill links', scanned in place,
 * the bot's disabled names filtered out (Orca's scanLinkedProjects
 * takes the same set). A project that is both bound and manually
 * linked lists once, in the bound position.
 */
export function linkedProjectSkillListing(
  bot: BotDefinition
): { project: string; skills: BotSkillProjectSkill[] }[] {
  const disabled = new Set(bot.disabledSkills ?? [])
  const bound = resolveBoundProject(bot)
  const paths = [
    ...(bound ? [bound.path] : []),
    ...(bot.skillProjects ?? []).filter((path) => path !== bound?.path)
  ]
  const out: { project: string; skills: BotSkillProjectSkill[] }[] = []
  for (const path of paths) {
    const registered = findProjectByPath(path)
    if (!registered) continue
    const scanned = scanSkillProject(path)
    if (!scanned) continue
    const skills = scanned.skills.filter((skill) => !disabled.has(skill.name))
    if (skills.length > 0) {
      out.push({
        project: registered.displayName ?? registered.name,
        skills
      })
    }
  }
  return out
}

export function listSkills(bot: BotDefinition): SkillInfo[] {
  const disabled = new Set(bot.disabledSkills ?? [])
  return discoverSkillRows(bot)
    .filter((row) => row.enabled && !disabled.has(row.name))
    .map(({ name, description, invoke }) => ({
      name,
      ...(description ? { description } : {}),
      invoke
    }))
}
