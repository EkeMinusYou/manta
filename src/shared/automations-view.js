"use strict";
// The top-level Automations view's list logic (batch AV; sweep
// SW-14): Orca's automation list filter/search (automation-list-view
// / automation-list-search) reduced to Manta's schedule store, plus
// the cross-bot run-history merge behind the 実行 tab. Structural
// types only: the renderer's BotScheduleListing /
// BotScheduleRunListing satisfy them without imports from the main
// process (the panel-automations convention).
Object.defineProperty(exports, "__esModule", { value: true });
exports.AUTOMATION_SEARCH_PROMPT_CAP = exports.EMPTY_AUTOMATION_FILTER = void 0;
exports.automationFilterCount = automationFilterCount;
exports.automationMatchesQuery = automationMatchesQuery;
exports.filterAutomationRows = filterAutomationRows;
exports.mergeScheduleRuns = mergeScheduleRuns;
exports.EMPTY_AUTOMATION_FILTER = {
    botName: null,
    status: 'all',
    lastRun: 'all'
};
/** How many filter dimensions are off their default (the button's badge). */
function automationFilterCount(filter) {
    return ((filter.botName !== null ? 1 : 0) +
        (filter.status !== 'all' ? 1 : 0) +
        (filter.lastRun !== 'all' ? 1 : 0));
}
function lastRunMatches(filter, status) {
    switch (filter) {
        case 'all':
            return true;
        case 'failed':
            return status === 'failed';
        case 'succeeded':
            return status === 'done';
        case 'never':
            return status === null;
    }
}
/**
 * Orca's search fields at Manta's scale: the name, the owning bot,
 * and the prompt's first 2,048 characters (Orca's documented cap —
 * a prompt is one turn's instruction, and the tail is not indexed).
 */
exports.AUTOMATION_SEARCH_PROMPT_CAP = 2048;
function automationMatchesQuery(listing, normalizedQuery) {
    if (!normalizedQuery)
        return true;
    const { schedule } = listing;
    return (schedule.name.toLowerCase().includes(normalizedQuery) ||
        listing.botName.toLowerCase().includes(normalizedQuery) ||
        schedule.prompt.slice(0, exports.AUTOMATION_SEARCH_PROMPT_CAP).toLowerCase().includes(normalizedQuery));
}
/**
 * The 自動化 tab's rows: the bot filter, then Orca's status/last-run
 * filter, then the search query; display order is next firing first
 * (paused and never-armed rows last), stable by creation inside a
 * group — the order the old per-bot page's groups implied, flattened.
 */
function filterAutomationRows(rows, filter, query) {
    const normalized = query.trim().toLowerCase();
    const kept = rows.filter((row) => (filter.botName === null || row.botName === filter.botName) &&
        (filter.status === 'all' ||
            (filter.status === 'enabled') === row.schedule.enabled) &&
        lastRunMatches(filter.lastRun, row.schedule.lastRunStatus) &&
        automationMatchesQuery(row, normalized));
    return kept.sort((a, b) => {
        const rank = (row) => {
            if (row.schedule.enabled && row.schedule.nextRunAt)
                return 0;
            if (row.schedule.enabled)
                return 1;
            return 2;
        };
        const byRank = rank(a) - rank(b);
        if (byRank !== 0)
            return byRank;
        const aNext = a.schedule.nextRunAt ?? '';
        const bNext = b.schedule.nextRunAt ?? '';
        if (aNext !== bNext)
            return aNext < bNext ? -1 : 1;
        if (a.schedule.createdAt !== b.schedule.createdAt) {
            return a.schedule.createdAt < b.schedule.createdAt ? -1 : 1;
        }
        return 0;
    });
}
/**
 * The 実行 tab's merge: every bot's finished/skipped firings in one
 * newest-first list. The 'corrupt' load marker is a per-file fact,
 * not a firing (its firedAt is empty), so it leaves the list and is
 * returned as a per-bot notice, the way the per-bot history surface
 * treats it.
 */
function mergeScheduleRuns(listings) {
    const runs = [];
    const corruptNotices = [];
    for (const listing of listings) {
        for (const run of listing.runs) {
            if (run.status === 'corrupt') {
                corruptNotices.push({ botName: listing.botName, detail: run.detail ?? '' });
            }
            else {
                runs.push({ botName: listing.botName, run });
            }
        }
    }
    runs.sort((a, b) => {
        if (a.run.firedAt !== b.run.firedAt)
            return a.run.firedAt < b.run.firedAt ? 1 : -1;
        if (a.botName !== b.botName)
            return a.botName < b.botName ? -1 : 1;
        return 0;
    });
    return { runs, corruptNotices };
}
