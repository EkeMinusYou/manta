/**
 * The used/remaining usage display mode (batch AQ; Orca's
 * shared/agent-usage/display/usage-percentage-display, ported
 * verbatim in shape). The owner's question — "使った割合かどうかは
 * 選択できるはず" — verified against Orca's source: the choice
 * EXISTS. It is a host-wide display preference, not a property of
 * any provider read: every read path yields USED percent, and this
 * module is the single place a surface turns a used percent into
 * the displayed one.
 *
 * The transform: clamp, ROUND the used percent first, then
 * complement for 'remaining' — so raw and pre-rounded inputs agree
 * (Orca #7574). Health tones never pass through here: they always
 * follow consumption (the raw used percent), whichever side the
 * owner chose to read.
 */
export type UsagePercentageDisplay = 'used' | 'remaining';
export declare const DEFAULT_USAGE_PERCENTAGE_DISPLAY: UsagePercentageDisplay;
export declare function normalizeUsagePercentageDisplay(value: unknown): UsagePercentageDisplay;
/** Clamp/round a used percent for bars and labels; non-finite reads as 0. */
export declare function clampUsedPercent(usedPercent: number): number;
export declare function getDisplayedUsagePercentage(usedPercent: number, display: UsagePercentageDisplay): number;
/** Used % at which usage turns yellow (20% or less left). */
export declare const USAGE_WARNING_PERCENT = 80;
/** Used % at which usage turns red (10% or less left). */
export declare const USAGE_URGENT_PERCENT = 90;
export type UsageHealthTone = 'healthy' | 'warning' | 'urgent';
export declare function getUsageHealthTone(usedPercent: number): UsageHealthTone;
/** Grey fill for bars outside a provider's details card, where usage stays uncolored. */
export declare const PLAIN_USAGE_BAR_CLASS = "bg-muted-foreground/40";
/**
 * 'health' colors the fill green/yellow/red by consumption (provider
 * details card only); 'plain' keeps it grey everywhere else.
 */
export type UsageBarTone = 'health' | 'plain';
export declare function usageBarClass(usedPercent: number, tone?: UsageBarTone): string;
export declare function formatCreditCount(count: number): string;
