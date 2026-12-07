# Orca 対照チェックリスト（batch P, layer 3）

生成: 2026-12-07T02:14:09.496Z
Orca clone: `/home/hatch/src/github.com/stablyai/orca`（起動はしていない。事実はソースからの抽出）

## サイドバー

| 事実 | Orca | Manta | 判定 |
|---|---|---|---|
| Sidebar width is user-resizable and persisted | width held in the UI store with a setSidebarWidth action (drag-resizable, persisted in store) | SidebarResizeHandle + persisted sidebarWidth (batch M) | match |
| Bot list can be searched | yes — a dedicated BotSidebarSearch component | yes — sidebar search (placeholder 「Bot を検索」) | match |
| What the sidebar lists | workspace/bot navigation with a bot chats tree (BotSidebarChats, BotSidebarOlderChats) | flat bot list + グループ section; conversations live in the bot panel 会話 tab | differs-by-design |

- What the sidebar lists: Manta is a bot host only; Orca’s sidebar also carries the ADE workspace tree. Recorded in the panel-port batch.

## チャット画面

| 事実 | Orca | Manta | 判定 |
|---|---|---|---|
| Model picker in the composer | yes — structured chats offer a picker fed by per-provider catalogs | yes — model chip fed by live resolution (batch M) | match |
| Effort (reasoning depth) picker | yes — reasoning effort is part of the agent-session options | yes — effort chip next to the model chip (batch M) | match |
| Permission mode is changeable per conversation | yes — four modes with per-conversation stickiness | yes — permission chip with four modes (batch E) | match |

## Bot パネル

| 事実 | Orca | Manta | 判定 |
|---|---|---|---|
| Bot panel tabs / shape | the bot panel rides the shared right sidebar; the fixture frames its real tabs over Activity / Chats (tab ids: bot-cos, bot-activity, bot-chats) | bot-dedicated right panel with tabs: アクティビティ (activity) / アイテム (items) / 会話 (chats) / 記憶 (memory) / 詳細 (details) | differs-by-design |
| Panel width is user-resizable | the right sidebar shell takes its width from layout state (see component) | yes — PanelResizeHandle + persisted panelWidth (batch Q) | match |

- Bot panel tabs / shape: Orca’s bot view is a mode of the shared right sidebar; Manta’s panel is bot-dedicated (panel-port batch, recorded). Tab sets differ accordingly.

## 設定シェル

| 事実 | Orca | Manta | 判定 |
|---|---|---|---|
| Accounts are a settings entity | no account entity in bot types — bots ride detected host CLI logins | yes — first-class accounts page; bots reference an account (physical separation) | differs-by-design |
| Where bot settings live | bot settings open from the bot panel/sidebar (bot-settings-open.ts) | a full settings shell (sidebar nav: 全般 + per-bot pages) | differs-by-design |

- Accounts are a settings entity: The physical-separation invariant is Manta’s reason to exist; Orca deliberately has no account entity.

- Where bot settings live: Manta ported Orca’s settings anatomy (SettingsSection/Group) into a shell; the shell itself is Manta-shaped.

## Bot 作成ダイアログ

| 事実 | Orca | Manta | 判定 |
|---|---|---|---|
| Creation dialog fields | name field + agent/host launch picker, composed from sub-pickers; i18n keys in the dialog: title, name, validation.addName; no named-account entity (bots ride host CLI logins) | name, purpose, agent, permission, model, account (新規ログイン or existing); effort added by batch N | differs-by-design |

- Creation dialog fields: The account choice is the physical-separation invariant surfacing in the flow; the streamlined add-flow (batch: add-flow fix) keeps it to one select.

