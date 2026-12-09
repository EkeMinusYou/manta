"use strict";
/**
 * Batch AK: the Bots section's sort/filter view, ported from Orca's
 * shared/bots/bot-sidebar-view.ts (the sidebar audit against the
 * owner's Orca screenshots). Orca's host-filter and hide-shared
 * choices ride its multi-host relay and are not part of the port —
 * Manta is single-host with no shared bots (BENCHMARK §36).
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.BOT_TREE_WORKER_CAPS = exports.DEFAULT_BOT_SIDEBAR_VIEW = exports.BOT_SIDEBAR_SORT_CHOICES = void 0;
exports.normalizeBotSidebarView = normalizeBotSidebarView;
exports.countActiveBotSidebarFilters = countActiveBotSidebarFilters;
exports.arrangeBotSidebarEntries = arrangeBotSidebarEntries;
exports.botTreeWorkerWindow = botTreeWorkerWindow;
exports.BOT_SIDEBAR_SORT_CHOICES = [
    { value: 'manual', labelKey: '手動' },
    { value: 'smart', labelKey: 'エージェントのアクティビティ' },
    { value: 'recent', labelKey: '最近' },
    { value: 'name', labelKey: '名前' }
];
exports.DEFAULT_BOT_SIDEBAR_VIEW = {
    sortBy: 'manual',
    hidePausedBots: false,
    hideSleepingBots: false,
    hideSleepingWorkers: false
};
const BOT_SIDEBAR_SORT_VALUES = exports.BOT_SIDEBAR_SORT_CHOICES.map((choice) => choice.value);
function normalizeBotSidebarView(value) {
    if (!value || typeof value !== 'object') {
        return { ...exports.DEFAULT_BOT_SIDEBAR_VIEW };
    }
    const record = value;
    return {
        sortBy: typeof record.sortBy === 'string' && BOT_SIDEBAR_SORT_VALUES.includes(record.sortBy)
            ? record.sortBy
            : exports.DEFAULT_BOT_SIDEBAR_VIEW.sortBy,
        hidePausedBots: record.hidePausedBots === true,
        hideSleepingBots: record.hideSleepingBots === true,
        hideSleepingWorkers: record.hideSleepingWorkers === true
    };
}
function countActiveBotSidebarFilters(view) {
    let count = 0;
    if (view.hidePausedBots)
        count += 1;
    if (view.hideSleepingBots)
        count += 1;
    if (view.hideSleepingWorkers)
        count += 1;
    return count;
}
function sidebarPriority(entry) {
    if (entry.attention)
        return 0;
    if (entry.unread)
        return 1;
    if (entry.working)
        return 2;
    return 3;
}
function compareText(a, b) {
    return a < b ? -1 : a > b ? 1 : 0;
}
/**
 * Orca's arrangeBotSidebarEntries: the hide filters drop rows (the
 * open bot always stays), then the chosen sort orders what is left.
 * `smart` groups by signal priority, then by recency inside a group;
 * ties everywhere fall back to the manual order, so the list never
 * reshuffles under the owner's hand.
 */
function arrangeBotSidebarEntries(bots, signals, view) {
    const visible = bots.filter((bot) => {
        const signal = signals.get(bot.name);
        if (!signal || signal.open) {
            return true;
        }
        if (view.hidePausedBots && signal.paused) {
            return false;
        }
        if (view.hideSleepingBots && signal.asleep) {
            return false;
        }
        return true;
    });
    const decorated = visible.map((bot, index) => ({
        bot,
        signal: signals.get(bot.name),
        index
    }));
    const manualOf = (entry) => entry.signal?.manualIndex ?? entry.index;
    decorated.sort((a, b) => {
        if (view.sortBy === 'name') {
            return compareText(a.bot.name, b.bot.name) || manualOf(a) - manualOf(b);
        }
        if (view.sortBy === 'recent') {
            return ((b.signal?.lastActivityAt ?? 0) - (a.signal?.lastActivityAt ?? 0) ||
                manualOf(a) - manualOf(b));
        }
        if (view.sortBy === 'smart') {
            const priority = sidebarPriority(a.signal ?? FALLBACK_SIGNAL) - sidebarPriority(b.signal ?? FALLBACK_SIGNAL);
            if (priority !== 0) {
                return priority;
            }
            return ((b.signal?.lastActivityAt ?? 0) - (a.signal?.lastActivityAt ?? 0) ||
                manualOf(a) - manualOf(b));
        }
        return manualOf(a) - manualOf(b);
    });
    return decorated.map((entry) => entry.bot);
}
const FALLBACK_SIGNAL = {
    attention: false,
    unread: false,
    working: false,
    asleep: false,
    paused: false,
    open: false,
    lastActivityAt: 0,
    manualIndex: 0
};
/**
 * Batch AK: the chat tree's worker paging, Orca's shape
 * (CHAT_TREE_CAPS in its bot-sidebar-chats-tree-model): running
 * workers always show; finished workers show 2 at first; each
 * "show more" step raises the limit by 8, and a step that would
 * leave a single worker hidden shows that one too. The label
 * counts what the next step actually adds — never the whole
 * hidden remainder (Manta previously labelled it with the total).
 */
exports.BOT_TREE_WORKER_CAPS = { finishedShown: 2, step: 8 };
function botTreeWorkerWindow(workers, isRunning, extraSteps) {
    const liveCount = workers.filter(isRunning).length;
    const limitFor = (steps) => {
        let limit = liveCount + exports.BOT_TREE_WORKER_CAPS.finishedShown + Math.max(0, steps) * exports.BOT_TREE_WORKER_CAPS.step;
        // A step that would leave exactly one worker hidden shows it too.
        if (workers.length - limit === 1) {
            limit = workers.length;
        }
        return Math.min(limit, workers.length);
    };
    const shown = workers.slice(0, limitFor(extraSteps));
    const hiddenCount = workers.length - shown.length;
    const nextStepCount = hiddenCount > 0 ? limitFor(extraSteps + 1) - shown.length : 0;
    return { shown, hiddenCount, nextStepCount };
}
