/**
 * A group room's face layout (batch AU — ported verbatim from Orca's
 * src/shared/bots/bot-group-face-layout.ts; Orca is MIT-licensed,
 * Copyright (c) 2026 Lovecast Inc. — see THIRD-PARTY-NOTICES.md).
 */
/** Side of the bot avatar slot a group's faces fill, in px; names line up with bot rows. */
export declare const BOT_GROUP_FACE_SLOT = 28;
/** Clear gap cut around an overlapping face, in px. */
export declare const BOT_GROUP_FACE_GAP = 1.5;
export type BotGroupFace<T> = {
    key: string;
    /** A member, or how many more members the faces leave out. */
    face: {
        member: T;
    } | {
        more: number;
    };
    x: number;
    y: number;
    size: number;
    /** An emoji or initial's size in this circle, in px. */
    font: number;
};
/** A group's circles, back to front: every member up to three; past that two faces and a "+N" circle.
 *  `scale` sizes the row's 28px picture for a larger slot. */
export declare function botGroupFaces<T>(members: readonly T[], keyOf: (member: T) => string, scale?: number, filled?: boolean): BotGroupFace<T>[];
/** Size of one face in a group's tab icon, in px: a bot tab's avatar size. */
export declare const BOT_GROUP_TAB_FACE = 12;
/** A group's tab icon, back to front: its first two members side by side, the first in front. */
export declare function botGroupTabFaces<T>(members: readonly T[], keyOf: (member: T) => string): BotGroupFace<T>[];
