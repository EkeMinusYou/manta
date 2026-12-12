import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, copyFileSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, basename, extname, join, resolve, sep } from 'node:path'
import { randomUUID } from 'node:crypto'
import { botDir } from './bots'
import { PASTED_TEXT_FILE_NAME } from '../shared/composer-paste'
import type { SessionAttachment } from './sessions'

/**
 * Composer attachments (batch F): files the owner picks in the chat
 * are copied into the bot's own folder (`attachments/` inside the bot
 * home) at pick time — the same containment as everything else a bot
 * owns. Sessions then reference the staged copies: image bytes for
 * providers that take them inline, the staged path in a note for the
 * rest, so the agent can read the file with its own tools either way.
 * Nothing outside the bot's attachments directory is ever handed to a
 * session: send-time attachment rows are re-validated against it.
 */

const MIME_BY_EXTENSION: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.json': 'application/json',
  '.csv': 'text/csv',
  '.html': 'text/html',
  '.css': 'text/css',
  '.ts': 'text/typescript',
  '.tsx': 'text/typescript',
  '.js': 'text/javascript',
  '.jsx': 'text/javascript'
}

/** 25 MB per file — a chat attachment, not a file transfer. */
export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024

export function attachmentsDir(botName: string): string {
  return join(botDir(botName), 'attachments')
}

export function mimeTypeFor(name: string): string {
  return MIME_BY_EXTENSION[extname(name).toLowerCase()] ?? 'application/octet-stream'
}

export function isImageAttachment(attachment: SessionAttachment): boolean {
  return attachment.mimeType.startsWith('image/') && attachment.mimeType !== 'image/svg+xml'
}

/** Copy a picked file into the bot's attachments directory. */
export function stageAttachmentFile(botName: string, sourcePath: string): SessionAttachment {
  const stat = statSync(sourcePath)
  if (!stat.isFile()) throw new Error(`Not a file: ${sourcePath}`)
  if (stat.size > MAX_ATTACHMENT_BYTES) {
    throw new Error(`File is too large to attach (max 25 MB): ${basename(sourcePath)}`)
  }
  const dir = attachmentsDir(botName)
  mkdirSync(dir, { recursive: true })
  const name = basename(sourcePath)
  const staged = join(dir, `${randomUUID()}-${name}`)
  copyFileSync(sourcePath, staged)
  return { name, mimeType: mimeTypeFor(name), path: staged }
}

/**
 * Stage a batch of source paths — the one intake loop behind the
 * file picker AND composer drag-and-drop (batch Y): a path that
 * fails validation (not a file, oversize, unreadable) is skipped,
 * never fatal, and the caller shows what actually attached (the
 * chips), so both intakes refuse in exactly the same way.
 */
export function stageAttachmentFiles(botName: string, sourcePaths: string[]): SessionAttachment[] {
  const staged: SessionAttachment[] = []
  for (const sourcePath of sourcePaths) {
    try {
      staged.push(stageAttachmentFile(botName, sourcePath))
    } catch {
      // Skipped — see the picker's contract above.
    }
  }
  return staged
}

/** A display name safe to show and to land on disk as-is. */
function safeAttachmentName(name: string): string {
  const cleaned = basename(name).replace(/[/\\]/g, '_').trim()
  return cleaned === '' || cleaned === '.' || cleaned === '..' ? 'pasted-file' : cleaned
}

/**
 * Stage bytes that never existed as a file the owner picked — a
 * pasted image, whose clipboard form is data, not a path (batch AM,
 * Orca's paste-to-attachment intake). Same directory, same cap, same
 * SessionAttachment shape as a picked file.
 */
export function stageAttachmentData(
  botName: string,
  name: string,
  data: Buffer
): SessionAttachment {
  if (data.length > MAX_ATTACHMENT_BYTES) {
    throw new Error(`File is too large to attach (max 25 MB): ${name}`)
  }
  const dir = attachmentsDir(botName)
  mkdirSync(dir, { recursive: true })
  const safe = safeAttachmentName(name)
  const staged = join(dir, `${randomUUID()}-${safe}`)
  writeFileSync(staged, data)
  return { name: safe, mimeType: mimeTypeFor(safe), path: staged }
}

/**
 * Stage a long paste as a text file in the bot's attachments
 * (batch AM — Orca's long-paste rule: at 32 KiB a paste becomes a
 * "Pasted text" file attachment instead of prompt text).
 */
