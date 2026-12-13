# App.tsx 機能分割（#151）

`src/renderer/src/App.tsx`（34,502 行）を機能単位に分割した記録。
ルート（`App` 本体）には機能横断の状態（IPC 購読・選択状態・
ハンドラ群）と画面の組み立てだけを残し、部品・フック・型・純粋
関数は機能モジュールへ移した。挙動は変えていない（宣言の原文
移動 + import/export 配線のみ。UI・文言・キー操作・状態保持は
不変）。

## 比較根拠（実ソース確認）

### Orca（~/src/github.com/stablyai/orca）

- `src/renderer/src/App.tsx` はルート配線のみで、購読は
  `app-shell/use-app-shell-services.ts`（`useIpcEvents` 等を集約）、
  画面組立は `app-shell/AppWorkspaceShell.tsx`、状態は
  `store/slices/*` と `hooks/*`（`useComposerState`、`hooks/ipc-events/`、
  `hooks/text-input/`）に分離されている。
- 機能ごとのフォルダ分けは `components/native-chat/` 配下
  （`composer/`、`messages/`、`tools/`、`drafts/`、`usage/` 等）と
  `components/settings/`、`components/sidebar/`、`components/bots/`。

### T3 Code（~/src/github.com/pingdotgg/t3code）

- `apps/web/src/AppRoot.tsx` はプロバイダとルータのみ。
  起動は `main.tsx` → `appInit.tsx`（`startAppServices`）が担う。
- 設定は `routes/_chat.settings.*.tsx` でページ単位に分割され、
  部品は `components/`、純粋ロジックは `*.logic.ts`（例
  `ChatView.logic.ts`、`Sidebar.logic.ts`）、状態は独立ストア
  （`composerDraftStore.ts` 等）に分離されている。

### Manta への適用

上記に合わせ、既存の `components/`・`lib/` 規約の内側で
機能フォルダへ整理した。新規依存は追加していない。

## 分割前後

| | 行数 |
|---|---:|
| 分割前 `App.tsx` | 34,502 |
| 分割後 `App.tsx`（ルート + `chatContrastMix`） | 13,216 |
| 移設先モジュール合計（新規 41 ファイル、lib 含む） | 約 22,400 |

主な移設先:

| 機能 | ファイル |
|---|---|
| チャット履歴の型・変換・ターン分類 | `lib/chat-item.ts`、`lib/home-delivery.ts`（journal 変換を含む） |
| メッセージ行・ツール行・失敗表示 | `components/chat/ChatRows.tsx`、`ToolRows.tsx`、`FailureNotices.tsx`、`Gates.tsx`、`FindBar.tsx` |
| 入力欄 | `components/composer/HomeComposer.tsx`、`ComposerParts.tsx`、`ComposerPickers.tsx`、`lib/use-composer-composition.ts`、`lib/use-file-drop.ts` |
| サイドバー・タイトルバー | `components/sidebar/BotSidebarTree.tsx`、`SidebarChrome.tsx`、`components/layout/ResizeHandles.tsx` |
| ワーカー | `components/worker/WorkerDock.tsx`、`WorkerView.tsx`、`components/ApprovalModeStatus.tsx` |
| 案件（アイテム） | `components/items/ItemsBoard.tsx`、`ItemPane.tsx`、`ItemHelpers.tsx` |
| パネル | `components/panel/BotPanel.tsx`、`PanelPrimitives.tsx` |
| 設定 | `components/settings/SettingsPrimitives.tsx`、`BotSettingsPages.tsx`、`HostSettingsPages.tsx`、`AccountSettings.tsx`、`ProjectSettings.tsx` |
| 使用量 | `components/usage/UsageStrip.tsx` |
| スケジュール | `components/schedule/ScheduleForm.tsx`、`AutomationsView.tsx` |
| グループ・サイドチャット | `components/groups/GroupView.tsx`、`components/sidechat/SideChatView.tsx` |
| 共有基盤 | `lib/app-contexts.ts`（チャット動作・使用量表示のcontext）、`lib/agent-permissions.tsx`、`lib/format-datetime.ts`、`lib/schedule-labels.ts`、`lib/find-in-chat.ts`、`lib/bot-settings-page.ts`、`lib/login-run.ts`、`lib/bot-template.ts`、`lib/host-slash-commands.ts` |

