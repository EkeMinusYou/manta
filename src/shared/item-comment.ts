/**
 * Item comment attachments (batch AT, SW-04; Orca's bot-items
 * comment model, shared/bots/bot-items.ts + bot-item-comment-
 * attachments.ts, MIT): a comment's images ride its `commented`
 * event as { path, name, bytes } records — the file itself is a
 * committed copy in the owning bot's attachments directory, staged
 * through the composer's intake (batch F/AM), so it lives exactly
 * as long as the bot's own staged files. Every other file rides in
 * the comment text as an `@path` reference, at most
 * BOT_ITEM_COMMENT_FILE_MAX_COUNT of them per comment.
 */

/** Files besides images on one comment, as Orca's `bot reply --file` takes. */
export const BOT_ITEM_COMMENT_FILE_MAX_COUNT = 10

/** An image on a comment: a staged attachment in the bot's folder, named and sized by the host. */
export interface BotItemCommentImage {
  path: string
  name: string
  bytes: number
}

/** A `commented` event's images, dropping any entry a damaged record shaped otherwise (Orca's reader). */
export function botItemCommentImages(data: Record<string, unknown>): BotItemCommentImage[] {
  return Array.isArray(data['images'])
    ? data['images'].flatMap((image: unknown) =>
        typeof image === 'object' &&
        image !== null &&
        'path' in image &&
        typeof image.path === 'string' &&
        'name' in image &&
        typeof image.name === 'string' &&
        'bytes' in image &&
        typeof image.bytes === 'number'
          ? [{ path: image.path, name: image.name, bytes: image.bytes }]
          : []
      )
    : []
}

/**
 * A file reference in comment text (Orca's
 * formatNativeChatFileReference, verbatim): `@path`, quoted when
 * the path would not survive bare.
 */
export function formatItemFileReference(filePath: string): string {
  // A name that starts with a quote would otherwise read as a quoted reference.
  if (!/[\s@]/.test(filePath) && !/^["']/.test(filePath)) {
    return `@${filePath}`
  }
  if (!filePath.includes('"')) {
    return `@"${filePath}"`
  }
  if (!filePath.includes("'")) {
    return `@'${filePath}'`
  }
  const escaped = filePath.replace(/"/g, '\\"')
  return `@"${escaped}"`
}

/** One attachment row as the staging intake hands it over (SessionAttachment's shape). */
export interface ItemCommentAttachmentRow {
  path: string
  name: string
  mimeType: string
}

/**
 * Whether a staged row is one of the comment's images. The house
 * rule (attachments.ts isImageAttachment): an image MIME, SVG
 * excluded — an SVG is a document, not a picture, and rides as a
 * file reference like any other document.
 */
export function isItemCommentImage(row: ItemCommentAttachmentRow): boolean {
  return row.mimeType.startsWith('image/') && row.mimeType !== 'image/svg+xml'
}

/** Split staged rows into the comment's images and its text-riding files, order kept. */
export function partitionItemCommentAttachments(
  rows: readonly ItemCommentAttachmentRow[]
): { images: ItemCommentAttachmentRow[]; files: ItemCommentAttachmentRow[] } {
  const images: ItemCommentAttachmentRow[] = []
  const files: ItemCommentAttachmentRow[] = []
  for (const row of rows) {
    if (isItemCommentImage(row)) images.push(row)
    else files.push(row)
  }
  return { images, files }
}

/** A Home line explicitly addressed to an item, not an incidental PR or issue in the body. */
export function itemChatReference(text: string): number | null {
  const ref = text.match(/^\s*(?:項目\s*|item\s*)?#(\d+)(?=\s|[:：]|$)/i)
  return ref ? Number(ref[1]) : null
}
