/**
 * Composer live-Markdown line syntax (batch AM — the line model
 * behind the composer's decoration backdrop, following Orca's
 * native-chat-composer-markdown-syntax.ts; Orca is MIT-licensed,
 * Copyright (c) 2026 Lovecast Inc. — see THIRD-PARTY-NOTICES.md).
 *
 * Orca reads the draft with a Markdown parser and decorates the
 * ProseMirror document: headings, quote lines, rules, list markers,
 * task boxes, code fences, and the inline marks (strong, emphasis,
 * strike, code). Manta's composers are plain textareas — the text
 * itself must stay exactly where the caret model puts it — so this
 * module reduces the same reading to a per-line model the renderer
 * paints on a backdrop behind the (transparent-text) textarea:
 *
 * - every line gets a style (heading level, quote, rule, code, fence);
 * - a line's marker (the `###`, the `>`, the bullet, the task box)
 *   gets its own span, painted faint — Orca hides markers off the
 *   caret line, which a textarea cannot do without breaking caret
 *   mapping, so Manta paints them faint instead (BENCHMARK §38);
 * - inline marks carry their delimiter lengths so the renderer can
 *   paint delimiters faint and the content styled.
 *
 * The parser is line-based and dependency-free. It deliberately
 * covers the constructs Orca's composer decorates; anything else
 * stays plain, which is also Orca's fallback for unparseable drafts.
 */
export type ComposerLineStyle = 'plain' | 'heading1' | 'heading2' | 'heading3' | 'quote' | 'rule' | 'code' | 'fence';
export type ComposerMarkKind = 'strong' | 'emphasis' | 'strike' | 'code';
export interface ComposerMark {
    /** Span start, delimiters included. */
    from: number;
    /** Span end (exclusive), delimiters included. */
    to: number;
    /** Opening delimiter length. */
    open: number;
    /** Closing delimiter length. */
    close: number;
    kind: ComposerMarkKind;
}
export interface ComposerLine {
    style: ComposerLineStyle;
    /** Marker span (heading #'s, quote `>`, bullet, task box), if any. */
    marker?: {
        from: number;
        to: number;
    };
    /** For task lines: whether the box is checked. */
    taskChecked?: boolean;
    marks: ComposerMark[];
}
/** Inline marks on one line, code spans first (nothing nests in code). */
export declare function composerInlineMarks(line: string): ComposerMark[];
/** The full line model for a draft, fences tracked across lines. */
export declare function composerLines(text: string): ComposerLine[];