循環依存: 実行時 import のグラフで循環なしを確認した
（型のみの参照も含め、`lib/chat-item.ts` と `lib/home-delivery.ts`
は一方向: 変換の `journalToChatItems` は home-delivery 側に置き、
chat-item は home-delivery に依存しない）。
`lib/home-delivery.ts` の型 import は strip 後にも残らないため、
`src/main/integration-local.ts` の隔離スイート対象のままである。

## 並行修正（#144 / #148 / #149）との統合注意

挙動変更は混ぜていない。並行ブランチで同じ領域に触る場合は、
下記のファイルへ当て直すこと（旧 `App.tsx` の該当行は移設先）。

- **#144 色付け**: `ChatContrastSlider` は
  `components/settings/SettingsPrimitives.tsx`、
  `chatContrastMix` とチャット外観の inline 変数はルート
  `App.tsx` に残置。外観設定の色付け変更はこの2箇所。
- **#148 失敗表示**: `FailureGuidance` / `failureNotice` /
  `UsageLimitDockCard` は `components/chat/FailureNotices.tsx`。
  失敗行の描画側 `SystemRow` は `ChatRows.tsx`（failureNotice を
  import）、失敗クリアの永続化はルートの `clearFailures`、
  ドック側のクリア操作は `components/worker/WorkerDock.tsx`。
- **#149 ワーカー一覧**: ドックと並べ替えハンドルは
  `components/worker/WorkerDock.tsx`、サイドバー行とツリーは
  `components/sidebar/BotSidebarTree.tsx`、カードと詳細は
  `components/worker/WorkerView.tsx`、右パネルの一覧は
  `components/panel/BotPanel.tsx`（`WorkerActivityPanel`）。

## QA の追随

`App.tsx` の文字列を読む既存 QA は、検証内容を変えずに移設先を
読むよう更新した。

- `tools/qa/tool-run-fold.test.cjs`: App ルート + `ToolRows.tsx`
  + `WorkerView.tsx` + `SideChatView.tsx` を合わせて検証。
- `tools/qa/narrow-layout.test.cjs`: タイトルバーの条件は
  `SidebarChrome.tsx`、`data-narrow-overlay` の総数 5 件は
  App ルート（2）+ `BotPanel.tsx`（3）で数える。
- `tools/qa/antigravity-claude-gpt-pool.test.cjs`: strip への
  prop 転送は `components/usage/UsageStrip.tsx` で検証。
- `tools/qa/worker-progress.test.mjs`: ドックの pill は
  `WorkerDock.tsx` で検証（不存在チェックも両ファイル対象）。
- `tools/qa/worker-follow-up.test.cjs`: `alternateSend` は
  `HomeComposer.tsx` で検証。
- `tools/qa/compare-orca.mjs`: 抽出元を App ルート + 移設した
  機能モジュール全体に拡張し、evidence 表記を移設先へ更新。
- `tools/qa/allowlist.json`: proxy プレースホルダ2件を
  `HostSettingsPages.tsx`、`boardKey` を `BotPanel.tsx` の
  ファイル名へ追随。App.tsx から移った
  `/Users/you/src/other-project` プレースホルダの説明エントリを
  1件追加（パス例示の扱いは既存エントリと同基準）。

## 検証

- 型検査（node/web 両 tsconfig）・`electron-vite build` 成功。
  lint スクリプトはこのリポジトリに存在しないため、型検査と
  ビルドで代替した。
- 関連テスト: tool-run-fold / narrow-layout / toaster-theme /
  antigravity-claude-gpt-pool / shortcuts-page /
  composer-drafts / composer-draft-store / screen-scroll /
  composer-keydown / composer-question-focus は通過。
  surface-rules は renderer 分の未説明 0 件
  （main 側の既存 13 件は本変更の範囲外で不変）。
- `workspace_headless_run`（模擬 IPC）で実描画を確認:
  チャット履歴・ツール折り畳み・ワーカーカード・ドック
  （実行中/失敗/クリア）・設定の開閉（戻ると下書き保持）・
  下書き入力・IME 合成イベント下の Enter（送信されず下書き保持）・
  スクロール位置・520px 狭幅（横はみ出しなし）・ダークテーマ。
  実設定変更・実送信・Chrome 起動は行っていない。
- 環境制約: このサンドボックスには Electron バイナリが無く、
  `src/main` を jiti ロードするテスト群（home-delivery /
  item-activity / worker-follow-up 等）はロード時点で失敗する
  （分割前から同じ。分割した lib は個別ロードで動作確認済み）。
  また `/tmp` 書込み権限の制約で worker-list の1件が失敗する。
  compare-orca の Orca 対照はクローン参照不可のため
  `--self-test` のみ実施した。
