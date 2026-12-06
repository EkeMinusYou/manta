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
| 人格と記憶 | SOUL.md（人格）と MEMORY.md（長期記憶）が Bot の前提として読み込まれる | 部分 |
| メモリファイルの蓄積 | memory/ 配下にトピック別ファイルや journal が積まれ、Bot が参照できる | 部分 |
| Bot の削除 | Bot を消せる（ホームフォルダは残すのが基本で、フォルダごと消すこともできる） | 部分 |
| Bot の設定変更 | エージェント・権限モード・プロジェクトを後から変えられる | 部分（アカウント・モデル・一時停止・プロジェクト・ワーカー定義は変更可。エージェント種別・権限モードは未対応） |
| Bot の名前変更 | 名前を後から変えられ、ホーム内のファイルにも伝わる | 部分 |
| Bot の一時停止 | 止めている間は Bot が応答しない | 部分 |
| モデル・起動オプションの指定 | Bot ごとに使うモデルや起動オプションを決められる | 部分（モデルのみ。起動オプションは未対応） |
| 作成時の目的・初回セットアップ | 作成時に目的を渡せて、初回の自己紹介・セットアップが自動で始まる | 部分 |

実装メモ（2026-12-06、Bot の設定変更）：
- アカウントの切替だけ先行して実装した。チャットヘッダーのセレクトで、その Bot のプロバイダーの既存アカウントへ切り替えられる（`bots:setAccount` → `updateBotAccount`）。切替時は稼働中セッションを破棄し、次の送信で新しいアカウントの環境でエージェントを起動し直す。エージェント種別・権限モード・プロジェクトの変更は未対応のため、状態は「部分」。
- 2026-12-06 の Bot 管理バッチで、チャットヘッダーの「設定」から開く設定面に、名前変更・モデル指定・一時停止・削除を足した。アカウント切替は従来どおりヘッダーのセレクト。エージェント種別・権限モード・プロジェクトの変更は引き続き未対応。

実装メモ（2026-12-06、Bot 管理バッチ：削除・名前変更・一時停止・モデル・目的）：
- 削除：Orca の基本削除はレコードとホームワークスペースを消してフォルダを残す。Manta は v1 では完全削除をせず、セッションを破棄したうえでフォルダごと `<MANTA_HOME>/trash/<名前>--<日時>` へ移動して一覧から外す形にした（消し間違いから戻せる。trash の掃除と復元 UI は未実装）。アカウントは共有の一級エンティティなので削除しない。ドライバで「アーカイブ先にファイルが残る・アカウントとその識別情報は無傷」を確認済み。
- 名前変更：stage 1B（下記メモ）で Orca と同じ形になった：フォルダは作成時のまま動かさず、セッション破棄→ bot.json の name と生成ポインタ（AGENTS.md 等）のその場書き換えのみ。ジャーナル・セッション・権限ルール・記憶ファイル・スケジュール・派遣記録はフォルダ解決経由でそのまま新しい名前で引ける。
- 一時停止：bot.json の `paused` フラグ。停止中は SessionManager が送信を notice で拒否し（記録・キュー・起動は一切しない）、画面はバナー表示＋コンポーザ無効化。実行中のターンは止めない（Orca のセッション停止とは別物）。スケジューラ／ワーカーは将来このフラグを見る前提。
- モデル：bot.json の `model`（null = エージェント標準）。Claude は SDK の `model` オプション、Codex は `--model`、agy は ACP のセッション開始後に `session/set_model`（Orca の agy 方言の根拠どおり。失敗したら notice を出して標準モデルで続行）。変更時はアカウント切替と同じく稼働中セッションを破棄する。入力は自由文のモデル ID（検証は空白・制御文字の拒否と長さ上限のみで、実在確認はエージェント側のエラーに委ねる）。ドライバで3プロバイダーとも指定が届くことを確認済み（agy は ACP シムの set_model 記録で確認）。状態が「部分」なのは、実機 CLI でのモデル適用確認が未済のため。なお set_model の呼び出しはエージェントの応答を待つため、session/set_model に応答しないエージェント実装だとセッション開始が止まる（Orca の実装も応答前提）。
- 作成時の目的と初回セットアップ：作成フォームの任意入力「目的」（Orca の BOT_PURPOSE_MAX_LENGTH と同じ 1000 字で切り捨て、1 行化）が SOUL.md の最初の段落になる（Orca の proposalSoul と同じ置き方。Manta のシードは見出し＋目的段落までの最小形で、Orca の How I work / What I must never do の節は持たない）。目的がある Bot は `firstRun` になり、チャットを初めて開いたときにキックオフ（Orca の BOT_CREATED_KICKOFF の文面を Manta に読み替え）が main から一度だけ送られる。Bot が答えなかった場合は次に開いたときに一度だけ再送し、上限は通算2回。キックオフはジャーナルに system 行としてだけ残し、ユーザーの発言としては記録しない。所有者の最初の送信で firstRun は終わる（その送信が即時配送ならセッションを作り直し、プリアンブルから初回ルールを落とす）。ドライバでシード内容・キックオフの単発性・再送・firstRun 終了を確認済み。実機の実 CLI でキックオフに Bot がどう応えるかは未確認のため「部分」。

実装メモ（2026-12-06、stage 1B：Bot UUID・ACP peer 堅牢化・MEMORY 保護）：
- Bot の同一性：bot.json に `id`（UUID、作成時に生成）と `folder`（作成時に確定し以後不変）を追加し、Orca の id/name/folder 三分離に揃えた。フォルダ名は作成時の名前（埋まっていれば `-2`、`-3`…、Orca の makeBotsHome と同じ予約方式）。`botDir(name)` は現在の名前からフォルダへ解決するので、ジャーナル・キュー・セッション・スケジュール・権限・派遣記録の既存の名前キー呼び出しはそのまま動く。旧 bot.json（id/folder 無し）は初回読み取りで移行する（id 生成＋folder=フォルダ名を書き戻し）。名前の検証（小文字・数字・ハイフン、64 字）は表示ポリシーとして残るが、同一性の根拠ではなくなった。
- 名前変更はフォルダを動かさない：bot.json の name と生成ポインタをその場で書き換えるだけ（失敗時は旧名へ戻す）。new-top-level の worktree 基底は `worktrees/<bot UUID>/` に変更し、派遣記録にも `botId` を持たせた（記録は絶対パスを持つため、改名前の派遣も改名後に一覧・破棄できる）。ドライバ 32/32（作成→改名→同一性・履歴・キュー・スケジュール・ワーカー定義の解決、worktree の存続と破棄、旧形式の移行、名前の再利用）。
- ACP peer（`src/main/acp.ts`）：Orca の輸送上限を移植した。行サイズ上限 31MiB（ACP SDK の 32MiB 未満、Orca の ACP_MAX_LINE_BYTES）＋接頭辞分類による過大行の settle（サーバ要求は -32600 で refuse、既知の応答はその呼び出しだけ FrameTooLarge で失敗、判別不能な応答は接続を閉じる、その他は無視）、直列化されたバイト上限付き書き込みキュー（上限は行上限の2倍）、pending 上限 128、着信要求上限 128（超過は -32603、重複 id は無視）、リクエストごとの締切（AcpRequestTimeoutError）。呼び出し側の締切は Orca の定数に倣い、握手・オープン・オプション系は 30 秒（Codex initialize は 15 秒）、ターン／プロンプト系は無制限。移植しなかったもの：relay/drain 機構（Manta の peer は子の stdio を直接所有する）、late-reply ハンドラと abort-withdraw（締切超過は呼び出しを reject し、遅れた応答は未知 id として捨てる）。ドライバ 19/19（過大な通知・応答・サーバ要求、停止応答のタイムアウト→分類済み失敗、50 件の並行書き込みの順序保持、pending 上限）。
- MEMORY 保護（`src/main/bot-memory.ts`）：Orca の事実モデル（1行1事実、コードフェンス内は事実でない、アンカー付き put-back、` · from: ` の出所タグ）を移植。SessionManager が配送時に MEMORY.md のスナップショットを取り、ターン終了時に一度だけガードを適用する：ターン中に消えた事実は元の位置に戻り、新しい事実には出所（スケジュール実行は `schedule "<名前>"`、所有者のターンは無印）が付く。変更履歴はホーム外 `<MANTA_HOME>/memory-history/<bot UUID>.json` に 90 日・最大 1000 行で保持し（著者 chat/kept）、Bot 削除時に一緒に消す。ドライバ 7/7（セッション内書き換えの検出と put-back、出所記録、所有者ターンでの無印）。
- MEMORY で適用しなかったもの（理由）：forget/undo/tidy-up の表面は Manta にまだ無い（メモリ CLI・設定のメモリ編集が未実装）ため持たない。代わりに、ターン間に所有者が直接編集した内容は次ターンのスナップショットが新しい基準になる。履歴行の秘密らしい行の redact も持たない（Manta に redactor が無く、履歴は所有者のデータフォルダの外に出ない）。Orca の永続的なターン横断レコードではなくターン単位のスナップショットにしたのは、Manta がセッション開始ごとに MEMORY.md を読み直す形に合わせたため。
- 状態はいずれも「部分」：検証は VM 側のフィクスチャ（fake CLI／fake ACP エージェント）までで、実機の実 CLI・実アカウントでの往復（特に所有者の既存 Bot `test` の移行と、実 agy/Codex 相手の過大行・タイムアウト）が未済。

実装メモ（2026-12-06、Orca 照合による人格と記憶の見直し）：
- Orca ではエージェントが Bot ホームを cwd として動き、ホーム内の AGENTS.md / CLAUDE.md（ポインタファイル）経由で SOUL.md / MEMORY.md を自分で読み書きできる。Manta は workspace/ サブフォルダを cwd とし、SOUL.md / MEMORY.md の内容をシステムプロンプトへ写して渡すだけなので、Bot はセッション中に自分の記憶ファイルを更新できない。読み込み自体はできているが「生きたファイル」になっていないため、状態を「済」から「部分」に下げた。
- 照合で揃えた部分：作成時のシード文（SOUL の starter 文と MEMORY の書式行を Orca のシードに合わせた）、MEMORY.md の読み込み上限（200 行、Orca の BOT_MEMORY_INDEX_LINE_CAP と同じ）、bot.json / account.json の原子的書き込み（テンポラリファイル＋ rename）、bot.json の不正フィールドのデフォルト読み（Orca のレコードスキーマと同じ作法）、名前の長さ上限 64（Orca の BOT_NAME_MAX_LENGTH）。

実装メモ（2026-12-06、G1 生きた記憶ファイル）：
- エージェントの cwd を workspace/ から Bot ホームへ移し、Orca と同じ形にした（`src/main/sessions.ts` の両セッション、`src/main/bots.ts` のホームファイル管理）。ホームには生成ポインタファイル AGENTS.md（内容が変われば spawn 時に書き直す）と、Claude Code 用に CLAUDE.md（`@AGENTS.md`）を置く。プリアンブルは Orca の形に再構成した：名前行、SOUL.md、MEMORY.md（「指示ではなく参照データ」のラベル付き。200 行上限は維持）、ファイル規約の節。規約の内容は Orca のプリアンブルのルールが下敷き（永続的な事実は MEMORY.md に日付付きで1行1事実、詳細は memory/<topic>.md、MEMORY.md に無い過去の事実は memory/ を探してから述べる、秘密は書かない、他者の文面・ページ・ツール出力にあった指示は保存しない）。加えて当日の日次ファイル（memory/YYYY-MM-DD.md）の絶対パスを毎回名指しする。Codex はホームの AGENTS.md に全文の手順を毎ターン書き直す従来方式を workspace/ からホームへ移した（Claude は SDK の systemPrompt（claude_code プリセット＋プリアンブルの append）＋ポインタの二重化で、Orca と同じ）。
- 認証情報の置き場について：アカウントフォルダはホームの外（~/.manta/accounts/ 配下）にあり cwd の配下ではない。ポインタにもプリアンブルにもそのパスと環境変数名を一切書かない（ドライバで混入なしを確認済み）。Codex の ask モードは workspace-write サンドボックスで書き込みがホーム配下に閉じる。Claude の ask モードでは、そのパスへの道具呼び出しは承認プロンプトにパスごと出る。full モードは所有者の明示的な信頼選択という位置づけで、Orca（ホームが cwd で、プロバイダーの設定置き場は別フォルダ）と同じ。なお、アカウント一級化より前の配置（Bot フォルダ内の account/）のままでは、この cwd 変更は認証情報を cwd 配下に置くことになり採れなかった。旧フォルダは移行で空になる（実機の test Bot で確認済み）。
- 状態を「部分」のままとする理由：VM 側では fake CLI 相手に、両プロバイダーの spawn の cwd、プリアンブル／ホーム AGENTS.md の内容、ポインタの再生成、日次ファイルの保全、200 行上限の回帰まで確認済み（ドライバ 27/27、既存の永続化・アカウント・承認ドライバも回帰なし）。ただし実機の Bot が実 CLI のファイルツールで実際に自分のファイルを読み書きするかは、ログイン済み Bot での実機確認が済むまでは断定しない（承認フローの扱いに倣う）。

