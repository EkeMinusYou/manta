/** How many of `total` rows show under `limit`; when only one would hide, it shows instead. */
export declare function shownRowCount(total: number, limit: number): number;
/** A list cut to `limit` (rows `keep` picks stay past it), and how many rows its "Show N more"
 *  stands for: never 1, since that row shows instead. */
export declare function visibleWithOverflow<T>(items: readonly T[], limit: number, keep?: (item: T) => boolean): {
    visible: T[];
    hiddenCount: number;
};
