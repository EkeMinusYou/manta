# Orca 対照チェックリスト（batch P, layer 3）

生成: 2026-12-12T00:01:01.471Z
Orca clone: `/home/hatch/src/github.com/stablyai/orca`（起動はしていない。事実はソースからの抽出）

## サイドバー

| 事実 | Orca | Manta | 判定 |
|---|---|---|---|
| Sidebar width is user-resizable and persisted | width held in the UI store with a setSidebarWidth action (drag-resizable, persisted in store) | SidebarResizeHandle + persisted sidebarWidth (batch M) | match |
| Bot list can be searched | yes — a dedicated BotSidebarSearch component | yes — sidebar search (placeholder 「ボットを検索」) | match |
| What the sidebar lists | workspace/bot navigation with a bot chats tree (BotSidebarChats, BotSidebarOlderChats) | flat bot list + グループ section; conversations live in the bot panel 会話 tab | differs-by-design |

- What the sidebar lists: Manta is a bot host only; Orca’s sidebar also carries the ADE workspace tree. Recorded in the panel-port batch. per-use: register#sidebar, register#tabs, register#panel

## チャット画面

| 事実 | Orca | Manta | 判定 |
|---|---|---|---|
| Model picker in the composer | yes — structured chats offer a picker fed by per-provider catalogs | yes — model chip fed by live resolution (batch M) | match |
| Effort (reasoning depth) picker | yes — reasoning effort is part of the agent-session options | yes — one combined pill: model + effort (+ mode while on) in a single chip menu (batch BO) | match |
| Permission mode is changeable per conversation | yes — four modes with per-conversation stickiness | yes — permission chip with four modes (batch E) | match |
| Conversation tabs above the chat area | a workspace tab bar (components/tab-bar) whose strip also carries bot home / conversation tabs, the bot Home pinned in a fixed left slot (model/pinned-home-tab.ts) | yes — a conversation tab bar (batch T): the main conversation pinned first, opened side/group chats closable, the open set persisted per bot | differs-by-design |
| Bottom status bar with account usage | a bottom status bar (h-6, one line) whose left usage area shows per-provider segments — mini bar + percent per window, the tightest window driving the tone, warning at 80% | yes — a bottom usage strip (batch T, h-8; anatomy batch AN) showing the selected bot’s account: ONE mini bar for the tightest window (≥80% turns amber, §20), then every window’s own segment — percent + its own reset duration — joined by " · ", plus reset-credit / credit-balance lines where the provider reports them; a click opens Settings → Accounts | differs-by-design |

- Conversation tabs above the chat area: Same element, different scope: Orca’s strip is workspace-scoped, Manta’s is conversation-scoped (BENCHMARK §20). per-use: workspace surfaces = ADE-only, bot conversations = reflected (batch T), pinned bot home slot = reflected, right-panel sections = reflected, tab cycling / order = ADE-only. per-use: register#panel

- Bottom status bar with account usage: Orca’s bar is a general status bar with a provider roster; Manta’s strip is usage-only for the one selected bot (BENCHMARK §20). per-use: account usage = reflected (batch T), attention / notifications = reflected (dock badge + needs-you, batch E), source control = ADE-only, plugin segments = ADE-only, app status = not-adopted. per-use: register#badge

## ボットパネル

| 事実 | Orca | Manta | 判定 |
|---|---|---|---|
| Bot panel tabs / shape | the bot panel rides the shared right sidebar; the fixture frames its real tabs over Activity / Chats (tab ids: bot-cos, bot-activity, bot-chats) | bot-dedicated right panel with tabs: ホーム (activity) / チャット (chats) | differs-by-design |
| Panel width is user-resizable | the right sidebar shell takes its width from layout state (see component) | yes — PanelResizeHandle + persisted panelWidth (batch Q) | match |

- Bot panel tabs / shape: Orca’s bot view is a mode of the shared right sidebar; Manta’s panel is bot-dedicated (panel-port batch, recorded). Batch AD aligned the tab set itself (activity / chats) and the Activity sections (state groups, automations, suggestions); the host difference remains. per-use: register#panel, register#tabs, register#sidebar

## 設定シェル

| 事実 | Orca | Manta | 判定 |
|---|---|---|---|
| Accounts are a settings entity | no account entity in bot types — bots ride detected host CLI logins | yes — first-class accounts page; bots reference an account (physical separation) | differs-by-design |
| Where bot settings live | bot settings open from the bot panel/sidebar (bot-settings-open.ts) | both hosts — the same per-bot settings render in the bot panel (settings place, batch AD) and in the settings shell | match |

- Accounts are a settings entity: The physical-separation invariant is Manta’s reason to exist; Orca deliberately has no account entity.

- Where bot settings live: Batch AD (AE #8) ported Orca’s openBotSettingsPanel shape: one settings implementation, hosted by the panel place the gear/links were clicked in, plus the shell. per-use: register#sidebar, register#panel

## Bot 作成ダイアログ

| 事実 | Orca | Manta | 判定 |
|---|---|---|---|
| Creation dialog fields | name field + agent/host launch picker, composed from sub-pickers; i18n keys in the dialog: title, name, validation.addName; no named-account entity (bots ride host CLI logins) | name, purpose, agent, permission, model, account (新規ログイン or existing); effort added by batch N | differs-by-design |

- Creation dialog fields: The account choice is the physical-separation invariant surfacing in the flow; the streamlined add-flow (batch: add-flow fix) keeps it to one select. per-use: register#dialog

## 構造要素の per-use 監査（batch T）

問題なし: 全ての differs-by-design 分類が、言及した構造要素について per-use 分解（docs/qa/structural-register.md）を備えている。
