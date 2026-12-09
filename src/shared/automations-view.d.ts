/** The schedule fields the list filter and search read. */
export interface AutomationScheduleLike {
    id: string;
    name: string;
    prompt: string;
    enabled: boolean;
    lastRunStatus: string | null;
    nextRunAt: string | null;
    createdAt: string;
}
export interface AutomationListingLike {
    botName: string;
    schedule: AutomationScheduleLike;
}
/** Orca's AutomationListFilter, minus hosts/external rows. */
export type AutomationStatusFilter = 'all' | 'enabled' | 'paused';
export type AutomationLastRunFilter = 'all' | 'failed' | 'succeeded' | 'never';
export interface AutomationListFilterState {
    /** The one bot to show; null shows every bot. */
    botName: string | null;
    status: AutomationStatusFilter;
    lastRun: AutomationLastRunFilter;
}
export declare const EMPTY_AUTOMATION_FILTER: AutomationListFilterState;
/** How many filter dimensions are off their default (the button's badge). */
export declare function automationFilterCount(filter: AutomationListFilterState): number;
/**
 * Orca's search fields at Manta's scale: the name, the owning bot,
 * and the prompt's first 2,048 characters (Orca's documented cap —
 * a prompt is one turn's instruction, and the tail is not indexed).
 */
export declare const AUTOMATION_SEARCH_PROMPT_CAP = 2048;
export declare function automationMatchesQuery(listing: AutomationListingLike, normalizedQuery: string): boolean;
/**
 * The 自動化 tab's rows: the bot filter, then Orca's status/last-run
 * filter, then the search query; display order is next firing first
 * (paused and never-armed rows last), stable by creation inside a
 * group — the order the old per-bot page's groups implied, flattened.
 */
export declare function filterAutomationRows<T extends AutomationListingLike>(rows: readonly T[], filter: AutomationListFilterState, query: string): T[];
/** The run fields the 実行 tab renders. */
export interface AutomationRunLike {
    scheduleId: string;
    name: string;
    firedAt: string;
    finishedAt?: string;
    status: string;
    detail?: string;
    threadId?: string;
    restartContinuation?: boolean;
}
export interface AutomationRunListingLike {
    botName: string;
    runs: AutomationRunLike[];
}
export interface CrossBotRun {
    botName: string;
    run: AutomationRunLike;
}
/**
 * The 実行 tab's merge: every bot's finished/skipped firings in one
 * newest-first list. The 'corrupt' load marker is a per-file fact,
 * not a firing (its firedAt is empty), so it leaves the list and is
 * returned as a per-bot notice, the way the per-bot history surface
 * treats it.
 */
export declare function mergeScheduleRuns(listings: readonly AutomationRunListingLike[]): {
    runs: CrossBotRun[];
    corruptNotices: {
        botName: string;
        detail: string;
    }[];
};
