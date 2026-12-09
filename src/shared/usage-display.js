"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.PLAIN_USAGE_BAR_CLASS = exports.USAGE_URGENT_PERCENT = exports.USAGE_WARNING_PERCENT = exports.DEFAULT_USAGE_PERCENTAGE_DISPLAY = void 0;
exports.normalizeUsagePercentageDisplay = normalizeUsagePercentageDisplay;
exports.clampUsedPercent = clampUsedPercent;
exports.getDisplayedUsagePercentage = getDisplayedUsagePercentage;
exports.getUsageHealthTone = getUsageHealthTone;
exports.usageBarClass = usageBarClass;
exports.formatCreditCount = formatCreditCount;
// Why: missing settings preserve the consumption-meter behavior (Orca #8167).
exports.DEFAULT_USAGE_PERCENTAGE_DISPLAY = 'used';
function normalizeUsagePercentageDisplay(value) {
    return value === 'used' || value === 'remaining' ? value : exports.DEFAULT_USAGE_PERCENTAGE_DISPLAY;
}
/** Clamp/round a used percent for bars and labels; non-finite reads as 0. */
function clampUsedPercent(usedPercent) {
    if (!Number.isFinite(usedPercent)) {
        return 0;
    }
    return Math.max(0, Math.min(100, Math.round(usedPercent)));
}
function getDisplayedUsagePercentage(usedPercent, display) {
    if (!Number.isFinite(usedPercent)) {
        // Why: invalid provider data must not be presented as 100% remaining capacity.
        return 0;
    }
    const boundedUsedPercent = Math.min(100, Math.max(0, usedPercent));
    // Round used before complementing so raw and pre-rounded inputs agree.
    const roundedUsedPercent = Math.round(boundedUsedPercent);
    return display === 'used' ? roundedUsedPercent : 100 - roundedUsedPercent;
}
// ---------------------------------------------------------------------------
// Bar fill tones (batch AY; Orca's usage-health-tone.ts, ported
// verbatim). A bar's fill is PLAIN — muted grey — everywhere except
// inside a provider's details card, the one surface that passes
// tone 'health' and colors the fill by consumption. Tone always
// follows the RAW used percent, whichever side the owner chose to
// display (the AQ rule); only the fill WIDTH follows the mode.
/** Used % at which usage turns yellow (20% or less left). */
exports.USAGE_WARNING_PERCENT = 80;
/** Used % at which usage turns red (10% or less left). */
exports.USAGE_URGENT_PERCENT = 90;
function getUsageHealthTone(usedPercent) {
    const used = clampUsedPercent(usedPercent);
    if (used >= exports.USAGE_URGENT_PERCENT)
        return 'urgent';
    if (used >= exports.USAGE_WARNING_PERCENT)
        return 'warning';
    return 'healthy';
}
const USAGE_BAR_HEALTH_CLASS = {
    healthy: 'bg-emerald-600 dark:bg-emerald-500',
    // Why 600 in light: yellow-500 barely separates from the light track.
    warning: 'bg-yellow-600 dark:bg-yellow-500',
    urgent: 'bg-red-500'
};
/** Grey fill for bars outside a provider's details card, where usage stays uncolored. */
exports.PLAIN_USAGE_BAR_CLASS = 'bg-muted-foreground/40';
function usageBarClass(usedPercent, tone = 'health') {
    return tone === 'plain'
        ? exports.PLAIN_USAGE_BAR_CLASS
        : USAGE_BAR_HEALTH_CLASS[getUsageHealthTone(usedPercent)];
}
// ---------------------------------------------------------------------------
// Credit counts (batch AY; Orca's credit-count-format.ts, ported
// verbatim). A credit balance is a count, never a raw decimal: the
// app-server's "61554.562883" renders as "61,555" — and only inside
// the details card's credits section.
const CREDIT_COUNT_FORMATTER = new Intl.NumberFormat(undefined, {
    maximumFractionDigits: 0
});
function formatCreditCount(count) {
    const safeCount = Number.isFinite(count) ? Math.max(0, count) : 0;
    return CREDIT_COUNT_FORMATTER.format(safeCount);
}
