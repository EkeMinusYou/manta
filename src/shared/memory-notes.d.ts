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
/** What one turn changed in a bot's memory, as its receipt lists it. */
export interface BotMemoryUpdatedNote {
    /** Facts the turn end settled as new (their words, no bullet/date/source). */
    added: string[];
    /** Facts the turn end settled as gone (reworded-away words land here). */
    removed: string[];
    /** Topic files the turn changed, as `memory/<topic>` (Orca's shape). */
    topics: string[];
    /** Non-fact MEMORY.md movement the fact diff cannot say (0 or 1). */
    otherChanges: number;
}
/** What one tidy-up run leaves in the Home Chat: how much it changed. */
export interface BotTidyUpNote {
    changes: number;
}
/** The translate function both hosts pass in (main's `t`, the renderer's `translate`). */
export type MemoryNoteTranslate = (key: string, params?: Record<string, string | number>) => string;
/** Every change a memory note counts, fact rows and other changes together. */
export declare function botMemoryUpdatedTotal(note: BotMemoryUpdatedNote): number;
/**
 * The receipt's one-line summary (Orca's botMemoryUpdatedSummary):
 * the changed kinds enumerated while there are at most two of them
 * and nothing else moved; a plain change count otherwise.
 */
export declare function botMemoryUpdatedSummary(note: BotMemoryUpdatedNote, t: MemoryNoteTranslate): string;
export type BotMemoryUpdatedRow = {
    change: 'added' | 'removed' | 'noteChanged';
    /** Stable among repeated values, for a list key. */
    key: string;
    text: string;
};
/** The receipt's expanded rows: each change once, in Orca's order. */
export declare function botMemoryUpdatedRows(note: BotMemoryUpdatedNote): BotMemoryUpdatedRow[];
/** The tidy-up line's plain text (Orca's tidyUpNoteText). */
export declare function botTidyUpNoteText(note: BotTidyUpNote, t: MemoryNoteTranslate): string;
/** A journal body's memory note, or null when it carries none (Orca's noteOf rule). */
export declare function readBotMemoryUpdatedNote(value: unknown): BotMemoryUpdatedNote | null;
/** A journal body's tidy-up note, or null when it carries none. */
export declare function readBotTidyUpNote(value: unknown): BotTidyUpNote | null;
