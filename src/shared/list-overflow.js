"use strict";
// One rule for every "Show N more" list: a collapse never hides
// exactly one row. Ported from Orca's src/shared/list-overflow.ts
// (batch AR).
Object.defineProperty(exports, "__esModule", { value: true });
exports.shownRowCount = shownRowCount;
exports.visibleWithOverflow = visibleWithOverflow;
/** How many of `total` rows show under `limit`; when only one would hide, it shows instead. */
function shownRowCount(total, limit) {
    return total === limit + 1 ? total : Math.max(0, Math.min(total, limit));
}
/** A list cut to `limit` (rows `keep` picks stay past it), and how many rows its "Show N more"
 *  stands for: never 1, since that row shows instead. */
function visibleWithOverflow(items, limit, keep) {
    const visible = keep
        ? items.filter((item, index) => index < limit || keep(item))
        : items.slice(0, Math.max(0, limit));
    return visible.length === items.length - 1
        ? { visible: [...items], hiddenCount: 0 }
        : { visible, hiddenCount: items.length - visible.length };
}
