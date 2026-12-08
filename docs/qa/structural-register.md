# Structural UI register — per-use breakdowns (batch T; extended in batch X)

Why this file exists: the Orca audits once classified **tabs**
wholesale as ADE-only ("No ADE tab strip"), because Orca's tab bar
is a workspace surface — and the one use Manta needed, switching
bot conversations, was swept into the same bucket and missed until
the owner found it by hand (2026-12-07). Structural UI elements
almost always have several uses with different dispositions; a
classification that names the element but not the use is how a
needed use gets lost.

The rule (enforced mechanically by `tools/qa/compare-orca.mjs`'s
structural audit, run by `run-all.mjs`):

- Every structural element below carries a **per-use breakdown**:
  each use with its disposition — `reflected` (Manta has it),
  `ADE-only` (the use belongs to Orca's ADE surfaces Manta does not
  have), `not-adopted` (a conscious Manta decision, reason in the
  note), or `n/a` (neither app uses the element that way).
- Any `differs-by-design` classification — in
  `docs/qa/orca-settings-parity.md` or in compare-orca's own facts —
  whose text mentions a structural element must carry a per-use
  breakdown for that element: either inline (`per-use: use =
  disposition, …` naming at least two of the element's uses, or
  `per-use: single-use — <reason>`) or a reference to this register
  (`per-use: register#<element>`). A bare element-level verdict no
  longer sticks.
- Prose audits (gap audits, alignment passes) follow the same rule
  by hand: break the element down per use first, classify second.

Dispositions are kept current by the batches that change them;
the audit fails the QA loop when a classification or the register
drifts out of shape.

## tabs

| use | disposition | note |
| --- | --- | --- |
| workspace surfaces (terminals, editors, browsers) | ADE-only | Manta has no workspace surfaces; this is the use Orca's strip is built around |
| bot conversations (home / side / group) | reflected | Batch T conversation tab bar above the chat area |
| pinned bot home slot | reflected | The main conversation is the strip's pinned first tab (batch T), as Orca pins the bot Home |
| bot face on a tab | not-adopted | Orca's strip is global (tabs of several bots side by side), so the face identifies the bot; Manta's strip is per-bot (batch T), the bot is constant, and the origin icon carries the kind instead (batch AK extension) |
| attention dot on a tab | reflected | Orca marks a tab whose conversation waits on the owner with its yellow AttentionDot; Manta's tabs show the same warning dot from the parked approval/question state, ahead of the running/unread marks (batch AK extension) |
| dividers between tabs | reflected | Thin separators that step aside around the selected pill (batch AK extension) |
| right-panel sections | reflected | The Bot panel's own tab strip (panel-port batch) |
| settings navigation | n/a | Neither app navigates settings by tabs; both use a nav list |
| tab cycling / order (Ctrl+Tab, MRU order) | ADE-only | The settings govern Orca's workspace strip; Manta's conversation strip has no cycling — revisit if the strip grows |

## status-bar

