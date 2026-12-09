/** The rows a bot's Needs you list shows before "Show N more". */
export declare const NEEDS_YOU_CAP = 5;
export type NeedsYouFoldRow = {
    key: string;
    /** Approvals sort first and are never folded away. */
    approval: boolean;
};
export type NeedsYouFold<T extends NeedsYouFoldRow> = {
    /** Every row, approvals first. Render in this order. */
    ordered: T[];
    /** The keys showing now; the rest render folded. */
    visible: ReadonlySet<string>;
    /** Rows the fold hides — what "Show N more" stands for. 0: no footer. */
    hidden: number;
    /** The list folds at all: a footer belongs under it in some state. */
    folds: boolean;
};
/**
 * The Needs you fold. Approvals lead and never fold, so the cap is a
 * floor: with more approvals than the cap, all of them show. Expanded
 * (or showAll) shows every row.
 */
export declare function needsYouFold<T extends NeedsYouFoldRow>(rows: readonly T[], opts: {
    expanded: boolean;
    showAll?: boolean;
}): NeedsYouFold<T>;
