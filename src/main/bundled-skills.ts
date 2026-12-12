import { createHash, randomUUID } from 'node:crypto'
import {
  lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync
} from 'node:fs'
import { dirname, join } from 'node:path'
import type { AgentKind } from './bots'

export const DISABLED_DIR = '.disabled'

// Account and legacy bot roots retain precedence. Only the last root receives
// discovery stubs. Workers in project folders use the CLI guide directly.
export function skillRoots(agent: AgentKind, account: string, home: string): string[] {
  const shared = join(home, '.agents', 'skills')
  switch (agent) {
    case 'claude-code':
      return [join(account, 'skills'), join(home, '.claude', 'skills')]
    case 'codex':
      return [join(account, 'skills'), join(home, '.codex', 'skills'), shared]
    case 'antigravity':
      return [
        join(account, '.gemini', 'antigravity-cli', 'skills'),
        join(account, '.gemini', 'skills'),
        join(home, '.gemini', 'skills'),
        shared
      ]
    default:
      return []
  }
}

function digest(text: string): string {
  return createHash('sha256').update(text.replace(/\r\n?/g, '\n')).digest('hex')
}

function entry(path: string) {
  return lstatSync(path, { throwIfNoEntry: false })
}

export function hasBundledBotGuide(script: string, root: string, name: string): boolean {
  const cli = dirname(script)
  const bundle = join(cli, 'skills', name)
  const folder = join(root, name)
  const stub = join(folder, 'SKILL.md')
  try {
    if (![dirname(root), root, folder].every(dir => entry(dir)?.isDirectory())) return false
    const stat = entry(stub)
    if (!stat?.isFile() || stat.nlink !== 1 || stat.size > 65536) return false
    const required = [
      script, join(cli, 'skills.mjs'), join(cli, 'skills', 'released-digests.json'),
      join(bundle, 'GUIDE.md'), join(bundle, 'references', 'bots.md'),
      join(bundle, 'references', 'automations.md')
    ]
    return required.every(path => entry(path)?.isFile()) &&
      readFileSync(stub).equals(readFileSync(join(bundle, 'SKILL.md')))
  } catch {
    return false
  }
}

function directory(path: string): boolean {
  if (!entry(path)) mkdirSync(path, { mode: 0o700 })
  return entry(path)?.isDirectory() === true
}

function publish(folder: string, stub: string, released: string[]): void {
  const file = join(folder, 'SKILL.md')
  if (!entry(folder)) {
    mkdirSync(folder, { mode: 0o700 })
    writeFileSync(file, stub, { flag: 'wx', mode: 0o600 })
    return
  }
  // Unknown folders (including empty ones), links, additional files and
  // local edits stay with their owners. Never adopt a name alone.
  if (!entry(folder)?.isDirectory() || readdirSync(folder).length !== 1) return
  const stat = entry(file)
  if (!stat?.isFile() || stat.nlink !== 1 || stat.size > 65536) return
  const before = readFileSync(file, 'utf8')
  const previous = digest(before)
  if (previous === digest(stub) || !released.includes(previous)) return
  const temp = join(folder, '.' + randomUUID())
  writeFileSync(temp, stub, { flag: 'wx', mode: 0o600 })
  try {
    if (entry(file)?.ino === stat.ino && readFileSync(file, 'utf8') === before) renameSync(temp, file)
  } finally {
    if (entry(temp)) unlinkSync(temp)
  }
}

export function syncBundledSkills(
  script: string, home: string, roots: string[], disabled: readonly string[]
): void {
  const target = roots.at(-1)
  if (!target || !entry(home)?.isDirectory() || dirname(dirname(target)) !== home) return
  const parent = entry(dirname(target))
  if (parent && !parent.isDirectory()) return
  if (!entry(script)?.isFile() || !entry(join(dirname(script), 'skills.mjs'))?.isFile()) return
  const source = join(dirname(script), 'skills')
  const index = JSON.parse(readFileSync(join(source, 'released-digests.json'), 'utf8'))
  const reserved = new Set(disabled)
  for (const root of roots) {
    for (const spot of [root, join(root, DISABLED_DIR)]) {
      const dir = entry(spot)
      if (!dir) continue
      if (!dir.isDirectory()) return
      for (const item of readdirSync(spot, { withFileTypes: true })) {
        const folder = item.name
        if (spot !== target) reserved.add(folder)
        if (!item.isDirectory()) continue
        const file = join(spot, folder, 'SKILL.md')
        const stat = entry(file)
        if (!stat?.isFile() || stat.size > 65536) continue
        const declared = parseSkillFile(file, folder)?.name
        if (declared && (spot !== target || declared !== folder)) reserved.add(declared)
      }
    }
  }
  for (const [name, releases] of Object.entries(index)) {
    if (!/^manta-[a-z0-9-]+$/.test(name) || reserved.has(name) || !Array.isArray(releases)) continue
    try {
      const stub = readFileSync(join(source, name, 'SKILL.md'), 'utf8')
      if (!releases.includes(digest(stub)) || !entry(join(source, name, 'GUIDE.md'))?.isFile()) continue
      if (directory(dirname(target)) && directory(target)) publish(join(target, name), stub, releases)
    } catch {
      // A collision or incomplete bundle must not prevent other skills or the session starting.
    }
  }
}

export function parseSkillFile(
  path: string,
  fallbackName: string
): { name: string; description?: string } | null {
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
