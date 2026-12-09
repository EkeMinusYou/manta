"use strict";
/**
 * The transcript notes a bot's memory leaves behind (batch AS;
 * SW-15/SW-16 of the 2026-12-08 sweep): the memory-updated receipt a
 * turn end leaves in its conversation, and the tidy-up line a
 * memory-upkeep run leaves in the Home Chat. Ported in shape from
 * Orca's shared/bots/bot-memory-updated-note.ts and the tidy-up note
 * of shared/bots/bot-tidy-up.ts (MIT — see THIRD-PARTY-NOTICES.md).
 *
 * Both notes ride journal entries as structured payloads next to a
 * plain-text rendering of the same line, the way Orca's journal
 * status items carry `botMemoryUpdated` / `tidyUp` beside their
 * `text`: older readers paint the text, this build paints the note.
 *
 * Manta adaptation, recorded in BENCHMARK §44: Orca derives its
 * receipt from a per-turn file snapshot diff and suppresses it when
 * another writer touched the record mid-turn or the turn was not
 * alone. Manta's receipt is built from the AJ record's own turn
 * entries (the chat + kept movements the turn end itself recorded),
 * so the note can only ever name this turn's movements and needs no
 * suppression: a row appears exactly when the record gained turn
 * entries, and not otherwise.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.botMemoryUpdatedTotal = botMemoryUpdatedTotal;
exports.botMemoryUpdatedSummary = botMemoryUpdatedSummary;
exports.botMemoryUpdatedRows = botMemoryUpdatedRows;
exports.botTidyUpNoteText = botTidyUpNoteText;
exports.readBotMemoryUpdatedNote = readBotMemoryUpdatedNote;
exports.readBotTidyUpNote = readBotTidyUpNote;
/** Every change a memory note counts, fact rows and other changes together. */
function botMemoryUpdatedTotal(note) {
    return note.added.length + note.removed.length + note.topics.length + note.otherChanges;
}
/**
 * The receipt's one-line summary (Orca's botMemoryUpdatedSummary):
 * the changed kinds enumerated while there are at most two of them
 * and nothing else moved; a plain change count otherwise.
 */
function botMemoryUpdatedSummary(note, t) {
    const parts = [];
    if (note.added.length > 0)
        parts.push(t('{count} 件追加', { count: note.added.length }));
    if (note.removed.length > 0)
        parts.push(t('{count} 件削除', { count: note.removed.length }));
    if (note.topics.length > 0)
        parts.push(t('{count} 件メモ変更', { count: note.topics.length }));
    if (note.otherChanges > 0 || parts.length > 2) {
        return t('メモリーを更新しました · {count} 件の変更', {
            count: botMemoryUpdatedTotal(note)
        });
    }
    if (parts.length === 0)
        return t('メモリーを更新しました');
    return t('メモリーを更新しました · {parts}', { parts: parts.join(t('、')) });
}
/** The receipt's expanded rows: each change once, in Orca's order. */
function botMemoryUpdatedRows(note) {
    const seen = new Map();
    const rows = (change, lines) => lines.map((text) => {
        const occurrence = (seen.get(`${change}:${text}`) ?? 0) + 1;
        seen.set(`${change}:${text}`, occurrence);
        return { change, key: `${text}:${occurrence}`, text };
    });
    return [
        ...rows('added', note.added),
        ...rows('removed', note.removed),
        ...rows('noteChanged', note.topics)
    ];
}
/** The tidy-up line's plain text (Orca's tidyUpNoteText). */
function botTidyUpNoteText(note, t) {
    return t('メモリーを整理しました · {count} 件の変更', { count: note.changes });
}
function isStringArray(value) {
    return Array.isArray(value) && value.every((entry) => typeof entry === 'string');
}
/** A journal body's memory note, or null when it carries none (Orca's noteOf rule). */
function readBotMemoryUpdatedNote(value) {
    if (typeof value !== 'object' || value === null)
        return null;
    const note = value;
    if (!isStringArray(note['added']) ||
        !isStringArray(note['removed']) ||
        !isStringArray(note['topics']) ||
        typeof note['otherChanges'] !== 'number' ||
        !Number.isInteger(note['otherChanges']) ||
        note['otherChanges'] < 0) {
        return null;
    }
    return {
        added: note['added'],
        removed: note['removed'],
        topics: note['topics'],
        otherChanges: note['otherChanges']
    };
}
/** A journal body's tidy-up note, or null when it carries none. */
function readBotTidyUpNote(value) {
    if (typeof value !== 'object' || value === null)
        return null;
    const note = value;
    return typeof note['changes'] === 'number' &&
        Number.isInteger(note['changes']) &&
        note['changes'] >= 0
        ? { changes: note['changes'] }
        : null;
}