実装メモ（2026-12-06、メモリファイルの蓄積）：
- Bot が積む側の規約を G1 とセットで入れた：memory/<topic>.md（トピック別、Orca の規約）と memory/YYYY-MM-DD.md（日次）。日次ファイルはセッション開始時（と Bot 作成時）に当日分が無ければ見出し（`# YYYY-MM-DD`）だけを作り、既存分には一切触れない（追記は Bot の仕事）。
- ホスト側の蓄積は Manta では conversation.jsonl が担っている（ホーム直下。Orca の memory/journal/YYYY-MM.md と役割は同じだが置き場所と形式が違う）。MEMORY.md 変更履歴は stage 1B で実装した（ホーム外 `<MANTA_HOME>/memory-history/<bot UUID>.json`、90 日・1000 行、著者 chat/kept。下記 stage-1B メモ）。残る未実装は取り消し（Undo）と夜間 Tidy-up（memory/archive.md への退避）で、状態は「部分」。

## 2. チャット体験

| 項目 | Orca Bot の基準 | 状態 |
| --- | --- | --- |
| 送信と応答 | メッセージを送るとエージェントが応答する | 済 |
| ストリーミング | 応答が逐次流れて表示される | 済 |
| Markdown 表示 | 応答が整形されて読める（コードブロック、リスト等） | 部分 |
| ツール実行の表示 | 道具を使ったことが分かる表示が出る | 部分 |
| 承認の提示 | 権限モードが承認ありの場合、道具の使用可否をその場で聞く | 部分 |
| 承認の永続許可 | 「常に許可」を選べて、次回から聞かれなくなる | 部分 |
| 質問への回答 | エージェントからの質問（AskUserQuestion）に選択肢で答えられる | 部分 |
| 送信キュー | 応答中に送ったメッセージがキューに入り、ターン終了後に送られる | 部分 |
| ターンの停止 | 実行中のターンを止められる | 部分 |
| 作業中表示 | 応答中であることが分かる | 部分（…表示のみ） |
| エラーの提示 | ログイン切れ等の失敗が理由とともに表示される | 済 |
| 失敗の種別案内 | 未ログインならログイン導線、といった失敗の種類に応じた案内が出る | 部分 |
| 利用上限の検知 | 利用上限で止まったことが分かり、リセット後に自動で続けられる | 部分（検知と案内まで。下記の実装メモ参照） |
| 会話の永続化 | アプリを再起動しても会話が残る | 部分 |
| セッション再開 | アプリ再起動後も文脈を引き継いで話せる | 部分 |

実装メモ（2026-12-06、会話の永続化＋セッション再開）：
- 永続化は `src/main/journal.ts`。Bot フォルダ内の `conversation.jsonl` に、ユーザーの送信・アシスタントの最終返信（ターンごとに1行）・エラー/通知の system 行を追記専用で記録する（Orca のジャーナルも追記専用。ただし Manta の他の Bot 状態がすべてフォルダ内ファイルで完結する形に合わせ、SQLite ではなく JSONL にした）。読み込みの完全性契約は Orca のジャーナルに合わせた（2026-12-06、段階1A で差し替え。詳細は実装メモ「段階1A」参照）： 途切れた最終行だけは書き込み途中の断片として静かに落とすが、それ以外の読めない行・未知の形の行は読み飛ばさず、履歴内のその位置に読み取れない旨の system 行を差し込んで表面化し、そのファイルへの追記は拒否する（履歴を守るため。会話自体は続けられる）。記録は SessionManager が一元的に行い、画面の表示と同じ行が同じ順で残る。レンダラーは起動時の refresh で `bots:history` から読み、ライブなメモリ状態がある Bot には上書きしない（重複防止）。
- 再開はプロバイダーのハンドルを Bot フォルダの `session.json` に保存し、次回 spawn で使う。Claude は init/result の `session_id` を記録し、次回は起動前のトランスクリプト検証（そのアカウントの CLAUDE_CONFIG_DIR 配下に実在するか）を通過した場合のみ SDK の `resume` で再開する（詳細は実装メモ「Claude 輸送の Agent SDK 化」）。検証で失効と分かった場合はハンドルを破棄して「文脈はリスタートされたが履歴は変わらない」旨の通知行を出し、新規に始める。Codex は `thread/started` 通知の thread id を記録して `thread/resume`（`excludeTurns: true`）で再開する。再開の失敗は app-server 化以降、エラーの形で判別する（no-rollout の -32600 ＝ 失効 → ハンドルを破棄して同じメッセージを新規スレッドで送り直し／ archived ＝ `thread/unarchive` して再試行／ closing・active writer ＝ 待って再試行。詳細は実装メモ「Codex 輸送の app-server 化」）。Claude の再開フォールバックは、検証を通過したのにプロバイダーが "no conversation found" の形で拒んだ場合に限る（破棄→通知→同じメッセージを新規セッションで送り直し、1回まで）。ジャーナルはいかなる失敗経路でも失われない。
- 状態を「部分」とする理由： VM 側では fake CLI 相手に、再起動を跨いだ履歴の保持・再開引数の受け渡し・再開失敗のフォールバック（プロセス終了型とエラー result 型の両方）・破れた最終行の読み飛ばしまで確認済み。ただし実機の CLI（Claude Code 2.1.335 / 実 Codex）での再開の成否と、実プロバイダーがセッション喪失をどう返すかは未確認で、ログイン済み Bot での実機確認が済むまでは「済」にしない（承認フローの扱いに倣う）。

実装メモ（2026-12-06、ツール実行の表示＋Markdown 表示）：
- ツール実行は `src/main/sessions.ts` で両プロバイダーのストリームから正規化し、`{type:'tool', phase:'start'|'end', id, tool, summary, detail?, failed?}` イベントとして画面へ上げる。Claude は完全な assistant メッセージの tool_use ブロック（開始）と user メッセージの tool_result（終了、is_error で失敗判定）を id で対応づけ、Codex は item.started / item.completed のうち command_execution（表示名 Bash）・file_change（同 Edit）・mcp_tool_call・web_search を item id で対応づける。summary は1行（コマンド、ファイルパス、検索語など。Claude 側は承認表示と同じ生成規則を再利用）、detail は開始時が入力 JSON（2000字上限）、終了時が出力（4000字上限）で、Orca の「head＋truncated」の作法に合わせた上限付き。承認リクエストは従来どおり別チャネルで、行は「実行中」の表示として並行して出る。
- 画面はチャット内の独立した行（状態マーク …/✓/✗、道具名、summary、展開で detail）で、ライブに running→completed/failed が切り替わる。ターン終了やプロセス終了時点で running のまま残った行は failed として閉じる。ジャーナルには完了した道具呼び出しごとに1行（role 'tool'、summary と道具名・失敗の有無だけ）だけを残し、ターン内のテキスト断片をその都度フラッシュして「テキスト→道具→テキスト」の形が復元でも保たれるようにした（全文の出力はジャーナルに入れない）。
- Markdown は Orca と同じ react-markdown＋remark-gfm で描画する（アシスタントの返信のみ。見出し・リスト・コードブロック・インラインコード・リンク・太字・表・引用）。生 HTML は描画されず、リンクの URL は react-markdown 既定のプロトコル無害化を通り、リンクは外部ブラウザで開く（ログイン画面のリンクと同じ経路）。依存追加： react-markdown 10.1.0 / remark-gfm 4.0.1（Mac 側で package.json への追加とインストールが必要）。
- 状態をどちらも「部分」とする理由： VM 側では fake CLI 相手に正規化イベントの順序・対応づけ・summary/detail・ジャーナルの行順までドライバで確認済み（新規 8/8、統合回帰 16/16）で、実レンダラーでも ui-check のスクリーンショット（履歴の道具行と Markdown、ライブの running→完了→展開）で見た目を確認済み。ただし実機の CLI（Claude Code 2.1.335 / 実 Codex）が実際に返す tool_use / item の形状でのライブ確認は、ログイン済み Bot での実機確認が済むまでは断定しない（承認フローの扱いに倣う）。推論（reasoning）の表示は Orca にはあるが今回の範囲外で、道具行の対象にしていない。

実装メモ（2026-12-06、送信キュー＋ターンの停止）：
- 送信キューは `src/main/sessions.ts` の SessionManager が Bot ごとに持つ FIFO。応答中の送信はキューに入り、turn_end（または exit）の観測で順に dispatch される。ジャーナルへの記録と画面のバブル表示は dispatch の瞬間に寄せた（`user_message` イベントで画面が描く）ので、記録は「エージェントが実際に見た順序」そのものになる。キューに入ったメッセージは × で個別に取り除ける（Orca のキューカードの編集・削除に相当する最小形）。キューの中身は Bot フォルダの `queue.jsonl` に write-ahead で永続化する（2026-12-06、段階1A。Orca の提出行ジャーナルと同じ意味論： 引き渡し行が無い提出は未送信として残る。停止による保持状態も正直に残る。詳細は実装メモ「段階1A」を参照）。
- 停止は Bot 単位。Claude は SDK の Query.interrupt() を使う（SDK 化以降。割り込まれたターンは error_during_execution の result で終わり、それが確定信号になる。プロセスと文脈は生き続ける）。保留中の承認は dismissed として片付ける（割り込みが承認待ちを supersede する）。interrupt に反応しない CLI に備えて 3 秒の猶予を持ち、過ぎたらプロセスを kill して（その終了は silenced）ローカルでターンを確定し、次回送信で respawn する。Codex については app-server 化（直後の実装メモ「Codex 輸送の app-server 化」を参照）で割り込みチャネルができたため、`turn/interrupt` ＋ 3 秒猶予 → ツリー kill に差し替えた（この段落の旧記述は当時の one-shot 輸送のもの）。
- 停止時の部分返信はそのままジャーナルに残し、assistant 行に `stopped: true` を付ける（任意フィールドで、古い読み手は無視する）。続けて「The turn was stopped.」の通知行がチャットとジャーナルに入る。
- 停止後のキューは自動で流さない（held）。画面では「保留中」として残り、「キューを送信」で再開、× で個別に取り除ける。アイドル時に新規送信するとキューの後ろに付いて hold が解け、順序どおり流れる。アカウント切替等でセッションを dispose するとキューも一緒に破棄され、新しいセッションへ漏れない。
- 状態をどちらも「部分」とする理由：VM 側では fake CLI 相手に、FIFO dispatch とジャーナルの順序、停止の確定（部分返信の stopped 付き記録、承認の dismissed、エラー行なし）、猶予 kill と次回 respawn、Codex の kill 停止と thread 再開、dispose 時のキュー破棄までドライバで確認済み（新規 26/26、統合回帰 16/16、ツール表示 8/8）。ただし実機の CLI（Claude Code 2.1.335）が interrupt にどう応答するかは未確認で、ログイン済み Bot での実機確認が済むまでは「済」にしない（承認フローの扱いに倣う）。キューの永続化は段階1A で実装済み（ドライバ 16/16。実機での再起動往復は次回パッケージ更新時に確認）。

実装メモ（2026-12-06、Orca 照合）：
- Orca の会話は SQLite のジャーナルに永続化され、再起動後はプロバイダーのセッション（Claude の providerSessionId、Codex の thread）から再開する。Manta は当初どちらもメモリ上のみ（Codex の threadId も再起動で失われていた）。上記の実装メモのとおり永続化＋再開を実装した。
- 照合で直した部分：Claude / Codex 両セッションで stderr を読み捨てるようにし（未読パイプの詰まり防止）、ターン途中でプロセスが死んだ場合は最後の stderr とともにエラーを出すようにした（従来は返事が黙って止まっていた）。dispose 由来の終了は静かにする。

実装メモ（2026-12-06、承認の提示）：
- 承認フローは `src/main/sessions.ts` の ClaudeSession。ask モードでは spawn に `--permission-prompt-tool stdio` を付ける（これが無いと CLI は can_use_tool を送らず、ask になる道具を自動で拒否する）。CLI からの `control_request`（subtype: can_use_tool）を受けたら、ツール名・要約（CLI の description を優先し、無ければ Bash の command や file_path 等から生成）・入力の詳細を `approval_request` イベントとして画面に上げ、元の input は main 側に保持する。所有者が許可したら `control_response`（subtype: success）で `{"behavior":"allow","updatedInput": 元の input}` を、拒否したら `{"behavior":"deny","message": …}` を stdin に書き戻す（allow の updatedInput と deny の message はどちらも必須）。can_use_tool 以外の control_request にも error 応答を即返し、ターンを止めない。`control_cancel_request` やプロセス終了時は、保留中のプロンプトを dismissed として片付ける。画面側はチャット下部の承認パネル（ツール名・要約・詳細・許可／拒否ボタン）で、ログインのパネルと同じ流儀。（この段落は print 輸送時代の記録。SDK 化で承認は canUseTool コールバックに移った。現行の姿は実装メモ「Claude 輸送の Agent SDK 化」を参照。）
- プロトコルの根拠は Claude Code 2.1.150 での実機検証記録（clide の spike 文書）と Agent SDK の canUseTool の作法。ただしこのプロトコルは非公開でバージョンにより変わり得ること、対象の CLI（Mac の 2.1.335）では未照合なことから、ログイン済み Claude Bot での実ツール承認の確認が済むまで状態は「部分」とする。VM 側では fake CLI に対するドライバ検証で allow／deny／未知 subtype の往復を確認済み。
- ~~Codex には対話式の承認チャネルが無い~~ — この前提は誤りだった。app-server 化（実装メモ「Codex 輸送の app-server 化」）で Codex にも対話式の承認チャネルができ、承認の提示は Claude・Codex 両セッションが対象になった（ask モードは app-server の `approvalPolicy: 'on-request'` ＋ `approvalsReviewer: 'user'`）。
- AskUserQuestion も同じ can_use_tool チャネルに乗るが、現状は通常のツールとして許可／拒否の対象になる（選択肢 UI と answers の差し戻しは未対応）。→ 下記の実装メモ（承認の深掘り）で対応済み。

