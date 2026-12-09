"use strict";
// Grapheme-safe text helpers (Orca daily watch 2026-12-08, from Orca's
// src/shared/text/middle-ellipsis.ts approach in v1.4.293: shortening must
// never split an emoji or an accented letter).
Object.defineProperty(exports, "__esModule", { value: true });
exports.truncateGraphemes = truncateGraphemes;
exports.stripBom = stripBom;
let segmenter;
function graphemes(text) {
    if (segmenter === undefined) {
        segmenter =
            typeof Intl.Segmenter === 'function'
                ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
                : null;
    }
    if (!segmenter)
        return Array.from(text);
    return Array.from(segmenter.segment(text), (part) => part.segment);
}
/** `text` cut to at most `max` graphemes; never splits a surrogate pair or a joined emoji. */
function truncateGraphemes(text, max) {
    if (max <= 0)
        return '';
    const parts = graphemes(text);
    return parts.length <= max ? text : parts.slice(0, max).join('');
}
/** Removes a leading UTF-8 BOM, which JSON.parse rejects. */
function stripBom(text) {
    return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}
