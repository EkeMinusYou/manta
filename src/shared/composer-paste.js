"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.PASTED_TEXT_FILE_NAME = exports.PASTED_TEXT_FILE_THRESHOLD = void 0;
exports.isLongPaste = isLongPaste;
/**
 * The long-paste rule (batch AM — ported from Orca's
 * src/shared/native-chat/input/composer/native-chat-long-paste.ts;
 * Orca is MIT-licensed, Copyright (c) 2026 Lovecast Inc. — see
 * THIRD-PARTY-NOTICES.md).
 *
 * A paste this long becomes a "Pasted text" file attachment instead
 * of prompt text: a wall of pasted text in the transcript helps no
 * one, and as a file the agent can read it back in full.
 */
exports.PASTED_TEXT_FILE_THRESHOLD = 32 * 1024;
/** Orca's file name for a long paste turned attachment. */
exports.PASTED_TEXT_FILE_NAME = 'Pasted text.txt';
/** A paste at or over the threshold (chars or UTF-8 bytes) is long. */
function isLongPaste(text, threshold = exports.PASTED_TEXT_FILE_THRESHOLD) {
    return text.length >= threshold || new TextEncoder().encode(text).length >= threshold;
}