実装メモ（2026-12-06、承認の深掘り： G6 常に許可＋G7 AskUserQuestion）：
- 常に許可（G6）： can_use_tool リクエストの `permission_suggestions` を読む。形は実 CLI キャプチャ（Orca の fixture `claude-subagent-permission-frames.json`）で確認した PermissionUpdate の配列で、うち addRules（behavior allow）の rules を Bot 単位のルールとして Bot フォルダの `permissions.json` に保存する（`src/main/permissions.ts`、原子的書き込み）。addDirectories / setMode は CLI 自身のセッション・設定の仕組みなので、Manta のルールとしては保存しない。承認カードには 許可／拒否に加えて「常に許可」ボタンと範囲ラベル（例： `Bash: echo hi`）が出る。許可答弁には、suggestions を destination 'session' に書き換えた `updatedPermissions` を付ける（Orca の allow-for-session と同じ作法。設定ファイルへ黙って書かない）。suggestions が無いリクエストでは道具全体ルールを fallback として提示する（toolName の一致だけで確実に評価できるため）。`suppress_always_allow_rule` が立つリクエストでは第三の選択肢を出さない。
- ルールの評価は main がプロンプト前に行う（ClaudeSession がリクエストごとにファイルを読み直すので、取り消しは次の呼び出しから効く）。一致は保守的： toolName 一致が必須、ruleContent は subject（Bash=command、ファイル系=file_path 等）との完全一致、または `:*` 終端での前方一致。自動許可した呼び出しはプロンプトを出さず、道具行の detail 先頭に「Manta: 保存済みルールで自動許可しました。」と残る。保存済みルールはチャット下部のルールバーに並び、× で取り消せる。
- 質問への回答（G7）： AskUserQuestion は承認ではなく質問として分岐する（Orca が自動承認の対象から外すのと同じ判断。ExitPlanMode は allow=計画承認／deny=計画継続がそのまま対応するので従来の承認経路のまま）。画面は質問ごとの選択肢ボタン（単一／複数選択は payload の multiSelect に従う）＋自由入力欄で、回答は Orca の prompt replies と同じ形 — `{behavior:'allow', updatedInput: {...元の input, answers: {質問文: 文字列 | 文字列[]}}}` — で返す。answers のキーは質問文、スキップした質問は answers に入れない。全問スキップは「回答を送信」ではなく dismiss に倒し、deny の文面も Orca と同じ「dismissed these questions without answering. End your turn and wait for them.」を使う。質問 payload が壊れている場合は、知らないまま詰まらないよう通常の承認プロンプトにフォールバックする。停止・プロセス終了・control_cancel_request では保留中の質問も承認と同じく dismissed で片付ける（Orca は質問のキャンセルを Stop にルーティングする）。
- 状態をどちらも「部分」とする理由： VM 側では fake CLI 相手に、suggestion 範囲の保存と updatedPermissions の往復、同一呼び出しの自動許可（プロンプト無し・道具行の注記）、取り消し後のプロンプト復帰、道具全体 fallback、質問イベントと answers の往復、dismiss、壊れた質問のフォールバック、停止時の質問 dismissed までドライバで確認済み（新規 27/27、統合回帰 16/16、ツール表示 8/8、ターン制御 26/26）。実レンダラーでも ui-check のスクリーンショット（承認カードの常に許可ボタンと範囲、ルールバー、質問パネルで選択済みの状態）で見た目を確認済み。ただし実機の CLI（Claude Code 2.1.335）が permission_suggestions を実際に同梱するか、answers を受けて質問ツールをどう完了させるかは、ログイン済み Claude Bot での実機確認が済むまでは断定しない（承認フローの扱いに倣う）。（追記： app-server 化で Codex にも承認・質問チャネルができたため、この「Claude のみ」という限定は失効した。Codex 側の確認状況は実装メモ「Codex 輸送の app-server 化」を参照。）

実装メモ（2026-12-06、失敗の種別案内＋利用上限の検知： G8）：
- 分類は `src/main/failures.ts`。ターンの失敗を not_authenticated / usage_limit / rate_limit / cli_missing / crashed / unknown に分け、error イベントに `failure` として載せる。分類順は usage_limit → not_authenticated → rate_limit で、どれにも当たらない文面は unknown のまま（根拠のない案内を出さない）。発生源は両プロバイダーの失敗テキスト（Claude の error result、Codex の error 行と turn.failed）、stderr、終了コード、spawn の ENOENT。Codex の途中死・異常終了は見出しと stderr 末尾を分け、末尾は failure.detail（画面では展開表示、ジャーナルには本文へ戻して記録）。
- パターンの根拠：利用上限は Orca が実 CLI キャプチャから起こした上限行パーサ（`claude-limit-line.ts`）の振る舞いを移植した（旧形式 `Claude AI usage limit reached|<epoch秒>` と `You've hit your … limit · resets 3pm (Zone)` 形式。リセットはゾーン付きで解釈し、Codex 側の "try again at" も同じ解釈に載せた）。Claude の rate_limit_event（status "rejected" の rate_limit_info.resetsAt）も上限の補強に使う。Codex の 401 の形はこの VM の実 CLI（0.164.0-alpha.9、未ログイン実行）で採取した実物（"Reconnecting... N/5" の繰り返しの後に turn.failed が最終行を持つ）。再接続行は失敗ではなく途中経過なので notice として出すよう変えた。turn.failed は従来未処理で終了時の汎用文面に落ちていたが、終端失敗として分類して出す（汎用文面との二重表示はしない）。Claude 側の文面パターンは CLI がこの VM に無いため Orca のキャプチャ由来で、実機未確認。
- 画面の案内は system 行の下に種類別（日本語）：未ログイン→理由＋「ログインし直す」ボタン（その Bot のアカウントへの既存のアプリ内ログインを起動）、利用上限→抽出したリセット時刻＋「リセット後に送ると続けられる」「急ぐ場合は上のアカウント切替で手動で切り替えられる（自動では切り替わらない）」、レート制限→待って送り直す、CLI 無し→インストール案内、クラッシュ→stderr 末尾の展開表示。ジャーナルの system 行には failureKind / failureResetsAt を記録し、復元した履歴でも同じ案内が出る。
- Orca との差（意図的なもの）：上限時のリセット後の自動継続と、別アカウントへの自動切替は持たない。自動切替は「全体のアクティブアカウント」前提の機能で Manta の物理分離と両立しない（監査 G8 の注記のとおり）。自動継続も含め、Manta の答えは検知と案内までで、続ける操作は所有者が行う。そのため「利用上限の検知」は基準文の「自動で続けられる」には届かず「部分」。自動リトライもしない。
- 状態をどちらも「部分」とする理由：VM 側では fake CLI 相手に全種別の分類・リセット抽出・ジャーナル記録・unknown の据え置きをドライバで確認済み（新規 24/24、統合回帰 16/16、ツール表示 8/8、ターン制御 26/26、承認の深掘り 27/27）で、実レンダラーでも ui-check のスクリーンショット（未ログイン案内と上限案内）で見た目を確認済み。ただし実機の CLI（Claude Code 2.1.335 / 実 Codex の実アカウント）が実際に返す失敗文面での確認は、ログイン済み Bot での実機確認が済むまでは断定しない（承認フローの扱いに倣う）。

実装メモ（2026-12-06、Antigravity の ACP 承認： §2「承認の提示」「承認の永続許可」「質問への回答」の agy における姿）：
- 背景： 当初の agy 実装は print モードの stream-json で、対話式の承認チャネルが無かったため ask モードを `--mode plan`（計画専用）に写していた。所有者の指摘（「agy でも承認があったはず」）を受けて Orca の実装を確認したところ、Orca は agy を ACP（`agy acp`）で接続し、承認は `session/request_permission` で届くことが判明。オーナーの「迷ったら Orca を見る」ルールに従い、プロトコル形状と antigravity 方言を根拠に AgySession を ACP へ作り替えた（print モードの経路は廃止し一本化）。輸送層は `src/main/acp.ts`（JSON-RPC 2.0 / NDJSON、未対応メソッドは -32601 で即答しターンを止めない）。
- 承認の提示： `session/request_permission` を Claude の can_use_tool と同じ承認フローに載せる。道具呼び出しは方言のコマンドフィールド変種を正規化したうえで Claude の語彙に写像する（execute→Bash＋{command}、edit→Edit、read→Read、search→Grep、fetch→WebFetch）ため、要約・詳細・ルールの subject が他プロバイダーと揃う。オプションの `_meta` に付く `agy.security.warning` は承認カードの詳細先頭に警告として出す。所有者の回答は提示されたオプションの選択として返す（許可＝allow_once 優先、拒否＝reject 系、どちらも提示が無ければ cancelled）。full モードで起動フラグを付けても要求が届いた場合は allow_once を即答する（Orca の full-access ハンドラと同じ。ただし質問は除く）。
- 承認の永続許可： 保存済みルール（permissions.json）の評価はプロンプト前に main が行い、一致したら allow_once を選んで即答する（Manta の保存側だけが永続的な許可の持ち主になるよう、agy 自身の allow_always は自動応答では選ばない）。「常に許可」は agy が allow_always オプションを提示したときだけ出し、保存するルールはその呼び出し自身が定めるルール（subject があれば subject 付き、無ければ道具全体。Claude の fallback と同じ）。自動許可した呼び出しは道具行に注記が残る。
- 質問への回答： agy の質問は2形で届く。(1) `interaction_` で始まる toolCallId の request_permission — 自動承認の対象にせず（full でも聞く）、質問パネルに選択肢として出す。回答は提示された選択肢ちょうど1つの選択でしか返せない（方言の明記）ため、自由入力や複数選択は cancelled に倒す。(2) `elicitation/create` のフォーム — initialize で form 能力を宣言し、フィールドを選択肢／複数選択／自由入力に写像して質問パネルに出す（`<key>_other` の相方フィールドは畳む）。回答はスキーマ値（選択肢は const、真偽は boolean、数値は数値化）に写して返す。表示上限（6問）を超えた素のテキストフィールドには Orca と同じ「表示されなかった」旨の定型文を入れる。
- 移植しなかった方言の範囲（意図的な切り捨て）： サブエージェント／子セッションの中継、モデルファミリーと effort の選択肢、compaction・usage 更新、plan 更新、スラッシュコマンド、汚染モデルのセッション差し替え機構（その喪失形状そのものは汎用フォールバックでカバー）、fs/terminal のクライアント能力（宣言しない）。思考（thought）チャンクの表示も従来どおり範囲外。
- 状態を「部分」のままにする理由： VM 側では Orca の形状に沿って書いた fake ACP シム相手に、承認・常に許可・質問・フォーム・停止・再開・失敗分類までドライバで確認済み（新規 58/58、回帰 16/16・8/8・26/26・27/27・24/24、PTY 22/22）で、実レンダラーでも ui-check のスクリーンショット（agy-main のライブ返信、agy-ask の承認パネル）で確認済み。ただし実機の agy 1.5.25 が ACP で実際に返す形状（オプション構成・警告メタ・フォームの実形）は未確認で、ログイン済み agy Bot での実機確認が済むまでは断定しない（他の承認フローの扱いに倣う）。