| use | disposition | note |
| --- | --- | --- |
| account usage | reflected | Batch T bottom usage strip (selected bot's account) + the Accounts-page UsageBlock |
| attention / notifications | reflected | Served by the dock badge and the needs-you surfaces (batch E), not by a status-bar segment |
| source control (git blame, branch) | ADE-only | Manta has no source-control surface |
| plugin / extension segments | ADE-only | Manta has no plugin system |
| app status (keep-awake etc.) | not-adopted | Keep-awake is a setting (batch L); the strip is usage-only by the owner's batch T request |

## sidebar

| use | disposition | note |
| --- | --- | --- |
| workspace tree | ADE-only | Orca's sidebar also carries the ADE workspace/worktree tree |
| bot navigation | reflected | The bot list sidebar |
| group navigation | reflected | The sidebar's グループ section (batch K) |
| settings navigation | reflected | The settings shell's nav sidebar |

## panel

| use | disposition | note |
| --- | --- | --- |
| bot panel sections | reflected | The bot-dedicated right panel; batch AD aligned its tabs (activity / chats) and Activity sections (state groups, automations, suggestions) with Orca, and bot settings host in-panel as a settings place |
| panel tab names (Orca's bot-page strip) | reflected | Orca's strip reads Home / Connectors / Chats / Files; Manta's two tabs carry Orca's names for the same uses — ホーム (House) and チャット — since batch AK extension (they read アクティビティ / 会話 before) |
| panel strip placement | not-adopted | Orca's strip rides the window's top bar (its custom titlebar); Manta's window title is native, so the tabs sit at the panel's own top — the same perch difference as the sidebar toggle (see titlebar) |
| panel toggle perch | reflected | Orca's toggle closes the strip's right end; Manta's rides the chat header (PanelRight) — same control, titlebar-driven perch difference |
| connectors tab (places that can reach the bot) | not-adopted | Owner decision: Manta's front door is the app chat only — no external messaging windows (DESIGN.md); Manta's MCP registry is a settings surface (tool access for the agent), not a reach channel, and is not presented as one |
| files tab (the bot workspace's file explorer) | ADE-only | Orca's bot page borrows the workspace file explorer; Manta has no file-browsing surface by design (not an editor) — the bot home is reachable from Finder and its path from the sidebar |
| people tab (shared-host access) | n/a | Orca shows it only for shared-capable hosts (relay/multi-user); Manta is single-owner local — the surface has no referent |
| ADE inspectors (diff, git, files) | ADE-only | No ADE surfaces in Manta |

## dialog

| use | disposition | note |
| --- | --- | --- |
| creation flows | reflected | New-bot dialog, group creation dialog |
| confirmations | reflected | Delete / quit confirmations (batch R toggles) |
| settings editors | reflected | Memory editor dialog (batch M), schedule editor |

## menu

| use | disposition | note |
| --- | --- | --- |
| context actions | reflected | Sidebar and panel context menus (batches F/G) |
| account actions | reflected | The chat header's account menu (login, switch, manage) |

## search

| use | disposition | note |
| --- | --- | --- |
| global / command search | ADE-only | Orca's command palette is ADE-scale; Manta has no palette |
| list filtering | reflected | Sidebar bot search (G7; batch AK: the field opens under the Bots header, matches name + purpose, Orca's no-match copy), settings search and find-in-chat (batch R) |
| sidebar-top search field (Orca's nav block) | ADE-only | The field is the palette's door (above); its bot-filter use is the Bots header search. Batch AK audited the nav block per use: the Automations row's bot-relevant destination (the cross-bot list) is reflected as a sidebar nav row into the settings shell's 自動化 page; the Tasks row opens Orca's external work-item page (GitHub/GitLab/Linear/Jira) — ADE-only, Manta's bot items live per-bot in the panel |

## badge

| use | disposition | note |
| --- | --- | --- |
| attention counts | reflected | Panel tab badges, dock badge (batch E) |
| unread markers | reflected | Sidebar unread weight; conversation-tab unread dots (batch T) |
| running indicators | reflected | Pulse dots and spinners on rows and tabs |

## split-view

| use | disposition | note |
| --- | --- | --- |
| sidebar / main split | reflected | Drag-resizable sidebar (batch M), width persisted |
| main / bot-panel split | reflected | Drag-resizable right Bot panel (batch Q) |
| editor split panes | ADE-only | Orca splits editor panes side by side; Manta has no editor |
| terminal splits | ADE-only | Orca splits terminal panes; Manta has no terminal surface |

## toast

| use | disposition | note |
| --- | --- | --- |
| transient confirmations | reflected | Sonner toasts for completed actions (batch G) |
| error surfacing | reflected | Failure toasts alongside the transcript failure rows |
| update-available prompt | not-adopted | No self-updater yet (owner decision outstanding); the toast channel itself exists |

## popover

| use | disposition | note |
| --- | --- | --- |
| account usage popover | not-adopted | Orca shows usage in a status-bar popover; Manta puts it in the bottom usage strip and the Accounts page (batch T) |
| hover cards | reflected | Sidebar bot hover card (batch W surface list) |
| quick pickers | reflected | Model / effort / account pickers anchored to their chips (batches M/N) |

## composer

| use | disposition | note |
| --- | --- | --- |
| text entry with drafts | reflected | Per-bot drafts, IME-safe entry (batch F) |
| attachments | reflected | File attachments with type/size rules (batch F; axis-1 table in the batch X result) |
| slash commands | reflected | /plan /clear /compact /fork /help /side /btw (batches F/K) |
| model / effort chips | reflected | Scoped per conversation (batches M/N) |
| queue / steer affordances | reflected | Queued-message list with steer and edit (batch F) |
| cross-bot @-mention | not-adopted | Orca can @ a bot into any chat; Manta's multi-bot surface is the group chat (batch K). Owner decision 2026-12-07: groups are sufficient — main-chat @-mention is NOT adopted. Closed. |

## titlebar

| use | disposition | note |
| --- | --- | --- |
| window controls | reflected | Native traffic lights; the app name shows per the batch R setting |
| workspace actions in the titlebar | ADE-only | Orca puts workspace controls in its titlebar; Manta's titlebar carries no actions |
| sidebar toggle in the titlebar | reflected | Batch AK: Manta's titlebar is native (no room for controls), so the toggle sits at the conversation tab bar's left edge — always visible, Cmd+B's twin. The duplicate in-sidebar app-name heading is removed (the window title names the app) |
| back / forward in the titlebar | ADE-only | Orca's arrows walk workspace history; Manta has no navigation history to walk |

## drag-and-drop

| use | disposition | note |
| --- | --- | --- |
| sidebar bot reorder | reflected | Drag reorder in the bot list (batch G; batch AK: offered only in the manual sort — computed orders are not stored, Orca's rule) |
| account reorder | reflected | Up/down + drag order on the Accounts page (batch R) |
| file drop into the composer | reflected | All three composers (main / side / group) accept OS file drops over the whole conversation surface (batch Y, X-S1): the picker's staging intake for main and side; per-responder staging from source paths for groups. Non-file drags are never claimed |
| workspace / worktree dragging | ADE-only | Orca drags workspaces and tabs between windows; Manta has neither |

## empty-state

| use | disposition | note |
| --- | --- | --- |
| first run | reflected | First-run screen when no bot exists (batch G) |
| empty lists | reflected | Bots / items / schedules empty states carry the next action |
| empty workspace | ADE-only | Orca's no-workspace state belongs to the ADE shell |

## loading

| use | disposition | note |
| --- | --- | --- |
| inline loading copy | reflected | Usage strip and model resolution show explicit 読み込み中 / unavailable states (batches M/T) |
| skeleton screens | not-adopted | Manta uses explicit loading copy instead of skeleton placeholders; the surfaces are small and local |

## os-notification

| use | disposition | note |
| --- | --- | --- |
| needs-you alerts | reflected | Per-bot opt-in OS notifications + dock badge (batch E), global pane (batch R) |
| terminal bell notifications | ADE-only | Orca notifies on terminal bell; Manta has no terminal |

## shortcuts

| use | disposition | note |
| --- | --- | --- |
| in-chat find (Cmd+F) | reflected | Batch R find-in-chat |
| fixed keybinding reference | reflected | The batch R keybindings page lists the fixed set |
| full shortcut customization | not-adopted | Orca lets the owner remap workspace shortcuts; Manta's set is small and fixed (parity §24) |
