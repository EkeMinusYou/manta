import { constants } from 'node:fs'
import { lstat, open, realpath } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { setupSuggestionRoot } from './projects'

export type SetupSuggestion =
  | { status: 'found'; command: string; source: string }
  | { status: 'none' | 'conflict' | 'unavailable' }

const locks = [
  ['pnpm-lock.yaml', 'pnpm'],
  ['bun.lock', 'bun'],
  ['bun.lockb', 'bun'],
  ['yarn.lock', 'yarn'],
  ['package-lock.json', 'npm'],
  ['npm-shrinkwrap.json', 'npm']
] as const
const limit = 256 * 1024

// Darwin's O_NOFOLLOW_ANY (sys/fcntl.h) also rejects swapped parent links.
const noLinks = process.platform === 'darwin' ? 0x20000000 : constants.O_NOFOLLOW

async function manifest(root: string): Promise<unknown> {
  const path = join(root, 'package.json')
  const stat = await lstat(path)
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > limit) return null
  const file = await open(path, constants.O_RDONLY | noLinks | constants.O_NONBLOCK)
  try {
    const current = await file.stat()
    if (!current.isFile() || current.nlink !== 1 || current.dev !== stat.dev ||
        current.ino !== stat.ino || current.size !== stat.size) return null
    const bytes = Buffer.alloc(stat.size + 1)
    const { bytesRead } = await file.read(bytes, 0, bytes.length, 0)
    if (bytesRead !== stat.size) return null
    return JSON.parse(bytes.toString('utf8', 0, bytesRead))
  } finally {
    await file.close()
  }
}

export async function suggestProjectSetup(name: string): Promise<SetupSuggestion> {
  const none = { status: 'none' } as const
  const path = setupSuggestionRoot(name)
  if (!path) return none
  try {
    const root = resolve(path)
    if (await realpath(root) !== root) return none
    const pkg = await manifest(root)
    if (!pkg || typeof pkg !== 'object' || Array.isArray(pkg)) return none
    const field = 'packageManager' in pkg ? pkg.packageManager : null
    // Only constants can become shell input. Never import scripts or versions.
    if (typeof field === 'string' && Buffer.byteLength(field) <= 65536) {
      const value = field.trim().toLowerCase()
      const match = locks.find(([, manager]) => value.startsWith(manager + '@'))
      if (match) return { status: 'found', command: match[1] + ' install', source: 'package.json · packageManager' }
    }
    const managers = new Set<string>()
    const sources: string[] = []
    for (const [filename, manager] of locks) {
      const info = await lstat(join(root, filename)).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error
        return null
      })
      if (!info) continue
      if (!info.isFile() || info.nlink !== 1) return none
      managers.add(manager)
      sources.push(filename)
    }
    if (managers.size > 1) return { status: 'conflict' }
    return {
      status: 'found',
      command: (managers.values().next().value ?? 'npm') + ' install',
      source: sources.join(', ') || 'package.json'
    }
  } catch (error) {
    return error instanceof SyntaxError || (error as NodeJS.ErrnoException).code === 'ENOENT'
      ? none : { status: 'unavailable' }
  }
}