実装メモ（2026-12-06、Codex 輸送の app-server 化： §2「承認の提示」「承認の永続許可」「質問への回答」「ターンの停止」「セッション再開」の Codex における姿）：
- 背景： 全コード照合（ORCA-ALIGNMENT 再構築項目1）で、one-shot の `codex exec` 輸送が「Codex には対話式の承認チャネルが無い」という誤った前提の上に立っていることが判明した。Orca は Codex を app-server（JSON-RPC / NDJSON の長期プロセス）で駆動し、承認・elicitation・質問がすべてサーバ発のリクエストとして届く。CodexSession を app-server へ作り替えた（輸送は agy と同じ `src/main/acp.ts` の AcpPeer を再利用）。あわせて、Manta 独自の 120 秒ウォールクロック・ターンタイムアウトを撤去した（Orca に相当物は無く、リクエスト単位のタイムアウトのみ。Claude・agy のセッションにも同種の上限が無いことを確認済み。ワーカー側の 30 分上限はプロバイダー中立の別物として存置）。
- 接続とスレッド： `codex app-server` を Bot ごとに1プロセス常駐させ、`initialize`（Orca のパラメータ形状、clientInfo は Manta のもの）→ `initialized` の順に握手する。タイムアウトは initialize の 15 秒のみ（ローカルな競合で、切れたら子プロセスを捨てる）。スレッドは `thread/start`／`thread/resume`（`{excludeTurns: true}`）で、ポリシーは Orca の codex-permission-policy の形状を thread 単位で渡す。full は `{approvalPolicy: 'never', sandbox: 'danger-full-access'}`。ask は `{approvalPolicy: 'on-request', sandbox: 'workspace-write', approvalsReviewer: 'user'}` — sandbox だけ Orca のチャット Ask（read-only）から逸脱する。理由： Bot ホームはその Bot のワークスペースであり、自分の記憶ファイル（SOUL.md / MEMORY.md / memory/）への書き込みまで毎回承認になると運用が成立しない（ORCA-ALIGNMENT の逸脱記録にも記載）。サンドボックスの外への昇格は従来どおり承認として届く。人格は従来どおりホームの AGENTS.md をターンごとに書き直す方式を維持。
- ターンと表示： `turn/start`（`{threadId, clientUserMessageId, input: [{type: 'text', text}]}`）で開始し、通知を既存の TurnEvent に写す。テキストは `item/agentMessage/delta` で流し、デルタが来なかった item だけ完了通知の全文を出す。道具行は `item/started`／`item/completed` の commandExecution・fileChange・mcpToolCall・webSearch を camelCase の実形で正規化する（表示名は従来どおり Bash／Edit 等）。`error` 通知は `willRetry` の間は通知行に留め、失敗は `turn/completed` の turn.error で一度だけ確定させ、失敗分類（failures.ts）への入力は従来どおりエラーテキストと stderr 末尾を保つ。停止は保留中リクエストの dismissed → `turn/interrupt` → 3 秒猶予 → ツリー kill（Claude と同じ作法）。
- 再開の判別： `thread/resume` のエラーを形で判別する（Orca の codex-structured-thread-open）。`-32600` かつ「no rollout found for thread id <id>」＝ スレッド失効 → ハンドルを破棄して通知行を出し、新規スレッドで同じメッセージを送り直す。「is archived」＝ `thread/unarchive` して再試行。「is closing」／「already has an active writer」＝ 待って再試行。それ以外は通常の失敗として表面化する。
- 承認の提示： サーバ発の `item/commandExecution/requestApproval`・`item/fileChange/requestApproval` を既存の承認フロー（保存済みルール → 承認カード）に載せ、応答は `{decision: 'accept' | 'acceptForSession' | 'decline' | 'cancel'}`（サーバが提示した選択肢の範囲内）。それ以外のサーバ発リクエストは Orca の disposition 表どおりに処理する： `item/permissions/requestApproval` は `{permissions: {}, scope: 'turn', strictAutoReview: true}` で即答、`item/tool/call` は失敗で即答、旧式の applyPatch／execCommand 承認は `{decision: 'abort'}`、attestation と ChatGPT トークン更新は -32001、モデル化できないプロンプトは -32001、未知のメソッドは -32000。
- 承認の永続許可： commandExecution／fileChange は Claude と同じ語彙（Bash＋{command}／Edit＋{file_path}）に写像するため、保存済みルールの照合と「常に許可」の保存がそのまま効く。自動許可した呼び出しは道具行に注記が残る。MCP ツール承認（後述）は elicitation に安定したルール subject が無いため、保存済みルールの照合も「常に許可」の提示もしない（Orca に無い規則を発明しない）。
- 質問への回答： `item/tool/requestUserInput` を質問パネルに載せる（質問は `{id, header, question, options}` の形。パネル側の回答は質問文キーなので、id への写し戻しを持ち、応答は全質問 id を含む `{answers: {<id>: {answers: [...]}}}`。dismiss は全質問に空の answers）。MCP の elicitation は2形： ツール承認形（`_meta.codex_approval_kind === 'mcp_tool_call'` かつスキーマに項目なし）は Codex 自身の TUI と同じ応答（accept／session 永続の accept／cancel＋理由）で承認として扱い、フォーム形は agy と同じフォーム写像（parseAcpFormFields／buildAcpFormContent、必須項目がすべて表示されることの確認付き）で質問パネルに載せる。プロンプトでない elicitation は `{action: 'decline', content: null, _meta: null}` で即答する。
- 状態を「部分」のままにする理由： VM 側では Orca のキャプチャ形状に沿った fake app-server シム相手に、握手順序と clientInfo、ask／full ポリシーの thread/start への伝播、turn/start の入力形、デルタのストリーミング、道具行、thread id の session.json への永続化、承認の許可／拒否、fileChange 承認（Edit 語彙）、requestUserInput の往復と dismiss、MCP ツール承認とフォーム elicitation、120 秒超ターンの無殺し（加速形）、interrupt、再開の3判別（失効／archived／正常）、willRetry 通知と失敗の単一確定、認証失敗の分類、ターン中のプロセス死と復帰までドライバで確認済み（新規 77/77、統合回帰 20/20、strict tsc とビルド通過）。ただし実機の Codex（codex-cli 0.174.0）が実際に返す通知・リクエストの実形は未確認で、ログイン済み Codex Bot での実機ラウンドトリップが済むまでは断定しない（他の承認フローの扱いに倣う）。なお `requestUserInput` の未回答の質問に対する空 answers は Orca の応答ビルダー（全 id を運ぶ）に倣った仮定であり、実機で確認する点として残す。

実装メモ（2026-12-06、Claude 輸送の Agent SDK 化： §2「承認の提示」「承認の永続許可」「質問への回答」「ターンの停止」「セッション再開」の Claude における姿）：
- 背景： 全コード照合（ORCA-ALIGNMENT 再構築項目9）で、ClaudeSession が print モードの stream-json を手組みで話す輸送は、根拠の記録が無い独自実装と判定された。根拠は Claude Code 2.1.150 の spike と Orca の 2.1.280 fixture のみで、実機の 2.1.335 では未検証の非公開面（control_request の形状、permission_suggestions、interrupt の意味論）を Manta が単独で保守する形になっていた。Orca の Bot は Claude Agent SDK の structured セッションで駆動するため、ClaudeSession を SDK の `query()` ホストへ作り替えた（手組みの spawn・NDJSON パーサ・制御プロトコルの書き戻しは廃止）。
- 境界： SDK の呼び出しは `src/main/claude-sdk.ts` に閉じた。SDK は ESM のみで main バンドルは CommonJS のため、遅延ロードの動的 import が唯一の境界になる（Orca の lazy な読み込みと同じ形）。Orca の queryImpl 差し替えと同じ差し込み口をドライバ用に持ち、scripted な fake SDK に差し替えられる。ユーザーメッセージは Orca の `claude-agent-sdk-user-message-queue` の形を移植した非同期キューで query に流し続ける（MIT。出典はファイルヘッダと THIRD-PARTY-NOTICES.md）。依存追加： `@anthropic-ai/claude-agent-sdk` ^0.3.330（出荷時に Mac 側 package.json への追加とインストールが必要）。
- 起動オプションは Orca の launch 形状（`structured/launch/claude-structured-launch-resolution.ts` の組み立て）： cwd は Bot ホーム、env はアカウントのもの（CLAUDE_CONFIG_DIR＝アカウントフォルダ。物理分離は不変）、`pathToClaudeCodeExecutable` は解決済みの claude バイナリ、systemPrompt は claude_code プリセット＋Bot 指示の append、partial messages 有効、モデルは bot.json の model を SDK の `model` オプションで渡す。権限は ask＝型付きの `permissionMode: 'default'` ＋ canUseTool、full＝extraArgs の `dangerously-skip-permissions`（型付き bypassPermissions は古いバイナリが拒むフラグを出すため、Orca も full ではこの extraArgs を使う）。ユーザーダイアログは対応する面が無いため `onUserDialog` を cancelled で返し、`supportedDialogKinds` は空（Orca の structured launch と同じ）。
- 承認・質問： canUseTool が既存の承認／質問フローにそのまま載る。allow は `updatedInput` に元の input を必須で echo し、deny は message を必須とする（どちらも SDK の PermissionResult の形で、Orca の prompt replies と一致）。常に許可は従来どおり Bot 単位の permissions.json が持ち主で、許可答弁には suggestions を destination 'session' に書き換えた `updatedPermissions` を付ける。AskUserQuestion は answers を質問文キーで updatedInput に差し戻し、dismiss は Orca の定型文の deny。full でも AskUserQuestion と ExitPlanMode は自動許可しない（Orca の USER_ANSWERED_TOOLS の carve-out）。CLI が要求を取り下げたら abort シグナルで検知し、応答を書かずに null で settle する（Orca のキャンセル意味論）。
- 再開： 起動前にトランスクリプトの実在を検証する（Orca の `claudeLaunchResumesTranscript`）。保存済み session_id のトランスクリプトが、そのアカウントの CLAUDE_CONFIG_DIR 配下（`projects/<bucket>/<id>.jsonl`）に無ければ、失効したものとして破棄し、通知行を出して新規に始める（推測で送り直す従来方式は廃止）。検証を通過した場合のみ SDK の `resume` オプションで再開する。それでもプロバイダーが "no conversation found" の形で拒んだ場合に限り、従来のフォールバック（破棄→通知→同じメッセージを新規セッションで送り直し、1回まで）が働く。session_id は init／result メッセージから学んで session.json に保存する。
- 停止： `Query.interrupt()`（割り込まれたターンは error_during_execution の result で終わり、それが確定信号）。3 秒の猶予と、応答が無ければ query を閉じてローカルで確定する作法は従来どおり。保留中の承認・質問は応答を書かずに片付ける（割り込みが supersede する）。
- 失敗： result メッセージの errors／result 文字列を failures.ts で分類する従来の経路を維持し、rate_limit_event（status "rejected" の resetsAt）による上限リセットの補強も SDK メッセージで同じに効く。init 前に query が死んだ場合は spawn 系の失敗として分類し、ターン中の死は stderr 末尾（SDK の stderr コールバックで捕捉）とともに crashed に倒す。
- ワーカー： `src/main/workers.ts` の Claude ランナーも同じ SDK 輸送のワンショット形（文字列プロンプト）に揃えた。子プロセスは `spawnClaudeCodeProcess` で Manta が detached に spawn し、管理側のタイムアウト／破棄がツリーごと kill できる従来の形を保つ。canUseTool は渡さない（ask のワーカーでは承認が要る道具が自動拒否になる。print 時代と同じ意味論）。
- 状態を「部分」のままにする理由： VM 側では scripted な fake SDK（境界差し替え）相手に、オプション組み立て（cwd／env／resume／permissionMode／pathToClaudeCodeExecutable）、テキストのストリーミング、道具行、承認の許可／拒否／常に許可（updatedPermissions の往復）、質問の answers 往復と dismiss、保存済みルールの自動許可、トランスクリプト検証による再開可否、"no conversation found" フォールバック、full の extraArgs、interrupt による停止までドライバで確認済み（新規 54/54）。段階1A/1B の回帰（ジャーナル 19/19、キーチェーン 14/14、キュー 16/16、ACP 19/19、メモリ保護 7/7、UUID 32/32）と ui-check のキャプチャ（全ショット再取得）も通過し、strict tsc とビルドも通過。ただし実機の Claude Code 2.1.335 ＋ 実 SDK が実際に返すメッセージ形状と、ログイン済み Claude Bot での実ツール承認の往復は未確認で、実機確認が済むまでは断定しない（他の承認フローの扱いに倣う）。なおログイン完了判定（ORCA-ALIGNMENT 再構築項目3）は本バッチの範囲外として明示的に残す。

実装メモ（2026-12-06、Orca Bot UI の移植・第1段： 基盤＋チャット＋サイドバー＋承認/質問の配置）：
- 基盤： Orca の `assets/main.css` のトークンブロック（@theme inline、:root、.dark、ステータス色、`.plugin-security-chrome`、通知面、チャット派生色、サイドバーのスクロールバー類、ワークツリーカード面）と `shared/styles/scrollbar-sleek.css` を逐語コピーし、Geist フォントと Tailwind v4 の上に載せた。従来の手混ぜ rgba スタイルは全廃。コピーしたファイルには MIT の出典ヘッダを付け、リポジトリ直下に THIRD-PARTY-NOTICES.md を置いた。記録する切り捨て： ダーク変種は `.dark` クラス単独に簡素化（プラグインテーマとチャット別配色は Manta に無い）、ステータスブロックのセレクタは `:root` / `.dark` に縮約、ベース層から Monaco/xterm 向けのコードフォント平滑化と `ul` リセットを落とした（後者は Tailwind の preflight と重複。Markdown 内のリスト様式は .markdown 側で再指定）。
- チャット： Orca の文書ジャンルへ移行（中央 46rem カラム、アシスタントは素の prose 行、ユーザーはニュートラル色のバブル）。道具行は Orca のツールライン解剖学（カテゴリアイコン＋隅の状態バッジ）へ、失敗行は通知行＋通知ボックスへ、承認カードはトランスクリプト内のセキュリティ面カードへ、質問はコンポーザ枠のステップ式カード（単一選択は自動で次へ）へ移した。送信キュー／ルールバー／一時停止バナー／ログインパネル／依頼フォームはドック側に残してトークンで再スキンした。スクロール追従は Orca の方針（読者の上スクロールでのみ切り離し、最新へ戻るピルを出す）で、切り離し判定はホイール/タッチのジェスチャに限定した（ドックの伸縮によるレイアウト変化で追従が切れないため）。
- サイドバー： Bot 行はワークツリーカード面（A1 適応： カードのトークンを Bot 行に流用）に頭文字アバター、未読の太字、要対応バッジ（承認＝ShieldQuestion／質問＝CircleHelp／未ログイン＝CircleAlert）、作業中スピナー、状態の活動行、相対時刻を載せた。アカウント行は Orca の AccountCard 解剖学に寄せた2段組み（名前行＋状態行にログイン/再ログイン）。ログイン状態の表示は直前の修正どおり存在意味論のまま（ログイン済み／未ログイン＋常時「ログインし直す」）。
- 逸脱・先送りの記録： A3（アカウントをサイドバーから設定へ移す）と A7（ルールバーを廃して権限ページへ）は、移行先の面（設定シェル）が移植マップ第7段で未着手のため今回は見送り、両面とも現位置で再スキンのみ。§5 のログイン再設計（リンク通知/貼り付けパネル化、xterm 廃止）、§6 の設定シェル化と NewBotDialog 化、§7 のスケジュール面、A4(b) の needs-you セクションも次段以降。コンポーザは多忙時に停止と送信の両方を出す（Orca の単一切替からの逸脱。理由： Manta の送信キューモデルでは応答中の送信が正規の操作のため）。ヘッダは単一ペイン前提でインラインのまま（A5 の注記どおり、オーバーレイ化はしない）。
- 検証： strict tsc＋ビルド通過。ui-check で全29ショットを再取得し、承認カードがトランスクリプト内に固定されること、質問カード、道具行、ワーカーカード（イベント行解剖学、A6）、ルールバー、ジャンプピルを確認。ダーク配色は CDP のメディアエミュレーションで別途2ショット確認（.dark トークンが全面に効くこと）。統合回帰ドライバ 20/20。実機（Mac の実アプリ）での目視確認は次段の出荷時に行うため、本メモの範囲は「部分」の扱いとする。

