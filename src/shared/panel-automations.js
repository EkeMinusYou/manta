"use strict";
// The Bot panel's Upcoming rows (batch AR): the tidy-up built-in, the
// bot's automations as actionable cards, and waits — Orca's
// BotUpcomingSection model (bot-automation-card.ts) reduced to Manta's
// schedule store. Structural types only: the renderer's
// ScheduleSummary and the upkeep view satisfy them without imports
// from the main process.
Object.defineProperty(exports, "__esModule", { value: true });
exports.PANEL_AUTOMATION_CAP = void 0;
exports.panelAutomationRows = panelAutomationRows;
exports.visiblePanelAutomationRows = visiblePanelAutomationRows;
/** How many automation rows the panel shows before its footer. */
exports.PANEL_AUTOMATION_CAP = 5;
function rankOf(schedule) {
    if (schedule.lastRunStatus === 'failed')
        return 0;
    if (schedule.lastRunStatus === 'running')
        return 1;
    if (schedule.enabled && schedule.nextRunAt)
        return 2;
    if (schedule.enabled)
        return 3;
    return 4;
}
/**
 * The panel's automation rows in display order: the tidy-up built-in
 * first (when the bot has the upkeep model), then automations ranked
 * trouble → running → next fire → on without a next → off (stable by
 * creation inside a rank), then waits by their moment. A `once`
 * schedule still ahead of its moment is a wait, not an automation.
 */
function panelAutomationRows(schedules, upkeepOn, now) {
    const waits = [];
    const automations = [];
    for (const schedule of schedules) {
        const nextAt = schedule.nextRunAt ? Date.parse(schedule.nextRunAt) : NaN;
        if (schedule.trigger.kind === 'once' &&
            schedule.enabled &&
            schedule.lastRunStatus !== 'running' &&
            !Number.isNaN(nextAt) &&
            nextAt > now) {
            waits.push({ schedule, nextAt });
        }
        else {
            automations.push(schedule);
        }
    }
    const ordered = [...automations].sort((a, b) => {
        const rank = rankOf(a) - rankOf(b);
        if (rank !== 0)
            return rank;
        if (rankOf(a) === 2) {
            return Date.parse(a.nextRunAt) - Date.parse(b.nextRunAt);
        }
        return a.createdAt.localeCompare(b.createdAt);
    });
    const rows = [];
    if (upkeepOn !== null)
        rows.push({ kind: 'tidy-up', key: 'tidy-up', on: upkeepOn });
    for (const schedule of ordered) {
        rows.push({
            kind: 'automation',
            key: schedule.id,
            schedule,
            nextAt: schedule.nextRunAt ? Date.parse(schedule.nextRunAt) : null
        });
    }
    waits.sort((a, b) => a.nextAt - b.nextAt);
    for (const wait of waits) {
        rows.push({ kind: 'wait', key: wait.schedule.id, schedule: wait.schedule, nextAt: wait.nextAt });
    }
    return rows;
}
/**
 * The rows the panel renders: built-ins and waits always show; only
 * automation rows fold past the cap. Returns the visible rows and how
 * many automations the section holds in total (the footer's count).
 */
function visiblePanelAutomationRows(rows) {
    const automationTotal = rows.filter((row) => row.kind === 'automation').length;
    if (automationTotal <= exports.PANEL_AUTOMATION_CAP) {
        return { visible: [...rows], automationTotal, folds: false };
    }
    let kept = 0;
    const visible = rows.filter((row) => {
        if (row.kind !== 'automation')
            return true;
        kept += 1;
        return kept <= exports.PANEL_AUTOMATION_CAP;
    });
    return { visible, automationTotal, folds: true };
}
