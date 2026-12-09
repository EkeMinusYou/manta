/** How many automation rows the panel shows before its footer. */
export declare const PANEL_AUTOMATION_CAP = 5;
export interface PanelScheduleLike {
    id: string;
    enabled: boolean;
    lastRunStatus: string | null;
    nextRunAt: string | null;
    trigger: {
        kind: string;
    };
    createdAt: string;
}
export type PanelAutomationRow<S extends PanelScheduleLike> = {
    kind: 'tidy-up';
    key: 'tidy-up';
    on: boolean;
} | {
    kind: 'automation';
    key: string;
    schedule: S;
    nextAt: number | null;
} | {
    kind: 'wait';
    key: string;
    schedule: S;
    nextAt: number;
};
/**
 * The panel's automation rows in display order: the tidy-up built-in
 * first (when the bot has the upkeep model), then automations ranked
 * trouble → running → next fire → on without a next → off (stable by
 * creation inside a rank), then waits by their moment. A `once`
 * schedule still ahead of its moment is a wait, not an automation.
 */
export declare function panelAutomationRows<S extends PanelScheduleLike>(schedules: readonly S[], upkeepOn: boolean | null, now: number): PanelAutomationRow<S>[];
/**
 * The rows the panel renders: built-ins and waits always show; only
 * automation rows fold past the cap. Returns the visible rows and how
 * many automations the section holds in total (the footer's count).
 */
export declare function visiblePanelAutomationRows<S extends PanelScheduleLike>(rows: readonly PanelAutomationRow<S>[]): {
    visible: PanelAutomationRow<S>[];
    automationTotal: number;
    folds: boolean;
};