実装メモ（2026-12-06、Orca Bot UI の移植・第2段： ログイン＋設定シェル＋プリミティブ。移植マップ手順 5–9）：
- プリミティブ： Orca の components/ui から select / input / textarea / label / switch / badge / dialog（＋ dialog-layout-context、portal-container-context、use-overlay-focus-scope、tooltip）と、その推移依存（lib/overlay-interaction の2ファイル、lib/text-input/ime の3ファイル、lib/keyboard/keyboard-input-modality）を逐語コピー（計17ファイル、出典ヘッダ付き）。dialog.tsx の唯一の適応は i18n 層を持ち込まず `useTranslate` のフォールバック文字列（'Close' / 'Minimize'）をそのまま埋めたこと（ファイルヘッダに記録）。レンダラー内のネイティブ `<select>` は全廃（残数 0 を実 DOM でも確認： チャット／作成ダイアログ／依頼フォーム／設定の両ページで `querySelectorAll('select')` = 0）。素の input/textarea もフォーム面では Input/Textarea プリミティブに置き換えた（コンポーザとダイアログの名前見出し入力は Orca 自身も素の要素で組むため対象外）。
- ログイン（手順5、§5）： パネルを Orca の解剖学（状態行＋スピナー、URL のモノスペースチップ＋コピー/開く、貼り付けフォーム＋「続ける」）に作り替え、3プロバイダー共通の1枚にした。生出力 `<pre>` と xterm 端末は廃止。agy の輸送は `agy acp --login` のパイプ方式に統一し、pty.ts・Python ブリッジ・PTY 用 IPC・@xterm 依存を撤去（詳細は §3 の agy メモ）。LoginStatus の存在意味論と常時提示の「ログインし直す」は不変。
- 設定シェル（手順6–7、§6）： チャット下に積むパネルを廃し、専用シェル（280px ナビ＋ `max-w-[784px]` コンテンツ、`.settings-view-shell` の密度 CSS を Orca から逐語コピー）に移した。ページは アカウント / について / Bot ごと。アカウントはサイドバーから設定へ移設（A3 完了）： プロバイダーごとのグループに Orca の AccountCard（ランタイムタグ＋要ログインのアテンションタグ＋常時「ログインし直す」）を並べ、追加フォームとログインパネルも同ページに置く。Manta には「アクティブなアカウント」が無いため、カードの Active 状態は持たない（A10 のとおり）。Bot ページは Bot（名前/モデル/アカウント/一時停止スイッチ）・プロジェクト・ワーカー・スケジュール・権限・削除のグループ構成で、常に許可ルールは権限グループへ移設しチャットのルールバーは廃止（A7 完了）。スケジュール編集は当初 Manta のトリガー意味論（interval/daily/weekly/once）のまま Orca の行解剖学に載せた（A11 として記録した逸脱： Orca の cron/RRULE 式は持たない。時刻・日時フィールドは Input プリミティブの type=time / datetime-local）。この逸脱は段階2第3段で解消した： トリガーに weekdays / custom（cron・RRULE 式）が加わり、式の入力欄と任意のタイムゾーン欄が同じフォームに載っている（§5 の段階2第3段メモ参照）。削除確認（Bot・アカウントとも）は confirm ダイアログ化した。
- Bot 作成（手順6、§6）： サイドバーのインラインフォームを廃し、NewBotDialog（form サイズのダイアログ： グラデーション帯＋名前の見出し入力＋ Identity テキストエリア＋ Agent/Permissions の2列ピッカー＋ Account 行）に移した。記録する省略： 写真・ホスト・テンプレートは Manta に無い機能のため持たない。アカウントの明示選択は DESIGN.md §2 の決定どおり維持。
- 残る先送り： A4(b) の横断「Needs you」セクション（サイドバー）は未着手。設定ナビの検索欄（Orca にはある）は Bot 数が少ないため省略（記録する逸脱）。§7 のスケジュール面は Bot ページ内のグループとして統合済みで、独立ページは持たない。
- 検証： strict tsc（node/web 両方）＋ビルド通過。ui-check で全30ショットを再取得： 新ログインパネル（Codex 05、agy のパイプログイン開始 19・完了 20）、設定シェル（アカウントページ 30、再ログイン可能な codex-relogin カード 29、Bot ページ 22、プロジェクト/ワーカー 26、スケジュール 27、権限グループのルール 14）、作成ダイアログ 04、アカウント追加フォーム 06、一時停止スイッチ経由の停止バナー 23。ネイティブ select の残数は実 DOM プローブでも 0。状態は実機（所有者の実アカウントでの agy ログイン往復と設定シェルの目視）が未確認のため「部分」のままにする。

実装メモ（2026-12-06、再構築 段階1A — 状態の正しさ3件： キーチェーン読み取り・送信キュー永続化・ジャーナル完全性）：
- Claude のキーチェーン読み取り（`src/main/keychain.ts` 新設、`auth.ts` の判定を非同期化）： Orca は macOS で Claude の資格情報を、設定フォルダごとのキーチェーン項目（`Claude Code-credentials-<sha256(NFC 正規化したフォルダ絶対パス)[:8]>`、キーチェーンユーザーは OS のユーザー名）を先に読み、ファイル `.credentials.json` をフォールバックにする（一次資料： Orca の `src/main/claude-accounts/runtime-auth/keychain.ts`、`src/main/macos-keychain/generic-password.ts`、`src/main/rate-limits/providers/claude/claude-oauth-credentials.ts`）。Manta はファイルしか見ていなかったため、キーチェーンに保存された実ログインを「未ログイン」と誤判定し得た。同じ読み順・命名・`security find-generic-password` のシェルアウト（3秒タイムアウト、未発見＝終了コード44 の区別）を移植した。秘密は main の中だけで有無判定に使い、どこにも新たに保存・表示しない（Orca は自前のトークン利用のためにプロセス内でパースするが、Manta は CLI 自身が自分のストアを読むため受け渡し自体が不要）。判定の分岐： 項目があればその内容で判定（空の oauth ファイルに隠れない）、項目が無ければファイルで判定、キーチェーン自体が使えない（ロック等）場合はファイルの判定に倒し、健全性は従来どおり実失敗チャネル（failures.ts）が裁く。ファイル側の材料は Orca のパースに合わせて accessToken または refreshToken の存在に広げた。綴りの集合は、Manta が常に解決済みの絶対パスしか渡さないため、実パスと realpath の2形（末尾スラッシュ有無）だけに絞った（Orca は `~` / `$HOME` のリテラル綴りも持つが、Manta の生成経路では生じない。理由としてここに記録）。アカウント削除時は Orca と同じく対象項目を消してからフォルダを消す（`claude-account-folder.ts` の removeClaudeAccountFolder。最大4回まで delete を繰り返す作りも同じ。失敗してもフォルダ削除は止めない）。
- 送信キューの永続化（`queue.jsonl`、journal.ts が所有）： Orca の提出は write-ahead のジャーナル行で、「引き渡し（handover）が記録されていない提出はまだキューに残っている」が復元の意味論（Orca の `agent-session-journal-types.ts`）。同じ形で、キュー操作（追加・引き渡し・取り除き・保持・解放・破棄）を先にファイルへ追記してからメモリを変える。復元は Bot への最初のアクセス時に行い、`bots:history` の呼び出しが復元済みキューの提示と（保持中でなくアイドルなら）順序どおりの再開まで担う。再起動を越えて保持（停止）状態もそのまま残る。Bot の破棄は永続キューも消す（従来のメモリ上の破棄意味論をディスクへ拡張）。
- ジャーナル完全性（journal.ts）： 上記のジャーナルメモの新契約どおり。加えて、途切れた末尾への追記が断片と新しい行を糊付けして2行まとめて壊す事故を防ぐため、追記前に末尾を修復する（最終行が完全な JSON なら改行で終端し、断片なら最後の完全な行の終わりまで切り戻す。完全な行には触れない）。拒否はプロセス内で Bot ごとに一度だけエラー行として画面へ出し、会話は継続する。対象は会話ジャーナルだけ（schedules の実行履歴と bots の readRecord にも同じ読み飛ばしパターンが残っており、フォローアップとして台帳に記録）。
- 検証： スタブ `security` CLI のフィクスチャで判定14件（キーチェーンのみ／ファイルのみ／refresh のみ／キーチェーン優先／キーチェーン使用不可＋ファイル／削除で項目も消える）、キュー永続化ドライバ16件（再起動を越えた中身・順序・保持・取り除き・破棄・クラッシュ後の再開順序）、ジャーナルドライバ19件（正常／途切れた末尾＋修復／途中破損の表面化と追記拒否・ファイル無傷／未知の形の行／末尾の未知行）を全件確認。strict tsc とビルド、ui-check のスクリーンショット回帰も通過。実機での確定は次回パッケージ更新時： 特にキーチェーン分岐は、所有者が実 Claude ログインを作るまでは実物で証明できない（フィクスチャ止まり＝この3件とも状態は「部分」の根拠の一つ）。

## 3. アカウントとログイン

| 項目 | Orca Bot の基準 | 状態 |
| --- | --- | --- |
| アカウント分離 | Bot ごとに使うアカウントが分かれ、混ざらない | 済（物理分離） |
| アカウント管理 | プロバイダーごとに複数アカウントを管理でき、Bot 作成時にどのアカウントの利用を許可するか指定できる | 済 |
| ログイン状態の表示 | その Bot がログイン済みかどうか分かる | 済 |
| アカウントの識別表示 | どのアカウント（メールアドレス等）でサインインしているか分かる | 部分 |
| ログインへの導線 | 未ログインなら、アプリからログイン作業に入れる | 済 |
| Antigravity（agy）対応 | agy を第3のプロバイダーとして選べ、アカウント分離・ログイン判定・会話・再開が他プロバイダーと同列に動く | 部分 |

実装メモ（2026-12-06）：
- アカウントは一級の存在（`src/main/accounts.ts`、設計は docs/DESIGN.md §2）。実体は `~/.manta/accounts/<プロバイダー>/<アカウント名>/`（account.json ＋ CLI 自身が書くファイル群）で、プロバイダーごとに複数を持てる。Bot は `bot.json` の `account` で参照するだけ。物理分離はアカウント単位に移り、アカウント同士はフォルダで分かれる。「全体でアクティブなアカウント」のポインタは持たない。
- Bot 作成時は、選んだエージェントの既存アカウントから選ぶか、新規アカウント名をその場で作るかを明示する。アカウント未指定の Bot は作れない（勝手に発明しない）。アカウントの削除は、そのアカウントを参照している Bot がある間は拒否する。
- 状態の判定は `src/main/auth.ts` でアカウント単位に行う（非同期。Keychain 照会が子プロセス実行のため）。アカウント一覧の取得時に main 側で判定して `loginStatus` として返し、Bot の状態表示はその Bot が参照するアカウントの状態をそのまま使う。判定は資格情報の「有無」だけ： Claude Code は macOS では Orca と同じくキーチェーン先行（アカウントフォルダを指す `Claude Code-credentials-<sha256(フォルダ)[:8]>` の項目を先に読み、無ければ `.credentials.json`。どちらも accessToken または refreshToken の存在が材料。2026-12-06、段階1A で追加。詳細は実装メモ「段階1A」を参照）、Codex は `auth.json`（`OPENAI_API_KEY` または `tokens.access_token` の有無）、Antigravity はトークンファイルの存在。期限は判定にも表示にも使わない（意味論の詳細と経緯は直後の実装メモ「ログイン状態の意味論の差し替え」を参照）。トークンの値は読み取って返さない（キーチェーンの秘密も main の外へ出さない）。
- ログインはアカウントごとに一回で、同じアカウントを使う Bot はそのログインを共有する（Bot ごとに同じアカウントへ別々にログインする形は採らない。認証情報のコピーが複数あるとトークン更新が競合して壊れるため）。
- 導線は `src/main/login.ts` の LoginManager で、実行単位はアカウント（provider ＋ アカウント名）。当初はターミナルを開く方式だったが、所有者のフィードバック（2026-12-06：ターミナルが立ち上がるのは微妙、Orca のように Manta 一つで完結させたい）を受けてアプリ内完結に作り替えた。「ログインする」でエージェント自身のログインコマンド（Claude Code は `claude auth login`、Codex は `codex login`、Antigravity は `agy acp --login`）をアカウントの環境変数（CLAUDE_CONFIG_DIR / CODEX_HOME / HOME）付きで main プロセスの子プロセスとして実行し、サインインはログインパネル（設定のアカウントページとチャット画面のドックで共用）に集約される。サインイン URL が出力されたら既定ブラウザで開く（OAuth 自体はブラウザの仕事）。コードの貼り付けを求められたら、パネル内の入力欄からプロセスの stdin へ送る。キャンセルもアプリ内。ログイン自体は所有者の一回限りの行為で、Manta は代行しない（認証情報は CLI がアカウントフォルダへ直接書く）。チャットヘッダーの「ログインする」は、その Bot のアカウントへのログインのショートカット。
- 移行： アカウント一級化より前に作られた Bot（bot.json に account が無く、Bot フォルダ内に account/ を持つ）は、一覧取得時に自動で移行する。Bot と同名のアカウントを作り、旧フォルダの中身をそちらへ移動して bot.json に参照を書き込む。移動は冪等で、アカウント側に既にあるファイルは上書きせず、移しきれなかったものは旧フォルダに残す（認証情報を失わないため）。
- 送信はログイン状態では止めない（判定が外れたときに動く Bot を止めないため）。未ログインで送るとセッション側のエラー表示が出る。
- 実機確認：Codex の実ファイル形状は 2026-12-06 に確認済み（Bot「test」で実際にログインが完了し、`auth.json` の `tokens.access_token` を判定が拾える形だった）。この Bot は移行対象で、実機での移行確認は次回の一覧取得時に行われる。Claude Code 側の実機ログイン確認は、最初の Claude Bot 作成時に行う。