export function stagePastedText(botName: string, text: string): SessionAttachment {
  return stageAttachmentData(botName, PASTED_TEXT_FILE_NAME, Buffer.from(text, 'utf8'))
}

/**
 * Stage bytes as a host temp file and return its path (batch AM).
 * The group-room form of the paste intakes: a room has no single bot
 * folder to stage into, and a group send journals the owner's line
 * with source paths — so a pasted file or long paste lands here and
 * the path travels like a picked file's would (each responder stages
 * its own copy from it at delivery, groups.ts).
 */
export function stageTempFile(name: string, data: Buffer): string {
  const dir = join(tmpdir(), 'manta-pastes')
  mkdirSync(dir, { recursive: true })
  const path = join(dir, `${randomUUID()}-${safeAttachmentName(name)}`)
  writeFileSync(path, data)
  return path
}

/**
 * The display names of the source paths that WOULD stage (same
 * checks as stageAttachmentFile, without copying). Group sends
 * journal the owner's line before the responders are known — the
 * room's transcript names these files, and each responder's own
 * staged copy is made from the source path at delivery time.
 */
export function attachmentSourceNames(sourcePaths: string[]): string[] {
  const names: string[] = []
  for (const sourcePath of sourcePaths) {
    try {
      const stat = statSync(sourcePath)
      if (!stat.isFile() || stat.size > MAX_ATTACHMENT_BYTES) continue
      names.push(basename(sourcePath))
    } catch {
      // Unreadable paths name nothing.
    }
  }
  return names
}

/**
 * Keep only attachment rows whose paths really are staged files of
 * this bot. The renderer echoes back what the picker returned; this
 * is the boundary that keeps a crafted row from pointing a session
 * at an arbitrary file.
 */
export function validateAttachments(
  botName: string,
  attachments: SessionAttachment[] | undefined
): SessionAttachment[] | undefined {
  if (!attachments || attachments.length === 0) return undefined
  const dir = resolve(attachmentsDir(botName)) + sep
  const kept = attachments.filter(
    (attachment) =>
      typeof attachment?.path === 'string' &&
      typeof attachment?.name === 'string' &&
      resolve(attachment.path).startsWith(dir)
  )
  return kept.length > 0 ? kept : undefined
}

/**
 * The note appended to a message's text naming its attachments and
 * where they live, for providers (and file kinds) that do not take
 * inline content: the agent reads the staged copy with its tools.
 */
export function attachmentNote(attachments: SessionAttachment[] | undefined): string {
  if (!attachments || attachments.length === 0) return ''
  const lines = attachments.map((attachment) => `- ${attachment.name}: ${attachment.path}`)
  return `\n\n[Attached files — staged copies in this bot's folder:\n${lines.join('\n')}]`
}


// Item history and persisted drafts contain paths, not a grant to read
// arbitrary files. Staging always creates a direct child of this bot.
export function checkedItemAttachments(botName: string, rows: SessionAttachment[] = []): SessionAttachment[] {
  const dir = attachmentsDir(botName)
  const unique = new Map<string, SessionAttachment>()
  for (const row of rows) {
    if (typeof row?.name !== 'string' || typeof row.path !== 'string' ||
        dirname(row.path) !== dir || lstatSync(dir).isSymbolicLink() ||
        lstatSync(botDir(botName)).isSymbolicLink()) throw new Error('Invalid item attachment')
    const stat = lstatSync(row.path)
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > MAX_ATTACHMENT_BYTES) {
      throw new Error('Invalid item attachment')
    }
    unique.set(row.path, { path: row.path, name: row.name, mimeType: mimeTypeFor(row.path) })
  }
  return [...unique.values()]
}

export function itemImageDataUrl(botName: string, path: string): string | null {
  try {
    const [row] = checkedItemAttachments(botName, [{ path, name: basename(path), mimeType: '' }])
    if (!row || !isImageAttachment(row)) return null
    const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW)
    try {
      const stat = fstatSync(fd)
      if (!stat.isFile() || stat.nlink !== 1 || stat.size > MAX_ATTACHMENT_BYTES) return null
      return 'data:' + row.mimeType + ';base64,' + readFileSync(fd).toString('base64')
    } finally {
      closeSync(fd)
    }
  } catch {
    return null
  }
}
