# BENCHMARK.md — Orca Bot を物差しにした合格条件

Manta の完成度は、Orca Bot の振る舞いを物差しにして測る。この文書の各項目が
合格条件であり、実装と照合はこの一覧に沿って進める。所有者の仕事は節目の
確認だけとし、細部の指摘はこのベンチマーク側で吸収する。

- 状態： `済` = 実装と照合が完了 / `部分` = 実装はあるが基準に届いていない /
  `未` = 未着手 / `対象外` = 設計で持たないと決めたもの（docs/DESIGN.md 参照）
- 項目を満たしたら、同じコミットでこの表の状態も更新する
- Orca 側の根拠は Orca の公開ソースと skill-guides（特に orca-cli の
  references/bots.md と orchestration）を一次資料とする

## 1. Bot の基本

| 項目 | Orca Bot の基準 | 状態 |
| --- | --- | --- |
| Bot の作成 | 名前とエージェントを選んで作れる。作った Bot は一覧に出る | 済 |
| Bot ホーム | Bot ごとに専用フォルダを持ち、設定・記憶・セッションがそこに閉じる | 済 |
| 人格と記憶 | SOUL.md（人格）と MEMORY.md（長期記憶）が Bot の前提として読み込まれる | 済 |
| 日次メモリ | memory/ に日々の記録が積まれ、Bot が参照できる | 未 |
| Bot の削除 | Bot とそのフォルダを消せる | 未 |
| Bot の設定変更 | エージェント・権限モード・プロジェクトを後から変えられる | 未 |

## 2. チャット体験

| 項目 | Orca Bot の基準 | 状態 |
| --- | --- | --- |
| 送信と応答 | メッセージを送るとエージェントが応答する | 済 |
| ストリーミング | 応答が逐次流れて表示される | 済 |
| Markdown 表示 | 応答が整形されて読める（コードブロック、リスト等） | 未 |
| ツール実行の表示 | 道具を使ったことが分かる表示が出る | 未 |
| 承認の提示 | 権限モードが承認ありの場合、道具の使用可否をその場で聞く | 部分 |
| 作業中表示 | 応答中であることが分かる | 部分（…表示のみ） |
| エラーの提示 | ログイン切れ等の失敗が理由とともに表示される | 済 |
| 会話の永続化 | アプリを再起動しても会話が残る | 未 |
| セッション再開 | アプリ再起動後も文脈を引き継いで話せる | 未 |

実装メモ（2026-12-06、承認の提示）：
- 承認フローは `src/main/sessions.ts` の ClaudeSession。ask モードでは spawn に `--permission-prompt-tool stdio` を付ける（これが無いと CLI は can_use_tool を送らず、ask になる道具を自動で拒否する）。CLI からの `control_request`（subtype: can_use_tool）を受けたら、ツール名・要約（CLI の description を優先し、無ければ Bash の command や file_path 等から生成）・入力の詳細を `approval_request` イベントとして画面に上げ、元の input は main 側に保持する。所有者が許可したら `control_response`（subtype: success）で `{"behavior":"allow","updatedInput": 元の input}` を、拒否したら `{"behavior":"deny","message": …}` を stdin に書き戻す（allow の updatedInput と deny の message はどちらも必須）。can_use_tool 以外の control_request にも error 応答を即返し、ターンを止めない。`control_cancel_request` やプロセス終了時は、保留中のプロンプトを dismissed として片付ける。画面側はチャット下部の承認パネル（ツール名・要約・詳細・許可／拒否ボタン）で、ログインのパネルと同じ流儀。
- プロトコルの根拠は Claude Code 2.1.150 での実機検証記録（clide の spike 文書）と Agent SDK の canUseTool の作法。ただしこのプロトコルは非公開でバージョンにより変わり得ること、対象の CLI（Mac の 2.1.335）では未照合なことから、ログイン済み Claude Bot での実ツール承認の確認が済むまで状態は「部分」とする。VM 側では fake CLI に対するドライバ検証で allow／deny／未知 subtype の往復を確認済み。
- Codex には対話式の承認チャネルが無い（ask モードは `codex exec --sandbox workspace-write` で回す設計）。承認の提示は Claude Code セッションのみが対象で、Codex 側は従来どおり。
- AskUserQuestion も同じ can_use_tool チャネルに乗るが、現状は通常のツールとして許可／拒否の対象になる（選択肢 UI と answers の差し戻しは未対応）。

