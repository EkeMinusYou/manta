"use strict";
// Ported from Orca (batch AI, D1 — link previews), MIT-licensed,
// Copyright (c) 2026 Lovecast Inc. See THIRD-PARTY-NOTICES.md.
// Import paths are rewritten to Manta modules; the fetch user
// agent names Manta. Behaviour is Orca's.
Object.defineProperty(exports, "__esModule", { value: true });
exports.linkPreviewSize = linkPreviewSize;
/** Characters held by a preview; data URLs are ASCII, so this tracks its memory closely. */
function linkPreviewSize(preview) {
    return [
        preview.url,
        preview.title,
        preview.description,
        preview.siteName,
        preview.imageDataUrl,
        preview.faviconDataUrl
    ].reduce((total, text) => total + (text?.length ?? 0), 0);
}