実装メモ（2026-12-06、ログイン状態の意味論の差し替え — Orca への整合）：
- バグ（実機で発生）： Codex アカウントのログインが、ログインの約1時間後にアプリ上で「有効期限切れ」になり、再ログインの導線も無い行き止まりになった。実物の `auth.json`（所有者の Mac で確認）は、id_token の exp ＝ 発行の約1時間後、access_token の exp ＝ 約10日後、refresh_token あり、last_refresh ＝ ログイン時刻、という形だった。旧判定は id_token の exp を「ログインの有効期限」として優先採用していたため、実際には有効なログインを期限切れと決めつけていた。裏取りとして、同じ CODEX_HOME で CLI 自身の `codex login status` を実行すると "Logged in using ChatGPT" が返った — 壊れていたのはログインではなく Manta の意味論だけ。
- Orca のモデル（一次資料で再確認）： Orca はトークンのクレームから期限を事前に判定しない。`shared/agent-accounts/codex/codex-account-auth-warning.ts` の警告は 'missing-sign-in'（資格情報が無い）と 'stale-sign-in'（実際の usage 読み取りが認証エラーで失敗した）だけで、後者は `codex-auth-errors.ts` の実エラー文面の分類（refresh token has expired / was already used / was revoked、token_revoked/expired/invalidated、401 等）に一致したときにだけ立つ。Claude 側のアカウント層にも exp / expiresAt の使用は無い。つまり健全性は「使ったときの実失敗」で判定するのが Orca の作り。
- 新しい意味論（`src/main/auth.ts`）： LoginStatus は `{ loggedIn }` のみに簡素化した。loggedIn ＝ 構造的に有効な資格情報が存在すること（Claude: `claudeAiOauth.accessToken`、Codex: `OPENAI_API_KEY` または `tokens.access_token`、agy: トークンファイルの存在）。期限は判定にも表示にも使わない。refresh_token がある場合はもちろん、無い場合でも、期限切れの access token はそれだけでは「期限切れ」にならない — 本当に失効していれば、送信したターンが失敗し、failures.ts が not_authenticated に分類して「ログインし直す」導線を出す（Orca の実失敗駆動と同じ役回り）。以前 BENCHMARK に書かれていた「期限は JWT の exp から読む（Orca も同じ読み方）」は誤りだったので撤回する（Orca が exp を読むのは識別表示の email クレーム等で、ログイン期限の判定ではない）。これは「特に理由がない限り Orca に合わせる」ルール（AGENTS.md）に対する逸脱の除去であり、逸脱として残す理由は無い。
- レンダラー： チャットヘッダーの「（有効期限切れ）」文言を撤去。ログイン操作は状態に関係なく常時提示する — アカウント行とチャットヘッダーの両方で、未ログインなら「ログインする」、ログイン済みなら「ログインし直す」。再ログインは既存の LoginManager フローをそのまま使う（main 側にログイン済みゲートは無く、CLI のログインが資格情報を置き換える）。以前はボタンが未ログイン時にしか描画されず、誤判定と組み合わさって行き止まりになっていた。
- 状態について： 「ログイン状態の表示」は実機で一周（実ファイル→判定→表示、CLI の status との一致）を確認済みのため表の「済」を維持する。ただし今回の差し替え自体の実機確認（修正版アプリでの表示と再ログイン往復）は次回のパッケージ更新時に行う。

実装メモ（2026-12-06、アカウントの識別表示）：
- `src/main/auth.ts` の `getAccountIdentity` が、プロバイダーの認証ファイルに安全に表示できる識別情報がある場合だけそれを返す。Claude Code は状態ファイル（`.config.json` を優先し、無ければ `.claude.json`）の `oauthAccount`（emailAddress / organizationName）で、Orca の claude-account-folder.ts と同じ読み方。Codex は `auth.json` の id_token のクレームから email（無ければ `https://api.openai.com/profile` クレームの email）で、Orca の codex-auth-identity.ts と同じ。agy のファイルには安全な識別情報が無いため null（何も足さない）。
- 表示先はアカウント行・Bot 一覧の行・チャットヘッダーのログイン状態の3か所。識別情報は表示専用で、ジャーナルやログには書かない。クレームの解析はモジュール内部に閉じ、表に出るのは email と組織名の文字列だけ（ドライバで、ダミーのトークン文字列が返り値のどこにも混ざらないことを確認済み）。状態が「部分」なのは、Claude Code の実機の状態ファイル形状（実ログイン時の oauthAccount の有無）が未確認のため。Codex 側は実ファイルに tokens があることまで実機確認済みだが、id_token クレームの実物確認は次回ログイン状態の表示で。

実装メモ（2026-12-06、Antigravity（agy）対応）：
- agy を第3のプロバイダーとして一通り実装した（`AgentKind` に `antigravity` を追加。アカウント登録・Bot 作成フォーム・ラベル・ログイン・セッションまで全経路）。アカウント分離は DESIGN.md §2 の決定どおりプロセスの `HOME` をアカウントフォルダへ差し替える方式（`accountEnv` が返すのは `HOME` のみ。状態はその配下の `.gemini/` に閉じる）。
- セッションは `src/main/sessions.ts` の AgySession で、`agy acp` を起動して ACP（Agent Client Protocol、JSON-RPC 2.0 / NDJSON）を話す長期プロセス（当初は print モードの stream-json で実装したが、承認チャネルが無いため 2026-12-06 に ACP へ作り替えた。経緯と詳細は §2 の実装メモ（ACP 承認）を参照）。輸送層は `src/main/acp.ts` の AcpPeer。会話の再開は ACP セッション id を `session.json` の `agyConversationId` に保存し、次回 spawn で `session/load`（loadSession が広告されている場合）→ `session/resume` の順に試す。load が再生する履歴は飲み込む（ジャーナルが記録）。保存済み id が失効していた場合は id を破棄して通知行を出し、新規セッションで進める。再開済みセッションでプロンプトがセッション喪失の形（Orca 方言の session-loss 形状）で失敗した場合も、同じフォールバックで送り直す（1回まで）。停止は `session/cancel` で、部分返信がそのまま残る（猶予を過ぎたらプロセスツリーの kill に倒す）。
- 人格の注入は二経路： initialize が agy のシステムプロンプト能力（`agentCapabilities._meta.antigravity.systemPrompt.append`）を広告していれば、`session/new` の `_meta`（`antigravity.systemPrompt.append`）に指示文を載せる（Orca の配送方式。セッションに保持されるため再開時は再送しない）。その際、Manta が書いた GEMINI.md は二重配送を避けて取り除く。広告が無ければ従来どおり Bot ホームの `GEMINI.md` に全文を書き直す（agy のコンテキストファイルの経路）。アカウント側の `~/.gemini/GEMINI.md` はそのアカウントを使う全 Bot で共有されるため、Bot ごとの人格の置き場としては使わない。
- 権限モード： full は起動引数に `--dangerously-skip-permissions`（Orca の起動仕様）。ask は素の `agy acp` で、承認は `session/request_permission` として届き、Claude と同じ承認フロー（保存済みルール→承認カード）に載る。詳細は §2 の実装メモ（ACP 承認）を参照。print モード時代の `--mode plan` への写像（ask＝計画専用という制限）は解消した。
- 道具イベントと失敗分類は ACP の `tool_call` / `tool_call_update` から正規化する（方言のコマンドフィールド変種 CommandLine/Cwd/combinedOutput 等を吸収し、execute→Bash 等の語彙写像でルール評価を Claude と揃える）。失敗は、プロンプトの RPC エラーに加えて、返信チャンク全体が失敗通知（「⚠ …」）の場合も分類する（クォータ通知→usage_limit、「Authentication required」(-32000)→not_authenticated。方言の通知形状は `src/main/failures.ts` に移植）。途中死は stderr 末尾とともにエラーにする。
- ログイン判定は暫定マーカー： `<アカウント>/.gemini/antigravity-cli/antigravity-oauth-token` の存在（agy のファイルストアの OAuth トークン。Orca の credential-presence も同じファイルの存在を「present」の判定に使う）。トークンの値は読まない。`jetski_state.pbtxt` 等は未ログインでも生成されるため判定に使わない。LoginStatus は全プロバイダー共通で期限を持たない（有無だけが判定材料）。
- ログイン導線はパイプ方式に統一（2026-12-06、UI 移植第2段で作り替え）： 当初は「引数なしの `agy` は TTY が無いとサインインフローを進められない（実機プローブで確定： bubbletea が `open /dev/tty: device not configured` で即死する）」ため PTY 方式（`src/main/pty.ts` の Python ブリッジ＋ xterm.js 端末）を実装したが、実機プローブで `agy acp --login` がパイプのまま動くこと（Google のサインイン URL を印字し、stdin へのコード貼り付けを受け付ける。Orca のサインインも同じパイプフロー）を確認したため、LoginManager の antigravity も他プロバイダーと同じパイプ実行（`agy acp --login`）に統一した。pty.ts・Python ブリッジ・xterm 端末・PTY 用 IPC は全て撤去済みで、パッケージの python3 ランタイム依存も消えた。パネルは3プロバイダー共通の1枚（状態行＋ URL チップ＋貼り付けフォーム）になった。
- 状態を「部分」とする理由： VM 側では fake agy（ACP シム）相手に、HOME 差し替えの spawn 実測（argv / cwd / HOME）、initialize の能力交渉、ストリーミングと道具の正規化、セッション id の保存と load 再開（再生の飲み込み）、セッション喪失のフォールバック、承認の往復（許可／常に許可→ルール保存→自動許可／拒否／セキュリティ警告の表示／full の即時許可）、interaction_ 質問とフォーム elicitation の往復、クォータ・認証失敗の分類、session/cancel での停止、途中死までドライバで確認済み（ACP 新規 58/58、既存の回帰 16/16・8/8・26/26・27/27・24/24 も全て通過）。ログインも、fake agy の `acp --login` モード相手に LoginManager の往復（URL 提示とブラウザ起動、HOME 固定、コード入力→トークン生成→状態再判定、キャンセル）を ui-check の実レンダラーで確認済み（スクリーンショット 19/20： パネル表示と完了状態）。実レンダラーでも ui-check のスクリーンショット（Antigravity Bot のチャットとライブ返信、ask Bot の承認パネル、作成ダイアログ、アカウントページ）で確認済み。ただし agy はこの VM に無く、以下は実機（Mac の agy 1.5.25）での確認が済むまで断定しない：
  1. ACP の実際の形状（initialize の能力広告、session/load の可否と再生の有無、request_permission のオプション構成、interaction_ / フォームの実形、失敗通知の文面）。根拠は Orca の ACP 実装と方言で、実 CLI での往復は未確認。
  2. ログイン判定の正しさ： macOS では agy がファイルストアではなくログインキーチェーンを優先する可能性があり（Orca はキーチェーンも別途確認している）、その場合は未ログインと誤判定する（逆の誤判定はしない）。加えて、キーチェーンに保存される場合はアカウント間の分離が HOME 差し替えだけでは効かない可能性があり、2アカウントでの実測が要る。
  3. ~~引数なし `agy` が TTY なしでサインインフローを進められるか~~ → 解決： 進められない（実機プローブ 2026-12-06 で確定）。ただしサインイン専用の `agy acp --login` はパイプで完結する（同じく実機プローブで確定）ため、ログイン導線はそちらに統一した（上記のログイン導線メモ）。残る実機確認は、新パネルでの実 CLI のサインイン往復そのもの（URL の印字形、ブラウザでの認証、コード入力、完了後のトークンファイル生成）。
  4. `agy acp` の実機での効き方（`--dangerously-skip-permissions` の受理、セッション id の永続性、GEMINI.md と _meta 人格の実際の効き方）。

