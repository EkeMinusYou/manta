"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.SIDEBAR_HEADER_FOLD_REVEAL_CLASS = exports.SIDEBAR_HEADER_REVEAL_ON_HOVER_CLASS = void 0;
/**
 * Sidebar section-header reveal-on-hover classes (batch AW, SW-10;
 * ported from Orca's sidebar-header-reveal.ts, MIT).
 *
 * A header control hidden until its header row (the
 * `group/sidebar-header` element) is hovered or the control holds
 * focus. Opacity only (no pointer-events toggle), so slots keep
 * their width and stay clickable for keyboard and automation;
 * devices without hover (the `can-hover` variant gates on
 * `@media (hover: hover)`) always see the controls. A control whose
 * menu or panel is open pins itself visible with
 * `can-hover:opacity-100`.
 */
exports.SIDEBAR_HEADER_REVEAL_ON_HOVER_CLASS = 'transition-opacity can-hover:opacity-0 can-hover:group-hover/sidebar-header:opacity-100 can-hover:focus-within:opacity-100';
/**
 * The fold-family reveal (Orca's fold chevron + collapse-all share
 * one trigger so they always show together): header hover, keyboard
 * focus anywhere in the header, or a pinned fold control. Manta's
 * Bots fold is its section label itself (always visible); the
 * collapse-all button carries this class.
 */
exports.SIDEBAR_HEADER_FOLD_REVEAL_CLASS = 'can-hover:opacity-0 can-hover:group-hover/sidebar-header:opacity-100 can-hover:group-has-[:focus-visible]/sidebar-header:opacity-100 can-hover:group-has-[[data-sidebar-fold-pinned]]/sidebar-header:opacity-100';
