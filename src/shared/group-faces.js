"use strict";
/**
 * A group room's face layout (batch AU — ported verbatim from Orca's
 * src/shared/bots/bot-group-face-layout.ts; Orca is MIT-licensed,
 * Copyright (c) 2026 Lovecast Inc. — see THIRD-PARTY-NOTICES.md).
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.BOT_GROUP_TAB_FACE = exports.BOT_GROUP_FACE_GAP = exports.BOT_GROUP_FACE_SLOT = void 0;
exports.botGroupFaces = botGroupFaces;
exports.botGroupTabFaces = botGroupTabFaces;
/** Side of the bot avatar slot a group's faces fill, in px; names line up with bot rows. */
exports.BOT_GROUP_FACE_SLOT = 28;
/** Clear gap cut around an overlapping face, in px. */
exports.BOT_GROUP_FACE_GAP = 1.5;
const LOOSE = {
    one: { x: 4, y: 4, size: 20, font: 11 },
    pair: [
        { x: 11, y: 0, size: 17, font: 10 },
        { x: 0, y: 10, size: 18, font: 10 }
    ],
    trio: [
        { x: 14, y: 0, size: 14, font: 8 },
        { x: 0, y: 3, size: 15, font: 9 },
        { x: 5, y: 15, size: 13, font: 8 }
    ]
};
/** Equal faces that reach every edge of the slot: the phone's rows, beside square bot pictures. */
const FILLED = {
    one: { x: 2, y: 2, size: 24, font: 13 },
    pair: [
        { x: 10, y: 0, size: 18, font: 10 },
        { x: 0, y: 10, size: 18, font: 10 }
    ],
    trio: [
        { x: 12, y: 0, size: 16, font: 9 },
        { x: 0, y: 0, size: 16, font: 9 },
        { x: 6, y: 12, size: 16, font: 9 }
    ]
};
/** A group's circles, back to front: every member up to three; past that two faces and a "+N" circle.
 *  `scale` sizes the row's 28px picture for a larger slot. */
function botGroupFaces(members, keyOf, scale = 1, filled = false) {
    const { one, pair, trio } = filled ? FILLED : LOOSE;
    const [first, second, third] = members;
    if (!first) {
        return [];
    }
    const at = (spot, face, key) => ({
        key,
        face,
        x: spot.x * scale,
        y: spot.y * scale,
        size: spot.size * scale,
        font: spot.font * scale
    });
    if (!second) {
        return [at(one, { member: first }, keyOf(first))];
    }
    if (!third) {
        return [
            at(pair[0], { member: second }, keyOf(second)),
            at(pair[1], { member: first }, keyOf(first))
        ];
    }
    return [
        at(trio[0], { member: second }, keyOf(second)),
        at(trio[1], { member: first }, keyOf(first)),
        members.length === 3
            ? at(trio[2], { member: third }, keyOf(third))
            : at({ ...trio[2], font: trio[2].font - 1 }, { more: members.length - 2 }, 'more')
    ];
}
/** Size of one face in a group's tab icon, in px: a bot tab's avatar size. */
exports.BOT_GROUP_TAB_FACE = 12;
const TAB_FACE_STEP = 8;
/** A group's tab icon, back to front: its first two members side by side, the first in front. */
function botGroupTabFaces(members, keyOf) {
    const shown = members.slice(0, 2);
    return shown
        .map((member, index) => ({
        key: keyOf(member),
        face: { member },
        x: index * TAB_FACE_STEP,
        y: 0,
        size: exports.BOT_GROUP_TAB_FACE,
        font: 7
    }))
        .slice()
        .reverse();
}
