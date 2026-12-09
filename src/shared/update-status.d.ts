/**
 * App update state (batch AI, D3 — Orca's update-status union
 * narrowed to Manta's scope: one feed, no channels, no team
 * policies, no forced installs).
 *
 * The main process owns the checker (app-updater.ts); the
 * renderer only reads this snapshot and asks for a check or an
 * install. `supported` is false for unpackaged/dev builds and
 * when the updater module is unavailable — the surfaces then
 * stay quiet instead of pretending to check.
 */
export type UpdateStatus = {
    state: 'idle';
} | {
    state: 'checking';
    userInitiated?: boolean;
} | {
    state: 'available';
    version: string;
} | {
    state: 'not-available';
    userInitiated?: boolean;
} | {
    state: 'downloading';
    version: string;
    percent: number;
} | {
    state: 'downloaded';
    version: string;
} | {
    state: 'error';
    userInitiated?: boolean;
};
export interface UpdateSnapshot {
    supported: boolean;
    status: UpdateStatus;
}
