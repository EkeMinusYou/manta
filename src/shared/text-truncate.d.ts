/** `text` cut to at most `max` graphemes; never splits a surrogate pair or a joined emoji. */
export declare function truncateGraphemes(text: string, max: number): string;
/** Removes a leading UTF-8 BOM, which JSON.parse rejects. */
export declare function stripBom(text: string): string;
