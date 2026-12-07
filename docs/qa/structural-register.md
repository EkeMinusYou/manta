# Structural UI register — per-use breakdowns (batch T)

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
| bot panel sections | reflected | The bot-dedicated right panel and its tabs (panel-port batch) |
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
| list filtering | reflected | Sidebar bot search (G7), settings search and find-in-chat (batch R) |

## badge

| use | disposition | note |
| --- | --- | --- |
| attention counts | reflected | Panel tab badges, dock badge (batch E) |
| unread markers | reflected | Sidebar unread weight; conversation-tab unread dots (batch T) |
| running indicators | reflected | Pulse dots and spinners on rows and tabs |
