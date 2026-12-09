/**
 * Batch AK: the Bots section's sort/filter view, ported from Orca's
 * shared/bots/bot-sidebar-view.ts (the sidebar audit against the
 * owner's Orca screenshots). Orca's host-filter and hide-shared
 * choices ride its multi-host relay and are not part of the port —
 * Manta is single-host with no shared bots (BENCHMARK §36).
 */
export declare const BOT_SIDEBAR_SORT_CHOICES: readonly [{
    readonly value: 'manual';
    readonly labelKey: '手動';
}, {
    readonly value: 'smart';
    readonly labelKey: 'エージェントのアクティビティ';
}, {
    readonly value: 'recent';
    readonly labelKey: '最近';
}, {
    readonly value: 'name';
    readonly labelKey: '名前';
}];
export type BotSidebarSort = (typeof BOT_SIDEBAR_SORT_CHOICES)[number]['value'];
export type BotSidebarView = {
    sortBy: BotSidebarSort;
    hidePausedBots: boolean;
    hideSleepingBots: boolean;
    hideSleepingWorkers: boolean;
};
export declare const DEFAULT_BOT_SIDEBAR_VIEW: BotSidebarView;
export declare function normalizeBotSidebarView(value: unknown): BotSidebarView;
export declare function countActiveBotSidebarFilters(view: BotSidebarView): number;
/** The signals Orca's arrangement reads off each bot's home state. */
export type BotSidebarSignals = {
    /** The bot needs the owner (approval, question, auth, failure…). */
    attention: boolean;
    unread: boolean;
    /** A turn is running somewhere in the bot. */
    working: boolean;
    /** Paused, or no live session and no recent activity. */
    asleep: boolean;
    paused: boolean;
    /** The bot the owner is looking at — never hidden by the filters. */
    open: boolean;
    /** The bot's last activity, for the recent sort (0 = never). */
    lastActivityAt: number;
    /** The bot's manual (stored) order. */
    manualIndex: number;
};
/**
 * Orca's arrangeBotSidebarEntries: the hide filters drop rows (the
 * open bot always stays), then the chosen sort orders what is left.
 * `smart` groups by signal priority, then by recency inside a group;
 * ties everywhere fall back to the manual order, so the list never
 * reshuffles under the owner's hand.
 */
export declare function arrangeBotSidebarEntries<T extends {
    name: string;
}>(bots: readonly T[], signals: ReadonlyMap<string, BotSidebarSignals>, view: BotSidebarView): T[];
/**
 * Batch AK: the chat tree's worker paging, Orca's shape
 * (CHAT_TREE_CAPS in its bot-sidebar-chats-tree-model): running
 * workers always show; finished workers show 2 at first; each
 * "show more" step raises the limit by 8, and a step that would
 * leave a single worker hidden shows that one too. The label
 * counts what the next step actually adds — never the whole
 * hidden remainder (Manta previously labelled it with the total).
 */
export declare const BOT_TREE_WORKER_CAPS: {
    readonly finishedShown: 2;
    readonly step: 8;
};
export type BotTreeWorkerWindow<T> = {
    shown: T[];
    hiddenCount: number;
    /** How many the next "show more" step adds (0 when nothing hides). */
    nextStepCount: number;
};
export declare function botTreeWorkerWindow<T>(workers: readonly T[], isRunning: (worker: T) => boolean, extraSteps: number): BotTreeWorkerWindow<T>;
