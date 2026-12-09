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
export declare const BOT_ITEM_COMMENT_FILE_MAX_COUNT = 10;
/** An image on a comment: a staged attachment in the bot's folder, named and sized by the host. */
export interface BotItemCommentImage {
    path: string;
    name: string;
    bytes: number;
}
/** A `commented` event's images, dropping any entry a damaged record shaped otherwise (Orca's reader). */
export declare function botItemCommentImages(data: Record<string, unknown>): BotItemCommentImage[];
/**
 * A file reference in comment text (Orca's
 * formatNativeChatFileReference, verbatim): `@path`, quoted when
 * the path would not survive bare.
 */
export declare function formatItemFileReference(filePath: string): string;
/** One attachment row as the staging intake hands it over (SessionAttachment's shape). */
export interface ItemCommentAttachmentRow {
    path: string;
    name: string;
    mimeType: string;
}
/**
 * Whether a staged row is one of the comment's images. The house
 * rule (attachments.ts isImageAttachment): an image MIME, SVG
 * excluded — an SVG is a document, not a picture, and rides as a
 * file reference like any other document.
 */
export declare function isItemCommentImage(row: ItemCommentAttachmentRow): boolean;
/** Split staged rows into the comment's images and its text-riding files, order kept. */
export declare function partitionItemCommentAttachments(rows: readonly ItemCommentAttachmentRow[]): {
    images: ItemCommentAttachmentRow[];
    files: ItemCommentAttachmentRow[];
};