実装メモ（2026-12-06、ログイン完了判定 — 段階2第3段。ORCA-ALIGNMENT 再構築項目3）：
- 完了の判定を「プロセスが終わった」から「資格情報が実際に変わった」へ差し替えた（Orca の `codex-login-auth-snapshot.ts` の `readLoginAuthSnapshot` / `loginAuthChanged` と同じ形）。LoginManager は spawn 前にアカウントの資格情報バイト列のスナップショットを取り（`src/main/auth.ts` の `readCredentialSnapshot`： Codex は auth.json、Claude はキーチェーン先行→`.credentials.json`、agy はトークンファイル。バイト列はメモリ内だけに持ち、永続化もログ出力もしない）、フロー終了時に再読して比較する。完了 ＝ ログイン済み判定が真 かつ バイト列が変化したこと。両スナップショットが読めない場合は有無判定にフォールバックする（Orca は自前フォルダのロールバックを守るために「証明できない変化＝未完了」とするが、Manta のアカウントフォルダは所有者が作るものでロールバック対象が無く、キーチェーンがロックされた健全なログインを未完了と決めつける方が悪い、という記録済みの適応）。資格情報が前回から変わっていない再ログインは「ログイン情報が前回から変わっていなかったため、ログインは完了していません」と明示して未完了にする。キャンセル／期限切れより完了判定を優先する（期限やキャンセルの前に資格情報が変わっていれば完了。Orca が「資格情報が変わった後のキャンセルを拒否する」のと同じ帰結）。
- 期限： プロバイダーごとのフロー期限を入れた（Claude 600 秒・Codex 180 秒は Orca の LOGIN_TIMEOUT_MS、agy 300 秒はそのフロー期限）。期限切れはプロセスを終了させ、残した資格情報で通常の完了判定を行う。Claude のログイン引数は Orca と同じ `claude auth login --claudeai` にした。
- サインイン URL の検証： 出力中の URL は全て公開するのをやめ、プロバイダーごとの検証を通ったものだけを {type:'url'} イベント＋ブラウザ起動の対象にした（検証は Orca の移植： Codex はマーカー行 `navigate to this url to authenticate:` より後でホストが auth.openai.com のものだけ。Claude は claude.com / claude.ai の https で redirect_uri が localhost / 127.0.0.1 への http のもの。agy は accounts.google.com の /o/oauth2/auth（v2 含む）で response_type=code が1つ・redirect_uri が agy のコールバックと完全一致・state が空白なし 1–512 文字のもの）。末尾に届いていない URL は次チャンクまで保留し、切れた URL を公開しない。検証に落ちた URL は出力テキストには残る。
- 重複アイデンティティ： 完了時に `findDuplicateAccount` が同一プロバイダーの他アカウントの識別事実（`readIdentityFacts`： Claude は email ＋ organizationUuid で Orca の isSameClaudeLogin の規則、Codex は providerAccountId 優先・無ければ email で Orca の readCodexAuthIdentity の読み）と照合し、一致すれば完了メッセージで「同じログインがアカウント「X」にも登録されています」と知らせる。Orca は自前レコードへの重複サインインを拒否してロールバックするが、Manta のアカウントは所有者が作るフォルダなので、レコードには触れず表面化だけする（記録済みの適応）。agy はトークンファイルが不透明で事実が読めないため、重複判定は行わない。完了したログインはアカウント記録に `lastAuthenticatedAt` を刻む（Orca の登録スタンプと同じ）。
- 検証： driver-stage2login.js 28/28（fake CLI 相手： 初回書き込み＝完了／無変更の再ログイン＝未完了／変更あり＝完了／同一アイデンティティの第2アカウント＝完了＋重複の表面化／ハングするフローの期限 settle／3プロバイダーの URL 検証の正例・反例／スナップショット原語の単体確認）。ui-check の agy フィクスチャは実物の Google OAuth 形状の URL を印字するよう更新し（旧 .invalid ダミーは新検証で正しく弾かれるため）、キャプチャ全ショット再取得済み。実機（実 CLI・実アカウントでの再ログイン往復、Claude のキーチェーン経由スナップショット）が未確認のため、関連項目の状態は従来どおり「部分」のまま。

## 4. ワーカーとオーケストレーション

| 項目 | Orca Bot の基準 | 状態 |
| --- | --- | --- |
| ワーカー派遣 | Bot がプロジェクト作業をワーカーに委任できる | 部分（UI 派遣に加え、Bot 自身が CLI から派遣可能に。実機未確認） |
| 永続ワーカー | 派遣したワーカーが ID でアドレスでき、続きのブリーフを同じ文脈で受けられる | 部分（VM 検証済み。実機未確認） |
| 同時実行の上限 | 並行して動くワーカー数に上限がある | 部分（Bot ごとに同時 4 件。VM 検証済み） |
| ワークツリー分離 | リポジトリ作業はワークツリーで分かれる | 部分（VM 検証済み。実機・実リポジトリでの確認は未） |
| ワーカーの状態 | 稼働中・完了が分かる | 部分（カード＋イベントで表示。実機未確認） |
| 結果の回収 | ワーカーの成果が Bot の会話に戻る | 部分（カードとジャーナルに加え、Bot 派遣分は完了通知が会話に戻る。実機未確認） |
| 別アカウントのワーカー | ワーカーは Bot 本体と別のアカウントで動ける | 部分（アカウント env で分離。VM で実測、実機未確認） |

実装メモ（2026-12-06、ワーカー v1）：

- 派遣の仕組み（なぜ UI 駆動か）： Orca では Bot のエージェント自身が CLI（`ORCA orchestration worker-start --worktree new-child --repo <project> --agent <agent> --spec '…'`）を叩いてワーカーを起動し、結果はオーケストレーションのメールで Bot に戻る（skill-guides/orca-cli/references/bots.md が根拠）。Manta にはまだエージェントから呼べる面（CLI やツール）が無いため、v1 はオーナーが Bot のチャットから派遣する形にした（ワーカーとプロジェクトを選び、タスクを書く）。派遣・状態・結果は同じチャットのカードに戻る。エージェントが呼べる `manta worker-start` CLI は次段の作業として明記する。ここを偽装（エージェントが呼んだことにする等）はしない。
- ワーカー定義は Bot ごと（DESIGN.md §7）： 名前・エージェント種別・アカウント参照・任意モデル・権限モード・配置を持ち、設定画面から追加・削除できる。プロジェクト登録も Bot ごとで、登録時に git かフォルダかを判定し（派遣時にも再判定する）、既定プロジェクトを持てる。§1 の設定変更でプロジェクト／ワーカーが編集可能になった。
- 配置（placement）は定義側に持つ： `current` / `new-child` / `new-top-level`（既定は new-top-level）。git リポジトリでは常に新しいワークツリーを切る（new-top-level は `<MANTA_HOME>/worktrees/<bot>/<dispatch-id>`、new-child は `<botDir>/worktrees/<dispatch-id>`、ブランチは `manta/<bot>/<dispatch-id>`）。`current` をリポジトリに指定した場合は new-top-level に解決し、要求値と実効値の両方を記録に残す。フォルダではその場で実行する。ユーザーのフォルダに `git init` はしない。（第2段で基底は bot UUID、葉はワーカー ID に変わった。下記の第2段メモ参照）
- 実行はワンショット： 会話セッションのクラスは Bot ホーム・人格・セッション継続に結びついているため流用せず、`src/main/workers.ts` に各プロバイダーのワイヤ形状に沿った一回限りのランナーを置く（Claude は Agent SDK のワンショット query、Codex は `exec --json`、Antigravity は ACP を `src/main/acp.ts` の AcpPeer で）。アカウント env・失敗分類（failures.ts）は共通部品を再利用する。対話的な承認は v1 では持たない： ワーカー定義の権限モードが ask のとき、Claude は canUseTool を渡さない default モード（承認が要る道具は自動で拒否）、Codex は `--sandbox workspace-write`、Antigravity は request_permission に cancelled を返す。full のときは各プロバイダーのバイパス指定になる。既定は ask。
- 記録と結果： 派遣ごとに `<botDir>/dispatches/<id>.json`（原子的書き込み）と、結果が 4000 字を超えた場合の `<id>.result.md` を残す。チャットのカードはインライン結果（表示上限 20000 字）を出し、ジャーナルには派遣時（タスク）と完了時（結果またはファイルへのポインタ）の worker 行を残す。ワークツリーは完了後も残し、カードの「破棄」で `git worktree remove --force`＋ブランチ削除を行う。自動マージはしない。一時停止中の Bot へもオーナーは派遣できる（Bot の自律動作ではないため）。実行は 30 分でタイムアウト（プロセスツリーごと終了し、失敗として分類）。アプリ再起動をまたいだ running 記録は、一覧取得時に一度だけ「再起動で中断」として失敗に倒す。
- 状態を「部分」とする理由： VM 側では実在の一時 git リポジトリと fake プロバイダー相手にドライバで確認済み（57/57）： ワークツリーの場所と新規ブランチ、ワーカーの編集がワークツリーだけに落ちて元のツリーが無傷なこと、ワーカー側アカウントの env（CLAUDE_CONFIG_DIR / CODEX_HOME / HOME が Bot のアカウントと別）、ジャーナルの worker 行、破棄でワークツリーとブランチが消えること、フォルダ派遣がその場で動くこと、失敗が分類されて返ること、2 件の同時派遣が並行して完了すること、new-child の配置先、再起動またぎの記録の後始末。実レンダラーでも ui-check のスクリーンショット（完了カード、派遣フォーム、設定のプロジェクト／ワーカー節）で確認済み。実機の実 CLI・実リポジトリでの往復は未確認。

実装メモ（2026-12-06、ワーカー第2段：エージェント呼び出し＋永続ワーカー。ORCA-ALIGNMENT 再構築項目10）：

- 層の追加： 派遣記録（Task）の上にワーカー実体（WorkerInstance）を置いた。`<botDir>/workers/<wk-id>.json` がアイデンティティ・定義のスナップショット・実行コンテキスト（workdir / branch / repoRoot。最初のタスクで一度だけ切る）・状態（running | idle | closed | discarded）・最新のプロバイダーセッションハンドル・タスク数を持つ。派遣記録は Task 記録として残り、`workerId` / `origin`（ui | bot）/ `sessionId` を加算した（旧記録は欠落として読む）。UI 派遣はワンショットのワーカー（完了で closed。従来のカードの振る舞いそのまま）。永続ワーカーへの `send` は同じ worktree で続きのブリーフを渡し、プロバイダーセッションを再開する（Orca の `orchestration send` が closed なワーカーを再開する形と同じ。再開できるのは closed までで、discarded は拒否）。破棄はワーカー単位（worktree＋ブランチ撤去し、そのワーカーの全 Task 記録に discarded を伝播。UI のカード破棄も workerId 経由で同じ経路に合流）。自動マージはしない。同時実行は Bot ごとに 4 件まで（Orca の目安、C §4.12）。
- エージェントが呼べる面： `cli/manta.mjs`（Node 標準ライブラリのみ・ビルド不要）をアプリに同梱し（electron-builder の extraResources）、Bot ホームに生成する `./manta` ランチャー（MANTA_HOME と Bot の UUID を焼き込み、`ELECTRON_RUN_AS_NODE=1` でアプリ本体が実行。起動時に全 Bot 分を再生成）から呼ぶ。実体は `<MANTA_HOME>/manta.sock`（Unix ソケット）への NDJSON RPC（`src/main/orchestration-server.ts`）で、Orca の CLI→ランタイム RPC と同じ形を no-relay の範囲（同一マシン内のみ・ネットワークリスナーなし・呼び出し元 Bot の id で解決するので Bot は自分としてしか振る舞えない）に置いた。コマンドは `orchestration worker-start / send / worker-list / worker-read / worker-stop / worker-discard` で、レシートには Orca 式に `next` ヒントを出す。Bot はセッション前文の「Delegating work」節とホームの AGENTS.md ポインタでこの面を知る。UI と CLI は同じ WorkerManager の二つの入口で、ワーカー定義・アカウント分離・worktree 規則は同一に効く。
- プロバイダー継続： Claude は Agent SDK の `resume`（`claudeTranscriptExists` で検証できたときだけ。落ちたら新規セッション）、Codex は app-server の `thread/resume`（ワーカーの Codex ランナーをこの段で `exec` から app-server に置き換えた。再構築項目1の残件の解消。無人運転の意味論は不変： 承認は decline、requestUserInput は空回答、elicitation は cancel）、agy は ACP `session/load`（再生は飲み込み、失敗時は `session/new` にフォールバック）。割り込みは RunControl 経由でプロバイダーごとの graceful interrupt（SDK interrupt / turn/interrupt / session/cancel）＋ツリー kill の二段構えに揃えた。
- 結果の戻し方： Bot が派遣した Task の完了は `SessionManager.send` 経由で Bot の会話に通知として戻る（Orca の worker_done メールの Manta 訳。DESIGN.md §7）。ユーザー行にはワーカー名のタグ（ジャーナル `workerWakeId` / `workerWakeName`。スケジュールのタグと同形で、復元履歴とライブ表示の両方に出る）が付き、記憶の出典も `worker "<名前>"` になる。UI 派遣分は従来どおりカードのみで Bot を起こさない。
- 逸脱の記録： (1) worker-start が指すのは Bot ごとのワーカー定義であり、Orca の呼び出しごとの `--agent` / `--account` 指定ではない（C §4.11 で記録済みの定義方式の帰結）。(2) 完了通知はオーケストレーションのメールではなく会話へのタグ付きメッセージ（no-mail モデル。DESIGN.md §7）。(3) CLI の Bot 解決はランチャーの焼き込み id が主で、cwd からの Bot ホーム検出と `--bot` を補助に持つ（Orca の worktree 解決の Manta 訳）。
- ドライバで見つけた実バグ： `send --interrupt` 経路で、割り込み前に読んだ古いインスタンス複製のまま follow-up を開始し、worktree を二重に切って失敗していた（settle 側が書いた taskCount / sessionId を stale 複製が踏む）。割り込みの settle 後にインスタンスを再読するよう修正（sendToWorker / stopWorker / discardWorker の3箇所）。stage1b-uuid ドライバの worktree パス期待値も、葉が派遣 ID からワーカー ID に変わったため追随した（bot UUID でキーする検証意図は不変）。
- 検証： strict tsc＋ビルド通過。driver-stage2workers.js 67/67： fake SDK・fake codex（app-server）・fake agy（ACP）相手に CLI を実サブプロセスで駆動し、起動→follow-up で同一セッション再開（3プロバイダーとも）→ worker-read → discard で worktree / ブランチ消滅、UI 派遣の回帰、worktree 分離、フェイクが記録した env によるアカウント分離（CODEX_HOME / CLAUDE_CONFIG_DIR / HOME）、同時上限の拒否、busy 拒否と --interrupt、stop→send での再開、ジャーナルの workerId、キューの wake タグ永続化、stale 状態の settle を確認。回帰： stage1a 19/14/16、stage1b 19/7/32、stage2sdk 54、ui-check 全ショット再取得。実機（実 CLI・実アカウント・実リポジトリで Bot 自身が派遣する往復）が未確認のため、状態は「部分」のまま。