## 3. アカウントとログイン

| 項目 | Orca Bot の基準 | 状態 |
| --- | --- | --- |
| アカウント分離 | Bot ごとに使うアカウントが分かれ、混ざらない | 済（物理分離） |
| ログイン状態の表示 | その Bot がログイン済みかどうか分かる | 済 |
| ログインへの導線 | 未ログインなら、アプリからログイン作業に入れる | 済 |

実装メモ（2026-12-06）：
- 状態の判定は `src/main/auth.ts`。Bot 一覧の取得時に main 側で判定し、`loginStatus` として返す。Claude Code は Bot の account フォルダ内の `.credentials.json`（`claudeAiOauth.accessToken` の有無・`expiresAt`）、Codex は同じく `auth.json`（`OPENAI_API_KEY` または `tokens.access_token` の有無・`tokens.expires_at`）で判定する。トークンの値は読み取って返さない（有無と期限だけ）。
- 導線は `src/main/login.ts` の LoginManager。当初はターミナルを開く方式だったが、所有者のフィードバック（2026-12-06：ターミナルが立ち上がるのは微妙、Orca のように Manta 一つで完結させたい）を受けてアプリ内完結に作り替えた。「ログインする」でエージェント自身のログインコマンド（Claude Code は `claude auth login`、Codex は `codex login`）を Bot の環境変数（CLAUDE_CONFIG_DIR / CODEX_HOME）付きで main プロセスの子プロセスとして実行し、出力はチャット画面内のパネルに流れる。サインイン URL が出力されたら既定ブラウザで開く（OAuth 自体はブラウザの仕事）。コードの貼り付けを求められたら、パネル内の入力欄からプロセスの stdin へ送る。キャンセルもアプリ内。ログイン自体は所有者の一回限りの行為で、Manta は代行しない（認証情報は CLI が Bot の account フォルダへ直接書く）。
- 送信はログイン状態では止めない（判定が外れたときに動く Bot を止めないため）。未ログインで送るとセッション側のエラー表示が出る。
- 実機確認：Codex の実ファイル形状は 2026-12-06 に確認済み（Bot「test」で実際にログインが完了し、`auth.json` の `tokens.access_token` を判定が拾える形だった）。Claude Code 側の実機ログイン確認は、最初の Claude Bot 作成時に行う。

## 4. ワーカーとオーケストレーション

| 項目 | Orca Bot の基準 | 状態 |
| --- | --- | --- |
| ワーカー派遣 | Bot がプロジェクト作業をワーカーに委任できる | 未 |
| ワークツリー分離 | リポジトリ作業はワークツリーで分かれる | 未 |
| ワーカーの状態 | 稼働中・完了が分かる | 未 |
| 結果の回収 | ワーカーの成果が Bot の会話に戻る | 未 |
| 別アカウントのワーカー | ワーカーは Bot 本体と別のアカウントで動ける | 未 |

## 5. スケジュール実行

| 項目 | Orca Bot の基準 | 状態 |
| --- | --- | --- |
| 定期実行の登録 | 時間指定で Bot が起きて仕事をする | 未 |
| 一覧・編集・削除 | 登録した実行を見て、変えて、消せる | 未 |
| 実行結果の通知 | 実行の結果がチャットに届く | 未 |

## 6. 対象外（設計で持たない）

Orca Bot にはあるが、Manta では設計判断として持たないもの。不足ではなく決定。

- 外部メッセージ基盤（Slack 等）からの呼び出しと、そこへの返信
- コネクタ経由の外部サービス操作（Gmail / Calendar / Linear 等の bot コマンド群）
- Bot 同士のメール・引き継ぎ、Bot のグループチャット
- ペアリングした別コンピュータの Bot・ワーカー
- モバイルアプリ
- クラウド中継（Orca Cloud）
