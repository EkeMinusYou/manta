/**
 * Batch AK: Orca's compact relative-time format (its
 * formatShortTimeAgo): "now" under a minute, then 5m / 3h / 2d — the
 * form the bot rows and chat-tree rows carry on their name line. The
 * renderer localizes the "now" word through the i18n catalog; the
 * numeric forms are locale-neutral in Orca (its ja UI shows the same
 * latin forms, with 今 for "now").
 */
export declare function formatShortTimeAgo(at: number, now: number, nowWord: string): string;
/**
 * Batch AK: Orca's worker-duration format for a running tree row
 * (its formatNativeChatDuration): under a minute shows seconds, then
 * compact m / h / d forms.
 */
export declare function formatElapsedDuration(startedAt: number, now: number): string;