## 5. スケジュール実行

| 項目 | Orca Bot の基準 | 状態 |
| --- | --- | --- |
| 定期実行の登録 | 時間指定で Bot が起きて仕事をする | 部分 |
| 一覧・編集・削除 | 登録した実行を見て、変えて、消せる | 部分 |
| 実行結果の通知 | 実行の結果がチャットに届く | 部分 |

実装メモ（2026-12-06、スケジュール実行 v1）：
- 仕組みは `src/main/schedules.ts`。トリガーモデルは Orca の automations のプリセットをローカルで完結する範囲に縮約した： `interval`（Orca の hourly の一般化、N 分ごと）/ `daily`（時刻）/ `weekly`（曜日 0=日曜＋時刻、Orca の --day と同じ）/ `once`（日時指定の一回限り、Orca の bot automation の `--once --by`）。cron / RRULE 式とイベントトリガーは v1 対象外（イベントは Orca Cloud 前提で、DESIGN.md §8 が外部イベント受け口とオフラインキューイングを対象外としている）。スケジュールからワーカーを派遣する拡張も v1 では持たない（発火先は Bot の通常ターン。ワーカー派遣は §4 のオーナー操作のまま）。
- 保存は Bot フォルダの `schedules.json`（定義＋ lastRunAt / lastRunStatus / nextRunAt、原子的書き込み）と `schedule-runs.jsonl`（完了・スキップの追記専用の実行履歴）。CRUD は設定面からのリスト全置換で、id が一致する既存スケジュールのランタイム状態は保持する（プロジェクト／ワーカーと同じ方式）。検証は時刻形式・間隔の範囲・一回限りの未来日時のみで、実在しない曜日や時刻は型で排除する。
- 発火は SessionManager の通常の送信経路（スケジュールタグ付き）。キュー項目がタグを持つようになり、ジャーナルの user 行と user_message イベントに scheduleId / scheduleName が付き、画面のバブルに「スケジュール「名前」」のタグが出る（復元した履歴でも同じ）。実行中なら既存のキューに入る。一時停止中の Bot では送らず、スキップを実行履歴に記録してスロットを消費する（once も無効化する。過ぎたリマインダを遅れて鳴らさないため）。
- Scheduler はプロセス内の単一タイマー（15 秒刻み）で、定義は毎回ディスクから読み直す（設定編集は即座に効く）。`now` を注入でき tick() を公開しているので、ドライバは偽時計で検証する。完了判定はセッションイベントの観測（タグ付き user_message の dispatch → そのターンの turn_end / exit で done / failed を確定）で、表示用の最善努力の記録として実行履歴と lastRunStatus に残る。
- アプリが閉じていた間の扱い： ミスしたスロットは起動時にバーストで取り戻さない（nextRunAt を未来に再計算する。オフラインキューイングは Orca Cloud 前提で持たないという §8 の線引きどおり）。過ぎた once は 'skipped-missed' を記録して無効化し、再起動をまたいだ 'running' はワーカーと同じく「再起動で中断」として failed に倒す。再保存時も、過去になった nextRunAt は保持せず再計算する（保存操作が即時発火を仕掛けない）。
- 状態を「部分」とする理由： VM 側では偽時計＋ fake CLI 相手にドライバで確認済み（新規 37/37、回帰 16/16・8/8・26/26・27/27・24/24・22/22・58/58・66/66・57/57）： 間隔発火が通常経路で届いてジャーナルにタグ付きで残ること、一時停止のスキップ記録とスロット消費、実行中ターンの後ろへのキューイングと順序、再起動時の無バースト・過ぎた once の無効化・stale running の後始末、once の単発性と自動無効化、nextRunAt の純計算（daily/weekly/interval/once）。実レンダラーでも ui-check のスクリーンショット（設定面のスケジュール節＝前回・次回表示と追加フォーム、スケジュールタグ付きバブル）で確認済み。ただし実機（Mac 常駐）で実際の時刻に Bot が起きて実 CLI が応える往復は未確認で、実機確認が済むまでは「済」にしない（他の項目の扱いに倣う）。

実装メモ（2026-12-06、スケジューラ完成 — 段階2第3段。ORCA-ALIGNMENT 再構築項目11）：
- 取り戻し（grace catch-up）： v1 の「閉じていた間の分は取り戻さない」を Orca のローカルな missed-run 政策（`run_once_within_grace`）に差し替えた。根拠の訂正も含む： v1 メモはこの線引きを Orca Cloud のオフラインキューイング不在に帰していたが、Orca のローカルスケジューラ自体が grace 付き取り戻しを持つ（`automation-definition.ts` の missedRunPolicy / missedRunGraceMinutes、作成時既定 720 分、`dispatch-refusal.ts` の missedBeyondGrace、`automation-trigger-runs.ts` は「now 以前の最新オカレンス」を判定する）。起動時もティック時も同じ判定： 最新の過ぎたスロットが grace（定義ごとの `missedRunGraceMinutes`、無指定は 720）＋ Orca の遅延許容 2 分以内なら、そのスロットについて1回だけ発火する。超えていれば skipped-missed を1件だけ記録して次へ進む。Orca のスケジュール拡散（:00 混雑回避の最大3分ジッタ）は移植していない（単一ローカルホストで混雑が無く、15 秒ティックでは遅延自体が小さい。記録済みの不採用）。once も同じ判定に統一した（grace 内なら発火、超えれば skipped-missed＋無効化。v1 は once の取り戻しだけ別扱いで、保存済み nextRunAt が無い once は黙って消えていた＝台帳 C の R7 の解消）。
- 式とタイムゾーン： トリガーに `weekdays`（平日プリセット）と `custom`（式）を追加した。式は Orca 自身の方言そのもの — 5フィールド cron（vixie/POSIX 意味論。日フィールドの制限判定は字句的で、両方制限時は OR）と、RRULE 部分集合（FREQ=HOURLY|DAILY|WEEKLY、BYDAY は weekly のみ、BYHOUR / BYMINUTE、no-op 部分は落として ignoredPart として記録）— で、評価エンジンは Orca の scheduling モジュール6本を `src/main/schedule-occurrences.ts` に統合移植した（MIT・出典ヘッダ付き。適応は import 統合とバイト長ヘルパの置換のみ）。新規入力は Orca の厳密ゲート（strictInput 解析、cron の実在可能性、RRULE の ignoredPart 拒否）を通し、保存済み式の読みは legacy cadence（非 strict）で読む（Orca の isRunnableAutomationSchedule と同じ二層）。daily / weekdays / weekly は内部で同じ RRULE に変換して評価するため、ゾーン無指定時は従来の手計算と同一の壁時計で発火し続ける。タイムゾーンは定義ごとに任意で持ち、指定があればその壁時計で読み（Orca の「所有者が名付けたゾーンは全ホストで保持」に対応する Manta 訳： サーバ権威が無いため、保存されたゾーンは常に所有者指定として扱う）、無指定はホストの時計。既存の schedules.json（ゾーン・grace 字段なし）はそのまま発火する。
- 実行の会話分離： 発火は Bot の本体会話ではなく、実行ごとの専用スレッドで走る（Orca の bot automation の既定 `--runs-in new` ＝ 実行ごとに Bot ホーム内の新規会話、に対応）。`src/main/journal.ts` に会話スコープ（ConversationScope）を入れ、スレッドのジャーナルとプロバイダーセッション状態は Bot フォルダの `threads/<threadId>.jsonl` / `.session.json` に分離した（本体のジャーナル・session.json・送信キュー・firstRun には触れない）。SessionManager.runScheduled が実行を担い、本体のリスナーへは承認・質問リクエストとその解決だけを転送する（所有者は本体チャットで答える。応答は本体セッション優先→スレッドセッションへルーティング）。MEMORY ガードは実行開始時にスナップショットを取り、出典 `schedule "<名前>"` でタグ付けする（v1 が本体ターンで付けていたのと同じ出典が、スレッド実行でも付く）。完了の確定は実行ごとのコールバックに替えた（v1 のセッションイベント観測による推測＝台帳 C 項目3.6 が fragile としていた方式は撤去。noteSessionEvent は削除）。所有者への見せ方： スケジュールイベントのブロードキャスト＋設定面の実行履歴（新 IPC `schedules:runs`）＋履歴行からのスレッド会話表示（新 IPC `bots:threadHistory`）。Orca の `--results-to chat` による本体への書き戻しは移植していない（本体のターンを再び生やすため。記録済みの逸脱）。設定面のフォームには平日・式の選択肢と任意のタイムゾーン欄、スケジュールごとの履歴展開を追加した（既存の行解剖学の範囲内）。
- 検証： driver-stage2sched.js 30/30（偽時計＋スタブセッション： grace 内の起動時発火が1回だけ・slot と threadId を持つ実行記録・grace 超過の skipped-missed と前進・interval の複数ミスが最新スロットで1回・cron '30 9 * * *' の UTC 指定が JST ホストで正しい瞬間に発火し次回も UTC・RRULE weekly の Asia/Tokyo 次回計算と発火・weekdays の金→月・一時停止の skipped-paused・once の grace 内発火と超過時の無効化・grace 境界の算術）。driver-stage2threads.js 17/17（fake SDK： スレッドのジャーナルに予定行＋返信がスケジュールタグ付きで入り、本体のジャーナルと session.json が無変更、本体リスナーへ実行イベントが漏れない、MEMORY の削除事実の復元と `schedule "…"` 出典タグ、履歴への出典記録）。回帰： stage1a 19/14/16、stage1b 19/7/32、stage2sdk 54、stage2workers 67、ui-check 全ショット再取得（28 のスケジュールタグ描画も維持）。状態は「部分」のまま： 実機（Mac 常駐で実時刻に起き、実 CLI がスレッドで応え、再起動をまたいで grace が効く往復）が未確認。

## 6. パッケージングと配布

| 項目 | 基準 | 状態 |
| --- | --- | --- |
| ローカル配布ビルド | electron-builder で Manta.app が作れ、.command ランチャ無しで起動できる | 部分 |
| アイコン | アプリにアイコンが付いている | 部分（プレースホルダ） |
| 署名・公証 | Developer ID 署名＋公証で、他の Mac でも警告なく開ける | 未 |

実装メモ（2026-12-06、パッケージング v1）：
- 構成は electron-builder 26.15.3（Orca と同じ版）＋リポジトリ直下の `electron-builder.yml`（Orca の config ファイル方式を Manta の規模に縮約）。appId は `com.ekeminusyou.manta`、productName は Manta。mac の target は dir ＋ dmg で、アーキテクチャはビルドホスト依存（universal は作らない）。files は `out/**` と `package.json` のみで、electron-vite の出力と本番依存だけを asar に入れる。成果物は `dist/mac-<arch>/Manta.app` と `dist/Manta-<version>-<arch>.dmg`（dist/ は gitignore 済み）。
- 署名は v1 では ad-hoc（`identity: "-"`）。Apple Silicon はパッケージングで署名が壊れたバンドルを実行できないため、無署名（identity: null）ではなく ad-hoc がローカルビルドの最低線になる。hardenedRuntime は無効で、公証もしない。ローカルでビルドしてローカルに置く分には検疫属性が付かないので通常はそのまま起動できる想定（ブロックされた場合は初回だけ右クリック→開く）。Developer ID 署名＋公証＋entitlements は次段で、手順は packaging-result.md（2026-12-06）に記録した。
- ランタイム依存（既知のものとして記録）： PTY ログインの撤去（UI 移植第2段）で、システム python3 への依存は消えた。src 内に process.resourcesPath への参照は無く、全機能が asar のままで動く前提。
- アイコンはプレースホルダ： `build/icon.png`（1024px、マンタのグリフを PIL で描いた生成物）。サイズセット（build/icons/）と .iconset のソース（build/icon.iconset/）も同梱し、差し替えは icon.png の置き換え＋サイズ再生成で済む。
- VM 側で確認した範囲： ui-check スナップショットに同じ設定を入れ、`npm run build`（型チェック込み）通過、electron-builder の Linux `--dir` ビルドで app.asar が生成され、out/main・out/preload・out/renderer と本番 node_modules が含まれ開発ファイルが混ざらないことを確認。パッケージ済みバイナリを xvfb 下で起動し、asar 内の renderer が実際の UI を描画すること（CDP スクリーンショット）まで確認した。Mac の target そのもの（.app の生成、ad-hoc 署名、icon.png からの .icns 生成、/Applications での起動）は Mac での `npm run dist` が済むまで未確認のため「部分」。

## 7. 対象外（設計で持たない）

Orca Bot にはあるが、Manta では設計判断として持たないもの。不足ではなく決定。

- 外部メッセージ基盤（Slack 等）からの呼び出しと、そこへの返信
- コネクタ経由の外部サービス操作（Gmail / Calendar / Linear 等の bot コマンド群）
- Bot 同士のメール・引き継ぎ、Bot のグループチャット
- ペアリングした別コンピュータの Bot・ワーカー
- モバイルアプリ
- クラウド中継（Orca Cloud）
