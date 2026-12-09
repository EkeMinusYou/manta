"use strict";
// How the panel's Needs you list folds: approvals first, five rows,
// then "Show N more". Ported from Orca's
// src/shared/bots/needs-you-fold.ts (batch AR); Manta's rows carry no
// keyboard-focus key, so the fold keeps approvals and the cap only.
Object.defineProperty(exports, "__esModule", { value: true });
exports.NEEDS_YOU_CAP = void 0;
exports.needsYouFold = needsYouFold;
const list_overflow_1 = require("./list-overflow");
/** The rows a bot's Needs you list shows before "Show N more". */
exports.NEEDS_YOU_CAP = 5;
/**
 * The Needs you fold. Approvals lead and never fold, so the cap is a
 * floor: with more approvals than the cap, all of them show. Expanded
 * (or showAll) shows every row.
 */
function needsYouFold(rows, opts) {
    const ordered = [...rows].sort((a, b) => Number(b.approval) - Number(a.approval));
    const approvals = ordered.filter((row) => row.approval).length;
    if (opts.expanded || opts.showAll) {
        return {
            ordered,
            visible: new Set(ordered.map((row) => row.key)),
            hidden: 0,
            folds: ordered.length > (0, list_overflow_1.shownRowCount)(ordered.length, exports.NEEDS_YOU_CAP)
        };
    }
    const { visible, hiddenCount } = (0, list_overflow_1.visibleWithOverflow)(ordered, Math.max(exports.NEEDS_YOU_CAP, approvals), (row) => row.approval);
    return {
        ordered,
        visible: new Set(visible.map((row) => row.key)),
        hidden: hiddenCount,
        folds: hiddenCount > 0
    };
}
