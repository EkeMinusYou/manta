/** Decodes numeric references and the common named entities; any other entity stays literal. */
export declare function decodeHtmlEntities(text: string): string;
/** End of a start tag: the first `>` outside a quoted value, or -1. Only a quote right after `=` opens one. */
export declare function htmlStartTagEnd(html: string, from: number): number;
