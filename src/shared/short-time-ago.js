"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.formatShortTimeAgo = formatShortTimeAgo;
exports.formatElapsedDuration = formatElapsedDuration;
/**
 * Batch AK: Orca's compact relative-time format (its
 * formatShortTimeAgo): "now" under a minute, then 5m / 3h / 2d — the
 * form the bot rows and chat-tree rows carry on their name line. The
 * renderer localizes the "now" word through the i18n catalog; the
 * numeric forms are locale-neutral in Orca (its ja UI shows the same
 * latin forms, with 今 for "now").
 */
function formatShortTimeAgo(at, now, nowWord) {
    const diff = Math.max(0, now - at);
    const minutes = Math.floor(diff / 60_000);
    if (minutes < 1) {
        return nowWord;
    }
    if (minutes < 60) {
        return `${minutes}m`;
    }
    const hours = Math.floor(minutes / 60);
    if (hours < 24) {
        return `${hours}h`;
    }
    return `${Math.floor(hours / 24)}d`;
}
/**
 * Batch AK: Orca's worker-duration format for a running tree row
 * (its formatNativeChatDuration): under a minute shows seconds, then
 * compact m / h / d forms.
 */
function formatElapsedDuration(startedAt, now) {
    const diff = Math.max(0, now - startedAt);
    const seconds = Math.floor(diff / 1000);
    if (seconds < 60) {
        return `${seconds}s`;
    }
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) {
        return `${minutes}m`;
    }
    const hours = Math.floor(minutes / 60);
    if (hours < 24) {
        return `${hours}h`;
    }
    return `${Math.floor(hours / 24)}d`;
}
