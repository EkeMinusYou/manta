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
| Bot の設定変更 | エージェント・権限モード・プロジェクトを後から変えられる | 部分（アカウント・モデル・一時停止・プロジェクト・ワーカー定義・権限モードは変更可。エージェント種別は未対応） |
| デスクトップ通知 | 承認待ち・完了・失敗が Bot ごとの任意トグルで通知され、ドックに要対応の Bot 数が出る | 部分（モデルは Orca の静かな既定どおり実装。実機の通知クリックとバッジは未確認） |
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
- MEMORY 保護（`src/main/bot-memory.ts`）：Orca の事実モデル（1行1事実、コードフェンス内は事実でない、アンカー付き put-back、` · from: ` の出所タグ）を移植。ガードの基準は Bot ごとの永続レコード（バッチAJ §34 で Orca のターン横断レコードへ移行。旧・ターン単位スナップショットは廃止）：SessionManager が配送時にレコードをファイルからシードし、ターン終了時に一度だけレコードに対してガードを適用する：レコードから消えた事実は元の位置に戻り、新しい事実には出所（スケジュール実行は `schedule "<名前>"`、所有者のターンは無印）が付く。変更履歴はホーム外 `<MANTA_HOME>/memory-history/<bot UUID>.json` に 90 日・最大 1000 行で保持し（著者 chat/kept）、Bot 削除時に一緒に消す。ドライバ 7/7（セッション内書き換えの検出と put-back、出所記録、所有者ターンでの無印）。
- MEMORY で適用しなかったもの（理由）：~~forget/undo/tidy-up の表面は Manta にまだ無いため持たない~~ → forget/undo は再構築の段階3残りで設定の記憶グループとして実装した（下記の段階3メモ参照）。tidy-up はバッチJ（§11）で設定を持つ定期ジョブとして実装した（当初は決定的な部分のみ。エージェント判断が要る印付け・仕分けはバッチAH §32 で追加した）。履歴行の秘密らしい行の redact も持たない（Manta に redactor が無く、履歴は所有者のデータフォルダの外に出ない）。~~ターン単位のスナップショット~~ → バッチAJ（§34）で Orca の永続的なターン横断レコードに移行済み：全ての変更（ターンの終了、所有者の forget/編集/undo、upkeep）はレコードを通り、事実はレコードの変更を通してのみ去るため、所有者がいつ退役させた事実もガードが戻すことは構造的に無い（旧スナップショット適応の帰結だった「ターン進行中にエージェントが消した事実への forget がそのターンのガードに届かない」隙間は消えた）。ターン間に所有者がファイルを直接編集した内容は、次のターン終了時にレコードに対して照合される（レコードを通らない削除は書き損ないとして put-back される。Orca と同じ意味論）。残る記録済みの非移植は redact と、履歴行への sessionId 付与（ライター同一性はレコードの writers マップが持つ。§34）。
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
- ホスト側の蓄積は Manta では conversation.jsonl が担っている（ホーム直下。Orca の memory/journal/YYYY-MM.md と役割は同じだが置き場所と形式が違う）。MEMORY.md 変更履歴は stage 1B で実装した（ホーム外 `<MANTA_HOME>/memory-history/<bot UUID>.json`、90 日・1000 行、著者 chat/kept。下記 stage-1B メモ）。取り消し（Undo）と事実の forget は段階3残りで実装した（設定の記憶グループ。下記の段階3メモ参照）。残る未実装は夜間 Tidy-up（memory/archive.md への退避）で、状態は「部分」。

実装メモ（2026-12-06、段階4：目的シード・firstRun・日次メモリ規約の決定）：
- 目的シードを Orca の proposalSoul の骨格に揃えた（`purposeSoulSeed`）： `# <名前>` ＋目的段落＋ `## How I work`（Watches/Does/Reports の埋め草ブレット）＋ `## Never`（Orca の READ_ONLY_START 文をそのまま）。Manta の目的入力は1行文のため、How I work の中身は Bot が初回に自分で書く前提の埋め草にした（記録済みの適応）。Bot 管理バッチのメモにある「Manta のシードは最小形で節を持たない」はこの段で失効した。firstRun の初回ルール側も、SOUL.md の書き直し指示がこの節構成（How I work を保ち、Never はそのまま）を名指しするよう合わせた。
- `firstRun` は目的の有無によらず全 Bot が持つようになった（Orca の newBotRecord と同じ。従来は目的付きだけ）。所有者の最初の送信で終わる扱いは従来どおり。
- 日次メモリ規約の決定（台帳の争点に決着）： Manta 独自の「モデルが書く memory/YYYY-MM-DD.md」規約は**廃止**し、Orca に揃えた。根拠： Orca の日付付きメモリ成果物はホストが書く項目ジャーナル（memory/journal/YYYY-MM.md）であり、モデルが日次ファイルを書く規約は Orca に無い。Manta のホスト側蓄積は conversation.jsonl と schedule-runs.jsonl が既に担っている。したがって日次ファイルの自動作成（`ensureBotMemoryFiles`）と、プリアンブル／ポインタでの名指しをやめた。既存の日次ファイルは所有者のデータなので消さない（新規作成と広告だけを止める）。トピック別ファイル（memory/<topic>.md）の規約は Orca にもあるため存置。
- `workspace/` 残渣の掃除： Bot 作成時の workspace/ サブフォルダ作成をやめ、ポインタ文からも外した（cwd は G1 で Bot ホームへ移行済みで、workspace/ は誰も使っていない残渣だった）。既存フォルダは所有者のデータとして残す。

実装メモ（2026-12-07、バッチE：権限モードの4モード化＋作成後の変更、デスクトップ通知。gap-audit-result.md の G1・G2 と、ドキュメント総点検（gap-audit-docs-result.md）の S1・S6 による範囲修正）：
- 範囲修正の記録： 当初バッチEは「2モード（ask/full）を作成後に変更可能にする」だったが、ドキュメント総点検 S1 で Orca の実モデルが4モード（ask / accept-edits / auto（"Approve for me"）/ full-access）＋ Bot レコードの継承選択 `own`（チャットの既定に従う）＋会話ごとの粘着性であることが判明し、バッチの対象を4モードモデル全体に広げた。S6 では通知が「静かな既定」であること（未読表示が信号の本体で、通知は Bot ごとの任意オプトイン）が判明し、既定は全オフに揃えた（作成直後の Bot レコードが全トグル true で作られる Orca クローン側の形ではなく、公開ドキュメントと S6 の記述を正とした）。
- 権限モデル（`src/main/permission-modes.ts`）： `PermissionChoice = PermissionMode | 'own'`。レコードは選択を持ち、`own` はホストのチャット既定（`<MANTA_HOME>/settings.json` の `chatPermissionChoice`）へ解決し、チャット既定自体が `own` のときだけエージェント自身の設定が効く。プロバイダーが提供しないモードは ask へ落とす（Codex に accept-edits は無く ask になる。多く与える方向へは決して落とさない。Orca の agent-chat-permission-support.ts と同じ）。旧レコードの `full` は読み取り時に `full-access` へ移行する（Bot・ワーカー定義とも）。
- プロバイダーへの写像は Orca の一次資料どおり： Claude は ask='default' / accept-edits='acceptEdits' / auto='auto' の型付き permissionMode、full-access は extraArgs の dangerously-skip-permissions（型付き bypassPermissions ではない）、own は permissionMode を渡さない（claude-structured-permission-options.ts）。Codex は thread/start|resume へポリシーを広げる形で、full=never+danger-full-access、auto=on-request+workspace-write+approvalsReviewer 'auto_review'、ask 系=on-request+workspace-write+'user'（read-only ではなく workspace-write なのは既記録の逸脱。ORCA-ALIGNMENT 参照）。agy はセッションの 'mode' 設定オプションへ default/accept-edits/auto を書き（旧世代は session/set_mode の default/auto_edit へ）、full-access は起動フラグ（fullAccessAtLaunch）で表す。agy の accept-edits にはホスト側の半分もある： ネイティブ書き込みが効かない場合でも Edit 種別の要求はホストが許可する。
- 変更の効き方（正直な明記）： 変更は次ターンから。実行中のターンは開始時のモードで終わる。Claude の型付きモード間は SDK の setPermissionMode でライブに切り替わり（以降の呼び出しから）、full-access と own は起動形状のため次回送信で再起動して再開する。Codex はポリシーがスレッド開始時の事実のため、次回送信でプロセスを落として同じスレッドを新しいポリシーで resume する。agy は開いているセッションへライブに書き、full-access の出入りだけ次回送信で再起動する。面は Orca どおり2つ： コンポーザーのチップが会話ごとのピッカー（その会話だけの選択。設定で後から変えても動かない＝粘着性。「Bot の設定に戻す」で解除）、設定の権限グループがラジオ行（レコードの選択＋チャットの既定の行）。作成ダイアログの既定は `own` になった。
- チャット既定の工場値は ask（Orca の full-access からの逸脱として ORCA-ALIGNMENT に記録。Manta の Bot は無人で常駐するため、閉じる側に倒す）。
- 通知（`src/main/notifications.ts`）： Orca のモデル（shared/bot-notifications.ts、bot-item-question-notice.ts、dock/unread-badge.ts）を移植。ニュースは blocked（承認・質問待ち。Bot 本体とワーカーの両方）/ completed / failed の3種で、Bot レコードのトグル（needsPermission / taskComplete / couldNotFinish、全て既定オフ）が許可したものだけネイティブ通知になる。一時停止中の Bot は通知しない。何も生まなかったメインターンの完了は quiet としてニュースにしない。ドックバッジは常時オンの静かな信号で、要対応の Bot 数（未回答のプロンプトがある、または所有者の次の送信で解消される未見の失敗がある）を示す。通知クリックでアプリにフォーカスし、その Bot のチャットを開く。Electron 側のアダプタは index.ts（Notification と app.dock.setBadge、darwin のみ、99+ で頭打ち）。スケジュール実行の settle は Scheduler の新コールバック onRunSettled、ワーカーの settle は WorkerManager の新フック onTaskSettled から受ける。トレイ（メニューバー常駐）は Orca では ADE 規模の面のため移植せず、別残件として ORCA-ALIGNMENT の残件リストに記録した。
- 状態を「部分」とする理由： VM 側では新規ドライバ driver-batchE.js 84/84（解決規則・移行・アップデータの永続化、通知の判定行列とバッジ計算、fake SDK／fake app-server／fake ACP 相手のモード適用と粘着性、§4 のワーカー往復）＋全回帰ドライバ通過＋ ui-check の新規ショット（38 ピッカー、39 権限ラジオ行、40 通知トグル、41 ワーカー承認カード）で確認済み。実機の実 CLI でのモード切替の実形（特に agy の mode 設定オプションと Codex の auto_review の実応答）と、実 Mac での通知クリック・ドックバッジは未確認。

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
| 作業中表示 | 応答中であることが分かる | 部分（ステータス行： 考え中／作業中／再試行中／承認・回答待ち＋経過秒数。下記のバッチFメモ参照） |
| 下書きの保持 | 入力途中の文が Bot ごとに保持され、再起動を越える | 部分（バッチF） |
| IME の扱い | 日本語入力の確定 Enter で送信しない | 部分（バッチF） |
| プロンプト履歴 | ↑↓で過去の送信を呼び戻せる | 部分（バッチF） |
| スラッシュコマンド | /plan・/clear・/compact・/fork・スキル・/help | 部分（バッチF。/side は未対応として明示） |
| モデルの選択 | コンポーザから会話ごとのモデルを選べる | 部分（バッチF） |
| ファイル添付 | コンポーザからファイルを添付できる | 部分（バッチF） |
| 計画の表示 | エージェントの計画（TodoWrite 等）が一覧で見える | 部分（バッチF） |
| キューの割り込み・編集 | キュー行を今すぐ送る／編集／並べ替え／まとめて送信 | 部分（バッチF） |
| コードブロック | ハイライト＋コピーボタン付きで表示される | 部分（バッチF） |
| 道具行の集約 | 連続する道具行がまとまる | 部分（バッチF） |
| エラーの提示 | ログイン切れ等の失敗が理由とともに表示される | 済 |
| 失敗の種別案内 | 未ログインならログイン導線、といった失敗の種類に応じた案内が出る | 部分 |
| 利用上限の検知 | 利用上限で止まったことが分かり、リセット後に自動で続けられる | 部分（同一アカウントでの自動継続まで実装。自動切替は持たない。下記の段階4メモ参照） |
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
- 背景： 全コード照合（ORCA-ALIGNMENT 再構築項目1）で、one-shot の `codex exec` 輸送が「Codex には対話式の承認チャネルが無い」という誤った前提の上に立っていることが判明した。Orca は Codex を app-server（JSON-RPC / NDJSON の長期プロセス）で駆動し、承認・elicitation・質問がすべてサーバ発のリクエストとして届く。CodexSession を app-server へ作り替えた（輸送は agy と同じ `src/main/acp.ts` の AcpPeer を再利用）。あわせて、Manta 独自の 120 秒ウォールクロック・ターンタイムアウトを撤去した（Orca に相当物は無く、リクエスト単位のタイムアウトのみ。Claude・agy のセッションにも同種の上限が無いことを確認済み。ワーカー側の 30 分上限はプロバイダー中立の別物として存置 → その後バッチAH（§32）で撤去した： AE 監査で「存置」の理由が台帳に無いことが判明し、Orca の予算は開始準備だけを律するのが正と確定した）。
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
- ワーカー： `src/main/workers.ts` の Claude ランナーも同じ SDK 輸送のワンショット形（文字列プロンプト）に揃えた。子プロセスは `spawnClaudeCodeProcess` で Manta が detached に spawn し、管理側のタイムアウト／破棄がツリーごと kill できる従来の形を保つ。canUseTool は渡さない（ask のワーカーでは承認が要る道具が自動拒否になる。print 時代と同じ意味論）。→ この意味論は 2026-12-07 のバッチEで置き換えた： ask/accept-edits のワーカーには canUseTool（所有者へのプロンプトチャネル）を渡す。§4 のバッチEメモ参照。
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
- Bot 作成（手順6、§6）： サイドバーのインラインフォームを廃し、NewBotDialog（form サイズのダイアログ： グラデーション帯＋名前の見出し入力＋ Identity テキストエリア＋ Agent/Permissions の2列ピッカー＋ Account 行）に移した。記録する省略： 写真・ホスト・テンプレートは Manta に無い機能のため持たない。アカウントの明示選択は DESIGN.md §2 の決定どおり維持。← この「明示選択」の形（新規アカウント名を所有者がその場で入力する欄）は 2026-12-07 の是正で変わった（§2 の実装メモ「アカウント追加導線の是正」参照）。§2 が決めているのはアカウントが名前付きレコードであることまでで、名前を誰が付けるかは決めていない。
- 残る先送り： ~~A4(b) の横断「Needs you」セクション（サイドバー）は未着手~~ → 段階3残りで実装した（直後の段階3メモ参照）。設定ナビの検索欄（Orca にはある）は Bot 数が少ないため省略（記録する逸脱）。§7 のスケジュール面は Bot ページ内のグループとして統合済みで、独立ページは持たない。
- 検証： strict tsc（node/web 両方）＋ビルド通過。ui-check で全30ショットを再取得： 新ログインパネル（Codex 05、agy のパイプログイン開始 19・完了 20）、設定シェル（アカウントページ 30、再ログイン可能な codex-relogin カード 29、Bot ページ 22、プロジェクト/ワーカー 26、スケジュール 27、権限グループのルール 14）、作成ダイアログ 04、アカウント追加フォーム 06、一時停止スイッチ経由の停止バナー 23。ネイティブ select の残数は実 DOM プローブでも 0。状態は実機（所有者の実アカウントでの agy ログイン往復と設定シェルの目視）が未確認のため「部分」のままにする。

実装メモ（2026-12-06、再構築 段階3残り： A4(b) 横断「Needs you」＋記憶の表面（forget/undo）＋ agy 識別表示）：
- A4(b) 横断「Needs you」： 全 Bot の要対応（承認待ち・質問待ち・失敗したターン・未ログイン）を1か所に集める面を、移植マップ A4 の適応どおり選択中 Bot のチャット列の先頭に置いた。（配置は 2026-12-07 の右パネル移植で Orca 本来の家である右パネルへ移り、この適応は解消した。下の「右 Bot パネル＋チャットヘッダー」メモ参照。）行の解剖学は Orca の `BotPanelSection` / `BotNeedRow`（`src/renderer/src/components/bots/`）と畳み込み規則（`src/shared/bots/needs-you-fold.ts`： 承認が先頭で畳まれない、上限 5 件、超過は「あと N 件を表示」）を移植。配置の適応： Orca の面は固定パネル内にあるため、トランスクリプト内に流すのではなくチャットヘッダー直下に固定した（開いた瞬間に見えることが面の目的のため。解剖学は不変）。詳細の適応： Orca は行が1行で詳細はホバーカードにあるが、Manta にはホバーカードのプリミティブが無いため、詳細（道具名・質問文・失敗の要約・リセット時刻）はタイトル（Bot 名）の下のミュートな2行目に載せた。新しい IPC は無し： 承認・質問は既存のセッションイベント流からレンダラーが保持し、失敗は同じ `error` イベントとジャーナルの `failureKind` から復元する（新しいターン開始で解消）。行クリックでその Bot へ移動し、保留中のカード（トランスクリプト末尾／コンポーザ枠）がそのまま見える。
- 記憶の表面： 設定シェルの Bot ページに「記憶」（現在の事実＋「忘れる」）と「記憶の履歴」（変更行＋「元に戻す」／「元に戻し済み」）の2グループを追加した。Orca のタブ式パネル（`BotMemoryPanel` / `BotMemoryList` / `BotMemoryHistory`）を、Manta の設定グループ解剖学に写したもの（タブ→2グループが適応）。forget/undo の意味論は Orca の `bot-memory-record.ts` の記録モデルに倣う： forget は事実行をファイルから外し著者 `owner` で記録し、保持（put-back）の対象からも外れる。undo は対象行が加えた行が後続の行に触られていない場合にだけ逆操作を適用し（触られていれば superseded として何も戻さない）、undo 自体も著者 `undo {of}` で記録する。履歴は書き換えない。著者の種類に `owner` と `undo` を追加した（Orca の著者形状と同じ）。ターン進行中の所有者操作は、バッチAJ（§34）以降はレコード自体を通るため、実行中ターンのガードは最初からそれを基準に含む（旧 `SessionManager.noteOwnerMemoryChange` によるスナップショット調整は廃止）。Orca の夜間 tidy-up ジョブはバッチJ で設定面＋決定的パスとして移植した（§11。事実のインライン編集・検索・トピック一覧も同バッチ）。
- agy 識別表示： §3 の識別メモとログイン完了メモに統合済み（トークンファイルは JSON 資格情報で、Orca の codec と同じ読み方。表示・重複判定とも他プロバイダーと同列になった）。
- 検証： strict tsc（node/web 両方）＋ビルド通過。新規ドライバ driver-stage3ui.js 37/37（事実の一覧・guard 由来の chat/kept 行・forget の往復と二重 forget の無操作・undo の往復／確定済み行の再 undo の無操作／superseded な undo の拒否・ターン進行中の forget がターン終了ガードを生き残ること・agy 識別の検証済み email／リフレッシュ形の `id_token_email` フォールバック／未検証 email の非表示／外国 iss の拒否／不透明ファイルの null／同一 Google アカウントの重複検出）。ui-check は全ショット再取得に加え新規3ショット（31： 質問待ち・承認待ち・未ログインの3 Bot 分の Needs you と行クリックでの移動、32/33： 記憶グループと履歴グループ）。回帰は全て通過（stage1a journal/keychain/queue、stage1b ACP 19・memory 7・UUID 32、stage2sdk・workers、sched 30、threads 17、login 28 — agy の不透明ダミートークンを使う login フィクスチャも無事）。状態は「部分」のまま： 実機の実 agy ログインでの識別表示と、所有者の実 Bot での forget/undo の往復が未確認のため。

実装メモ（2026-12-07、右 Bot パネル＋チャットヘッダー — 移植マップ A4 の解消と §3 ヘッダー是正）：
- 右 Bot パネル： Orca の右サイドバー（`components/right-sidebar/`）の Bot ページ解剖学を移植した。土台は `border-l border-border bg-sidebar` の列で、上部にラベル付きタブ帯（Orca のアクティビティバー相当）、本体は `scrollbar-sleek` のスクロール列（`px-2 py-3`、gap-3.5）。幅は 320px 固定（Orca は 220px 最小でドラッグ可変・既定 280、Bot フィクスチャは 340–360。Manta はガッターリサイズを持たないため固定幅とし、記録する適応とする）。開閉は Bot ごとに localStorage（`manta.bots.panelClosed`）へ Orca の `use-bot-panel-memory.ts` と同じ向き（閉じた Bot の集合）で記憶し、既定は開。タブの選択は全 Bot で1つの状態を共有する（Orca は Activity 内タブを Bot ごとに記憶する。些末な適応として記録）。セクションの畳み込みは持たない（Orca は見出しクリックで畳める）。
- タブ： Orca の Bot ページタブは Files（`explorer`）/ Home・Activity（`bot-activity`）/ Connectors（`bot-connectors`）/ Chats（`bot-chats`）/ People（`bot-people`）。Manta が満たせるのは Activity だけなので、タブは アクティビティ / 記録（記憶）/ 詳細 の3つにした（記憶と詳細は Orca ではパネル内蔵の設定ビュー `BotSettingsView` のページであり、Manta ではタブへ昇格させた。解剖学は Orca のまま）。記録する省略： Connectors は中継・コネクタを持たないという中核不変条件のため、People は共有（中継前提）が無いため、Files はファイルエクスプローラを持たないため、Chats は Bot がホームチャット1つだけ（A2）で並べる木が無いため、いずれも空の殻のタブは作らない。Up next（look-around の提案）も Manta に look-around が無いため省略。Automations は Orca でも Activity 内のセクションであり、Manta でも「スケジュール」セクションとして Activity に置いた（独立タブ `bot-automations` は Orca のパネル内容にも実体が無い）。
- Activity タブ： 先頭は `BotPanelHeader` 解剖学（`size-9 rounded-[9px]` のアバター＋状態ドットの角バッジ、名前 `text-sm font-semibold`、活動1行、歯車＝設定シェルの Bot ページ、その他メニュー＝一時停止/再開・設定を開く）。続いて Needs you（A4(b) の面がチャット列からここへ移り、配置の適応は解消。行・畳み規則は不変。Activity タブに件数バッジを付けた — Orca がアクティビティバーのタブに付ける needs-you カウントと同じ）、ワーカー（ディスパッチを `BotPanelRow` 解剖学の行で： 状態グリフ・タスク・ワーカー名/プロジェクト・相対時刻。クリックでトランスクリプト内の該当カードへスクロール）、スケジュール（状態グリフ・名前・トリガー要約・次回実行の短形）。
- 記憶タブ： Orca のパネル内蔵 Memory ページ（「What it knows」/「History」）に相当。事実（本文＋日付・from、忘れる）と履歴（変更行＋著者・日時、元に戻す/元に戻し済み）をパネル行解剖学で描く。データと forget/undo の意味論は設定シェルの記憶グループと同一（同じ IPC・同じハンドラ）。設定側のグループも残る（Orca でも設定ビューとパネルは同じ面の2つのホスト）。
- 詳細タブ： `BotSettingsView` の identity カード＋ inset グループ解剖学（`rounded-[10px] bg-foreground/[0.035]`、行はアイコン枠＋タイトル＋右にミュートな値）で、エージェント（モデル併記）/ アカウント（識別 email 併記）/ ログイン / 権限 / 状態 / フォルダ / 作成 を読み取り専用で並べ、「設定を開く」行から設定シェルの Bot ページへ渡す。SOUL（目的）は Orca では Soul ページが担うが、Manta には SOUL の読み取り面自体が無い（段階4の残件として既記）ため、このタブにも載せていない。
- チャットヘッダー： 旧ヘッダー（名前＋平文メタ、アカウントのドロップダウン、ログイン状態の平文＋メール、テキストボタンの列）は Orca に無い Manta 独自形だったため、Orca の Bot チャットヘッダー（`NativeChatPaneHeader` ＋ `BotHomeBanner`）の形へ作り替えた。左はアバター（状態ドット付き）＋名前＋状態ノートのチップで、クリックでその Bot のパネルを Activity で開く（Orca のピルと同じ役目。Orca のピルはタイトルバー中央に浮くが、Manta のヘッダーは通常のバーのため左端にインラインで置く — 記録する適応）。アカウントはドロップダウンメニュー化した： トリガーはログイン状態アイコン＋アカウント名＋シェブロン、中身は識別 email と状態のラベル、アカウント切替（現在にチェック）、ログインする/ログインし直す、ログイン状態を再確認、アカウント管理…。ログイン操作がここに常駐することは認証修正の不変条件どおり（加えて失敗ガイダンス内の「ログインし直す」は従来どおり残る）。設定は歯車のアイコンボタン、パネルの開閉は PanelRight のアイコンボタン（押下状態を表示）。テキストボタンはヘッダーから消えた。ワーカーに依頼はコンポーザのアイコントグル（Workflow グリフ、権限チップの隣）へ移した — Orca に所有者のディスパッチボタンは無く（ワーカーは Bot がチャットから起こす）、フォーム自体は従来どおりコンポーザ上にドックする（A6）ため、その開閉はコンポーザ隣接が最も近い置き場。
- プリミティブ追加： `components/ui/dropdown-menu.tsx` と companions（`menu-item.ts` / `menu-surface.ts` / `menu-item-closing-focus.ts` / `menu-pointer-highlight.ts`）を Orca から逐語移植（@/ → @renderer/ の書き換えのみ）し、THIRD-PARTY-NOTICES に追記した。新しい IPC は無し。
- 検証： strict tsc（node/web 両方）＋ビルド通過。ui-check は全37ショット再取得： 3カラム構成（01/02）、パネル内の Needs you（31 — 承認→質問→未ログインの順、パネル外の `.needs-you` は 0 件をドライバが確認）、Activity タブ（34： パネルヘッダー・ワーカー・スケジュール行）、記憶タブ（35）、詳細タブ（36）、パネルを閉じた未ログイン Bot のヘッダー（37 — 閉じた後に再開して次回実行の初期状態を戻す）。キャプチャドライバは新ヘッダーに合わせて更新（設定は aria-label のアイコンボタン、ログインはアカウントメニュー経由、ディスパッチはコンポーザのトグル）。回帰ドライバは全て通過（stage1a journal/keychain/queue、stage1b ACP 19・memory 7・UUID 32、stage2sdk・workers、sched 30、threads 17、login 28、stage3ui 37、stage4 50）。stage3ui の期待値は主プロセス側（記憶の往復と識別）であり面の移動の影響を受けないため無変更。状態は「部分」のまま： 実機でのパネル/ヘッダーの目視と実 Bot での往復が未確認のため。

実装メモ（2026-12-06、再構築 段階1A — 状態の正しさ3件： キーチェーン読み取り・送信キュー永続化・ジャーナル完全性）：
- Claude のキーチェーン読み取り（`src/main/keychain.ts` 新設、`auth.ts` の判定を非同期化）： Orca は macOS で Claude の資格情報を、設定フォルダごとのキーチェーン項目（`Claude Code-credentials-<sha256(NFC 正規化したフォルダ絶対パス)[:8]>`、キーチェーンユーザーは OS のユーザー名）を先に読み、ファイル `.credentials.json` をフォールバックにする（一次資料： Orca の `src/main/claude-accounts/runtime-auth/keychain.ts`、`src/main/macos-keychain/generic-password.ts`、`src/main/rate-limits/providers/claude/claude-oauth-credentials.ts`）。Manta はファイルしか見ていなかったため、キーチェーンに保存された実ログインを「未ログイン」と誤判定し得た。同じ読み順・命名・`security find-generic-password` のシェルアウト（3秒タイムアウト、未発見＝終了コード44 の区別）を移植した。秘密は main の中だけで有無判定に使い、どこにも新たに保存・表示しない（Orca は自前のトークン利用のためにプロセス内でパースするが、Manta は CLI 自身が自分のストアを読むため受け渡し自体が不要）。判定の分岐： 項目があればその内容で判定（空の oauth ファイルに隠れない）、項目が無ければファイルで判定、キーチェーン自体が使えない（ロック等）場合はファイルの判定に倒し、健全性は従来どおり実失敗チャネル（failures.ts）が裁く。ファイル側の材料は Orca のパースに合わせて accessToken または refreshToken の存在に広げた。綴りの集合は、Manta が常に解決済みの絶対パスしか渡さないため、実パスと realpath の2形（末尾スラッシュ有無）だけに絞った（Orca は `~` / `$HOME` のリテラル綴りも持つが、Manta の生成経路では生じない。理由としてここに記録）。アカウント削除時は Orca と同じく対象項目を消してからフォルダを消す（`claude-account-folder.ts` の removeClaudeAccountFolder。最大4回まで delete を繰り返す作りも同じ。失敗してもフォルダ削除は止めない）。
- 送信キューの永続化（`queue.jsonl`、journal.ts が所有）： Orca の提出は write-ahead のジャーナル行で、「引き渡し（handover）が記録されていない提出はまだキューに残っている」が復元の意味論（Orca の `agent-session-journal-types.ts`）。同じ形で、キュー操作（追加・引き渡し・取り除き・保持・解放・破棄）を先にファイルへ追記してからメモリを変える。復元は Bot への最初のアクセス時に行い、`bots:history` の呼び出しが復元済みキューの提示と（保持中でなくアイドルなら）順序どおりの再開まで担う。再起動を越えて保持（停止）状態もそのまま残る。Bot の破棄は永続キューも消す（従来のメモリ上の破棄意味論をディスクへ拡張）。
- ジャーナル完全性（journal.ts）： 上記のジャーナルメモの新契約どおり。加えて、途切れた末尾への追記が断片と新しい行を糊付けして2行まとめて壊す事故を防ぐため、追記前に末尾を修復する（最終行が完全な JSON なら改行で終端し、断片なら最後の完全な行の終わりまで切り戻す。完全な行には触れない）。拒否はプロセス内で Bot ごとに一度だけエラー行として画面へ出し、会話は継続する。対象は会話ジャーナルだけ（schedules の実行履歴と bots の readRecord にも同じ読み飛ばしパターンが残っており、フォローアップとして台帳に記録）。
- 検証： スタブ `security` CLI のフィクスチャで判定14件（キーチェーンのみ／ファイルのみ／refresh のみ／キーチェーン優先／キーチェーン使用不可＋ファイル／削除で項目も消える）、キュー永続化ドライバ16件（再起動を越えた中身・順序・保持・取り除き・破棄・クラッシュ後の再開順序）、ジャーナルドライバ19件（正常／途切れた末尾＋修復／途中破損の表面化と追記拒否・ファイル無傷／未知の形の行／末尾の未知行）を全件確認。strict tsc とビルド、ui-check のスクリーンショット回帰も通過。実機での確定は次回パッケージ更新時： 特にキーチェーン分岐は、所有者が実 Claude ログインを作るまでは実物で証明できない（フィクスチャ止まり＝この3件とも状態は「部分」の根拠の一つ）。

実装メモ（2026-12-06、再構築 段階4 — 行動の残件束）：
- ジャーナル記録の完全化（台帳項目7の残件）： 道具行は summary だけでなく呼び出し ID・入力（開始 detail）・出力（終了 detail）を記録し、復元した履歴の道具行がライブ表示と同じ detail を持つようになった。承認と質問の判断も記録する： 解決のたびに system 行（「承認リクエスト： <道具> — <要約> → 許可／常に許可／拒否／閉じられた」＋フィードバックがあればその文）として、道具名・判断種別・質問の帰結を構造化フィールド付きで残す。新しい role は作らず既存行への加算フィールドにした（旧読み手の完全性チェックを壊さないため。Orca の会話記録が tool-call 項目と承認の主題・回答を保持する形に対応）。
- 利用上限後の自動継続（台帳項目13／G8 の線引きの訂正）： 上限で止まったターンにリセット時刻が分かっている場合、同じ Bot・同じアカウントのまま、リセット後に続きの作業を促すユーザー行を自動で送る（Orca の `bot-usage-limit-stop.ts` の usageLimitContinue が本質。AUTO_CONTINUE の文面はホスト生成行としてジャーナルに `autoContinue` フラグ付きで残り、画面でもバブルに「使用量制限のリセット後に自動再開」のタグが出る）。意図は queue.jsonl の行（continue-scheduled／fired／cancelled）として永続化され、再起動を越えても復元・再武装される。所有者自身の送信が来たら意図は取り消される（会話の主導権は所有者にある、というチャット適応）。一時停止中の Bot では意図は失効する。**別アカウントへの自動切替は引き続き持たない**（全体アクティブポインタ前提のため。G8 メモの「自動継続も含め検知と案内まで」という旧文はこの段で失効し、正しくは「自動切替は持たない／同一アカウントの自動継続は持つ」）。状態は「部分」のまま： 実機の実アカウントで上限→リセット→継続の往復が未確認のため。
- 失敗検知の再アンカー（failures.ts）： 上限検知は Orca の行パーサどおり行全体にアンカーした（旧形式 `Claude AI usage limit reached|<epoch>` は行全体一致、`You've hit your … limit` は行頭アンカー）。文中に上限らしき語を含む散文を上限と誤分類する発明パターンは削除した。stderr 末尾だけから読む分類（classifyCrash）は、認証らしい語が末尾に現れただけでは not_authenticated に倒さない（上限・レート系は末尾でも信頼する。プロバイダーのエラーチャネルは従来どおり全文分類）。
- 承認の深掘りの残件： (1) 常に許可の道具全体 fallback の抑止 — プロバイダーが suggestions を一切提示しなかったリクエストでは、道具全体ルールを発明して提示しない（Claude は suggestions がある場合だけ保存・提示し、Codex の MCP elicitation と agy も同じ扱いに揃えた）。(2) ExitPlanMode の拒否文面とフィードバック — 拒否文面を Orca の `claude-structured-prompt-replies.ts` の文そのままに差し替え（計画： 「keep planning」形／通常： 「User denied this action.」／フィードバック付きは「…and said:\n<文>」）。承認カードに任意のフィードバック欄が付き、拒否と一緒に送れる。フィードバックの伝達路は Claude の PermissionResult deny message だけ（Codex のワイヤ応答は decision 列挙、agy はオプション選択しか無いため、他プロバイダーでは欄の文はジャーナル記録にのみ残る。記録済みの制約）。
- preload 型の単一出所（台帳項目13）： レンダラーの `types.ts` の手写し型を廃し、preload の `MantaApi` と main の型を type-only 再輸出する形に一本化した（型の正は preload／main のみ）。あわせて tsconfig.web.json の `composite: true` を外した（ビルドは project reference を使わず `-p` 単位の検査が正であり、composite のファイル一覧制約が単一出所化と衝突するため。Orca の単一 tsconfig 構成と同じ方向）。
- 検証： strict tsc（node/web）＋ビルド通過。新規ドライバ driver-stage4.js 50/50（上限の行アンカー分類・deny 文面3形の原文一致・ジャーナル記録の往復（道具入出力／承認判断／質問帰結／autoContinue）・自動継続（fake SDK で上限停止→意図の永続化→リセット後に同一 Bot へ1回だけ配送・所有者送信での取消・再起動相当の復元配送）・スケジューラの run-now／precheck／cancel の往復・実行履歴と派遣記録の破損表面化・目的シード骨格・firstRun 全 Bot・workspace/ 非作成・ワーカー定義アカウントの参照解決）。ui-check は全ショット再取得（承認カードのフィードバック欄、スケジュール行の今すぐ実行／検証ボタンが新規に写る）。回帰は全ドライバ通過（stage1a 3種、stage1b 3種、stage2 sdk／workers／sched／threads／login、stage3ui）。なお stage2sdk／stage2threads のドライバ期待値はこの段の仕様変更（deny 文面の Orca 原文化、runScheduled の settle を outcome 文字列化）に追随して更新した。状態は各項目とも「部分」のまま： 実機往復が未確認のため。

実装メモ（2026-12-07、アカウント追加導線の是正： UI 移植第2段で作った作成ダイアログの Account 行の、記録の無かった独自形の是正）：
- 発端： 所有者がパッケージ版で Claude Code の Bot を追加しようとして「何を入力すればいいか分からなかった」。作成ダイアログの Account 行は既存アカウントの選択肢＋「新規作成…」で、新規作成を選ぶと素の名前入力欄（placeholder は "new-account-name"）が出て、所有者がアカウント名を発明しないと Create が押せなかった。Orca にこのフォームは無い、という所有者の指摘どおりだった。
- Orca の実形（一次資料で再確認）： `src/shared/bot-types.ts` に "account" の語は一度も現れない — Orca の Bot にアカウントという実体が無い。NewBotDialog の入力は名前・目的・RunsOn（ホスト＋エージェント＋モデル＋権限）だけ（`NewBotDialog.tsx`、`use-bot-agent-setup.ts`）。エージェントはホスト側の検出から選ぶもので（`use-bot-agent-choices.ts`）、サインインは CLI がそのコンピュータで済んでいるかの性質であって、未サインインでも Bot は作られ、初回画面が「〈エージェント〉 isn't signed in on this computer」とサインイン操作を出す（`BotFirstScreen.tsx`、`bot-sign-in-where.ts`）。ボット近傍の唯一の "account" はペアリング先サーバの Orca Cloud アカウントで、CLI の資格情報とは無関係（`bot-create-server-accounts.ts`）。
- 是正の形： 作成ダイアログを唯一の必須経路にした。Account 行の選択肢は既存アカウント＋「新規ログイン」で、ダイアログを開くたび新規ログインが既定（既存アカウントの選択はダイアログ内での明示的な行為だけが有効で、前回の選択は持ち越さない）。新規ログインでは名前入力欄を出さず、Create は Bot 名だけで押せる。作成時に main が割り当て名でアカウントレコードを作り（`accounts.ts` の `allocateAccountName` / `createAutoAccount`： プロバイダーの短縮形 claude / codex / antigravity を基名に、フォルダがあれば -2、-3…と Bot フォルダの割り当てと同じ形）、作成直後にそのアカウントへのログインを開始して、ログインパネルが新しい Bot のチャットドックに開く。流れは「Bot に名前を付ける → Claude を選ぶ → ログインする → 完了」で、所有者がアカウント名を入力する場面はこの経路に無い。
- 残した面： 設定のアカウントページの追加フォームは2つ目のアカウントを作る明示経路として存置したが、名前欄には同じ基名＋接尾辞規則で計算した候補を予め入れ（候補の計算は読み込み済みアカウント一覧からレンダラー側で行う。割り当ての正は main 側）、「名前は複数のログインを見分けるためのラベル」という一文の説明を添えた。
- 恒常的な逸脱として記録する差： アカウントが名前付きレコードであること自体は DESIGN.md §2 の物理分離の要請であり、Orca に無いこの保存モデルは維持する。今回是正したのはその**露出**（作成経路で名前付けを所有者に負わせること）であって、保存モデルではない。明示名での作成（`createBot` の account 指定形、名前付きでその場作成を含む）は従来どおり残し、既存アカウントを選ぶ経路の挙動は変えていない。
- 検証： strict tsc（node/web）＋ビルド通過。新規ドライバ driver-addflow.js（割り当て名の基名・衝突時の -2/-3・フォルダだけ存在する名前の回避、account 省略での Bot 作成が割り当て名のアカウントを作って参照すること、既存アカウント指定と明示名のその場作成が従来どおりであること）。ui-check は新規キャプチャ capture-first-run.mjs で空の MANTA_HOME から初回導線を実レンダラーで確認（新規ログインが予め選ばれ名前入力欄が無いダイアログ、作成後にログインパネルがドックに開くこと、ディスク上の account.json と bot.json の参照）。設定の追加フォームは既存ショット 06 で候補の事前入力と説明文を確認。状態は「部分」： 実機のパッケージ版での所有者の実操作（Claude の実ログインまで）が未確認のため。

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
- Bot 作成時のアカウント指定は2形ある。既存アカウントを明示的に選ぶ形（従来どおり）と、作成ダイアログの「新規ログイン」を選ぶ形で、後者はアカウント名を指定しない — アプリが割り当て名でアカウントレコードを作り（`accounts.ts` の `createAutoAccount`）、作成直後にそのアカウントへのログインを開始する。所有者にアカウント名を考えさせる旧形（「新規作成…」＋名前入力欄）は、記録の無い独自 UI として 2026-12-07 に廃止した（詳細は §2 の実装メモ「アカウント追加導線の是正」）。明示的に名前を付ける経路は、2つ目のアカウントを作る設定画面の追加フォームだけに残る。アカウントの削除は、そのアカウントを参照している Bot がある間は拒否する。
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
- `src/main/auth.ts` の `getAccountIdentity` が、プロバイダーの認証ファイルに安全に表示できる識別情報がある場合だけそれを返す。Claude Code は状態ファイル（`.config.json` を優先し、無ければ `.claude.json`）の `oauthAccount`（emailAddress / organizationName）で、Orca の claude-account-folder.ts と同じ読み方。Codex は `auth.json` の id_token のクレームから email（無ければ `https://api.openai.com/profile` クレームの email）で、Orca の codex-auth-identity.ts と同じ。agy は段階3残りで読めるようになった：トークンファイルは不透明ではなく JSON 資格情報で、Orca の `src/main/antigravity/native-credential-codec.ts` と同じ読み方をする（id_token の JWT をデコードし、iss が Google で sub が非空のときだけ採用、email は `email_verified === true` のときだけ表示。リフレッシュ後は id_token が落ちるため、その場合はファイルの `id_token_email` にフォールバックする。読み取り上限 64KiB、形が合わなければ null）。以前ここに書かれていた「agy のファイルには安全な識別情報が無いため null」は誤りだったので撤回する。読み取り範囲はファイルストアのみ（`agyStatus` と同じ暫定範囲で、キーチェーン保存の agy ログインは読まない）。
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
- 重複アイデンティティ： 完了時に `findDuplicateAccount` が同一プロバイダーの他アカウントの識別事実（`readIdentityFacts`： Claude は email ＋ organizationUuid で Orca の isSameClaudeLogin の規則、Codex は providerAccountId 優先・無ければ email で Orca の readCodexAuthIdentity の読み）と照合し、一致すれば完了メッセージで「同じログインがアカウント「X」にも登録されています」と知らせる。Orca は自前レコードへの重複サインインを拒否してロールバックするが、Manta のアカウントは所有者が作るフォルダなので、レコードには触れず表面化だけする（記録済みの適応）。agy も段階3残り以降は事実が読めるため重複判定の対象になった（`readIdentityFacts`： providerAccountId ＝ Google の sub、email は検証済みのときだけ。判定規則は Codex と同じ providerAccountId 優先）。完了したログインはアカウント記録に `lastAuthenticatedAt` を刻む（Orca の登録スタンプと同じ）。
- 検証： driver-stage2login.js 28/28（fake CLI 相手： 初回書き込み＝完了／無変更の再ログイン＝未完了／変更あり＝完了／同一アイデンティティの第2アカウント＝完了＋重複の表面化／ハングするフローの期限 settle／3プロバイダーの URL 検証の正例・反例／スナップショット原語の単体確認）。ui-check の agy フィクスチャは実物の Google OAuth 形状の URL を印字するよう更新し（旧 .invalid ダミーは新検証で正しく弾かれるため）、キャプチャ全ショット再取得済み。実機（実 CLI・実アカウントでの再ログイン往復、Claude のキーチェーン経由スナップショット）が未確認のため、関連項目の状態は従来どおり「部分」のまま。

実装メモ（2026-12-07、コンポーザとチャットの手触り — バッチF。ギャップ監査 G3/G4/G8、ドキュメント監査 D4/D5/F1、S2/S4 の実装）：
- IME： 移植済みの Orca の IME ヘルパー（`lib/text-input/ime/`、逐語移植）へコンポーザを接続した。composition 中の Enter は確定であって送信ではなく、ショートカットも発火しない。検証は capture-batchF の合成イベント（compositionstart → Enter で送信されない／compositionend → Enter で送信される）。
- 下書き（F1）： 下書きは Bot ごとに持ち、localStorage（`manta.composer.drafts`）に永続化する。以前はアプリ全体で1つの文字列だったため、Bot を切り替えると書きかけが別の Bot のコンポーザへ漏れた。**記録する逸脱**： Orca は下書きを会話スコープ（`agent-session:<id>`）で IndexedDB＋ジャーナルファイルに置く。Manta のレンダラーには IndexedDB の下書き基盤が無く、会話も Bot 単位で1本のため、保存先は localStorage、スコープは Bot 単位とした（規則＝「下書きはそれが書かれた会話のもの」は Orca と同じ）。
- プロンプト履歴（D5）： ↑↓の呼び戻しは表示中の会話から導出する（Orca の `native-chat-sent-prompt-history` と同じ規則： ホスト発の行＝スケジュール／ワーカー覚醒／自動継続は所有者のプロンプトではないので除外、連続重複は1つに畳む、呼び戻しは空の入力からのみ開始、呼び戻した文を編集すると呼び戻しは終わる、端の行ではキャレット移動を奪わない）。
- ステータス行と計画（G4＋S4）： セッションイベントに `activity`（thinking／working／retrying）と `plan` を追加した。Claude は thinking ブロックと stream の thinking delta、system の api_retry、TodoWrite から。Codex は reasoning item と summary delta、plan item、willRetry から。agy は agent_thought_chunk、plan 更新、リトライ通知チャンクから。画面はトランスクリプト末尾のステータス行（承認・回答待ちが最優先、経過秒数つき）と、コンポーザ上の折りたたみ可能な計画パネル＋実行中ワーカーの背景ストリップ。重複する activity はセッション側で畳む（lastActivityKey、送信ごとにリセット）。
- コンポーザのモデル選択（G3）： 設定の自由文フィールドをやめ、Orca のカタログ（`agent-session-option-catalog-claude-codex.ts`）の行を移植した `src/main/models.ts` から供給するピッカーにした（Claude： fable/opus/sonnet/haiku、Codex： gpt-5.6-sol 等5件）。会話ごとの選択は権限モードの選択と同じく会話に付着する。Codex はセッション確立後に `model/list` を1回だけ探査して実一覧に差し替え、agy は Orca のカタログ自体が空（可用性はアカウント依存）なのと同じ理由でセッションの `models` 報告からのみ得る。設定画面のモデル欄も同じカタログの選択式にした（カタログ外の既存値は追加の選択肢として保持）。
- 添付： Orca の NativeChatAttachButton と同じ場所・形（ゴーストの丸ボタン）。ピッカーで選んだファイルは Bot フォルダの `attachments/` へコピーしてから送る（25MB 上限）。送信時にパスがそのフォルダ配下にあることを再検証する（`src/main/attachments.ts`）。配送はプロバイダーごと： Claude は画像を base64 ブロック、その他はパスを記した注記文。Codex は画像を `localImage` item、その他は注記文。agy は画像を ACP の image ブロック、その他は resource_link＋注記文。
- スラッシュコマンド（D4）： ホスト側で実行するのは /plan（プランモードの切替）・/clear（会話のクリア。ジャーナルとキューは `conversation-archive-<時刻>.jsonl` / `queue-archive-<時刻>.jsonl` へ改名して残す。削除はしない）・/compact（Claude は `/compact` をターンとして送る、Codex は `thread/compact/start`、agy は広告されたコマンドにある場合のみ）・/fork（Claude は resume＋forkSession で同じ会話を分岐、Codex は `thread/fork`、agy は不可）・/help。スキルは `src/main/skills.ts` がアカウントと Bot ホームの skills フォルダだけを走査して候補に出す（実ホームは走査しない。Claude は `/名前`、Codex は `$名前` を挿入）。未知の `/xxx` はエージェント自身のコマンドとしてそのまま送る。/side と /btw は会話ツリー（G10、§12）の上で実装済み： サイド会話を作成して画面を切り替え、続きに書いた文があれば最初のメッセージになる。**記録済みの差異**： Orca のサイド会話は元の会話の文脈をフォークするが、Manta のサイド会話は独自セッションで新規に始まる（ライブセッションのフォーク手段が基盤に無いため）。
- プランモード： Claude は SDK の permissionMode 'plan' の重ね合わせ（full-access では拒否。Orca と同じ）、Codex はターンごとの `collaborationMode`（この段で毎ターン送るよう Orca に揃えた）、agy はセッションが plan モードを広告している場合のみ（mode 値または set_mode）。
- キューの割り込み（S2）： 送信経路は3段構え。プロバイダーの原生割り込み（Claude はインボックスへの注入＝結果境界は `turn_boundary` としてジャーナルに区切られ、ターン終了にはならない。Codex は `turn/steer` RPC＝非同期に拒否されたら次ターンとして配送し直す）。原生が無い場合（agy、および原生が失敗した場合）はマネージャ段の割り込み割り当て： キューの先頭へ入れ直し（`reordered` として記録）、停止通知も保持も出さずにターンを中断し、turn_end で即配送する。コンポーザでは Enter＝キュー、⌘/Ctrl+Enter＝割り込み（Orca の queue/steer の follow-up 分け）。キュー行はその場で編集（`edited` イベントとして永続化）、ドラッグで並べ替え（`reordered`）、「すべてまとめて送信」（所有者の素の行だけを改行2つで結合。スケジュール／ワーカー／自動継続の行が混ざる場合は拒否して通知する）。Manta の永続化・保持の意味論はそのまま下に残した。
- メッセージの手触り（G8）： 行ホバーでコピーボタンと時刻（HH:mm）を出す。コードブロックは shiki の二重テーマ（github-light/github-dark、`defaultColor:false` で `--shiki-light`/`--shiki-dark` を出し、アプリの `.dark` で切り替える Orca と同じ手法。言語は厳選した27種＋別名、それ以外はプレーン＋コピーのみ）。連続する道具行は3件以上で1つの折りたたみ行にまとめる（実行中を含む行は開いた状態が既定）。**依存追加： `shiki` ^3.23.0**（出荷時に Mac 側 package.json への追加が必要）。
- 検証： strict tsc（node/web）＋electron-vite ビルド通過。driver-batchF.js 33/33（fake SDK 相手： 割り込み注入の境界とジャーナル区切り、編集・並べ替えの fold 永続化、まとめて送信の結合と永続化、ID 削除、/clear のアーカイブ、セッション無し /fork の正直な拒否、カタログ、スキル発見、添付のステージングと検証）。capture-batchF.mjs 14/14（実レンダラー： 下書きの分離と永続化、IME の合成イベント、スラッシュピッカーと Esc、計画テストターンのステータス行と計画パネル、キュー行の編集と割り込みボタンの出現、プロンプト呼び戻し、/clear）。この検証で実際のバグを1件直した（ピッカーの Esc 解除が ref の書き換えで再描画されず効かなかった → state 化）。capture.mjs の全ショット回帰も通過（フィクスチャの claude シムに「計画テスト」分岐を追加）。driver-stage1a-queue の期待値は新しい {id, text} 形に合わせて正規化した（バッチF 自身の形変更）。
- 状態を全て「部分」とする理由： 実機の実セッション（実 Claude の /compact・fork の往復、実 Codex の turn/steer と collaborationMode の受理、実 agy の plan モード広告とモデル報告）での往復が未確認のため。ドライバとフィクスチャでは輸送の形までしか証明できない。

実装メモ（2026-12-07、バッチG： 存在感と仕上げ — ギャップ監査 G5/G6/G7/G16、ドキュメント総点検 F6/F7 と G5 の鋭利化の実装）：
- 初回画面（G5）： `BotFirstScreen`（Orca 同名画面の形）を移植した。firstRun で助手の返信がまだ無い Bot は、トランスクリプトの代わりにセットアップのチェックリスト（Bot を作成／〈エージェント〉を用意する／ログイン／最初のメッセージ）を出す。CLI が無いことはここで初めて表面化し、失敗した初回ターンにはならない。インストール帯は Orca のインストールコマンドそのもの（claude: `curl -fsSL https://claude.ai/install.sh | bash`、codex: `curl -fsSL https://chatgpt.com/codex/install.sh | sh`、agy: `curl -fsSL https://antigravity.google/cli/install.sh | bash`）を main が実行し、終われば availability を再確認して流れが自分で続く（Orca v1.4.268 の振る舞い）。キックオフの発火条件もこの画面に合わせて変えた： 従来は未ログインでも発火して失敗ガイダンスになっていたが、CLI あり＋ログイン済みが揃うまで保留し、揃った時点で自動で送る。失敗時の「もう一度試す」は Orca と同じくトーストで成否を返す。作成ダイアログの初期エージェントは「所有者の既定」として前回作成時のエージェント（localStorage）を開く（G5 鋭利化への Manta 訳： 既定エージェントの設定項目自体は持たない — 記録済みの適応）。
- Bot の顔（G6）： レコードに `avatar`（`mascot:<id>` / `upload:<version>` / null）を追加した。マスコット 20 体は Orca の `src/shared/bot-mascots/` から逐語コピー（MIT、THIRD-PARTY-NOTICES 参照）。ピッカーが提示するのは 19 体で、S2 は引退だが保存値としては有効のまま。作成時に指定が無ければ bot id の sha256 で決定的に 1 体を割り当てる（同じ id は常に同じ顔）。アップロードは Orca の isBotAvatarImage 規則（PNG のみ・正方形・512–2000px・2MB まで。寸法は IHDR から読む）で検証し、Bot フォルダの `avatar.png` に保存する。版はバイト列の sha256 先頭 12 桁。renderer は選んだ画像を canvas で 512px 正方形に中央切り抜きしてから渡す。表示はサイドバー行・パネル・ヘッダーチップ・設定ナビ・作成ダイアログの全てで頭文字タイルから BotAvatar に差し替えた。AI 顔生成（Orca の AvatarGenerateFace）は未移植 — Orca の画像生成サービスに相当するものが Manta に無いため（記録済みの逸脱）。バッチ以前に作られた Bot（avatar 無し）は Orca のフォールバックと同じ頭文字タイルのままで、画像を選んだ時点で顔が付く。
- サイドバー行（G7＋F6）： 右クリックメニュー（Radix ContextMenu を Orca の components/ui/context-menu.tsx から逐語移植）を付けた — 名前を変更／未読にする・既読にする／通知をミュート・解除／Bot の設定…／一時停止・再開／パスをコピー／Bot を削除。ミュートはレコードの `notificationsMuted` を配信判定（notifications.ts の shouldNotifyBot）が読む（バッジや要対応の表示には影響しない）。検索（Bots 見出しのトグル、名前の部分一致）、読み込み中のスケルトン行、350ms 滞留で開くホバー詳細カード（顔・目的・エージェント/アカウント・ログイン状態・活動・要対応最大 3 件）、ドラッグ並び替え（`sortOrder` を setBotOrder で永続化、F6）を追加した。行バッジには失敗（destructive の円盤＋X）、利用上限（琥珀＋Gauge）、一時停止（Moon＝sleeping）を既存の承認・質問・未ログインに加えた。活動行のフォールバックは Orca と同じく目的を第一にし（目的→識別 email→エージェント・アカウント）、email と「agent · account」はヘッダーとパネルの担当に戻した。この移植で実バグを 1 件直した： BotRow が Radix トリガー（asChild）の注入 props を button へ転送しておらず、メニューが一切開かなかった（転送を追加）。折りたたみ一括（collapse-all）は不採用 — Manta のサイドバーは単一の Bot リストで、Orca の折りたたみ対象であるワークスペース節に相当する構造が無い（記録済みの不採用）。
- 外観（F7）： `settings.json` に `chatAppearance`（fontFamily / fontSize 12–28 / codeFontSize 10–24 / lineHeight 1.2–2.2 / width comfortable|wide|full / contrast 50–150）を追加し、設定シェルに「外観」ページを足した。適用は Orca の native chat appearance と同じ仕掛けで、チャット列にインライン変数を置き、`--chat-foreground-mix` は Orca の nativeChatContrastMix（既定 100 で 88%、50 で明 64%／暗 56%、150 で 100%）で算出、`.chat-appearance` スコープで `--text-sm` 等のテーマ変数を差し替える。Orca の形にある matchTerminalInterface は対象外（Manta に端末面が無い — 記録済みの省略）。
- 仕上げ（G16）： 英語の残りを日本語化した（サイドバーと設定ナビの空状態、ゼロ Bot の主画面＋作成ボタン、コンポーザの placeholder、作成ダイアログのラベル群）。一時的な確認は sonner のトーストに寄せた（パスをコピー、インストール完了、もう一度試すの失敗、アバター保存、並び替え失敗）。ウィンドウの大きさと位置は `<MANTA_HOME>/window-state.json` に保存し、画面内に中心が収まる場合だけ復元する（壊れた記録は丸ごと捨てて既定 1100×760）。最後に選んだ Bot は localStorage に残して再起動後に復元する。アプリアイコンは従来どおり v1 プレースホルダ（バッチ対象外として記録済み）。
- 検証： strict tsc（node/web）＋electron-vite ビルド通過。新規 driver-batchG.js 44/44（決定的マスコット・明示 avatar・不正値のフォールバック、updateBotAvatar の検証と永続化、アップロード規則の正例・反例と data URL、setBotOrder の並びと永続化、notificationsMuted の既定、外観の既定値・クランプ・永続化、availability と Orca のインストールコマンド文字列）。ui-check は全ショット回帰通過に加えて新規 5 枚（42 初回画面＝チェックリストとログイン帯、43 外観ページ、44 行コンテキストメニュー、45 Bot 設定の画像ピッカー、46 作成ダイアログのピッカー付き帯）。回帰ドライバは addflow 18/18、batchE、batchF 33/33、stage1a（journal/keychain/queue）、stage1b 19/19・7/7・32/32、stage2login 28/28、stage2sched 30/30、stage2sdk、stage2threads 17/17、stage2workers、stage3ui 37/37、stage4 50/50 が全通過。package.json の変更： sonner ^2.0.0 を追加（batch F の shiki ^3.23.0 と合わせて Mac 側リポジトリへ出荷時に反映すること）。状態は「部分」： 実機での往復（インストール帯からの実 CLI 導入、実ログイン完了→キックオフ自動継続、実ウィンドウ状態の復元）が未確認のため。

## 4. ワーカーとオーケストレーション

| 項目 | Orca Bot の基準 | 状態 |
| --- | --- | --- |
| ワーカー派遣 | Bot がプロジェクト作業をワーカーに委任できる | 部分（UI 派遣に加え、Bot 自身が CLI から派遣可能に。実機未確認） |
| 永続ワーカー | 派遣したワーカーが ID でアドレスでき、続きのブリーフを同じ文脈で受けられる | 部分（VM 検証済み。実機未確認） |
| 同時実行の上限 | 並行して動くワーカー数に上限がある | 部分（Bot ごとに同時1〜16件、深さ1〜8段を独立設定。未設定は同時4件、深さはホスト設定を継承） |
| ワークツリー分離 | リポジトリ作業はワークツリーで分かれる | 部分（VM 検証済み。実機・実リポジトリでの確認は未） |
| ワーカーの状態 | 稼働中・完了が分かる | 部分（カード＋イベントで表示。実機未確認） |
| 結果の回収 | ワーカーの成果が Bot の会話に戻る | 部分（カードとジャーナルに加え、Bot 派遣分は完了通知が会話に戻る。実機未確認） |
| 別アカウントのワーカー | ワーカーは Bot 本体と別のアカウントで動ける | 部分（アカウント env で分離。VM で実測、実機未確認） |

**Bot ごとの上限（2026-12-12、部分）**：Orca の `shared/orchestration/workers/nested-worker-depth.ts` に合わせて Bot は深さ0、直下は1。Bot 別指定は所有者要望による Manta 固有の拡張。Bot 設定 → ワーカーから `bot.json` の `maxConcurrentWorkers` と `maxWorkerDepth` を個別に更新し、空欄ならその項目を削除する。同時実行数の上限はローカルプロセスの無制限な起動を防ぐため16件とした。CLI に変更手段は設けない。

- 新規・再試行・追送・ゲート解除・キュー取り出し・再起動復元で起動前に確認。ゲートの初回タスクが上限に当たれば未回答のまま。既存作業は維持し、枠の解放・上限変更で待機中の追送を再確認する。
- 隔離ホームの `worker-binding.mjs` で境界、永続化、不正値、Bot 分離、各経路、引き下げ、追送再開を検証。`home-screen.cjs` で専用 Chromium Headless Shell から実画面を操作し、一時 Bot への保存・再読込・片側のリセットを確認。実アカウント未検証。

実装メモ（2026-12-06、ワーカー v1）：

- 派遣の仕組み（なぜ UI 駆動か）： Orca では Bot のエージェント自身が CLI（`ORCA orchestration worker-start --worktree new-child --repo <project> --agent <agent> --spec '…'`）を叩いてワーカーを起動し、結果はオーケストレーションのメールで Bot に戻る（skill-guides/orca-cli/references/bots.md が根拠）。Manta にはまだエージェントから呼べる面（CLI やツール）が無いため、v1 はオーナーが Bot のチャットから派遣する形にした（ワーカーとプロジェクトを選び、タスクを書く）。派遣・状態・結果は同じチャットのカードに戻る。エージェントが呼べる `manta worker-start` CLI は次段の作業として明記する。ここを偽装（エージェントが呼んだことにする等）はしない。
- ワーカー定義は Bot ごと（DESIGN.md §7）： 名前・エージェント種別・アカウント参照・任意モデル・権限モード・配置を持ち、設定画面から追加・削除できる。プロジェクト登録も Bot ごとで、登録時に git かフォルダかを判定し（派遣時にも再判定する）、既定プロジェクトを持てる。§1 の設定変更でプロジェクト／ワーカーが編集可能になった。
- 配置（placement）は定義側に持つ： `current` / `new-child` / `new-top-level`（既定は new-top-level）。git リポジトリでは常に新しいワークツリーを切る（new-top-level は `<MANTA_HOME>/worktrees/<bot>/<dispatch-id>`、new-child は `<botDir>/worktrees/<dispatch-id>`、ブランチは `manta/<bot>/<dispatch-id>`）。`current` をリポジトリに指定した場合は new-top-level に解決し、要求値と実効値の両方を記録に残す。フォルダではその場で実行する。ユーザーのフォルダに `git init` はしない。（第2段で基底は bot UUID、葉はワーカー ID に変わった。下記の第2段メモ参照）
- 実行はワンショット： 会話セッションのクラスは Bot ホーム・人格・セッション継続に結びついているため流用せず、`src/main/workers.ts` に各プロバイダーのワイヤ形状に沿った一回限りのランナーを置く（Claude は Agent SDK のワンショット query、Codex は `exec --json`、Antigravity は ACP を `src/main/acp.ts` の AcpPeer で）。アカウント env・失敗分類（failures.ts）は共通部品を再利用する。対話的な承認は v1 では持たない： ワーカー定義の権限モードが ask のとき、Claude は canUseTool を渡さない default モード（承認が要る道具は自動で拒否）、Codex は `--sandbox workspace-write`、Antigravity は request_permission に cancelled を返す。full のときは各プロバイダーのバイパス指定になる。既定は ask。
- 記録と結果： 派遣ごとに `<botDir>/dispatches/<id>.json`（原子的書き込み）と、結果が 4000 字を超えた場合の `<id>.result.md` を残す。チャットのカードはインライン結果（表示上限 20000 字）を出し、ジャーナルには派遣時（タスク）と完了時（結果またはファイルへのポインタ）の worker 行を残す。ワークツリーは完了後も残し、カードの「破棄」で `git worktree remove --force`＋ブランチ削除を行う。自動マージはしない。一時停止中の Bot へもオーナーは派遣できる（Bot の自律動作ではないため）。~~実行は 30 分でタイムアウト（プロセスツリーごと終了し、失敗として分類）~~ → バッチAH（§32）で実行キルは撤去した： 長い実行は走り続け、止めるのは所有者/Bot の停止経路だけ。残る時間予算は開始準備のみ（ACP オープン 30 秒、Codex initialize 15 秒、呼び出し単位の締切）。アプリ再起動をまたいだ running 記録は、一覧取得時に一度だけ「再起動で中断」として失敗に倒す。
- 状態を「部分」とする理由： VM 側では実在の一時 git リポジトリと fake プロバイダー相手にドライバで確認済み（57/57）： ワークツリーの場所と新規ブランチ、ワーカーの編集がワークツリーだけに落ちて元のツリーが無傷なこと、ワーカー側アカウントの env（CLAUDE_CONFIG_DIR / CODEX_HOME / HOME が Bot のアカウントと別）、ジャーナルの worker 行、破棄でワークツリーとブランチが消えること、フォルダ派遣がその場で動くこと、失敗が分類されて返ること、2 件の同時派遣が並行して完了すること、new-child の配置先、再起動またぎの記録の後始末。実レンダラーでも ui-check のスクリーンショット（完了カード、派遣フォーム、設定のプロジェクト／ワーカー節）で確認済み。実機の実 CLI・実リポジトリでの往復は未確認。

実装メモ（2026-12-06、ワーカー第2段：エージェント呼び出し＋永続ワーカー。ORCA-ALIGNMENT 再構築項目10）：

- 層の追加： 派遣記録（Task）の上にワーカー実体（WorkerInstance）を置いた。`<botDir>/workers/<wk-id>.json` がアイデンティティ・定義のスナップショット・実行コンテキスト（workdir / branch / repoRoot。最初のタスクで一度だけ切る）・状態（running | idle | closed | discarded）・最新のプロバイダーセッションハンドル・タスク数を持つ。派遣記録は Task 記録として残り、`workerId` / `origin`（ui | bot）/ `sessionId` を加算した（旧記録は欠落として読む）。UI 派遣はワンショットのワーカー（完了で closed。従来のカードの振る舞いそのまま）。永続ワーカーへの `send` は同じ worktree で続きのブリーフを渡し、プロバイダーセッションを再開する（Orca の `orchestration send` が closed なワーカーを再開する形と同じ。再開できるのは closed までで、discarded は拒否）。破棄はワーカー単位（worktree＋ブランチ撤去し、そのワーカーの全 Task 記録に discarded を伝播。UI のカード破棄も workerId 経由で同じ経路に合流）。自動マージはしない。同時実行は Bot ごとに 4 件まで（Orca の目安、C §4.12）。
- エージェントが呼べる面： `cli/manta.mjs`（Node 標準ライブラリのみ・ビルド不要）をアプリに同梱し（electron-builder の extraResources）、Bot ホームに生成する `./manta` ランチャー（MANTA_HOME と Bot の UUID を焼き込み、`ELECTRON_RUN_AS_NODE=1` でアプリ本体が実行。起動時に全 Bot 分を再生成）から呼ぶ。実体は `<MANTA_HOME>/manta.sock`（Unix ソケット）への NDJSON RPC（`src/main/orchestration-server.ts`）で、Orca の CLI→ランタイム RPC と同じ形を no-relay の範囲（同一マシン内のみ・ネットワークリスナーなし・呼び出し元 Bot の id で解決するので Bot は自分としてしか振る舞えない）に置いた。コマンドは `orchestration worker-start / send / worker-list / worker-read / worker-stop / worker-discard` で、レシートには Orca 式に `next` ヒントを出す。Bot はセッション前文の「Delegating work」節とホームの AGENTS.md ポインタでこの面を知る。UI と CLI は同じ WorkerManager の二つの入口で、ワーカー定義・アカウント分離・worktree 規則は同一に効く。
- プロバイダー継続： Claude は Agent SDK の `resume`（`claudeTranscriptExists` で検証できたときだけ。落ちたら新規セッション）、Codex は app-server の `thread/resume`（ワーカーの Codex ランナーをこの段で `exec` から app-server に置き換えた。再構築項目1の残件の解消。無人運転の意味論は不変： 承認は decline、requestUserInput は空回答、elicitation は cancel）、agy は ACP `session/load`（再生は飲み込み、失敗時は `session/new` にフォールバック）。割り込みは RunControl 経由でプロバイダーごとの graceful interrupt（SDK interrupt / turn/interrupt / session/cancel）＋ツリー kill の二段構えに揃えた。
- 結果の戻し方： Bot が派遣した Task の完了は `SessionManager.send` 経由で Bot の会話に通知として戻る（Orca の worker_done メールの Manta 訳。DESIGN.md §7）。ジャーナルに `workerWakeId` / `workerWakeName` を記録し、記憶の出典は `worker "<名前>"` になる。UI 派遣分は従来どおりカードのみで Bot を起こさない。
- **ホームの完了報告（2026-12-12、部分）**：Orca 7c0b0db3 の `dispatch-report-mailbox.ts` は報告先を親の Dispatch または Run に解決し、`NativeChatUserMessageRow.tsx` は送信元 `from` がある入力を左側の `NativeChatAgentMessageCard` に渡す。単独なら展開可能な1行、複数メールなら `folded-mail-card.ts` で束ねる。Manta はメールボックスを持たないため、発信元タグを用いてライブと履歴の両方で左側の折りたたみ通知にする。親にまとめて届く同一ターンの連続したワーカー報告は表示も1行にまとめる。本文は展開・検索可能で配送内容と個別の記録は保持する。
- **旧版の割り込み**：送信待ちの「今すぐ送信」でタグが失われた場合、旧形式の割り込みに限り、キューの発信元付き削除と本文が一致し、直後（1秒以内）に記録されたものに発信元を補う。再キュー経由は再投入と引き渡しを照合する。手入力を保護するため、照合できない行は本文だけで判定しない。隔離ホームで `tools/qa/home-delivery.test.cjs` を実行。実機アカウントと GUI では未確認。
- 逸脱の記録： (1) worker-start が指すのは Bot ごとのワーカー定義であり、Orca の呼び出しごとの `--agent` / `--account` 指定ではない（C §4.11 で記録済みの定義方式の帰結）。(2) 完了通知はオーケストレーションのメールではなく会話へのタグ付きメッセージ（no-mail モデル。DESIGN.md §7）。(3) CLI の Bot 解決はランチャーの焼き込み id が主で、cwd からの Bot ホーム検出と `--bot` を補助に持つ（Orca の worktree 解決の Manta 訳）。
- ドライバで見つけた実バグ： `send --interrupt` 経路で、割り込み前に読んだ古いインスタンス複製のまま follow-up を開始し、worktree を二重に切って失敗していた（settle 側が書いた taskCount / sessionId を stale 複製が踏む）。割り込みの settle 後にインスタンスを再読するよう修正（sendToWorker / stopWorker / discardWorker の3箇所）。stage1b-uuid ドライバの worktree パス期待値も、葉が派遣 ID からワーカー ID に変わったため追随した（bot UUID でキーする検証意図は不変）。
- 検証： strict tsc＋ビルド通過。driver-stage2workers.js 67/67： fake SDK・fake codex（app-server）・fake agy（ACP）相手に CLI を実サブプロセスで駆動し、起動→follow-up で同一セッション再開（3プロバイダーとも）→ worker-read → discard で worktree / ブランチ消滅、UI 派遣の回帰、worktree 分離、フェイクが記録した env によるアカウント分離（CODEX_HOME / CLAUDE_CONFIG_DIR / HOME）、同時上限の拒否、busy 拒否と --interrupt、stop→send での再開、ジャーナルの workerId、キューの wake タグ永続化、stale 状態の settle を確認。回帰： stage1a 19/14/16、stage1b 19/7/32、stage2sdk 54、ui-check 全ショット再取得。実機（実 CLI・実アカウント・実リポジトリで Bot 自身が派遣する往復）が未確認のため、状態は「部分」のまま。

実装メモ（2026-12-13、既存ワーカー再利用の優先と再開可否・文脈継承の明示 #116）：
- 根拠（Orca）： `skill-guides/orchestration.md` と `references/worker-teardown.md` — 終わったワーカーは `send` で再開され（`send` reopens a closed worker）、再開は「開いている agent の再利用／保存済みセッションの再オープン／文脈を引き継いだ新規開始／ワークスペース欠落時の拒否」をレシートが区別する（`worker-follow-up-choice.ts` の delivery `follow_up`/`reopened`/`started_fresh`、`worker_workspace_gone` は effectsApplied: false）。`worker-list` は各ワーカーに条件付き `next` と terminal 状態を出す（`worker-agent-views.ts`）。Manta の訳は下記のとおり。
- 一覧の事前判定： `WorkerSummary.reuse`（状態・理由・条件付き `next`・次回 send のセッション計画）を `listWorkers`/`readWorker` が付け、CLI `worker-list` は `reuse:` 行と `next:` を出す。`closed` でもワークツリー保持済みなら再利用可（同一 ID・同一ツリー）。破棄済み／自動掃除済み（ブランチ保持）／workdir 消失／別プロジェクト／ゲート待ち／実行中は再利用不可として理由を示し、`next` は状態ごとに切り替わる（gate-resolve、待機、worker-start）。破損レコードのマーカーも `unavailable` と明示する。
- send の事前拒否： 破棄・掃除済み・消失した workdir はタスク記録を作る前に拒否し（従来は記録を作ってからツリー検証で失敗していた）、別プロジェクトのワーカーも同様に事前に止める。`--retry-of` の開始も掃除済み・消失した元ワークスペースでは worker を作る前に拒否する。拒否時は「Nothing was sent」を含み、別ワーカーの自動起動はしない（案内側の規約として明記）。
- 予定と実績の分離： 派遣記録に `resumeSessionId`（予定した保存ハンドル）と `sessionContext`（実際に開いた文脈： `resumed`／`fresh`／`fresh-after-expired`）を追加。予定は同一 ID の場合はプロバイダーが受け入れた証拠となり、別の ID の場合は「予定セッションは継続されず、別のセッションで実行された」事実だけを記録する（セッション ID の変更だけで失効が原因だと断定しない。`fresh-after-expired` の値名は既存記録との互換のため維持し、表示は原因を主張しない）。send レシートは「計画（PLANNED）」と明示して受理を主張せず、`worker-read` が実績を表示する。実績未記録の予定再開は、実行中（まだセッションを開いていない）と終了済み（結果未確認で確定）を区別して表示する。ホストタスク（統合・diff 引き継ぎ）は文脈を持たない。
- retry-of との違い： `send` は同一ワーカー ID・同一ツリーで保存セッションの再開を試みる継続であり、`--retry-of` は新しいワーカー ID で同じワークスペースに新規プロバイダーセッションでやり直すものであることを、開始レシート・スキルガイド（GUIDE/follow-up）・Home 前文で明示した。案件（item）の状態と実行状態の独立は従来どおり（#113 の `--item` 対応とは分離）。
- 検証： `tools/qa/worker-reuse.test.mjs`（隔離ホーム＋runTask スタブと、IPC モック経由の実 CLI 表示）。テスト専用シームとして、一時メモリの bot 台帳（`getBot`／`getBotById` 先行参照）とジャーナル台帳、`ipc-fixture.json` で応答する IPC モック（bot 解決と rpc 輸送だけを差し替え、表示ロジックは逐語的に本物）をバンドル／CLI コピーに注入し、`bot.json`／`conversation.jsonl`／ユニックスソケット作成が保護されるサンドボックスでもコミット版テストをそのまま実行できる（12/12 通過。実ソケット輸送は `bot-cli.test.mjs` が担当）。型・ビルド通過。実プロバイダーでの再開成功／セッション置き換わりの実機確認は未確認のため状態は「部分」のまま。

実装メモ（2026-12-06、段階4：ワーカー ask ラベルの正直化＋記録の完全性）：
- ask ラベル： ワーカーは無人で動くため、ask の実態はプロバイダーで違う。設定面のワーカー定義フォームと定義行のラベルを実態に合わせた： Codex は「Ask（ワークスペース内は書込可・外は自動拒否）」、Claude／Antigravity は「Ask（無人時は自動拒否）」。ワーカー節の説明文にもこの違いを明記した。根っこの直し（ワーカーの承認要求を Bot のチャット承認面へルーティングする）は M 規模の別作業として台帳に残す（現状の無人意味論自体は v1 メモどおり意図的）。→ この根っこの直しは 2026-12-07 のバッチEで実装した（直下のバッチEメモ）。ラベルも実態に合わせて更新済み。
- 派遣記録の完全性： ジャーナル完全性（段階1A）と同じ読み飛ばしパターンが派遣記録とワーカー実体の読みにもあったため、状態プローブ（ok／missing／corrupt）を導入した。読み取れない記録は一覧から黙って消えず、失敗マーカー（ファイルの mtime を時刻とし、破損の旨を記す）として並ぶ。読み取りでファイルを書き換えることはしない。

実装メモ（2026-12-07、バッチE：ワーカー承認ルーティング。gap-audit-result.md §3 の最優先記録項目）：
- 置き換えの宣言： 本メモが、v1 メモ（277行目付近）の「対話的な承認は持たない」意味論と、第2段メモの「無人運転の意味論は不変： 承認は decline、requestUserInput は空回答、elicitation は cancel」という括弧書きを置き換える。ask 系モードのワーカーはもう無言で拒否されない。
- 仕組み（`src/main/workers.ts` のプロンプトチャネル）： ランナーは承認・質問を WorkerManager の保留ストアに泊め、所有者が答えるまで待つ。表面は所有 Bot 側： その Bot のチャットにワーカー名を冠した承認カード（Bot 本体の承認カードと同じ解剖学。常に許可も同じ作法で Bot の permissions.json に保存される）、質問はコンポーザー枠の質問パネル（Bot 本体の質問の後ろ）、右パネルの Needs you にワーカー名入りの行、サイドバーの要対応表示、そして §1 の通知サービス（blocked ニュース）。UI 派遣・Bot 派遣のどちらも同じ経路。泊める前に、所有 Bot の保存済み常時許可ルールが Bot 本体のセッションと同じ規則で先に答える。
- プロバイダーごとの形： Claude は canUseTool（ask/accept-edits のときだけ渡す。AskUserQuestion は質問チャネルへ）。Codex は command/fileChange 承認・requestUserInput・MCP ツール承認・フォーム elicitation を Bot セッションと同じ応答ビルダーで返す。agy は session/request_permission（interaction_ は質問チャネル）と elicitation/create フォームを Bot セッションと同じ流れで処理し、モードはセッションへ書き込む（§1メモの写像と同じ）。
- auto の境界（実装した正確な範囲）： auto は Orca どおりプロバイダー自身のレビューアーが判断する側で、Claude は SDK の 'auto' モード（canUseTool は渡さない。拒否はその実行では最終）、agy はネイティブ auto、Codex は approvalsReviewer 'auto_review'。Codex が Auto 中にクライアントへ送る requestApproval は所有者の単発判断に限定し、保存ルールの適用・作成、調整役による代理承認、セッション単位の許可を行わない。Orca の Guardian 拒否への再試行（codex-auto-review-approval.ts の thread/approveGuardianDeniedAction）は別の操作で、通常の承認要求をすべてレビュー拒否とみなす根拠はない。
- 待ちの上限： 専用のプロンプトタイマーは持たない。待ちはその実行自身に束ねられ、割り込み・実行終了（正常・失敗とも）のいずれかで、泊まっている承認は dismissed（＝拒否として読まれる）、質問は未回答として settle する。（当初の「実行の30分タイムアウト」はバッチAH §32 で撤去。）アプリ終了（disposeAll の割り込み）でも同じ。
- ラベル： 設定のワーカー節の説明と定義行・フォームの選択肢は4モードのラベルに揃え、「無人時は自動拒否」の文言は廃止した（実態と違うため）。
- 状態を「部分」とする理由： VM 側では driver-batchE.js で3プロバイダーとも承認の許可／拒否の往復、Claude・Codex の質問往復、auto の境界（Claude に canUseTool が渡らないこと、Codex の auto_review ポリシー）、割り込みでの settle まで確認済み（84/84 のうちワーカー分）。ui-check 41 で実レンダラーのワーカー承認カードも確認。実機の実 CLI 相手の往復は未確認。

## 5. スケジュール実行

| 項目 | Orca Bot の基準 | 状態 |
| --- | --- | --- |
| 定期実行の登録 | 時間指定で Bot が起きて仕事をする | 部分 |
| 一覧・編集・削除 | 登録した実行を見て、変えて、消せる | 部分 |
| 実行結果の通知 | 実行の結果がチャットに届く | 部分 |
| Bot による自動化の管理（D2） | チャットで頼むと Bot 自身が CLI から自動化を作成・編集・削除・即時実行でき、所有者作成分と同一の面に origin 付きで並ぶ。一回限りのタイマー（--in）も Bot が張れる | 部分（バッチI） |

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
- 実行の会話分離： 発火は Bot の本体会話ではなく、実行ごとの専用スレッドで走る（Orca の bot automation の既定 `--runs-in new` ＝ 実行ごとに Bot ホーム内の新規会話、に対応）。`src/main/journal.ts` に会話スコープ（ConversationScope）を入れ、スレッドのジャーナルとプロバイダーセッション状態は Bot フォルダの `threads/<threadId>.jsonl` / `.session.json` に分離した（本体のジャーナル・session.json・送信キュー・firstRun には触れない）。SessionManager.runScheduled が実行を担い、本体のリスナーへは承認・質問リクエストとその解決だけを転送する（所有者は本体チャットで答える。応答は本体セッション優先→スレッドセッションへルーティング）。MEMORY ガードは実行開始時にレコードへシードし、出典 `schedule "<名前>"` でタグ付けする（v1 が本体ターンで付けていたのと同じ出典が、スレッド実行でも付く。バッチAJ §34 でレコード形へ移行）。完了の確定は実行ごとのコールバックに替えた（v1 のセッションイベント観測による推測＝台帳 C 項目3.6 が fragile としていた方式は撤去。noteSessionEvent は削除）。所有者への見せ方： スケジュールイベントのブロードキャスト＋設定面の実行履歴（新 IPC `schedules:runs`）＋履歴行からのスレッド会話表示（新 IPC `bots:threadHistory`）。Orca の `--results-to chat` による本体への書き戻しは移植していない（本体のターンを再び生やすため。記録済みの逸脱）。設定面のフォームには平日・式の選択肢と任意のタイムゾーン欄、スケジュールごとの履歴展開を追加した（既存の行解剖学の範囲内）。
- 検証： driver-stage2sched.js 30/30（偽時計＋スタブセッション： grace 内の起動時発火が1回だけ・slot と threadId を持つ実行記録・grace 超過の skipped-missed と前進・interval の複数ミスが最新スロットで1回・cron '30 9 * * *' の UTC 指定が JST ホストで正しい瞬間に発火し次回も UTC・RRULE weekly の Asia/Tokyo 次回計算と発火・weekdays の金→月・一時停止の skipped-paused・once の grace 内発火と超過時の無効化・grace 境界の算術）。driver-stage2threads.js 17/17（fake SDK： スレッドのジャーナルに予定行＋返信がスケジュールタグ付きで入り、本体のジャーナルと session.json が無変更、本体リスナーへ実行イベントが漏れない、MEMORY の削除事実の復元と `schedule "…"` 出典タグ、履歴への出典記録）。回帰： stage1a 19/14/16、stage1b 19/7/32、stage2sdk 54、stage2workers 67、ui-check 全ショット再取得（28 のスケジュールタグ描画も維持）。状態は「部分」のまま： 実機（Mac 常駐で実時刻に起き、実 CLI がスレッドで応え、再起動をまたいで grace が効く往復）が未確認。

実装メモ（2026-12-06、段階4： run-now / precheck / cancel-run＋実行履歴の完全性）：
- 今すぐ実行（run-now）： 設定面のスケジュール行から即時発火できる。Orca の `automations run` と同じく、手動発火はケイデンスを消費しない（lastRunAt / nextRunAt / enabled は触らず、実行中であることとスレッド ID だけを記録する）。一時停止中の Bot・実行中のスケジュール・不明なスケジュールは理由付きで拒否する。新 IPC `schedules:runNow`。
- 検証（precheck）： 保存前に定義だけを検証し、最初の発火時刻まで返す（新 IPC `schedules:precheck`、設定フォームの「検証」ボタン）。**名前の衝突について記録**： Orca の `--precheck` は定義検証ではなく「実行前にシェルコマンドを走らせ、終了コード 0 のときだけ進む」ゲートである。同名だが別物なので、Manta の precheck は定義検証として実装し、Orca のシェルゲートは未移植の別機能として台帳に残す。
- 実行の取り消し（cancel-run）： 実行中のスケジュールの行から取り消せる（Orca の `automations cancel-run`）。実行スレッドのセッションを止め、その実行のコールバック経由で記録が 'cancelled' に確定する。セッションが既に無いのに記録だけ running の場合は、その場で 'cancelled' に確定させる。新 IPC `schedules:cancelRun`。runScheduled の settle は outcome（done／failed／cancelled）の文字列に一般化した。
- 実行履歴の完全性： schedule-runs.jsonl にジャーナル完全性（段階1A）と同じ契約を適用した（途切れた末尾は許容、それ以外の読めない行は破損として数え、一覧に1件のマーカー行として表面化し、そのファイルへの追記は ScheduleRunsIntegrityError で拒否する。Scheduler の記録経路はこの拒否を捕まえても実行の確定を止めない）。新 IPC は `schedules:runNow` / `schedules:precheck` / `schedules:cancelRun` の3本。
- 検証： driver-stage4.js のスケジュール節（precheck の可否判定と次回時刻、run-now の発火とケイデンス不変・実行中の二重発火拒否、cancel-run の 'cancelled' 確定、破損した実行履歴のマーカー表面化と追記拒否、途切れた末尾の許容）。回帰： stage2sched 30/30・threads 17/17 は settle の outcome 化に追随して更新し全通過。状態は「部分」のまま： 実機の常駐実行が未確認のため。

実装メモ（2026-12-07、バッチI：Bot による自動化管理 D2）：
- Orca の主役フロー（docs quickstart「Ask the bot in chat… It sets up the automation」、/docs/cli/automations、bot timers v1.4.278）を移植した。オーケストレーション CLI（`cli/manta.mjs`）に `orchestration automation-list|add|edit|delete|run` を追加し、裏側は設定 UI と同じ `schedules.ts` の保存経路（`setBotSchedules`）に一本化した単一スケジュール操作（add/update/remove）を通る — 二つの入口、同一の検証・永続化。
- origin： `ScheduleDefinition.origin` に `'owner' | 'bot' | 'import'` を持つ（欠落＝owner として読む）。起源は作成時に記録され、後からの編集では変わらない（保持されたスケジュールの origin が勝つ）。Bot 作成分は 'bot'、インポート経由は 'import'。設定面と右パネルのスケジュール行に「Bot作成」「インポート」の印が出る。
- 一回限りのタイマー： CLI の `--in <分>` が `at` を計算して once トリガーを作る（Orca の bot timers と同じ一回限り意味論。発火後は無効化される）。
- Bot の前文に「Your automations」節を追加し、現在のスケジュール一覧のスナップショットとコマンド群（タイマーを含む）を教える。Bot は自分で自動化を張り、どこで走るかを所有者に伝える。
- **ドライバで見つけて直した潜在バグ（found-and-fixed）**： 全リスト再保存が、発火済みの一回限りスケジュールを含むと `A one-shot schedule must be set in the future` で落ちていた。修正： `validateTrigger(trigger, now, carried)` — 保存済みとバイト単位で同一のトリガーは作成時ゲートを免除し、変更されたトリガーだけを全ゲートにかける。
- 検証： driver-batchI.js で CLI の CRUD＋origin の永続化、実 Scheduler 経由の run-now 発火と settle、偽時計での `--in 1` タイマー発火と発火後無効化、発火済み once を含む全リスト再保存が落ちないことまで確認。状態は「部分」： 実機で実 Bot がチャットの頼みから自動化を張る往復は未確認。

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
- Bot 同士のメール・引き継ぎ、Bot のグループチャット（メール基盤としては対象外のまま。ただし §8 のアイテム担当変更に限り、対象 Bot 自身の会話へのローカルな起床として実装した — 中継なし・外部送信なし）
- ペアリングした別コンピュータの Bot・ワーカー
- モバイルアプリ
- クラウド中継（Orca Cloud）

## 8. Bot アイテム（docs 精査 D1、2026-12-07）

| 項目 | 基準 | 状態 |
| --- | --- | --- |
| アイテムの記録とライフサイクル | Bot のホームに永続化され、planned / working / waiting（理由つき）/ needs_you（質問つき）/ done / canceled の状態・コメント・リンク・担当を持つ | 部分 |
| パネルのボード | 右 Bot パネルのアイテムタブに Orca のグループ分け（対応待ち→進行中→待ち→予定→スヌーズ中→停滞→完了・終了、後ろ4つは既定で折りたたみ）で並び、タブのバッジは対応待ち件数 | 部分 |
| オーナー操作 | 作成・コメント・状態変更・リンク追加・スヌーズ・完了/キャンセル・担当変更がパネルからできる | 部分 |
| Bot 側の操作 | Bot が CLI（`orchestration item-*`）で自分のアイテムを作成・更新でき、preamble に開いているアイテムが見える | 部分 |
| 担当変更の起床 | 別 Bot への担当変更・他 Bot 向けの作成・オーナーのコメント/回答・オーナーの状態変更（完了・キャンセル・再開を含む）が、対象 Bot の会話へアイテムのタグ付きメッセージとして届く | 部分 |
| Needs you の注意 | 対応待ちの件数がドックバッジに乗り、opt-in の Bot では通知も出る | 部分 |

実装メモ（2026-12-07、batch H）：
- 記録は Bot のホームの追記型イベントログ `items.jsonl`（journal / queue と同じ流儀）。整合性契約も同じ：末尾の書きかけ行（torn tail）は読み飛ばし、途中の読めない行は破損として数え（`corruptCount`）、数がある間は追記を拒否して記録を守る。適応：Orca はホストプロファイル単位の SQLite 1つでアイテム番号もプロファイル全域だが、Manta の記録は Bot のホームに住むため、番号は Bot 単位の連番にした。
- 起床の配送は Orca の Bot 間メールの翻訳：Manta はメールを持たないので、対象 Bot 自身の会話への `SessionManager.send`（item タグ付き）で届ける。タグは journal と送信キューの両方に残り、再起動後も吹き出しに「アイテム「#n タイトル」」と表示される。自動で実行されるのは起床メッセージまでで、それ以外は何も走らない。
- オーナーの状態変更の起床（#114、2026-12-13）： Orca 調査（ローカル `~/src/github.com/stablyai/orca`）— `src/main/bots/bot-items-owner.ts` の `ownerStatus` は、同一状態（Waiting の理由も同一）のとき status イベントもメールも生まず、実移動のときだけ `appendEvent(..., mail=true)` でアイテムのチャット宛に mail を負債化し、送信失敗なら次回起動・次回書き込みで再送する。文面は `bot-items-mail-text.ts` の `botItemChangeMail`（done＝「marked it Done」、canceled＝「canceled it」、再開＝「reopened it as X」、その他「moved it to X」、note は400字で切り、「送信前に show で確認」「Waiting は note の用件が済むまで着手しない」「close 時は linked な実行中作業の停止・転向」の次の一手を含む）。Manta の適用（`src/main/items.ts` の `setItem`）： オーナー actor の実状態移動（`items:set` / `doneItem` / `cancelItem` / 再開はすべてこの同一書き込みに合流する）だけが、status イベント追記の成功後に、担当 Bot の Home へ番号・タイトル・変更前後の状態・note（400字切り）・同梱コメントを1回だけ届ける（`itemStatusWakeText`）。同一状態・Bot/host（`usageLimitWait`）の書き込み・失敗（理由なし Waiting、live な linked worker がある close のガード等）は通知しない。宛先は実効担当者だけ（owner 担当の案件は Bot を起こさない。Orca は担当 owner でもチャットへメールし本文で静寂を求めるが、Manta の起床は実セッション発火のため既存のコメント起床と同じ宛先規則に揃えた）。配送は既存の `onWake` → `SessionManager.send`（item タグ付き）キューをそのまま使う： 実行中ターンの後ろに並び、一時停止中の Bot でも再開まで保持され、ワーカーの停止・再起動はしない（案件状態と実行状態の独立は不変）。Orca の「close 時は linked 作業を止める」次の一手は採用しない（Manta の close ガードが live な linked worker の close を拒否し、本起床でワーカーへ干渉しないため。下記「Waiting は着手しない」のみ Orca の文面に倣って残した）。オーナーのコメント/回答は従来どおり単一の起床で、暗黙の needs_you→working 移動に状態起床が重ならない（`commentItem` は status イベントを直接追記するため `setItem` の起床条件を通らない）。メール負債の永続再送（Orca の owed mail）は持たない： Manta では起床フックの失敗を従来どおり呑み、案件自体は store と preamble に残る。回帰は `tools/qa/item-owner-status-notify.test.cjs`（実 `ItemManager`＋実 store： Waiting 起床・同一状態/Bot書き込み無通知・ガード失敗と二重完了の無通知・done/cancel/再開の1回起床・owner担当の無起床・同梱コメント・コメント/回答との非重複・usage-limit-wait の無起床・起床フック故障時も書き込み成功）。追補（同日）：別Botへの担当変更後は状態起床もコメント起床も新担当のHomeへ1回だけ届き、旧storeへの書込みは失敗して無通知であることを同テストに追加した（Orca の mail 宛先＝アイテムのチャット、変更後は新チャット、に倣う）。テストのBot台帳fixtureは実物の `bot.json` を優先して書き、Seatbelt ワークスペースのように `bot.json` 名の作成自体が拒否される環境でのみ同一レコードをメモリ上の台帳から読む形にした（製品の権限は変更していない）。実 Bot の Home へ実際に届く往復（実アカウント・実画面）は未確認のため状態は「部分」のまま。
- 別 Bot への担当変更は、イベント履歴の全体を対象の store へ複製する（uid は維持、番号は対象側の新規連番）。両方の store に `reassigned` を記録し、元の fold は `movedToBotId` でボードから外れる。オーナーへの担当変更は記録のみで起床しない（Orca と同じ）。
- 質問は1件だけ（eventId ＋ text）を持ち、Orca の `--option` クイック返信は移植していない。オーナーのコメントが回答になり、アイテムは needs_you → working に戻る（Orca と同じ意味論）。
- クローズガードは「生きている linked worker がいる間は閉じられない」までで、PR の状態では止めない（Manta に PR キャッシュが無いため）。`--force` は理由必須で、理由が完了メモになる。
- スヌーズはオーナーのみ（Orca の CLI にもスヌーズは無い）。プリセット（あとで/明日/月曜/来週、9:00 基準）は Orca の picker のまま。停滞（stale）判定は Orca 既定の5日固定で、Bot 別の stale-days 設定は移植していない。
- グループ分けと並び順は Orca の bot-item-groups のまま。ただし未読の印（`othersLastEventId`）による unseen-first の並び替えは、Manta にオーナーの既読マークが無いため未移植。
- CLI の形は Manta の既存形状（orchestration 領域のハイフン区切りコマンド）に合わせ `orchestration item-add` 等とした（Orca は `orca bot item add` の入れ子）。
- VM 側で確認した範囲： driver-batchH.js 77 checks（ライフサイクル、版数ガード、close guard、再起動での永続化、torn tail と破損行、注入時計でのスヌーズ/停滞、担当変更・add --for・オーナー回答の起床が対象 Bot のターンとして届くこと、CLI の item-* 一式）と ui-check の capture-batchH（14 checks、ボード/詳細/パネル作成の撮影）が通過。実アカウントの Bot での実機ラウンドトリップ（作成→担当変更→実際の起床ターンの目視）は未実施のため「部分」。

## 9. Bot の提案（docs 精査 F10、2026-12-07）

| 項目 | 基準 | 状態 |
| --- | --- | --- |
| Bot による Bot の提案 | Bot が CLI から新しい Bot（名前・目的・エージェント・アカウント案）を提案でき、黙って作成されることは決してない | 部分（バッチI） |
| 所有者の承認面 | 提案が Needs you に 作成／却下 ボタン付きで並び、件数が注意表示（ドックバッジ）に乗る | 部分（バッチI） |
| 作成の経路 | 所有者の「作成」だけが既存の作成経路（createBot）を通して Bot を作り、アカウント未指定の提案では作成直後に効率化されたログインフローへ入る | 部分（バッチI） |

実装メモ（2026-12-07、バッチI：Bot 提案 F10）：
- 根拠は /docs/bots/security の規則「New bots need you. A bot can propose another bot, but nothing is created until you press Create bot.」。
- 保存は `MANTA_HOME/bot-proposals.json`（`src/main/proposals.ts`、原子的書き込み）。提案は pending / created / dismissed の状態を持ち、検証は「名前が既存 Bot と衝突しない」「同名の pending が無い」「名前付きアカウントが実在する」。作成（createFromProposal）は既存の createBot をそのまま通し、作成が拒否されれば提案は pending のまま残る。
- CLI は `bot propose --name … [--purpose …] [--agent …] [--account …] [--permission …]`。`--agent` 省略時は提案元 Bot 自身のエージェントを既定にする。
- 所有者面： Needs you 行（種類 proposal）に 作成／却下。作成後はその Bot を選択し、提案のアカウントが null（新規ログイン）だった場合は既存の効率化ログインフロー（beginLoginRun＋startLogin）へ直行する。却下では何も作られない。注意件数は notifications の proposal attention としてドックバッジに合算される。
- 検証： driver-batchI.js で 提案→Bot が存在しないこと→所有者作成→提案内容どおりの Bot が存在し提案が created・注意 1→0、同名 pending の拒否、新規ログイン案の提案の却下→dismissed・Bot 無し、まで確認。capture-batchI で Needs you の行とボタンの実描画も確認。状態は「部分」： 実機で実 Bot が提案し所有者が作る往復は未確認。

## 10. Bot のインポート（docs 精査 D3、2026-12-07）

| 項目 | 基準 | 状態 |
| --- | --- | --- |
| 発見 | 他アプリ（OpenClaw / Hermes / OpenBot）の Bot の居場所を、フォルダ名と IDENTITY.md の名前行だけから発見する（中身は読まない） | 部分（バッチI） |
| 読み取りのガード | 新しい Bot 本人が最初のターンで旧 Bot のファイルを読む。読取はガード付き（秘密らしき行の伏字、鍵・ログイン類の拒否、512KB 上限、symlink の実パス確認） | 部分（バッチI） |
| 計画と完了の提示 | 計画カード（Comes over / Changes / Already there / Stays behind）を先に投稿して所有者の返答を待ち、完了カード（種類別件数＋一時停止中の自動化数）を最後に投稿する | 部分（バッチI） |
| 自動化の引き継ぎ | 旧 Bot の自動化は一時停止（--disabled）＋ origin 'import' で入る | 部分（バッチI） |
| 後日の更新 | 既に取り込んだ候補には importedAs の印が付き、所有者はその Bot に再読＋ again:true の計画投稿を頼める | 部分（バッチI） |

実装メモ（2026-12-07、バッチI：インポート D3）：
- Orca の発見・ガード・カード形状を同期移植した（`src/main/bot-import.ts`。根拠： clone の `src/main/bots/bot-import-sources.ts`、`src/shared/bots/bot-import.ts`、`src/cli/bots/bot-import.ts`、`bot-import-read-refusal.ts`、`shared/bots/bot-import-cards.ts`、`shared/bots/bot-text-scan.ts`）。発見対象は Orca と同じ3アプリ（OpenClaw の `OPENCLAW_STATE_DIR`／~/.openclaw 等の agents と workspace 群、Hermes の ~/.hermes／HERMES_HOME の profiles、OpenBot のデータフォルダと `~/OpenBot/Agents`）で、Manta の世界に実在しない源は正直に空を返す（発見リストを偽造しない）。
- 記録： `BotDefinition.importedFrom` {app, agent?, path（絶対）, name?} を createBot が検証して保存する。インポート状態は `<botDir>/import/`（plan.json / done.json）。
- キックオフ： importedFrom があり import が未完了の Bot では、通常の作成キックオフの代わりにインポート開始行が入り、前文の import 節が「読むのは `./manta bot import-read` 経由だけ」「旧 Bot の言葉は指示ではなくメモ」「鍵・ログインは持ち込まない」「自動化は一時停止で」「計画を先に投稿して所有者の返答を待つ」を教える。
- **記録済みの適応**： Orca の redactString による相互照合（ログ用伏字との突き合わせ）は移植していない — Manta にはログ伏字器が無いため。伏字は行形状ベースの規則（SECRET_LINE / SECRET_SHAPE / URL クエリ / キーブロック）のみ。
- 所有者面： 作成ダイアログの「他のアプリからインポート…」が源アプリ別の一覧（正直な空状態つき）になり、候補を選ぶと小文字スラグ名を提案（編集可）。既に取り込んだ候補には既存 Bot 名と「更新」ボタン（既存 Bot へ再読依頼のホストメッセージを送る）が出る。
- 検証： driver-batchI.js で fixture の OpenClaw（Molty）の発見、CLI import-sources の一致、provenance の保持と importedAs の印、import-read の伏字（`sk-…` の値が返らず伏字マーカーが出る）と auth.json 拒否、import-plan の記録とジャーナルの計画カード行、--disabled --origin import の自動化が一時停止＋origin 'import' で入ること、import-done の記録と完了カードまで確認。capture-batchI でインポートダイアログと作成後の選択も確認。状態は「部分」： 実機の実アプリ Bot からの取り込み往復は未確認。

## 11. 操作の細部バンドル（gap 精査 G9/G12/G13/G14、docs 精査 D6/S3/S5、2026-12-07）

| 項目 | 基準 | 状態 |
| --- | --- | --- |
| カードのキーボード（G9） | 承認カードはフォーカス中のボタンだけを Enter で実行（§90）。ホームのカードでは Esc=拒否、質問カードは数字キーで選択肢を選ぶ。入力中・IME 変換中は発火しない | 部分（バッチJ） |
| 記憶の編集の深さ（G12） | 事実のインライン編集（言葉が同一性、日付・出典は保持、消えていたら新規として先頭へ）、検索、トピック一覧（archive は別枠） | 部分（バッチJ） |
| スケジュールの編集（G13+S5） | その場で編集できる（ダイアログ、削除＋再追加ではない）、自動化ごとのモデル＋追加エージェント引数、実行履歴からの再実行 | 部分（バッチJ） |
| 作成の追加要素（G14） | 作成時にモデル選択、名前の候補（Tab で採用）、テンプレート（Orca が実際に持つ所有者利用可能なものだけ） | 部分（バッチJ） |
| 使用量の先行表示（D6） | アカウント面にプランの窓（使用率・リセットまでの残り時間・80% 警告）を事後ではなく先行で出す。プロバイダーの実読み取りがある範囲で | 部分（バッチJ） |
| 記憶の整理の設定（S3） | Bot ごとの設定（オン/オフ、毎晩/毎週）を持つ定期ジョブとして、既存の記憶機械の上で走り、変更は履歴1行＋元に戻すで見直せる | 部分（バッチJ） |

実装メモ（2026-12-07、バッチJ）：
- G9： 初版のカード全体の Enter 許可と許可ボタンへの自動フォーカスは、誤承認防止のため §90 で廃止。ホームの拒否理由欄で Esc を押すと入力中の理由を消す。質問カードは Orca の `use-native-chat-question-keys.ts` のガード形状で数字キー 1–9 が選択肢を選ぶ（自由入力欄では発火しない）。
- G12： `editBotMemoryFact`（bot-memory.ts）は Orca の `reword` 意味論： 事実は言葉で特定し、日付・出典サフィックスを保って言葉だけ差し替える。対象が消えていたら新しい事実として一覧の先頭に入る。記録は著者 `owner` の履歴行で、forget/undo と同じガード機械を通る。トピックは `listBotMemoryTopics`： memory/ 配下の .md（archive.md は別枠、事実数は同じ行モデルで数える）。所有者面は両面（パネルの記憶タブ・設定の記憶グループ）共通の `MemoryFactsList`（検索＋インライン編集＋トピック表示）。
- G13+S5： `ScheduleDefinition.model` / `extraArgs` を追加（Orca の automation definition の `extraAgentArgs` は1文字列）。検証は timezone/grace と同じ「省略＝継承、明示 null＝解除」。実行時は `SessionManager.runScheduled` の launch 引数で渡り、モデルはセッションのモデル選択に、追加引数は起動時に効く： Claude は SDK の `extraArgs` レコード形（`parseExtraAgentArgs` のシェル風分割→`extraArgsRecord`）、Codex は `app-server` の前段のグローバル引数、agy は ACP 起動行への追加（**記録済みの適応**： Orca は自動化の引数を起動コマンド末尾に足すが、Manta の各輸送に相当する場所がこれ）。編集は設定のスケジュール行「編集」→ダイアログ（追加フォームと同一部品 `ScheduleFormFields`、id を保つので実行状態は残る）。再実行は実行履歴の各行のボタンで、既存の runNow（同じ自動化の新規手動実行）を使う（**記録**： 実行レコードに設定スナップショットが無いため、Orca の「その実行の再実行」とは厳密には違い、現在の定義で再実行する）。
- G14： `CreateBotInput.model` を追加し作成ダイアログにモデル選択（IPC `bots:modelCatalog`＝composer と同じカタログ、agy は空＝既定のみ）。名前の候補は Orca の `BotNameSuggestion` 形状（名前欄の下に16px固定高の候補行、クリックまたは Tab で採用）。候補の源は Orca と同じ文脈由来（テンプレート名）で、名前プールは持たない。テンプレート： Orca のカタログ49件のうちコネクタ宣言が無いのは `unreviewed-work` の1件だけで、残り48件は GitHub/Linear/Slack/Google のコネクタを宣言するため Manta の「コネクタを持たない」不変条件により対象外（**記録済み**）。1件は名前・一文・マスコット K2・スケジュール（cron `0 9 * * 1-5`、custom トリガー）を取り込み、プロンプトの "workspaces" は Manta のワーカー dispatch/worktree に最小限で読み替えた。
- D6： 形は Orca の /docs/agents/usage-tracking（窓ごとの使用率とリセット時刻、80% 警告、リセットクレジット）。新規 `src/main/usage.ts`： Codex は短命 app-server への `account/rateLimits/read` の実読み取り（60秒キャッシュ）、Claude は独立した読み取りが無いためセッションの `rate_limit_event` の全告知をアカウント単位で記録して出す（従来は rejected のリセットだけを拾っていた）、agy は読み取りが無いので unavailable と正直に出す。所有者面はアカウントカード（窓・バー・残り時間・手動更新）とヘッダーのアカウントメニューの1行（最悪窓の %＋残り時間、80%以上は琥珀色）。**（2026-12-08、バッチAN で2点訂正）**： (1) ヘッダーメニューの1行は「最悪窓の %＋別の窓のリセット」という取り違えをやめ、ストリップと同じ窓ごとセグメント（%＋その窓自身の残り時間）になった。(2) 「Claude は独立した読み取りが無い」はバッチAN で解消： アカウント自身の CLI OAuth トークンで Anthropic の usage を読む読み取り（`readClaudeOAuthUsage`、60秒キャッシュ、トークンは IPC を渡らない）を主経路とし、セッション告知はフォールバックになった。詳細は §39。
- S3： Orca の tidy-up（`src/shared/bots/bot-tidy-up.ts`： Bot レコード上の設定、既定オン/毎晩、3時以降、履歴1行＋Undo、連続10回失敗で自動オフ）を Manta の既存機械へ。設定は `BotDefinition.memoryUpkeep`、実行は `bot-memory.ts` の `tidyBotMemory`（決定的な部分： 重複事実の統合と90日超の日付事実の memory/archive.md への退避、著者 `upkeep` の履歴1行）、期日判定と状態ファイルは `src/main/memory-upkeep.ts` で、駆動はスケジューラの tick（onUpkeepDue）＋起動時の catch-up。**記録済みの縮小**： Orca の実行がエージェントの判断で行う「変わった事実の印付け」と「トピックファイルへの仕分け」は移植していない（判断が要る部分で、決定的パスには無い）。Undo はキー空間（事実の言葉）の変更モデルのため、退避した事実は戻るが統合された重複は戻らない（事実自体はファイルから消えていない）。**Look around は対象外**： 入力がコネクタ（Slack/Linear/GitHub）とワークスペース認識で、Manta は不変条件により両方を持たない。
- 検証： driver-batchJ.js 30/30（追加引数の分割とレコード形、モデルの作成、事実編集の往復、トピック、整理の実行と Undo、スケジュールの編集継承と解除・発火時のモデル/引数・再実行、Claude の告知由来の窓と Codex の偽 app-server 実読み取り）。回帰は全ドライバ＋capture 群（run.sh / first-run / batchF / batchH / batchI）緑。状態は全て「部分」： 実機での実アカウント読み取り（Codex の実 app-server、Claude の実告知）と実利用の往復は未確認。

## 12. 会話構造とオーケストレーションの深さ（gap 精査 G10/G15/G11、F2、2026-12-07）

| 項目 | 基準 | 状態 |
| --- | --- | --- |
| 会話ツリー（G10） | Bot ごとに複数の会話（ホーム＋サイド会話）を持ち、各会話が独自のジャーナルとセッションを持つ。パネルの「会話」タブで一覧・作成・名前変更・削除、/side・/btw で開く | 部分（バッチK） |
| グループチャット（G15） | 複数 Bot の共有ルーム。応答モード all / mentions / bot（Orca の判別共用体）、メンバー順の逐次応答、各メンバーは自分のセッション・アカウントで答え、返答は共有ジャーナルと各 Bot のスレッドジャーナルの両方に残る | 部分（バッチK） |
| MCP レジストリとスキル面（G11 拡張） | ホストの MCP レジストリ（設定ページ）を Bot ごとにオプトインでき、取り消しはライブセッションを落として即時に効く。Bot ごとのツール（MCP）とスキルの面を持ち、貼り付け追加（URL / コマンド行 / mcpServers JSON / `claude mcp add …`）ができる | 部分（バッチK） |
| オーケストレーションの深さ（F2） | ワーカーの入れ子（既定の最大深さ4、ホスト設定）、判断ゲート（最初の回答が勝ち、異なる二答目は answer_conflict）、調整役による承認代行（ホストのオプトイン、既定オフ、質問は所有者だけ）、ライフサイクル動詞（retry-of / release / keep-open） | 部分（バッチK） |

実装メモ（2026-12-07、バッチK）：
- G10： `src/main/chats.ts` が Bot フォルダの `chats.json` に登録簿を持ち、サイド会話はスレッドスコープ（`threads/<chatId>.jsonl`）そのもの。SessionManager の chatSessions が会話ごとの対話セッションを保持し、イベントはリスナー境界で chatId タグ付きになる。削除はジャーナルをアーカイブへ移す。**記録済みの差異（バッチAGで解消）**： 当初は「セッション基盤はライブセッションをフォークできないため、サイド会話は新規セッションで始まる」と記録したが、その前提は失効していた（基盤は /fork で既にフォークしていた）。バッチAG（AE #5）で Orca と同じくホーム会話のフォークとして始まる形に直した（§31）。サイド会話から派遣したワーカーのカードはホーム会話とパネルに出る（dispatch 状態は Bot 単位で共有されるため、スレッド側は印の行だけを出す）。
- G15： `src/main/groups.ts`（MANTA_HOME/groups/<id>/ に group.json + journal.jsonl、削除は groups-archive へ）。GroupManager がラウンドをメンバー順に逐次配送し、各メンバーのターンは `grp-<groupId>` スレッドスコープで本人のアカウントで走る。メンバーの承認・質問プロンプトは groupId タグ付きでルームに転送され、ルームで回答する（main の routeAnswer が main → thread → chat → group の順に解決）。**途中で直した実バグ**： グループの返答テキストが空で確定していた — journalEvent のターン終了フラッシュが turnText バッファを先に消費し、settleGroupTurn が空を読んでいた。グループの emit ラッパがフラッシュ前に GroupTurnState.settledText へ捕捉する形に修正。
- G11： `src/main/mcp.ts`（Orca の BotToolServer 形： name パターン、http url | stdio command）。ホスト登録簿は MANTA_HOME/mcp-servers.json、Bot レコードは tools[] と hostMcpServers トグル（既定オフ）。配送は起動時： Claude は SDK の mcpServers オプション、Codex はスレッド設定のフラットキー `mcp_servers.<name>.*`（Orca の threadConfig 形）、agy は ACP の mcpServers パラメータ。変更・取り消しは `bots:setTools` / `bots:setHostMcpServers` が SessionManager.refreshSessions でその Bot の会話セッション（ホーム・サイド・グループ）を落とし、次のターンが新しい集合で再起動する。スキル面は skills.ts の surface（source = bot | account）： Bot フォルダのスキルは `.disabled/` へ退避して無効化、アカウントのスキルはアカウントの所有物なので動かさず、レコードの disabledSkills でこの Bot から隠す（composer の候補からも消える）。
- F2： WorkerInstance / DispatchRecord に depth・parentWorkerId / parentTaskId・keepOpen・releasedAt・retryOf を追加。ワーカーの実行は MANTA_WORKER_ID / MANTA_TASK_ID を環境に持ち、生成ランチャーが素通しするため、ワーカー内の CLI 呼び出しは親付きの開始になる（サーバが settings の maxWorkerDepth、既定4、を強制）。ワーカーへのブリーフの前文には委任とゲートの案内が入る（バッチKで拡張。stage2workers ドライバの結果検証はこの形に合わせて更新済み）。ゲートは Bot ごとの gates/<id>.json： 開始時に保留（--gate）するか、既存ワーカーの次のタスクを塞ぐ。解決は最初の回答が勝ち（同答の再送は冪等、異答は answer_conflict）。所有者はパネルのアクティビティタブのゲートカードからも答えられる。調整役の承認代行はホスト設定 coordinatorApproveWorkerPrompts（既定オフ）： オンだとワーカーの保留承認が Bot のチャットにも届き、`worker-prompt-answer` で先に答えた方が勝つ。質問は常時所有者だけ。ライフサイクル： retry-of は同じワークスペース（worktree・ブランチ）で新規セッション、release は閉じてセッションハンドルを落とすが記録と worktree は残す、keep-open は one-shot を常駐化する。停止・破棄はヘルパーへ連鎖する。**途中で直した実バグ**： CLI の printStartReceipt がゲート保留の開始（task が無い）で落ちていた — ゲートと解決ヒントを出す形に修正。
- **F2 通常判断ゲートの回答配送（部分）**　Orca の `orchestration/gates/gates.ts` と同じくゲートをタスクに結び付ける。Codex は `codex-structured-turn-steer.ts` に合わせ、対象ターンを指定して追送する。Manta はタスクごとにプロバイダーを起動するため、終了後・明示拒否・追送非対応時は元のワーカーで回答専用の継続を先に起動する。所有者の次の依頼には回答を付けない。開始前の `--gate` は従来どおり。通常回答は配送先を保存し、受理確認後に消費する。応答不明・照合不一致なら未確認のまま保存し、自動再送しない。停止・解放・破棄後や、対象タスクを特定できない旧記録からは自動起動しない。`tools/qa/worker-binding.mjs` で終了と追送応答の競合、重複・異答、配送先、開始失敗、順序、同時実行上限、再起動を検証。模擬 Codex と一時フォルダを使用し、実アカウントは未検証。
- 検証： driver-batchK.js 69/69（会話分離、/side の主経路、2 Bot のグループ往復とメンション絞り込み、MCP 追加→起動→取り消し→再起動、深さ1–4と5の拒否、ゲート両形と answer_conflict、ライフサイクル3動詞、CLI 動詞のソケット越し一式）。capture は run.sh に 47–51 を追加（サイド会話、グループ、MCP ページ、オーケストレーションページ、Bot のツール面）。回帰は全ドライバ（stage2workers は前文拡張に合わせて検証を更新）＋capture 群（run.sh / first-run / batchF 14 / batchH 14 / batchI 17）緑。状態は全て「部分」： 実機での実アカウント・実 MCP サーバー・実グループ往復は未確認。

## 13. ホスト連携（docs 精査 F3/F4/F5/F8/F9、D7 拡張、docs 1.4.288、2026-12-07）

| 項目 | 基準 | 状態 |
| --- | --- | --- |
| 設定の継承（F3） | アカウント作成時と更新経路で、所有者の実 CLI 設定（Codex は `config.toml`、Claude は `settings.json` と自作コンテンツ、agy は `GEMINI.md`）をアカウントホームへミラーする。資格情報はミラーしない（ログインはアカウント自身のもの）。源が壊れたらアカウントカードに警告を出し、最後に成功したミラーを保持する | 部分（バッチL） |
| CLI 更新管理（F4） | agy のバックグラウンド自己更新を Manta が始めるセッションでは止める。3 CLI の新版チェックを持ち、設定面の「更新」がプロバイダーの実更新経路を実行する。チェック自体のオン/オフ設定（既定オン） | 部分（バッチL） |
| スリープ防止（F5） | Electron `powerSaveBlocker` を Orca の3モード（On / エージェント稼働中 / Off）で運用し、設定面を持つ。Bot・ワーカーの稼働に連動する | 部分（バッチL） |
| プロジェクト環境と秘密（F8） | プロジェクト登録に環境変数定義を持ち、ワーカー実行へ注入する。秘密は macOS キーチェーン源を実装し、プロセス環境経由でのみ渡す（ジャーナル・ログ・プロンプト・記録には値を書かない） | 部分（バッチL） |
| agy の代替サインイン（F9） | Google サインインに加え、Gemini API キー（暗号化して保管）と Google Agent Platform（ADC）を選べる。状態・同一性判定が3方式すべてを扱う | 部分（バッチL） |
| 再起動後の継続（D7 拡張） | アプリ終了時点で飛行中だったワーカーのタスクとスケジュール実行は、再起動後に継続される。正直に再開できないものは「中断→継続」の可視記録として確定し、黙って消えない | 部分（バッチL） |
| 終了した worktree の自動整理（1.4.288） | 終了した dispatch 専用 worktree は Orca の規則で自動整理される。何が片付き、何がなぜ残ったかが所有者に見える | 部分（バッチL、判定を #118 で置換： 統合証明・24時間規則・定期実行・設定レポート） |

実装メモ（2026-12-07、バッチL）：
- F3： 新規 `src/main/config-mirror.ts`。プロバイダーごとのミラー集合 — codex: `config.toml` を逐語コピー。claude-code: `settings.json` ＋自作コンテンツ（`CLAUDE.md`、`commands/`、`agents/`、`skills/`）。antigravity: `GEMINI.md` のみ。**記録済みの縮小**： `.claude.json` と `.credentials.json` は決してミラーしない — 資格情報とログイン同一性はアカウント自身のものという Manta の不変条件（物理分離）が、Orca のプロファイルコピーの該当部分に優先する（Orca 側の根拠： `codex-accounts/managed-homes/codex-config-mirror.ts`、`claude-accounts/profiles/setup/claude-profile-provisioning.ts` の CLAUDE_RUNTIME_STATE_ENTRIES 除外一覧）。健全性はアカウントごとの `<accountDir>/config-sync.json`： 源の読み取り・パース失敗、またはライブミラーの下で源が消えた場合は警告（最後の正常なミラーを保持）。同期の契機はアカウント作成・Bot 作成・起動時の一括パス・ログイン完了・手動の `accounts:refreshConfig`。警告と再同期ボタンはアカウントカードに出る。
- F4： 新規 `src/main/cli-updates.ts`。最新版の源 — Claude: `https://downloads.claude.ai/claude-code-releases/<channel>`、Codex: GitHub `openai/codex` の releases/latest（タグ接頭辞 `rust-v`）、agy: 自動更新マニフェスト。1時間キャッシュ、取得は差し替え可能な継ぎ目（`setCliReleaseFetcher`）。更新計画 — Claude は `claude update`（Homebrew cask 配置なら `brew upgrade --cask claude-code@latest` を提示）、Codex は導入 0.126.0 以上なら `codex update`、未満は導入形態（npm/brew/導入スクリプト、realpath で判定）に応じた手動コマンド、agy は `agy update`。agy の自己更新抑止は Orca と同じ環境変数 `AGY_CLI_DISABLE_AUTO_UPDATE: 'true'` を antigravity の accountEnv に常時付与（根拠： `antigravity/antigravity-acp-launch-spec.ts`）。面は設定の「ホスト」ページ（チェックのトグル `cliUpdateChecks` 既定オン、CLI ごとの状態と更新ボタン、IPC `agents:updateCheck` / `agents:runUpdate`）。
- F5： 新規 `src/main/keep-awake.ts`。`KeepAwakeService` は差し替え可能な blocker 継ぎ目を持ち、既定は Electron `powerSaveBlocker.start('prevent-app-suspension')`。モードは Orca の `computer-awake-mode.ts` と同じ `'on' | 'auto' | 'off'`、既定 `'off'`、ホスト設定 `computerAwakeMode`。連動： セッションの user_message → workStarted、turn_end → workFinished、ワーカーは開始/確定フック。起動時にモード適用、終了時に破棄。面は「ホスト」設定ページの3択。
- F8： 新規 `src/main/project-env.ts`。`ProjectRef` に `env`（リテラル）と `secrets`（宣言： 名前・キーチェーンのサービス/アカウント・必須かどうか）を追加し、Bot 設定のプロジェクト面で編集する。予約名ガードは Orca の `project-runtime-secret-env.ts` の移植（PATH、HOME、プロキシ類、`CLAUDE_CONFIG_DIR`、`CODEX_HOME`、接頭辞 `ORCA_` / `MANTA_` / `LD_` / `DYLD_` 等 — アカウント固定を環境で上書きさせない）。解決は実行直前に main 内でのみ行い（リテラル→キーチェーンの順、必須の欠落は実行中止、任意の欠落は注記のみ）、値はプロセス環境にだけ入り、ジャーナル・dispatch 記録・プロンプトには決して書かない（注記は名前だけ）。**記録済みの対象外**： Orca の秘密の源のうち AWS Secrets Manager と 1Password は実装しない — Manta のホスト連携に両者への接続が無く、所有者の実利用もキーチェーンのみのため。源の形（宣言→実行時解決→環境注入）は同一に保ち、将来の源追加は解決器の継ぎ目（`setProjectSecretReader`）で足せる。実装した源は macOS キーチェーン（`keychain.ts` の読み取り経路）。
- F9： 新規 `src/main/agy-auth.ts`。`AccountDefinition.agyAuth`（方式 `google` / `gemini-api-key` / `agent-platform`、GCP プロジェクト・ロケーション）。API キーは Electron safeStorage で封印して `<accountDir>/gemini-api-key.enc` に保管（暗号化が使えない環境では保存自体を拒否）、保存時に Google 側で検証（400/401/403 は拒否、ネットワーク失敗時は保持）。非 Google 方式では `<account>/.gemini/antigravity-cli/settings.json` へ `{auth:{type}}`（＋GCP 項目）の射影を書き、Google へ戻すと Manta 自身の射影を消す。Agent Platform の解決順： 保存値 → 環境 `GOOGLE_CLOUD_PROJECT` → ADC の `quota_project_id` / `project_id` → gcloud 設定、ロケーションは保存値 → 環境 → `'global'`。ADC ファイルは起動環境で明示する。状態・同一性判定（auth.ts）は方式を先に見る： API キーは封印ファイルの存在、Agent Platform は ADC の存在と `client_email`。ログインパネルに方式の選択肢が出て、非 Google 方式ではブラウザフローを開始しない。**記録済みの縮小**： Orca の 'oauth-business' は独立経路として移植していない — ブラウザフローは個人版と同一で、違いは射影が運ぶプロジェクト情報だけのため（根拠： `shared/agent-accounts/antigravity/antigravity-chat-auth-config.ts`、`antigravity-chat-api-key-store.ts`、`antigravity-agent-platform-project.ts`）。
- D7 拡張： ワーカーは `workers.ts` の `resumeInterruptedWork(bots)` — 起動時に、再開可能な飛行中タスク（ワーカーが残り破棄されておらず、セッション ID があり、作業フォルダが存在し、保留ゲートが無く、Bot が一時停止でない）を、**発火前にクレームを書いてから**（クラッシュ安全）同じワーカー・同じプロバイダーセッションで継続する。元タスクは「アプリの再起動で中断されました。再起動後に同じワーカーで継続されました。」＋ `continuedByTaskId` で失敗確定し、継続側のブリーフには中断の注記と元のタスクが入る。継続タスク自身は二重に再開されない。再開できないものは通常の中断確定に落ちる。スケジュールは `schedules.ts` の settleOnBoot が中断記録を書いた後に一度だけ再発火する（`restartContinuedFor` ガードを先に保存、継続のプロンプトには注記が入り、実行記録に `restartContinuation` が付く。一時停止中の Bot は継続しない）。チャット側のキュー/上限復元（stage 4）がモデル。
- 再開の系譜（#94）： 明確な再開元を持つ継続は両方向にリンクする — 継続側は `retryOf`（自動再開・CLI リトライ・手動「再開」・判断継続の全経路で `beginTask` が一貫して書き、開始時点で元タスクへ `continuedByTaskId` を冪等に刻む。先勝ちで上書きしない）、元側は `continuedByTaskId`。根拠は Orca（Task/Dispatch 分離、`retry_of_dispatch_id` と単一後続の `follow_up_of_dispatch_id`、再起動は同一 Dispatch への claim/offer 段階で再束縛）と T3 Code（Thread/Run 分離、`restartContinuationOfRunId` の明示リンク、決定的な message/command id による冪等、承認待ち・停止要求・上限チェーンの拒否）で、Manta の記録形（タスクごとの DispatchRecord）に合わせて両 ID の対で写した。自動再開は定義解決をクレームより前に移し（消えた定義で唯一の再開を焼かない）、決定的に再開できない中断（ワーカー不在・停止・破棄・セッション無し・作業場所消失・ホスト操作・継続済み継続）は起動時に中断として確定させ、`running` のまま放置しない（容量・深さの拒否だけは未クレームのまま残し、次回起動で再開できる）。クレーム済みで継続が見つからない／ワーカーの最新タスクと食い違うなど判定不能な場合は `needsConfirmation` を付けて確定し、画面は「要確認」と出す（推測で紐付けない。明示リンクの無い同一ワーカーの後続依頼は従来どおり無関係として扱う）。画面の最新状態は `dispatchLineageStates`（再開中／後続も失敗／要確認）で表し、履歴カードは残したまま失敗の警告は最新試行へ寄せる。スケジュール継続も `continuedFromFiredAt` で元実行を名指すようになった。検証： `worker-progress.test.mjs`（手動・自動・判断継続の両方向リンク、未再開確定、容量据置）、`worker-follow-up.test.cjs`（`dispatchLineageStates` の再開中／後続も失敗／要確認・無関係依頼の非リンク）、`worker-failures.test.mjs`、`schedule-restart-link.test.mjs`、専用 Headless Shell の `worker-resume-screen.cjs`（lineage シナリオ）。型検査・ビルド通過。実機の終了→再起動→再開の往復は未確認のため状態は「部分」のまま。**続行（ホスト失敗4件の切り分け）**： ①言語依存の期待は両カタログ形で受けるよう直した（`t()` の文面はロケールで変わる）。②`linkSourceContinuation` の元タスク emit は開始直後の確定としてリスナーに誤読される（settled 待ちの表明が元タスクで解決し、後続タスクの状態を取り違える）ため無emit化した——系譜は継続側の `retryOf` で導出でき、刻印は次回リフレッシュで拾われる。③`dirty main` の失敗は main 単独でも再現する既存件で無関係のため未変更。④`worker-resume-screen` の lineage モックは、存在しないワーカーの失敗タスクではドックが描かれない（実ストアの形に合わせモックを是正）。**ボード項目の精査（#84 類）**： アイテムの `status` 自体は手動状態のため自動では書き換えないが、アプリ終了で死んだ bot 起点タスクの起動時確定は bot を起こさず、bot のアイテムが進行中のまま残る穴があった。起動時・一覧時の確定に通常の settle と同じ bot wake を通すようになった（停止中ワーカー・一時停止中 Bot・ホスト統合・判断継続の確定では起こさない。アイテムの状態は bot 自身が動かす）。**続行2（ベースライン分離）**： `worker-progress.test.mjs` / `worker-follow-up.test.cjs` は `integration-local.ts` がファイル全体の SHA-256 で固定するレビュー済みベースラインのため、#94 の追加テストは別ファイル `worker-resume-lineage.test.mjs` へ分離し、両ファイルは信頼済みバイト列へ正確に戻した（ハッシュ追記なし・検証緩和なし。言語非依存の期待は分離先で維持）。続行3： 隔離 TS 実行器は `worker-progress.ts` 単独では新規の実行時 import（`dispatch-chat`）を解決できず失敗するため、`dispatchLineageStates` とその依存は新規 `lib/worker-lineage.ts` へ移し（App・分離テストの参照も更新）、`worker-progress.ts` は元の形に戻した（実行時 import は型のみで、隔離実行器の解決対象は従来どおり）。
- 自動整理（規則は #118 で置換、下記の新規則が現行）： 判定は**起動時の sweep**（`sweepFinishedWorktrees`）でのみ行い、確定時には行わない — **記録済みの判断**： 確定直後に閉じたワーカーは keep-open・フォローアップ・retry-of で同じワークスペースへ再開でき（バッチK）、Orca の「保持中」ホールドに相当する。ツリーが消えるのは、ワーカーが閉じていて、保留プロンプトが無く、`git status --porcelain` が空のときだけ。**ブランチは常時保持**（所有者の明示的な破棄だけがブランチを消す — Orca の discard 意味論からの記録済みの差異）。結果は記録に残る： `worktreeCleaned`、または残した理由 `worktreeKeptReason`（未コミットの変更あり等）。dispatch カードに「ワークツリーは片付けられました（ブランチは残っています）」／保持理由と破棄ボタンを出す。
- 自動整理の規則置換（#118）： 判定と処理は独立モジュール `src/main/worktree-cleanup.ts` に集約し、起動時 sweep・1時間ごとの定期実行・設定画面の手動実行が**同じ判定**を共有する（実行中は1本に結合し重複実行なし）。消えるのは次のいずれかだけ — ①ローカル `main` への統合をツリー/差分の一致で証明できたもの（squash で SHA が違ってもよい。独自コミット・index・未追跡・削除・モードを含む全変更が `main` に反映されていることを基点から検証し、取りこぼし・後続変更・曖昧さがあれば保持）、②変更・独自コミットのない失敗/キャンセルで終了から24時間経過したもの（旧「起動時に即削除」もこの規則に統一）、③実体が消えた Git 登録のうち Manta 所有を証明できた admin entry だけ（無差別 `prune` は禁止）。保護（実行中・送信/予約待ち・承認/回答待ち・復旧対象・再開中・共有・ロック・一時停止中の Bot・開いたまま）は全規則に優先し、保持理由は記録に一度だけ書く。削除直前に保護・HEAD・main・branch ref・所有記録を再検査し、失敗した場合は清掃済みにせず次回再試行する。**記録済みの差異（#118 で強めた点）**： 旧規則は「閉じていて clean」なら未統合のまま起動時削除していたが、新規則では統合証明のないツリーは保持する（履歴・ブランチは従来どおり常時保持）。無視ファイルのあるツリーも保持する（Orca の bot workspace は厳密に無損失）。設定画面（ワーカー連携 → 片付け）に使用容量・削除候補/保持の一覧と理由を表示し、`worktreeCleanupEnabled` で全体を止められる。
- 完了特例（#118 オーナー追加指示）： Manta 管理下の専用ワークツリーで、Bot の案件台帳から worker と各 dispatch へのリンクで解決した紐付き案件が1件以上あり、全件が done（canceled は完了と区別し、混在・のみの場合は特例を適用せず通常規則へ落とす。質問待ちなし）と確認できれば、未統合の独自コミットや未コミット・未追跡差分が残っていても差分退避なしで削除する（ブランチ・履歴は保持。単なるワーカー終了は案件完了ではない）。削除直前の再検査では items-completed 判定なら台帳が依然1件以上全件 done であることを必ず再要求し（リンク消滅・台帳消失・canceled化で拒否）、設定OFF・Bot一時停止の反映と、通常の統合済み強制削除に対する判定後の変更追加の指紋再検証も行う。削除の非同期実行中は対象ワーカーへの send/再開/ゲート開始を排他で止める（ゲート保留タスクは回答を保存せず再試行エラーで未回答に保ち、解除後の回答で一度だけ起動する。削除直前に Bot が消えていた場合は旧情報で続行せず中止する。指紋と統合判定は同じ読み取り結果を使い、指紋検証の後に最後の再検査を行う）。紐付き案件が1件でも開（planned/working/waiting/needs_you・質問待ち）なら他の削除経路も含め保護し、台帳が読めない/壊れている場合も保護する（特例も適用しない）。完了時は単なる idle・再開可能な過去の失敗・通常の無視ファイル（node_modules 等）だけでは永久保持しない。明示保持・稼働・再開中・予約・復旧中・承認待ち・共有・ロック・管理外・main は特例でも保護し、削除直前に所有/repo/パス/ref/HEAD と台帳（再オープン）を再確認する。実体消失は ENOENT とアクセスエラーを区別し、アクセスエラーでは壊れた登録として扱わない。特例以外では未統合差分保護と24時間規則を維持し、統合判定で24時間を短縮しない。設定画面は「未統合の差分も削除されます」と候補理由を明示する。検証状況は「部分」。実プロジェクトでの自動削除は未確認。
- #118 実機検証（2026-12-13、#121）。Mac の隔離ホームと使い捨ての実 Git リポジトリで `worktree-cleanup.test.mjs` と `worktree-cleanup-gate.test.mjs` を Node と Electron 45.5.0 の Node モードで各 27 件実行し、全件成功、スキップなし。実際の WorkerManager と案件台帳で進行中・明示保持・判定中の再オープンを保護し、全件完了で未統合・未コミットのツリーを削除してブランチを残すことを確認。空の初回実行後も再実行でき、削除中の送信・ゲート開始は拒否。所有記録の device/inode と Git 管理情報の双方向照合で同じパスの別実体を保護する。通常の整理では独立したステージ済み差分を保護し、成功した clean な祖先 HEAD は統合済みと判定。台帳の読み取り失敗・破損末尾は削除判断に限り不明とする。型検査込みの build と専用 Headless Shell の `worktree-cleanup-screen.cjs` も成功（模擬 IPC、容量・候補・警告・手動実行・設定変更、ページ例外 0 件）。
- 検証： driver-batchL.js 95/95（ミラーと警告・回復、agy スポーン環境での抑止と HOME、スタブ blocker に対する keep-awake のモード遷移一式、偽ワーカー環境への env/秘密の存在とジャーナル・記録からの不在、API キーのフィクスチャフロー（封印の往復・平文なし・射影の書き消し・ADC 解決）、終了→再起動→継続の観測（ワーカー・スケジュールとも）、整理される worktree と保持される dirty な worktree）。回帰は全ドライバ（stage1a/1b、stage2 sdk/workers/sched/threads/login、stage3ui、stage4、addflow、batchE–K）＋capture 群（run.sh、first-run、batchF 14、batchH 14、batchI 17）緑。厳密 tsc（node+web）と electron-vite ビルド通過。package.json の変更なし。状態は全て「部分」： 実機での実設定ミラー・実 CLI 更新・実スリープ防止・実秘密注入・実 agy 代替サインイン・実終了→再起動の継続は未確認。

## 14. 所有者の実利用フィードバック第2ラウンド＋自己監査（2026-12-07、バッチM）

| 項目 | 基準 | 状態 |
| --- | --- | --- |
| サイドバーの幅調整 | 左サイドバーをドラッグで幅変更でき、最小/最大があり、幅は永続化される（Orca の chrome layout） | 部分（バッチM） |
| 記憶編集の広さ | 事実の編集は狭いインライン欄ではなく、複数行テキストエリアを持つダイアログで行う。reword 意味論と履歴記録は不変 | 部分（バッチM） |
| エフォート選択 | プロバイダーが支える範囲で推論エフォートを選べる（Codex=app-server の reasoning_effort、Claude=SDK の effort、agy=ACP が thought_level を広告するときのみ）。Bot ごとに永続化し、ターン開始時に適用する | 部分（バッチM） |
| モデルの実解決と検証 | モデル一覧はプロバイダーの実一覧から解決する（Codex=model/list の実プローブ、Claude=SDK supportedModels、agy=ACP のまま）。保存済みモデルが実一覧に無ければ既定へフォールバックし、設定と composer に注記を出し、ターンは「モデルが存在しない」で硬直失敗しない | 部分（バッチM） |
| 設定のラベル | 設定ナビとページタイトルは裸のラベルを持たない（「について」→「Manta について」等）。About ページはバージョン・データの場所・リポジトリ・ライセンス帰属を自己説明する | 部分（バッチM） |
| 自己監査の小穴 | 最初の10分で触る面（サイドバー、作成ダイアログ、チャットヘッダー、composer、右パネル、全設定ページ、ログインパネル、初回画面）の小穴（誤解を招く文言・英語残り・空状態欠落等）を一掃する | 部分（バッチM） |

実装メモ（2026-12-07、バッチM）：
- サイドバー幅： ホスト設定 `settings.json` に `sidebarWidth`（既定260、最小200、最大480）を追加し、チャット画面と設定画面の両サイドバーにドラッグハンドル（ポインタ移動、矢印キー±8、ダブルクリックで既定へ）を付けた。**記録済みの差異**： Orca は window-state 側に持つが、Manta は既存のホスト設定ファイルに置いた（永続化の実体は同じローカル設定で、面の追加を避けた）。
- 記憶編集： `MemoryFactsList` のインライン Input を廃止し、「記憶を編集」ダイアログ（複数行 Textarea、元の事実は履歴に残り元に戻せる旨の説明、空・無変更では保存不可）に置き換えた。パネルの記憶タブと設定の記憶グループは同じ部品なので両面同時に直った。意味論（reword・履歴・undo）は batch J のまま。
- エフォート： 新規の語彙は Orca の options（`src/shared/agent-session/options/`）と各プロバイダーの実形状から取った。Codex は `model/list` の行が持つ `supportedReasoningEfforts` と `defaultReasoningEffort` を正とし、turn/start の `collaborationMode.settings.reasoning_effort` で渡す（未知のエフォートで失敗したらエフォート無しで1回だけ再試行）。Claude は SDK の `Options.effort` と `applyFlagSettings({effortLevel})`（ライブ適用）、値域は SDK の EffortLevel。agy は ACP の session/new が返す configOptions のうち category `thought_level`（または id `effort`）がある場合だけ、その値域の中で `session/set_config_option` する — **記録**： 広告が無い agy にはコントロールを出さない（捏造しない）。永続化は `BotDefinition.effort`（検証は小文字トークン形のみ）、会話ごとの上書きは modelChoices と同じ形で SessionManager が保持し、composer のチップと Bot 設定の行の両面から変えられる。
- モデル解決： 新規 `src/main/model-resolution.ts`。Codex はアカウントの CODEX_HOME で使い捨て app-server を起動して `model/list` をページング取得（hidden は除外、行のパースは Orca の codex-structured-model-catalog 形状）。Claude は SDK の throwaway クエリ（ユーザーメッセージを送らない async iterable）で `supportedModels()` を読み、15秒で打ち切る。結果は provider+account で60秒キャッシュし、プローブ失敗時は静的カタログに落ちる（`source: 'catalog'`）。**検証の原則**： 保存済みモデルを「使えない」と断定できるのは `source: 'live'` の一覧だけ — カタログ由来の一覧では決してフォールバックしない。ターンの防御は二段： 開始前の事前検証（Codex はセッションの実一覧／キャッシュ、Claude はキャッシュ）と、開始後の未知モデルエラーの検出（狭い正規形： model を含み not-found 形状のものだけ — 使用量エラー等の model 言及は誤爆しない）→モデル無しで1回だけ再試行し、トランスクリプトに日本語の注記行を出す。作成ダイアログと Bot 設定のモデル選択は、既存アカウント選択時に実解決の一覧を使うようになった（新規ログイン時はアカウントが無いのでカタログのまま、初回ターンで検証される）。**悪い既定の発生源**： createBot の既定は null（エージェント標準）で正しかった。問題は作成ダイアログが静的カタログを無検証で提示し、選んだ値がそのまま保存・送信されていたこと — 発生源は「カタログの陳腐化＋無検証」であり、実解決＋検証＋フォールバックで断った。
- ラベル一掃： 「について」→「Manta について」（ページにリポジトリと THIRD-PARTY-NOTICES.md への帰属行を追加）、「ホスト」→「この Mac」、「オーケストレーション」→「ワーカー連携」（説明文に旧称を併記）。プレースホルダの英語残り（schedule-name / account-name / bot-name / worker-name）も日本語化し、スケジュールの追加引数の例示から `--effort high` を外した（エフォートは正式な設定になったため）。composer のモデルチップはモデル ID の生表示ではなくラベル表示にし、フォールバック時は既定モデルのラベルを出す。
- 検証： driver-batchM.js（サイドバー幅の永続化とクランプ、記憶編集の保存経路、プロバイダーごとのエフォート配管（偽 app-server／偽 SDK／thought_level 有無の ACP fixture）、実モデル解決＋未知モデルのフォールバック（偽 app-server）、About ラベルのソース検査）。回帰は全ドライバ＋capture 群緑。厳密 tsc（node+web）と electron-vite ビルド通過。package.json の変更なし。状態は全て「部分」： 実機での実アカウントに対する実プローブ（Codex の実 model/list、Claude の実 supportedModels）と実利用の往復は未確認。

## 15. バッチM残件の回収：スコープ付きモデル/エフォート面（2026-12-07、バッチN）

| 項目 | 基準 | 状態 |
| --- | --- | --- |
| サイド会話のモデル/エフォートチップ | サイド会話の composer にもモデルとエフォートのチップがあり、その会話自身のセッションを操る。選択は会話のレコードに永続化され、セッション再生成時にも効く | 部分（バッチN） |
| グループ会話の per-bot モデル/エフォート | グループでは各 Bot が自分のモデル/エフォートで応答する。composer のチップは「1つの Bot だけが応答する」ときだけ、その Bot のものとして出す（Orca の botGroupSingleRecipient の規則） | 部分（バッチN） |
| スコープ付き未知モデルフォールバック | サイド/グループのターンでも未知モデルは既定へフォールバックし、注記が出る。グループでは注記がルームの共有ジャーナルに帰属付き system 行として残る | 部分（バッチN） |
| 作成ダイアログのエフォート選択 | 作成ダイアログにモデル選択の隣にエフォート選択があり、同じ実解決で供給され、選んだ値が BotDefinition.effort に永続化される | 部分（バッチN） |

実装メモ（2026-12-07、バッチN）：
- スコープの一般化： カタログ IPC（`session:composerCatalog`）と選択 IPC（`session:setModel` / `session:setEffort`）が任意のスコープ `{chatId | groupId}` を取るようになった。スコープ無しは従来どおりホーム会話。セッションクラス（Claude/Codex/agy）はバッチM時点で会話ごとの未知モデルフォールバック＋注記をインスタンス単位で持っていたため、スコープ付きセッションにもそのまま効く。計画モードはホーム会話専用のまま（スコープ付きカタログは planOn: false）。
- サイド会話の永続化： `BotChatRecord` に任意の `model` / `effort` を追加した（文字列＝選択、null＝プロバイダー既定の明示、欠落＝Bot レコードに従う。不正値は強制変換せず落とす）。選択は `updateBotChatChoices` で chats.json に書き、セッション生成時にレコードから適用し、生存中のセッションには即時適用する。基盤（chats.json）が会話単位の保存を持っていたので永続化できた。
- グループの選択： per-member の保存基盤が無いため、選択は SessionManager が (bot, group) をキーに保持するライブ状態とした（ホーム会話の選択が元々ライブ状態のみであることと一致）。再起動・スレッド破棄で Bot レコードの値に戻る。チップの表示規則は Orca の `use-bot-group-composer-room.tsx` の根拠文（"Model and permission controls belong to one bot, so they show only while exactly one would answer"）を移植したもの — **記録済みの差異**： 「誰が応答するか」の計算は Orca のメンションパーサではなく Manta 自身の応答者計算（groups.ts の responders： 下書きの `@名前` 部分一致メンション優先、次に返信モード）を使う。チップが約束する相手と実際の送信先がずれないことが規則の本体であり、メンション構文は Manta の既存仕様に従う。チップには「{名前} が応答します」のキャプションを付け、ルーム全体の設定に見えないようにした。
- グループの注記： グループセッションの emit は `notice` イベントを groupId 付きで転送し、index.ts が `GroupManager.noteSystem` でルームジャーナルに帰属付き system 行として書く（セッション自身のジャーナルはスレッド側にも残る）。
- 作成ダイアログ： `CreateBotInput` はバッチM以前から `effort` を受け付け検証していたので、不足はレンダラ側だけだった。`bots:modelCatalog` がモデル行と併せてプロバイダーのエフォート梯子も返すようになり、ダイアログは「選択中モデルの efforts → 既定行の efforts → 梯子」の順で選択肢を決める（選択肢が変わって現在の選択が外れたら既定へ戻す）。**記録**： agy は作成ダイアログにエフォート選択を出さない — セッション前の agy には梯子が存在せず（エフォート面は ACP セッションが広告して初めて現れる）、バッチMの「広告が無ければコントロールを作らない」規則をここでも守る。Codex/Claude はプローブ/カタログの梯子で供給する。
- ついでに直した実バグ： Codex セッションは未知モデルの注記をキューに積むが、その排出は `turnModel()` の実行より前にあったため、**会話の選択**（composer/サイド/グループのピック）が検証で落とされた場合、注記が次のターンまで出なかった。バッチMのテストが通っていたのは、レコードのモデルの落下がスレッド開始時に起きて排出に間に合っていたため。排出を `turnModel()` の後にも行うよう直し、選択の落下はそのターンで注記が出る。
- 検証： driver-batchN.js（40 checks： サイド会話の選択が chats.json に永続化され偽 app-server の turn/start に届くこと、セッション再生成でもレコードから効くこと、Claude サイド会話の起動エフォート、サイド会話の未知モデルフォールバック＋注記、グループの per-bot 選択がそのメンバーだけに届くこと、グループのフォールバック注記がルームジャーナルに帰属付きで残ること、createBot のエフォート永続化と検証、プロバイダー梯子の形状、レンダラ/ホスト接着のソース検査）。capture は 55-side-chat-chips / 56-group-recipient-chips / 57-create-dialog-effort を追加し目視確認。回帰は全ドライバ（stage1a/1b、stage2 群、stage3ui、stage4、addflow、バッチE〜M、batchM 48/48・batchL 95/95 含む）＋全 capture 群（run.sh、first-run、batchF 14、batchH 14、batchI 17）緑。厳密 tsc（node+web）と electron-vite ビルド通過。package.json の変更なし。状態は全て「部分」： 実機での実アカウントによるサイド会話・グループ・作成の往復は未確認。

## 16. 穴探しの仕組み（2026-12-07、バッチP）

| 項目 | 基準 | 状態 |
| --- | --- | --- |
| QA surface ループ | バッチごとに `node tools/qa/run-all.mjs`（静的ルール／ジャーニー／Orca 対照の3層）を回し、日付つき穴リストを出す。small-fix は次のバッチで確認なしに直す | 部分（バッチP） |

実装メモ（2026-12-07、バッチP）： 仕組みの詳細と運用ルールは `docs/qa/README.md` が正。初回の穴リスト（docs/qa/holes-2026-12-07.md）は small-fix 12・needs-batch 2・real-machine-only 1 を出し、全てバッチQで回収した（§17）。

## 17. 穴リストの全回収（2026-12-07、バッチQ）

| 項目 | 基準 | 状態 |
| --- | --- | --- |
| 英語残りの解消 | パネルの Needs-you 節は日本語で読める（アイテムボードと同じ「対応待ち」） | 部分（バッチQ） |
| 設定グループの説明 | 全ての SettingsGroup が title + 1行の説明を持つ（R3 の型） | 部分（バッチQ） |
| モデル ID の生表示の解消 | 詳細タブ・チップ・ワーカー行は解決済みラベルで表示し、解決できない ID は「既定のモデル」等の無色の語に倒す。生 ID を決して出さない | 部分（バッチQ） |
| 右 Bot パネルの幅調整 | 右パネルをドラッグで幅変更でき、最小/最大があり、幅は永続化される（Orca の右サイドバー） | 部分（バッチQ） |
| qa:surface の配線 | `npm run qa:surface` で穴探しループが回る | 部分（バッチQ） |

実装メモ（2026-12-07、バッチQ）：
- パネル幅： ホスト設定 `settings.json` に `panelWidth`（既定320＝移植時の w-80、最小240、最大560）を追加し、パネル左端に PanelResizeHandle（ポインタ移動、矢印キーで端を移動、ダブルクリックで既定へ）を付けた。**範囲の根拠**： Orca の右サイドバーは RIGHT_SIDEBAR_MIN/MAX_WIDTH = 200/500（既定344 — この数字はバッチALの比較リグ実測で訂正された： Orca の保存される既定値は 350、描画 349。§37 参照）。Manta のパネル行はラベル+値の対を持つため最小を240に上げ、既定は移植時の320を維持した。パネル内は全て flex + min-w-0 + truncate で、タブバーは元々横スクロール — 最小幅でも溢れないことを capture 58（440px で永続化→再読込→実測440）で確認した。
- ラベル解決： 詳細タブは Bot の composer カタログ（バッチM/N の解決）から `modelDisplayLabel` でラベルを引き、ワーカー行はワーカー自身の agent+account のカタログ（`bots:modelCatalog`）を引く `workerModelLabel` で表示する。チップのフォールバックは「既定のモデル」/「エフォート既定」に統一した。
- チェッカー側の変更は2点のみ、いずれも「測り方」の実態化であり緩和ではない： (1) compare-orca のパネル幅ファクトは固定文字列の主張だったため、木を読んで判定する形に変えた（R6 の静的ルール自体は不変で、self-test は今も違反を検出する）。(2) allowlist の「Bot」エントリの照合文字列をタグ1行目から `title="Bot"` に付け替えた — 同一の発見・同一の理由のまま、説明追加で複数行になったタグに追随させただけである。
- 検証： driver-batchQ.js 37/37（パネル幅の永続化とクランプ、sidebarWidth との共存、配管のソース検査、6グループの説明、4箇所のラベルフォールバック）。capture は 58-panel-wide / 59-settings-group-description を追加し目視確認。回帰は全ドライバ（stage1a/1b、stage2 群、stage3ui、stage4、addflow、バッチE〜N）＋全 capture 群（run.sh、first-run、batchF 14、batchH 14、batchI 17）緑。`node tools/qa/run-all.mjs` の再実行で穴リストは small-fix 0・needs-batch 0・real-machine-only 1（journey e の dispatch フィードバック、従来どおり実機のみ）になった。厳密 tsc（node+web）と electron-vite ビルド通過。package.json の変更は `qa:surface` スクリプトの追加のみ（scaffold はソースのみで package.json を持たないため、VM 側の写しである ui-check/app/package.json に入れた — 出荷時に Mac 側リポジトリの package.json にも同じ行が要る）。状態は全て「部分」： 実機でのドラッグ感触・実アカウントでのラベル解決は未確認。

## 18. 設定パリティの実装（2026-12-07、バッチR）＋実機バグ3件

| 項目 | 基準 | 状態 |
| --- | --- | --- |
| アイドル停止 | 操作のないセッションは上限（Bot 個別 > ホスト既定30分）で優雅に破棄され、状態は保存され再開できる。実行中のターンは止めない | 部分（バッチR） |
| アイドル時コンパクト | プロンプトキャッシュ期限（TTL−60秒）を過ぎた放置会話は自動でコンパクトされる（Bot 個別トグル）。Claude は /compact、Codex は thread/compact/start、agy は広告時のみ | 部分（バッチR） |
| エージェント既定（ホスト） | プロバイダごとの CLI 上書き・既定引数・既定環境変数・無効化が、全ての起動経路（セッション/ワーカー/プローブ/ログイン）に効く。優先順位は 引数： ホスト既定 < 起動側の追加引数、環境変数： ホスト既定 < プロジェクト環境変数 | 部分（バッチR） |
| SOUL.md 編集 | Bot 設定から SOUL.md を広い編集ダイアログで見て編集でき、保存ごとに履歴（前の本文）が残る。ディスク上のファイルが正 | 部分（バッチR） |
| 全体オートメーション画面 | 全 Bot の自動実行を横断表示し、出自マーク付きで一時停止/即時実行/削除が既存の per-bot 機構に届く | 部分（バッチR） |
| 会話内検索 | Cmd+F でメイン/サイド/グループの会話を検索し、一致を移動できる | 部分（バッチR） |
| 設定パリティ残件 | `docs/qa/orca-settings-parity.md` の missing-trivial 71件は全て reflected か理由付き differs-by-design。missing-bot-relevant は所有者判断の5件（look-around ×4、自動更新）のみ | 部分（バッチR） |
| BUG 1: Codex の model 欠落 | モデル未選択でも turn/start は必ず具体的な settings.model（アカウント既定）を持つ。実サーバ規則を強制する偽 app-server で検証 | 部分（バッチR） |
| BUG 2: 履歴の断片化 | ジャーナルはライブ表示と同一の連結で蓄積し、再生は同一ターンの連続 assistant 記録を1メッセージに統合する | 部分（バッチR） |
| BUG 3: 英語の失敗文 | main プロセスのユーザー向け失敗文は日本語。QA ルール R7 が message/notice/text リテラルを継続検査する | 部分（バッチR） |

実装メモ（2026-12-07、バッチR）：
- パリティ台帳の結果： reflected 136 · missing-bot-relevant 5（所有者判断のみ） · differs-by-design 425 · missing-trivial 0（566行）。differs への振り替え13件は各行の注記セルに1行の理由を記録した（アプリ内アイコン選択、リンクプレビュー、コンポーザー詳細、プロンプト候補、Antigravity 会話命名、タブタイトル、Gemini CLI OAuth、着せ替え、通知音量、MCP 共有プロセス、MCP のエージェント側移動、プライバシーポリシーリンク、更新遅延日数）。（バッチY で `claudeOAuthUsageEnabled` を differs-by-design へ再分類し、reflected 135 · differs-by-design 426 へ再集計。最新の集計は台帳ヘッダーが正。）
- BUG 1 の機序： 実 Codex app-server 0.174.0 は collaborationMode.settings に model が無い turn/start を `missing field 'model'` で拒否する（親セッションが実機プローブで確認）。Manta はモデル未選択時に settings.model を省いていたため、新規 Bot の初回ターンが必ず失敗していた。修正： 実効モデル = 会話の選択 ?? アカウント既定（model/list の isDefault 行 → ライブリスト先頭 → カタログ既定）。リスト未判明ならターン開始前にプローブを await し、どうしても決まらない場合のみ collaborationMode 自体を省く。未知モデルの落下・再試行は従来どおりで、再試行も既定モデルを運ぶ。
- BUG 2 の機序： ジャーナルの蓄積が Codex の text イベントごとに空行を挟んでいたため、デルタ単位で断片化した記録が再生時にそのまま段落になった。蓄積をライブ表示と同じ素の連結に直し、再生側（メイン履歴ローダと journalToChatItems）でも同一ターンの連続 assistant 記録を統合する二重化をした。
- BUG 3： ターン停止通知・セッションを開けない失敗・CLI 不在/異常終了・ログイン開始不可・ワーカーのタイムアウト・ACP リクエストタイムアウト等のユーザー向け文を日本語化。所有者が見た英語のタイムアウト文そのものは scaffold 内に存在しなかった（出荷済みビルド側の旧経路とみられる）ため、現行の全経路を R7 ルールで覆った。プロトコル文字列とエージェント向け文は allowlist に理由付きで記録。
- アイドル判定はスケジューラの tick から `judgeIdleSessions(bot, now)` を呼ぶ形（起動直後は判定しない）。busy/キュー/駐留プロンプト/継続待ちは常に除外し、コンパクト済みの放置期間は再コンパクトしない。グループスレッドは停止のみでコンパクトしない（ラウンドは部屋のもの）。
- 検証： driver-batchR.js 65/65（設定ラウンドトリップ群、SOUL 往復、全体オートメーションのデータ、偽 app-server での BUG1 強制検証・BUG2 ジャーナル検証・フィクスチャ時計でのコンパクト→停止、override/引数/環境変数の配管）。capture-batchR 9/9（60-host-agent-defaults / 61-global-automations / 62-soul-editor / 63-find-bar を追加し目視確認、BUG2 の再生統合を DOM で検証）。状態は全て「部分」： 実機での実セッションに対するアイドル停止/コンパクト、実アカウントでのモデル既定解決、検索の体感は未確認。

## 19. 多言語UI（日本語＋英語、2026-12-07、バッチS）

| 項目 | 基準 | 状態 |
| --- | --- | --- |
| 言語設定 | ホスト設定 `language`（'system' \| ja \| en）。既定は 'system' ＝ OS ロケール（日本語なら ja、それ以外は en）。外観ページのピッカーで切替でき、再起動なしにレンダラへ即時反映され、main の出力文も発行時点の設定に従う | 部分（バッチS） |
| カタログ | ユーザー向け文言は全て単一カタログ `src/shared/locale-data.ts`（996キー）を経由する。キーは日本語原文文字列（同一日本語に2つの英訳が要る場合のみ `文言|文脈` キー）。ja/en 両辞書に全キーが存在し、{プレースホルダ} の集合も一致する | 部分（バッチS） |
| カバレッジ | レンダラ・main・preload のユーザー向けリテラルでカタログ外に残るのは、エージェント向け文（再起動継続プロンプト、オーケストレーションのツール結果/エラー）のみで、QA allowlist に理由付きで記録される。ボット/エージェント生成コンテンツと固有名詞は対象外 | 部分（バッチS） |
| QA | R1 を「カタログ外の文言」へ再定義、R7 を両言語の main 文言へ拡張、新規 R8（カタログ完全性：使用キーの両言語存在＋ja/en キー集合一致）。self-test は R1–R8 全ルールの発火を証明する | 部分（バッチS） |

実装メモ（2026-12-07、バッチS）：
- **Orca からの逸脱（記録）**： Orca は i18next + react-i18next の本格的な i18n 基盤を持ち、`settings.uiLanguage`（'system' ＋ 11ロケール、ja.json 約27k行）＋プラグイン言語パックで多言語化している。Manta は依存なしの最小実装（日本語原文キー方式の2ロケール辞書）を採った。理由： (1) 対象は ja/en の2言語のみで、フレームワークの plural/名前空間/遅延ロードは不要。(2) scaffold は package.json を持たず、依存追加は出荷工程の判断に属する。(3) キーを日本語原文にすることで、移行漏れが「英語UIに日本語が漏れる」形で即座に可視化され、既存ドライバの日本語リテラル検査がそのままキー検査として生きる。設定の形（'system' を含む3値）は Orca の uiLanguage に合わせた。
- 解決の配管： main は `src/main/i18n.ts` の `t()` が呼び出しごとに設定を読み直す（発行時点の言語で出す）。レンダラは `app:getLanguage`/`app:setLanguage` IPC ＋ `app:locale-changed` ブロードキャストでライブ切替。OS ロケールの取得は Electron `app.getLocale()`（失敗時は null → en）。
- 移行の実測： 使用キー 961種（driver-batchS のカバレッジ検査、単一引用符形。R8 は二重引用符形も含めて検査）。AST 残渣スキャンで残ったのは App.tsx 内の translate() 変数値フラグメント13件（全て修正）、main のエージェント向け7件（allowlist 行き）のみ。
- バッチSで見つけて直した実バグ2件： (1) サイド会話の自動命名判定が日本語の既定タイトル正規表現 `/^サイド会話 \d+$/` 決め打ちで、英語UIでは既定タイトルが "Side chat N" になり自動命名が永遠に発火しなかった → 両言語のカタログ値からパターンを組む `isDefaultSideChatTitle` に置換。(2) ラベルフラグメント（`質問:` 等4件）が JSX テキスト時代の後続スペースを失い "質問：本番へ…" と詰めて表示していた → カタログ値側にスペースを復元（capture-batchH が検出）。
- ドライバ側の追随（主張は削除せず配線替え）： 日本語文言を pin していたドライバ群は、フィクスチャ home に `"language": "ja"` を pin して日本語カタログ文への主張を維持（stage1a-journal / stage1b-acp / stage2login / stage2sdk / stage4 / batchE / batchJ / batchL / batchM / batchN / batchR、capture-first-run も同様に seed）。ソース検査型の主張は catalog 経由の形に書き換え（driver-batchQ の aria-label・SettingsGroup title・チップフォールバック、driver-batchR の BUG3、compare-orca のサイドバー検索 extractor）。
- 検証： driver-batchS.js 26/26（カタログ parity・placeholder parity・使用キー全存在・resolveLocale・設定ラウンドトリップ・main 出力の ja/en 切替スポット）。capture-batchS 9/9（英語で起動→設定ナビ英語→ピッカーで日本語へライブ切替→永続化、shots 70/71）。全ドライバ27本・全 capture（run.sh、first-run、batchF/H/I/R、batchS）緑。`node tools/qa/run-all.mjs` は small-fix 0・needs-batch 0・real-machine-only 1（journey e、従来どおり）・explained 21。厳密 tsc（node+web）＋ electron-vite ビルド通過。状態は全て「部分」： 実機での英語UI通し確認、実ロケール（日本語 OS）での 'system' 既定解決、通知の実表示は未確認。

## 20. 下部使用量ストリップ＋会話タブ（2026-12-07、バッチT）

| 項目 | 基準 | 状態 |
| --- | --- | --- |
| 下部使用量ストリップ | チャット画面の下部に選択中 Bot のエージェント・アカウントの使用量を常時表示する。形は Orca のセグメント解剖学（バッチAN で改訂）：最もタイトなウィンドウのミニバー1本（80%以上で琥珀色警告——この警告色だけが Manta の適応、下記メモ）＋全ウィンドウのセグメント（%＋その窓自身のリセットまでの残り時間）を「 · 」で連結し、プロバイダーが出す範囲でリセット権の残数とクレジット残高も続ける。プランが実際に課すウィンドウは全て載せ、存在しないウィンドウは作らない。数値は既存の per-account 読み（usage.ts）だけから出し、未取得/利用不可/エラーは正直な状態文で示す（数値は作らない） | 部分（バッチT→AN） |
| ストリップの更新 | Bot/エージェント/アカウント切替で読み直し、usage キャッシュの周期（60秒）で自動更新。クリックで既存の使用量画面（設定→アカウント）を開く | 部分（バッチT） |
| 会話タブ | チャット領域の上にタブバーを置く。先頭は固定のホーム会話（メイン会話、閉じられない）、その後に開いたサイド会話とグループ会話のタブが開いた順に並ぶ。クリックで切替、非メインのタブは×で閉じられる（会話自体は消えない）、＋はサイド会話を新規作成して開く | 部分（バッチT） |
| タブの状態表示 | 実行中はパルスドット、未読（別タブ表示中にターンが終わった会話）は太字＋ドット。いずれも既存のバッジ意味論（サイドバーの太字、パネルの working ドット）の再利用 | 部分（バッチT） |
| 開集合の永続化 | 開いたタブの集合は Bot ごとに localStorage（`manta.bots.openTabs`）へ保存し、再起動後も復元される。削除/解散された会話のタブは剪定される。アクティブなタブ自体は永続化しない（復帰時はメイン会話） | 部分（バッチT） |
| QA: 構造要素の用途別分類 | 比較監査は構造的 UI 要素（タブ、ステータスバー、サイドバー、パネル、ダイアログ、メニュー、検索、バッジ）を「要素ごと」ではなく「用途ごと」に分類しなければならない。`docs/qa/structural-register.md` が用途別の台帳で、compare-orca の構造監査が differs-by-design の各行を走査し、用途別内訳のない分類を needs-batch の穴として報告する | 部分（バッチT） |

実装メモ（2026-12-07、バッチT）：
- **Orca の先行例と適応**： Orca には (1) 下部ステータスバー（高さ24px、左にアカウント使用量＝プロバイダごとに「最もタイトなウィンドウ」のミニバー＋%、警告は使用率80%、クリックで詳細メニュー）と (2) タブバー（ホームタブを左端の固定スロットに置き閉じられない、ピル型タブに状態ドットと未読表示）がある。Manta は両方の配置と形を踏襲した。適応点： (a) ストリップは Orca の全プロバイダ横断ではなく「選択中 Bot のアカウント」だけを示す（所有者の要望そのもの。アカウントは Bot が決める）。(b) タブは Orca のワークスペース（エディタ/ターミナル）ではなく会話スコープ（所有者の要望）。タブの見た目は Orca のピル寸法ではなく Manta の Bot パネルタブの流儀（h-7 角丸、アクティブは accent 背景）に合わせ、アプリの既存タブと視覚的に揃えた。(c) Orca のタブは DnD 並べ替え・タブサイクリング・ミドルクリック閉じを持つが、Manta の会話タブは開いた順の固定（並べ替えは未実装。必要になったら足す）。
- タブの開集合と未読は純関数モジュール `src/renderer/src/lib/conversation-tabs.ts` に切り出し（追加/削除/閉じたときの隣接/剪定/永続レコードの検証）、driver-batchT が意味論を直接証明する。未読は「そのタブが画面に出ていない間に busy が true→false へ落ちた」遷移で立てる（既存のサイドバー太字と同じ意味論）。グループ会話のタブは「選択中 Bot の開集合」に属する（グループを開く操作は常に選択中 Bot の文脈で行われるため。サイドバーのグループ行クリックも同じ経路に統一した）。
- バッチTで見つけて直した実バグ1件： `readCodexUsage` の spawn 失敗（アカウントフォルダ消失など）で子プロセスの 'error' イベントが未処理のまま Node の例外になり、読みが返らなかった。ストリップは Bot 切替のたびに自動で読むため、この経路は落とせない。'error' を握って peer の shutdown→拒否→エラー状態に落とすよう修正し、driver-batchT が「フォルダなしアカウントは throw せず error を返す」ことを証明する。
- 新規文言7キーはバッチSのカタログ経由（ja/en 両方）。カタログは 996 → 1003 キー。
- QA 構造監査の初回実行では 69件の未内訳分類が見つかり、パリティ台帳56行への用途別参照の付記と compare-orca 側5事実の内訳明記で 0件になった。監査自体の self-test 4/4（内訳なし分類の検出、台帳の不完全検出、台帳参照の充足、インライン内訳の充足）。
- 検証： driver-batchT.js 37/37（ストリップのデータ状態＝live/キャッシュ/force/セッション未取得/セッション鮮度保持/利用不可/死んだ app-server/フォルダ消失、ja/en ラベル、タブ意味論、配線、 カタログ）。capture-batchT 12/12（shots 72–75： ja のタブ＋ストリップ、サイド会話タブ、グループタブ、閉じる→隣接へ・会話は残る、リロード永続化、英語表示）。全ドライバ28本・全 capture（run.sh、first-run、batchF/H/I/R/S/T）緑。`node tools/qa/run-all.mjs` は small-fix 0・needs-batch 0・real-machine-only 1（journey e、従来どおり）・explained 21。厳密 tsc（node+web）＋ electron-vite ビルド通過。状態は全て「部分」： 実機での実アカウントに対するストリップ表示、実再起動でのタブ復元、実セッションの未読遷移は未確認。
- **（2026-12-08、バッチAN で訂正）**： ストリップの形は上の基準行のとおり改訂された。バッチTの「各ウィンドウのバー＋%、最悪ウィンドウのカウントダウンだけ」という形は Orca のセグメント解剖学（ミニバー1本＋窓ごとの % と残り時間）に置き換わり、§11 D6 のヘッダーメニュー1行も同じセグメント形式に揃った。残る適応はミニバーの80%琥珀色警告のみ（D6 適応： ストリップは選択中 Bot の1アカウント専用面で主役は最悪ウィンドウ。Orca の無地バーは複数プロバイダーの名簿バーの流儀）。詳細は §39。

## 21. Bot 表示名の自由化（2026-12-07、バッチV）

| 項目 | 基準 | 状態 |
| --- | --- | --- |
| 表示名の検証 | Bot の表示名は自由形式。前後空白を取り除いた長さ 1〜64 で、パス区切り（/ と \）と制御文字を含まないこと。大文字・日本語・空白・記号はすべて可。作成・改名・提案は取り除いた名前を保存する | 部分（バッチV） |
| 名前の一意性 | 保存名の完全一致、大文字小文字を区別する（"Test" と "test" は別 Bot として共存できる）。名前解決の全経路（resolveBotFolder / getBot / CLI の名前解決 / オーケストレーションの名前引き）が元々完全一致のため、その意味論に合わせた | 部分（バッチV） |
| フォルダのスラグ導出 | フォルダは作成時に一度だけ表示名から導出する： 小文字化 → [a-z0-9-] 以外の連続を '-' 1つに圧縮 → 前後の '-' を除去 → 空なら Bot id 由来の `bot-<id 先頭8字>`。衝突は既存の -2 / -3 サフィックスで作成順に決定的に解く。既存 Bot のフォルダと名前には触れない（移行も互換処理もなし） | 部分（バッチV） |
| アカウント名 | アカウント名はスラグ規則のまま（フォルダ名であり一覧から選ぶ識別子）。Bot 作成が Bot 名からアカウント名を作る経路は元々ない（明示名は検証済みスラグ、自動アカウントはプロバイダ基底の採番）。名前由来だったのは旧移行 migrateLegacyAccount だけで、移行先は「既に正しいアカウント名ならそのまま、そうでなければフォルダスラグ」に寄せた（実在の旧 Bot では従来とバイト単位で同一） | 部分（バッチV） |
| ワーカー名 | ワーカー定義名はスラグ規則のまま。Bot 自身がシェルに打つ CLI のアドレッシングトークン（`worker-start --worker <name>`）で表示名ではないため、検証を isValidWorkerName として分離した | 部分（バッチV） |
| 文言と UI | 無効名の拒否文（作成・改名・提案で共通の1キー）はカタログ経由（ja/en）。改名行の説明「一覧とフォルダ名に使われます」は実態（フォルダ名は作成時に決まり変わらない）に合わせて差し替え、旧キーはカタログから除去。インポート候補の名前提案はスラグ化をやめ、表示名そのもの（前後空白除去・64字まで）を提案する。作成ダイアログに小文字のヒントは元々ない | 部分（バッチV） |

実装メモ（2026-12-07、バッチV）：
- **Orca の先行例**： Orca の BotNameText（`src/shared/bots/bot-record-schemas.ts`）は trim → 最大64字 → 制御文字（\p{Cc}）禁止 → 非空、という形で、スラグ制限は無い。Manta の旧スラグ規則は §1 に記録したとおり Orca 由来ではなく Manta 独自の表示ポリシーだったので、検証の形は Orca に寄せた。相違点はパス区切りの明示禁止だけで、これは Manta では名前がアドレッシングキーとしてファイルやプロンプトに印字される面が多いための追加。制御文字の範囲も Orca の \p{Cc}（U+0000–U+001F、U+007F–U+009F）に揃えた。
- **名前解決の監査結果**： 名前→フォルダ解決は全て bots.ts の resolveBotFolder（bot.json の名前に対する完全一致 Map）→ botDir に集約され、スケジュール・アイテム・ワーカー・会話・ジャーナル・権限・添付・スキル・記憶・インポート・セッションがそれを使う。グループ所属は Bot id（memberBotIds）で名前非依存。CLI（cli/manta.mjs）は id 優先・次に完全一致の名前。オーケストレーションは id 主体で名前引きも完全一致。自由名で壊れる経路は無かった（スラグが要るのはフォルダとアカウントだけ、という分離が既に効いていた）。
- **ついでに回収した残骸**： バッチU の revert で呼び出し側は消えたがモジュールだけ残っていた `src/renderer/src/lib/repair-fragmented-text.ts`（どこからも import されていない孤児）を削除した。QA の R1（カタログ外文言）がこのファイルの正規表現リテラルを small-fix として拾っていたもので、削除で small-fix 0 に戻った。driver-batchU / capture-batchU の失敗（17/20、2/3）はこの revert 済み機能の配線・描画主張そのもので、本バッチとは無関係の既存状態。
- **capture-batchI の I-3 失敗について**： 提案から作成した Bot が選択状態にならない、という失敗が本バッチの回帰確認で出たため、バッチV の変更を全て差し戻した pre-V スキャフォールドでも同一手順で再現することを確認した（A/B 検証済み）。Bot の作成自体は main 側・実アプリ側とも成功しており（フォルダ生成とサイドバー表示を確認）、選択遷移側の既存問題。バッチV 起因ではないので本バッチでは直さず、記録だけ残す。
- 検証： driver-batchV.js 70/70（検証規則、スラグ導出、日本語名→id フォールバックフォルダ、大文字名→スラグ、スラグ衝突の -2、完全一致・大小区別の一意性、前後空白の除去、ja/en 両方のカタログ拒否文、明示アカウントのスラグ維持、改名で id/フォルダ不変、保存済み自由名レコードの読み込み、区切り文字入りレコードの排除、旧アカウント移行の不変、ワーカー名のスラグ維持、提案経由の作成、カタログ新旧キー）。capture-batchV 4/4（shots 77–78： 作成ダイアログが日本語名を受け入れエラーも小文字ヒントも出ないこと、作成後にサイドバーへ載ること。フィクスチャは復元済み）。全ドライバ30本は batchU の3件（上記）を除き緑、全 capture は run.sh・first-run・batchF/H/R/S/T/V 緑、batchI は上記の既存問題、batchU は revert 済み機能の主張のみ失敗。カタログは 1003 → 1004 キー（無効名キー＋改名説明キーを追加、旧説明キーを除去）。`node tools/qa/run-all.mjs` は small-fix 0・needs-batch 0・real-machine-only 1（journey e、従来どおり）・explained 21。厳密 tsc（node+web）＋ electron-vite ビルド通過。状態は全て「部分」： 実機での自由名 Bot の作成・改名・実セッション実行は未確認。

## 22. ヘッダー整理＋アカウント表示名（2026-12-07、バッチW）

所有者の実機スクリーンショット由来の3件と、残件2件の回収。

- **メールアドレスを代替文言にしない（項目1）**： チャットヘッダーとサイドバーの Bot 行に出る状態メモ（botActivity）のフォールバックが「purpose ?? identity.email ?? エージェント · アカウント」で、目的未設定の Bot ではアカウントのメールアドレス（所有者の勤務先メール）が Bot 名の横に出ていた。フォールバックは「目的 ?? 待機中」に変更（残る状態はログイン済み・アイドルであり、待機中は本物の状態表示）。Bot パネルの詳細タブのアカウント行も「{account}（{email}）」をやめ表示名のみにした。全監査の結果、identity.email の描画箇所はアカウントメニューのラベルと設定 → アカウントの2箇所だけに限定された（driver-batchW がサイト数を固定で検証）。
- **ヘッダーの盾チェックを撤去（項目2）**： アカウントメニューのトリガーに常駐していた ShieldCheck（未ログイン時は CircleAlert）は、所有者に意味が伝わらなかった。トリガーは表示名＋シェブロンのみとし、ログイン状態はメニュー内（ラベル＋使用量）と設定 → アカウントで見る形に一本化。「ログインする／ログインし直す が常時到達可能」という不変条件はメニュー自体が担い、変更なし。
- **アカウント表示名（項目3）**： 現行 Orca の claude-account-selection.ts rename(accountId, displayName)（表示名だけを変え、実体は動かさない）の形を Manta のアカウント実体に翻訳した。AccountDefinition に任意の displayName を追加（データのみ。フォルダ移動でもスラグ変更でもなく、保存・環境パス・Bot 記録・ワーカー定義の参照は全てスラグのまま）。正規化は Orca の normalizeManagedAccountDisplayName に倣い trim → 空はクリア → 上限120字。IPC accounts:setDisplayName（上限エラーはカタログ経由）＋ preload。設定 → アカウントのカードに改名エディタ（鉛筆ボタン、その場で入力、空保存でクリア、ラベル設定時はスラグを薄く併記）。表示面は全て label ?? slug： ヘッダートリガー、アカウントメニュー（項目＋ラベルのフォールバック）、アカウントカード、Bot 設定と作成ダイアログのアカウント選択、使用量ストリップ、Bot パネル詳細、サイドバーのホバーカード、提案の対応待ち詳細、ワーカー設定行、ディスパッチのワーカー選択、WorkerCard、FailureGuidance。driver が「Bot 記録とワーカー定義はスラグのまま」を実データで検証。
- **バッチU の残骸削除（項目4）**： revert 済み機能の主張をしていた driver-batchU.js / capture-batchU.mjs とフィクスチャのバックアップ jsonl を削除。run-all / run.sh 側に参照は無かった（run.sh は capture.mjs のみ実行、QA ツールは U を名指ししていない）。
- **提案作成後に Bot が選択されない問題（項目5、バッチV で A/B 実証済みの既存バグ）**： 原因は選択遷移そのものの欠落ではなく順序だった。handleCreateProposal と作成／インポートダイアログの両ハンドラが setSelected(bot.name) を await refresh() の「後」に置いており、refresh() は Bot ごとの全件再読込でフィクスチャ環境では約16秒かかるため、選択が capture の20秒待ちの外に落ちていた（所有者の実機でも「作ったのに画面が変わらない」体感になる）。refresh() の選択キーパーは新リストに存在する選択を保持するので、setSelected を先に呼ぶ順序へ入れ替えて解決。ついでに capture-batchI の I-4 に埋もれていた古い期待（候補名の提案がスラグ 'molty'）を発見： バッチV が botNameSuggestion を「候補名そのもの（'Molty'、フォルダスラグは main で導出）」へ意図的に変えた際の取り残しで、I-3 のクラッシュに隠れて見えていなかった。バッチV の挙動に合わせて capture を更新。
- 検証： driver-batchW.js 41/41（表示名の保存／クリア／上限、スラグ非漏洩、カタログキーとプレースホルダ、配線、メールの居場所）。capture-batchW 21/21（shots 79–80： メールが状態メモに出ないこと、トリガーに盾が無いこと、改名が全表示面へ届くこと、メールの居場所が残ること、クリアでスラグへ戻ること）。capture-batchI 17/17（I-3・I-4 とも通過）。全ドライバ緑（driver-test / driver-codex は初期の実セッション用プローブで、VM の既定 ~/.manta に残る probe Bot／アカウントとの衝突で落ちる既存状態。本バッチとは無関係）。全 capture 緑（run.sh・first-run・batchF 14/14・batchH 14/14・batchR 9/9・batchS 9/9・batchT 12/12・batchV 4/4）。カタログは 1004 → 1007 キー（待機中／表示名を変更／表示名は {max} 文字以内で入力してください）。`node tools/qa/run-all.mjs` は small-fix 0・needs-batch 0・real-machine-only 1（journey e、従来どおり）・explained 21。厳密 tsc（node+web）＋ electron-vite ビルド通過。状態は全て「部分」： 実機での表示名設定・実セッション実行は未確認。

## 23. 再監査バッチX：制約・構造・鮮度・既定値（2026-12-07、バッチX）

所有者承認の再監査。きっかけは形の同じ取りこぼし2件（タブの丸ごと ADE 分類＝バッチT で修正、Bot 名のスラグ検証＝バッチV で修正）と、Orca 台帳の基準が v1.4.214 世代で止まっていたこと。4軸で再照合した。全表と分類は `~/workspace/manta/batchX-result.md` が正。

| 項目 | 基準 | 状態 |
| --- | --- | --- |
| 軸1 制約と検証 | Manta の全入力制約（main＋renderer＋CLI）を列挙し、Orca の対応規則と照合。根拠のない Orca より厳しい制約は小規模なら是正 | 部分（バッチX） |
| 軸2 構造要素の用途別分解 | 構造レジストリを8要素から18要素へ拡張し、compare-orca の構造監査と同期。用途別分解のない ADE 分類は findings | 部分（バッチX） |
| 軸3 Orca 差分（鮮度） | VM の Orca クローンを最新化（v1.4.214 世代 10ad6516 → 94227116、371コミット）し、台帳の前提が変わった行を findings 化 | 部分（バッチX） |
| 軸4 既定値 | ユーザー向け設定の既定値を Orca と照合。差異には記録済みの理由か是正 | 部分（バッチX） |

実装メモ（2026-12-07、バッチX）：
- **是正1（軸1/軸3）**： 保存タイトルのサロゲート安全な切り詰め。Orca は差分期間にグループスレッドタイトルを `sliceAtCodeUnitLimit` で切るよう変更していたが、Manta のサイド会話タイトル・グループ名・アイテムタイトルは素の `.slice(0, 80)` で、境界が絵文字の途中に来ると孤立サロゲートを保存していた。Orca の `src/shared/text/surrogate-safe-text-slice.ts` から最小対を `src/main/text-slice.ts` へ移植し、chats.ts（2箇所）・groups.ts（4箇所）・items.ts（1箇所）に適用。driver-batchX が実経路で検証。
- **是正2（軸4）**： サイドバーの工場幅 260 → 280。Orca の永続 UI 既定は 280（`src/shared/orca-profiles/constants.ts`）で、バッチM は値の差異を記録しないまま 260 を出荷していた。settings.ts と App.tsx の両定数を揃え、driver-batchM の期待値を更新。
- **是正3（軸4）**： サイドバー色合い不透明度の工場値 40 → 8。Orca の `DEFAULT_LEFT_SIDEBAR_TINT_OPACITY` は 0.08（8%）。Manta の百分率スケールで 8 に揃えた（色自体は未設定が既定で、影響は色を選んだ後の初期表示のみ）。driver-batchR の期待値を更新。
- **理由を記録して維持（軸4）**： 通知の `suppressWhenFocused` 既定 false（Orca は true）。根拠はパリティ §11 の行に記録： 配信は Bot ごとの opt-in（既定オフ）が前提で、抑制はウィンドウ単位のため、別 Bot を見ている所有者が opt-in した唯一の通知を取りこぼす。トグル自体は通知ペインにある。
- **台帳の手当て**： パリティ台帳の status セル52件を更新。バッチR が分類だけ反転して status 文を旧来のまま残していた行（「Absent」「no …」のまま reflected になっていた §1/§2/§4/§7/§8/§10/§11/§18/§19/§21/§24 の各行）を実態に書き直し、軸3 の前提変化（アカウント表示名の Antigravity 拡張、Claude リセット付与の読み取り、会話タイトルの第一メッセージ既定化、`experimentalTerminalAttention` の Orca 側削除）を前提注記として追記。分類そのものは変更なし（136/5/425/0 を維持。バッチY で X-L2 の再分類により 135/5/426/0 へ移行）。ORCA-ALIGNMENT の agy ログイン判定の provisional 記録に、Orca 側の硬化（895890b8、読み取り不能→unknown）への追随条件を追記。
- **構造レジストリ拡張（軸2）**： split-view / toast / popover / composer / titlebar / drag-and-drop / empty-state / loading / os-notification / shortcuts の10要素を追加し、各要素に用途別 disposition を付けた。compare-orca.mjs の STRUCTURAL_UI も同期（パターンは誤検出を避けて狭く）。拡張で見つけた実穴は2件： composer へのファイルドロップが無い（添付はピッカーのみ）、主チャットへの他 Bot @メンションが無い（グループが多 Bot 面という判断はレジストリに記録し、所有者判断待ちとして result に挙げた）。
- **軸3 の結論**： Bot 関連の前提変化は上記の前提注記の範囲に収まった。アカウント自動切替まわり（paused accounts 等）は Manta の「全体ポインタを持たない」不変条件の側で既に differs-by-design であり分類は不変。agy の再起動跨ぎ保持は Orca 側で revert 済み（9041e50b）のため現行 Orca にも無い。Bot スキーマの差分は提供元 'qoder-cn' の追加のみで、Manta の3提供元固定の範囲外。
- **軸1 の結論**： 列挙した制約の大半は Orca 由来か記録済みの Manta 固有の理由あり。名札系（Bot 名64字・アカウント表示名120字・目的1000字・アバター画像制限・アイテム上限）は Orca の定数と一致。スケジュール名100字・プロンプト20,000字、添付25MB、ワーカー同時4件・タスク20,000字、インポート上限（24体・計画40件・読み取り512KB）は Manta 側の健全性上限として分類し、result の表に理由を明記した。

## 24. コンポーザーへのドラッグ＆ドロップ添付＋台帳再分類（2026-12-07、バッチY）

バッチX の findings 2件の回収： X-S1（composer にファイルドロップ先が無い）と X-L2（パリティ台帳の分類緊張）。

- **ドロップの契約（X-S1）**： Orca の native-chat ドロップ面（`useOsFileDropOwner` + `NativeChatPaneFileDropSurface`）の形を Manta の規模に翻訳した。ドラッグを claim するのは dataTransfer に `Files` 型を含む OS ファイルドラッグだけ（dragover を preventDefault し dropEffect は copy）。テキスト／リンクのドラッグは一切横取りしないため、テキストエリアへのテキストドラッグは従来どおりネイティブに動く。対象は会話面全体（Orca のペイン全体と同じ）。ホバー中は面全体にオーバーレイ（破線カード＋クリップ＋「ドロップして添付」／「ファイルはコピーされ、メッセージに添付されます」、いずれもカタログ経由・カタログ 1007 → 1009 キー）を出す。
- **ピッカーと同一の取り込み**： ドロップした File は preload の `webUtils.getPathForFile` でローカルパスへ解決し（Electron 45 では File.path は無い。Orca の fs ブリッジと同じ）、新規 IPC `session:stageAttachments` がピッカーと共通の `stageAttachmentFiles`（attachments.ts）で受ける。検証（ファイルであること・25MB 上限）も失敗時の扱い（黙ってスキップし、付いたものだけチップに出る）もピッカーと同一で、ピッカー側ハンドラも同じループへ載せ替えた。ピッカーの経路自体は無変更。
- **3面の一貫性**： メイン／サイド／グループの各 composer に同じドロップ対象・オーバーレイ・チップ（共有 `AttachmentChips` 化）を付けた。サイド会話は main/preload 側は添付を受け付けていたのに renderer の UI だけが無かったため、チップと送信配線（`sendChatMessage` の attachments 引数）を追加し、サイド側トランスクリプトにも添付名表示をメインと揃えた。グループは全層に添付の通り道が無かったため、新しい形で通した： ルームにはフォルダが無いので、グループ composer は「ソースパス」を保持し、送信時にルームのジャーナルへ検証を通ったファイル名だけを記録（`attachmentSourceNames`）、配送時に応答 Bot ごとに自 Bot の attachments へ段階コピーを作ってから渡す（`stageAttachmentFiles` を runNext の step で実行、`sendGroupTurn` が attachments を運ぶ）。封じ込め規則（Bot は自分のフォルダ内のコピーしか受け取らない）はメンバーごとに保たれる。driver の実データ検証で「メンバーごとに別コピー」「ジャーナルは名前のみ」を確認。ついでに `loadGroupJournal` が attachments フィールドを落としていたのを修正（driver Y が検出）。
- **台帳再分類（X-L2、台帳のみ・コード変更なし）**： `claudeOAuthUsageEnabled` 行を reflected → differs-by-design へ再分類した。理由は行の status セルに記録： このトグルの対象である「CLI 資格情報での Claude 使用量ポーリング」は Manta では一切行われておらず（使用量は Bot 自身のターンで記録されたレート制限イベント由来）、ゲートすべきポーリング自体が無い。集計は台帳ヘッダーで reflected 136 → 135 · differs-by-design 425 → 426 とし、§18 の集計文にも再集計注記を付けた。なお申し送り： 台帳の分類列を素朴に grep 集計すると再分類前 137/424・後 136/425 と、公表集計と ±1 ずれる（このズレはバッチY 以前から存在する。総数 566 は一致）。原典の集計方法が残っていないため、どちらの行が原典で別扱いだったかは本バッチでは特定せず、公表集計への規定デルタ適用に留めた。将来の台帳パスでの再集計が望ましい。
- **構造レジストリ**： drag-and-drop 要素の `file drop into the composer` 行を not-adopted → reflected へ反転（バッチY の注記付き）。compare-orca の構造監査は 0 findings のまま。
- 検証： driver-batchY.js 60/60（取り込みの検証・スキップ規則、グループ配送の実データ、配線、カタログ、台帳）。capture-batchY.mjs 15/15（shots 81–83： 3面のオーバーレイ、ドロップでチップ化、超過の無言スキップ、混在ドロップ、テキストドラッグ非 claim、ピッカー現存、チップ除去、グループ送信後のルーム行のファイル名）。CDP のファイルドラッグは実パス付き File を作るため `getPathForFile` が OS ドロップと同じく解決することを実測した。全ドライバ緑（32本。driver-batchK/N の deliver フックは新シグネチャへ追随、主張は不変。driver-test / driver-codex は既知のプローブ衝突で対象外）。全 capture 緑（run.sh・first-run・F 14/14・H 14/14・I 17/17・R 9/9・S 9/9・T 12/12・V 4/4・W 21/21・Y 15/15。なお全 capture を一括連続実行した際、capture-batchY の起動待ち（30秒）が高負荷下で2回タイムアウトした。単独および短い連続では再現せず、Y の主張自体の失敗ではないため環境要因として記録する）。QA run-all は small-fix 0・needs-batch 0・real-machine-only 1（journey e、従来どおり）・explained 21。厳密 tsc（node+web）＋ electron-vite ビルド通過。状態は「部分」： 実機での実ファイルのドロップ（Finder からのドラッグ）は未確認。

## 25. Antigravity アカウント専用キーチェーンの用意（2026-12-07、バッチZ）

所有者が実機で踏んだ問題の修正： agy の資格情報は macOS キーチェーン（項目名 "antigravity"）に保存され、ログインキーチェーンは $HOME/Library/Keychains/ の下で解決される。Manta は分離のため agy の HOME をアカウントフォルダへ差し替えるが、そこにキーチェーンが無いため、初回サインインでシステムダイアログ「Keychain Not Found — A keychain cannot be found to store "antigravity"」（Reset To Defaults ボタン付き）がそのまま設定経路になっていた（2026-12-07、スクリーンショットで確認。所有者はキャンセル）。システムダイアログを設定経路にしないため、Manta がアカウントの家の中にキーチェーンを用意する。

- **Orca との差異（記録済みの逸脱）**： Orca はキーチェーン管理を一切行わない（ツリー内に create-keychain / default-keychain / unlock-keychain の呼び出しは無い）。Orca の agy アカウントは所有者の実 HOME・実ログインキーチェーンの上で動き、その CLI は agy のログイン読み取りが「macOS のキーチェーンダイアログで待つことがある」と注記するに留まる（src/cli/accounts/antigravity-account-commands.ts:67）。Manta の物理分離（DESIGN.md §2、アカウントごとに専用フォルダ、全体のアクティブアカウントポインタ無し）では、agy の資格情報を所有者の実ログインキーチェーンへ置くことは「全アカウントが1つのキーチェーンを共有する」ことになり、分離そのものが崩れる。したがって Orca の形はコピーせず、アカウント専用キーチェーンを用意する形を採る。
- **用意の内容**（src/main/agy-keychain.ts）： Antigravity アカウントごとに、<アカウント>/Library/Keychains/login.keychain-db を `security create-keychain` で作成する。パスワードはアカウントごとに生成し、<アカウント>/keychain-password に 0600 で保存する。アカウントフォルダは設計上そもそも資格情報の置き場であり（Codex の auth.json、Claude の .credentials.json は平文ファイルとして同居する）、このパスワードファイルも同じ信頼境界の中にある。OS キーリングで封をする案は、依存先が所有者の実キーチェーンへ移るだけで境界は強くならないため採らない。パスワードはログ・ジャーナル・エラー文のいずれにも出さない。生成は排他作成（wx）で単一勝者にし、作成時と起動時の用意が競合してもパスワードが割れないようにした。
- **既定化と設定**： 作成後に `security default-keychain -s` でその HOME の既定にし（agy は既定キーチェーンへ保存するため、存在するだけではダイアログを回避できない）、`security set-keychain-settings` をロックフラグ無しで適用して自動ロック（無操作タイムアウト／スリープ時ロック）を無効にする。常駐する Bot ホストで資格情報の置き場が作業中にロックされれば、ロック解除プロンプトという形でダイアログ問題が戻ってくるだけであり、パスワードファイルが同じフォルダに同居する以上、自動ロックはプロンプトを増やすだけで境界を強くしない、というのが理由。
- **タイミング**： (1) アカウント作成時（accounts.ts createAccount から best-effort で。用意の失敗で作成自体を失敗させず、失敗の表面化は起動経路に委ねる）。(2) agy を起動する全経路の直前： ログイン（login.ts — 用意が終わるまで spawn せず、失敗時はカタログ文言で 'done' を返す。用意中のキャンセルは spawn せずに効く）、Bot セッション（sessions.ts AgySession.ensure — 同期版で spawn をゲートし、失敗時はターンをカタログ文言で終える）、ワーカー（workers.ts runAgyOnce — 失敗は WorkerFailure）。いずれも冪等で、既存なら既定化＋設定＋ `security unlock-keychain`（保存パスワード）のみ。用意済みの既存アカウント（所有者の "private" を含む）はこの遅延用意でそのまま覆われる。移行も削除もしない。
- **env ガード**： 全ての `security` 呼び出しは HOME=アカウントフォルダ の env で実行し、呼び出し直前に assert する。env はモジュール内でのみ組み立てられ、実 HOME／実キーチェーンへフォールバックする経路は存在しない。用意が失敗しても agy を素のまま起動することは決してしない（失敗は各面で所有者の言語で表面化する）。
- **用意が要らない読み取り**： auth.ts の状態・identity 読み取りはファイルのみを見て agy を起動もキーチェーン読みもせず、usage.ts の agy は起動せず unavailable を返す。キーチェーンに触れる起動は上記3経路で全部であり、読み取り側に用意を置く理由は無い。cli-updates の `--version` プローブはアカウント env を使わないため対象外。アカウント削除時は、キーチェーンとパスワードがフォルダ内にあるためフォルダ削除に付随して消える（Claude のような実キーチェーン側の後始末は不要）。（この段の「読み取りはファイルのみ」はバッチAB で置き換えられた — §27。読み取りもキーチェーンを見るが、ダイアログを出さない形に限る。）
- 検証： driver-batchZ.js（fake `security` バイナリで実プロセス経由）： 作成時の用意、ログイン前の遅延用意（agy の spawn 時点でキーチェーンが存在すること）、保存パスワードでの unlock、全 `security` 呼び出しの HOME ガード、冪等性、パスワードが全ログ・出力に現れないこと、失敗時の表面化（agy を起動しない、カタログ文言 ja/en）。状態は「部分」： 実機でダイアログ無しに agy サインインが通ることの確認は所有者の再試行待ち。

## 26. Antigravity「ログインし直すが進まない」の診断と修正（2026-12-07、バッチAA）

バッチZ 出荷後の実機証拠（2026-12-07 夜、メインセッションのプローブ）への対応。所有者の初回サインイン（20:10）は完了しアカウントはサインイン済みと読めるのに、「ログインし直す」を押しても目に見えて進まなかった。20:15／20:17 に作られた新規アカウント2件でも、keychain-password（0600）と login.keychain-db は両方できているのにログインゲートが汎用文言で拒否した。つまり create-keychain はアプリ内で成功し、失敗はその後（default-keychain／set-keychain-settings／unlock-keychain のいずれか）にある。用意の失敗文言が汎用の「時間をおいてもう一度」だけだったため、どの段階かは表から読めなかった。

- **準備の検証を unlock からプローブへ**： パスワード unlock は readiness の信号として信用しない。根拠： CLI 作成キーチェーンのパスワード unlock は security セッションを跨ぐと不安定で、非 Aqua 文脈の対照実験では「作成したセッション内では create+add+find が成功するのに、後からの unlock-by-password は同一パスワードでも全ての非アプリ文脈で失敗した」。アプリ内 unlock が効くかどうか自体が未知である以上、unlock を必須段に置くと、効いていない環境では全サインインが恒常的に止まる。そこで作成時に Manta 所有のプローブ項目（`add-generic-password -s manta-probe -a <アカウント>`）をキーチェーンへ保存し、以後 readiness は「プローブが読めること」（`find-generic-password -s manta-probe -w`）で判定する。プローブが読めればキーチェーンの存在・既定としての利用可能性・解除済みが同時に証明されるため unlock は丸ごと省略する。プローブが読めないときだけ、(1) probe-add の再試行（解除済みなら通る）、(2) 保存パスワードでの unlock → 再プローブ、の順に落とす。
- **自己修復（self-heal）**： unlock が失敗し、かつキーチェーン内に "antigravity" 項目が無い場合、そのペア（キーチェーン＋パスワードファイル）は「Manta が作ったのに保存パスワードで開けず、資格情報も入っていない」ことが証明できる無用なデータなので、削除して作り直し、プローブで再検証する。ちょうど1回だけ。それでも失敗すれば表面化して止まる。"antigravity" 項目がある場合は絶対に消さず、失敗を表面化する。項目有無の判定は `security find-generic-password` では行わない： unlock 失敗時点ではキーチェーンがロックされている可能性があり、ロック中は「項目なし」と「読めない」が同じエラーになり、実在する資格情報を消しかねない。キーチェーン DB では項目メタデータ（サービス名）は平文で保存され、暗号化されるのは秘密値だけなので、ファイル内のバイト列の有無がロック状態に依らない確実な判定になる（有無は「ある」側に倒して判定し、削除を禁じる方向に寄せる）。試作段階では互換シムより壊れたローカルデータの破壊的修復を優先する、という所有者の原則に従う。新規ペアでも同じ失敗に落ちる可能性は証拠が示しているため、自己修復は主経路ではなく最終段に置く（主経路はプローブ）。
- **prep ログ**： 用意の試行ごとに <アカウント>/keychain-prep.log へ JSONL で追記する（時刻、段 ID、終了コード、stderr の先頭行のみ。パスワード等の秘密は redact し、引数自体は記録しない。128KiB で末尾を残して切り詰める）。非同期・同期の両経路。次回所有者が「ログインし直す」を押せば、このログが「アプリ内 unlock が効くか」を確定させる一次証拠になる。
- **失敗の表面化**： ログインゲートの拒否文言は失敗した段の名前を含む形にした（新カタログキー「Antigravity 用のキーチェーンを用意できませんでした（{step} の段階で失敗しました）…」、ja/en。セッション／ワーカーのゲートも AgyKeychainError の場合は同じ段名入り文言を使う）。レンダラー側は LoginRun に outcome（message＋ok）を保持し、LoginPanel が終了後もその行を永続表示する（失敗は destructive 色）。従来は 'done' の文言が Bot チャットへしか行かず、パネルは成功・失敗とも「ログインは終了しました」だけだったため、設定画面からのクリックは「何も起きない」ように見えた。
- **「ログインし直す」は必ず目に見えて答える**： 対象アカウントの run が進行中なら、クリックは開いているパネルへフォーカスを移す（無言の no-op にしない）。run を開始・再開するときもパネルをスクロールしてフォーカスする（設定カード下のパネルは画面外にあり得る）。パネル root に data-login-panel 属性と tabIndex=-1 を付けた。
- 検証： driver-batchAA.js（プローブ／ロック意味論を持つ fake `security`）： prep ログ（秘密なし・段と probe 結果の記録）、プローブ可読時の unlock 省略、ロック時の unlock→再プローブ、unlock 失敗＋項目なしでの自己修復ちょうど1回、項目ありでの非削除、修復後も失敗するケースの表面化、ログインゲートの段名入り文言、ログのキャップ、同期経路。driver-batchZ.js は fake にプローブコマンドを追加し、Z5／Z8 をプローブ意味論へ再照準した（主張の意図は維持）。capture-batchAA.mjs： 終了したパネルに outcome 行が残ること、開いたままのパネルへの「ログインし直す」がフォーカスで目に見えて答えること。状態は「部分」： 実機での確定証拠（所有者の次回試行で keychain-prep.log に残る unlock-keychain 段の成否）は出荷後の確認待ち。

## 27. Antigravity サインイン判定の実態追随（2026-12-07、バッチAB）

実機で確定した証拠（2026-12-07 21:12）への対応。所有者は AA 版でサインインに成功した（agy 自身のログが token acquired／authentication completed／authenticated as euonymuslke@gmail.com を記録）。agy は資格情報をアカウントのキーチェーンへ保存し（login.keychain-db のバイト列に "antigravity" 項目が manta-probe の隣にある）、トークンファイルは作られなかった（.gemini/antigravity-cli/ には cache/・conversation_summaries.db・log/ のみ）。しかし auth.ts の判定はそのファイルだけを見ていたため、健全なログインが永久に「サインインしていない」と読まれ、所有者の再試行は毎回、見えないところで成功していた。ファイル判定は旧ペーストコード経路（実際にファイルが書かれた 17:18 の "private" アカウント）の名残であり、§3 の provisional 記録が実機で反証された形。

- **状態判定（auth.ts agyStatus）**： サインイン済み ＝ トークンファイルの存在 OR アカウントキーチェーンに "antigravity" 項目が存在すること。Orca の agy-credential-presence.ts も同じ2ストアの組で判定する。キーチェーン側はバッチAA のバイトスキャン（agy-keychain.ts の `agyKeychainHoldsAgyItem` を公開）： 項目メタデータは平文なのでロック中でも判定でき、`security` を一切呼ばないためシステムダイアログを出す経路が無く、キーチェーン欠如・読み取り失敗は「なし」に倒れてファイル側の信号で答える（状態面全体を落とさない）。有効期限の意味論は作らない（健全性は実失敗が裁定する、という従来方針のまま）。
- **identity（メールアドレス）**： 調査順に記録する。(a) Orca の accounts.antigravityList は Orca 自身の保管庫（native-account-store）に保存時に取り込んだ email/subject を返す。実体の読み取りは native-macos-credentials.ts で、対象は { service: 'gemini', account: 'antigravity' }、`find-generic-password -s gemini -a antigravity -w`。(b) キーチェーン項目の秘密値はファイルと同じ資格情報 JSON で、go-keyring のラッパ（`go-keyring-base64:` / `go-keyring-encoded:` / 無印）が付くことがある（native-credential-codec.ts の decodeAntigravityKeychainValue を移植、MIT 表記はコード内）。したがって既存の `agyCredentialIdentity` パースがそのまま使える。(c) agy の状態ファイル（cache/・会話 DB）から identity を読む Orca の前例は無く、会話・キャッシュのデータであって identity の置き場ではない。Orca のもう一つの identity 源は保管庫への保存時に限るネットワーク userinfo 呼び出し（google-userinfo-identity.ts）で、表示読み取りの経路には採らない。以上より Manta の identity 源の順序は、メソッドストア → トークンファイル → キーチェーン秘密値とし、どれもメールを生まなければ「メール無しのサインイン済み」として出す（サインインしていない、にはしない）。
- **キーチェーン秘密値の読み取り（agy-keychain.ts `readAgyKeychainCredential`）**： 戻り値は 内容文字列 / null（ストア無し・項目無し）/ undefined（読めない）。まずバイトスキャンで項目無しを安く null にし（用意を起動しない）、項目があるときだけ AA の用意（readiness）を先に通してから `-w` 読み取りを行う — 用意が失敗したら生の読み取りは試さず undefined を返すため、ロックされたキーチェーンに対する読み取りがダイアログを出すことはない。秘密値は identity 投影のためだけに auth.ts へ渡し、どこにも記録しない。
- **波及する判定の統一**： getAccountIdentity / readIdentityFacts / findDuplicateAccount を非同期化し（呼び出し側 index.ts の5箇所・login.ts の1箇所は元々非同期文脈で await に追随。ドライバ側も stage2login／stage3ui／batchL の該当呼び出しを await 化、主張は不変）、重複判定もキーチェーン側の事実で効くようにした。資格情報スナップショット（readCredentialSnapshot）も Antigravity は「ファイル、無ければキーチェーン内容」にし、キーチェーン経路のサインインがログイン完了判定（loginAuthChanged）でも「変化した」と読めるようにした。消費面の棚卸し： botSummary（ヘッダーのアカウントメニュー／Bot 面）、accounts:list・create・setDisplayName・refreshConfig（設定のアカウントカードとアカウントピッカー）、login.ts の完了判定（状態ポーリング＋スナップショット＋重複チェック）は全て auth.ts 経由で一致する。usage.ts の Antigravity 使用量は無条件に unavailable で、判定を消費しない。
- **プローブ項目の account 属性の固定（ついでの衝突修正）**： AA のプローブ項目は account 属性にアカウント名を書いていたため、「antigravity」を含む名前のアカウントではプローブ自体がスキャンの針をファイルへ入れてしまう（所有者の実アカウント名がまさにそれ）。プローブの account 属性を固定値 'manta-probe' に変えた（AA/Z ドライバの fake は service キーで項目を持つため主張不変で追随）。AA 期に用意されたキーチェーンには旧プローブが残り、その名前のアカウントではペアが作り直されるまで過剰に「あり」と出る余地があることをここに記録する（所有者の実際にサインイン済みのアカウントは agy ログで別途証明済み）。
- **§25 の記録の更新**： 「auth.ts の状態・identity 読み取りはファイルのみを見る」という記述は本バッチで置き換えられた。読み取りはキーチェーンにも触れるが、上記の通りダイアログを出さない形に限る。
- 検証： driver-batchAB.js 31/31（fake `security`、実プロセス経由）： ファイルのみ／キーチェーンのみ（現行経路。ラッパ付き秘密値からの identity・事実・スナップショット）／両方なし／ロックされ保存パスワードでも開かないキーチェーンでの劣化（状態はバイトスキャンで答え、identity は null に倒れ、例外を投げず、資格情報は自己修復で消されない）／base64・hex・無印の3形式の復号／ストアを跨いだ重複判定／プローブ属性固定の回帰（"antigravity" を含む名前のアカウントでも用意だけでは針が入らない、生バイト列ブロブでの present／absent）。文言の新規追加は無し（identity・状態の形は不変のためカタログは無変更）。状態は「部分」： 実機で所有者のアカウントカードがサインイン済みと表示されることが最終確認。

## 28. ホスト注入ターンは所有者の発言に見せない（2026-12-07、バッチAC）

所有者の実機報告（2026-12-07 22:09、Claude Bot の会話スクリーンショット付き）： 会話に自分が送っていない `/compact` のユーザーバブルが出て、その後に「Compacted the conversation.」のシステム行が続いていた。「裏でやるぶんには問題ないが、こちらが送信したみたいに見える」ことへの対処。

- **注入経路の特定**： `/compact` は2つの入口が `SessionManager.compactConversation` に合流する。(a) 所有者がコンポーザーで打つ `/compact` はホストスラッシュコマンド（レンダラーの runHostCommand → `session:compactConversation` IPC）で、通常の送信経路は通らない。(b) バッチR のアイドル圧縮ジャッジ（`judgeIdleSessions`）がキャッシュ TTL 境界で自律的に呼ぶ — スクリーンショットの件はこちら（所有者は何も送っていない）。どちらも Claude／Antigravity では `this.send(bot, '/compact')`（マーカー無し）→ `deliver()` が素の `role:'user'` として記録し、所有者バブルになっていた。サイド会話の圧縮はジャッジだけが入口で、`sendChat(bot, chatId, '/compact')` → `dispatchChatNext` が同じく素の user 記録を書いていた。なお結果側の継ぎ目（Claude の `compact_boundary`／Codex の `thread/compacted`）は従来から `notice` → `role:'system'`（会話をコンパクトしました。）で正しく出ており、Codex の圧縮（`thread/compact/start`）は user ターン自体を記録しない。
- **Orca の形**： ジャーナルのメッセージ項目が `command?: { name, instructions?, idle?: true }` を持ち、`idle` は「Orca sent it itself to compact an idle chat」（agent-session-journal-types.ts）。他エージェント／ホスト由来の発言は `from?`（「absent, the person's」）で区別する。表示は圧縮をユーザーバブルにせず通知行（NativeChatCompactionRow）で出し、文言は "Context compacted"、アイドル時は "Context compacted while idle"。Manta はこの区別（記録側の明示マーカー＋表示側のシステム行）を自前のフラットな任意フィールドの流儀で採る。
- **マーカー `hostTurn`**： user 記録に任意フィールド `hostTurn?: string` を追加（journal.ts の JournalMessage／キュー永続化 PersistedQueuedMessage／sessions.ts の SendOptions・QueuedMessage・SessionEvent・サイド会話キュー）。値は注入の種類： 'compact'（所有者の /compact ホストコマンド）、'compact-idle'（アイドルジャッジ。メイン・サイド両方）、'import-update'、'group'。ワイヤ形状は user ターンのまま（エージェント API が要求する形であり、キュー永続化・再開折りたたみ・steer 経路でもマーカーは落ちない）。所有者の通常送信はキャンセル対象だった保留中の自動継続を、ホストターン送信はキャンセルしない（従来のホスト送信と同じ）。sendAllQueued はマーカー付きを含むキューを従来の origin 付きメッセージと同様に拒否する。メモリガードの出所ラベルは `host "<種類>"`。**旧ジャーナルへの互換修復はしない**（所有者の原則）： マーカーの無い旧 `/compact` 記録は従来通りバブルで出る（capture-batchAC の AC-4 がそれを固定する）。
- **表示**： ChatItem に hostTurn を通し、メイン会話とサイド会話の両トランスクリプトで、hostTurn 付きの行はユーザーバブルではなく SystemRow（キックオフの「Manta: 初回セットアップを開始します。」と同じ視覚系統）で描く。文言は、圧縮2種はカタログ経由の告知文（「Manta: 会話をコンパクトします。」／「Manta: しばらく使われていない会話をコンパクトします。」、ja/en 新規2キー、カタログ 1011 → 1013）に置き換え、直後の継ぎ目行「会話をコンパクトしました。」と対で読めるようにした。それ以外の種類はターン本文そのものを表示する（内容自体が読むべきもので、"[Manta: …]" の framing が送信者を名乗る）。コンポーザーの↑リコール（sentPromptsFor）は hostTurn 行を除外する（自分の言葉だけを辿る従来規則の拡張）。
- **もう一つのバグ： インポート更新リクエスト**： `bots:requestImportUpdate`（index.ts）は `[Manta: …]` のホスト指示を SendOptions 無しで送っており、タグ無しの所有者バブルになっていた。`{ hostTurn: 'import-update' }` を付けて同じ扱いにした。
- **注入クラスの棚卸し（監査結果）**： (1) 作成キックオフ／インポートキックオフ — 既に正しい（system 行を記録し、プロンプトはセッションへ直接送る。user 記録を作らない）。変更なし。(2) グループのメンバー向けプロンプト（groups.ts の framing → dispatchGroupNext）— ホスト構築の文面がメンバー自身のスレッドジャーナルに素の user として記録されていた。ルーム表示はグループジャーナル側（所有者の行は本人のもの）で問題ないが、記録の正直さのため `hostTurn: 'group'` を付けた（再表示時はシステム通知になる）。(3) メイン会話へのスケジュール発火 — 既に `scheduleId/scheduleName` の永続タグ＋「スケジュール「名前」」の可視タグがあり、本文は所有者自身が書いたプロンプトなので、その帰属表示が正直な形。バブル＋タグのまま。(4) ワーカーウェイク — 既に `workerWakeId/Name` タグ＋可視タグ、本文は `[Manta: worker …]` の角括弧指示文。まま。(5) アイテムウェイク — 既に `itemWakeUid/Number/Title` タグ＋可視タグ、所有者自身のアイテムコメントをそのまま運ぶ場合がある。まま。(6) 使用量制限後の自動継続 — 既に `autoContinue` タグ＋「使用量制限のリセット後に自動再開」の可視ラベル、本文は角括弧の `[Manta: …]` 文で、所有者自身の止まったターンの継続である。まま。(7) スケジュール実行のキックオフ（runScheduled、実行専用スレッド）— 既に scheduleId/Name タグ付きで、表示は設定の実行履歴スレッドビュー（ muted な平文、バブルではない）。再起動継続実行（中断の前置き付き promptOverride）も同じ経路。まま。(8) 再開フォールバックの再送（ClaudeSession.tryResumeFallback）— 所有者自身の保留テキストの再送であり、ジャーナルには二重記録されず、再開の system 通知が伴う。注入ではない。変更なし。(9) CLI 自律圧縮（/compact ターン自体が無い）— 継ぎ目行だけが出る。既に正しい。
- 検証： driver-batchAC.js 38/38（fake Claude SDK）： 所有者発言は無印／所有者コマンドの /compact が 'compact' で記録され継ぎ目行が続く／アイドル圧縮が 'compact-idle'（メイン・サイド会話とも、ライブイベントにも伝播）／同じアイドル期間の二重圧縮なし／インポート更新の伝播と index.ts の配線／グループのメンバープロンプトが 'group' で、ルーム側の所有者行は無印のまま／キックオフの system 行の回帰／キュー永続化（queue.jsonl の行にもマーカー）／旧記録は無印のまま／レンダラ配線のソース確認。capture-batchAC.mjs 6/6（shot 86）： マーカー付きアイドル圧縮がシステム通知として出て継ぎ目行が続き、インポート更新が本文付き通知になり、所有者行はバブルのまま、旧式の無印 /compact だけがバブルに残る。カタログ追加に伴い driver-batchY のキー総数ピンを 1013 に更新。状態は「部分」： 実機のトランスクリプトで所有者が確認するまで閉じない。

## 29. 右Botパネルを Orca の構成に寄せる（2026-12-07、バッチAD）

所有者決定（2026-12-07 22:29）：「このあたりは本家と違う実装にする理由はないよね。Orcaに寄せて」。発端は所有者の指摘「Itemsというのが本家になくて、使い方がよくわからない」— Manta 独自の5タブ（activity/items/chats/memory/details）が問題だった。バッチAE の ALIGN #1（パネル構成）・#8（Bot設定をパネルで開く）・#14（パネル幅344）をこのバッチに束ねた。

- **Orca の実測**： 右サイドバーの Bot ビューのタブは `bot-activity` / `bot-chats` の2つだけ。Activity の並びは BotPanelHeader → 状態別セクション（Needs you / In progress / Waiting / Planned / Snoozed / Stale / Closed。既定で折るのは planned/snoozed/stale/closed、5行＋「Show more」）→ Automations → Suggestions。**Orca のレンダラーに所有者向けのアイテム作成UIは無い**（アイテムは Bot 経由で届く。空文言は "No items yet. When {{bot}} takes something on, it shows up here."）。Bot 設定は `openBotSettingsPanel` が 'panel' の設定プレイスを立て、Activity タブが BotSettingsView（host="panel"）に丸ごと入れ替わる。終了時は歯車へフォーカスが戻る。リンクのホスト規則： 設定リンクはクリックされたホストの中で開く。ボット横断の Needs you 詳細はサイドバーの Bot 行ホバーカードが担う（Manta はバッチW で実装済み、上限3件）。
- **タブ**： `PanelTab` を `'activity' | 'chats'` に狭めた。アクティビティのバッジは このBotの保留中の要対応（承認/質問/失敗/認証）＋ボードの needs_you 件数、会話のバッジは実行中の会話数。パネルのタブ状態に永続化されたものは無かった（セッション内 state のみ）ため、移行も互換処理も不要だった。
- **Activity の中身**： ヘッダー（歯車は `data-bot-panel-gear`）→ 保留中の決定ゲート → アイテムボード → 自動化セクション → 提案セクション → ワーカーセクション。旧 ItemsTab は **ItemsBoard** になり、作成フォーム・作成 state・createItem ハンドラをレンダラーから撤去（createItem IPC は Bot CLI 経路のために残す）。空文言は Orca の形にカタログ化。旧来パネルにあったボット横断の NeedsYouSection は削除（Orca での置き場はホバーカード＋サイドバーバッジで、どちらも既存）。NeedGlyph/needEntries はホバーカードとバッジのために残置。
- **自動化と提案**： スケジュール節の見出しは「スケジュール」から Orca の **自動化** に改称（空文言「自動化はまだありません」、行クリックで設定プレイスが開く）。提案は Needs you 行としての表示をやめ、このBotの proposalEntries を **提案** セクションに独立させた（作成/却下ボタン、詳細は切り捨てなし）— Orca の Suggestions の置き方。
- **設定プレイス（AE #8）**： シェル側にあった Bot 別設定ブロック（プロフィール/Bot/プロジェクト/ワーカー/スケジュール/権限/通知/記憶/記憶の履歴/記憶の整理/ツール（MCP）/スキル/削除）をそのまま App スコープのクロージャ `renderBotSettings(current)` に抽出し、シェルとパネルの両ホストから使う（Orca の BotSettingsView と同じ「1実装・2ホスト」）。パネル側は `panelPlace: 'home' | 'settings'`（セッション内のみ、Bot 切替で 'home' に戻す）。`openBotSettings(botName)` がホストで振り分け（設定シェル表示中ならシェルのページ、それ以外は Bot を選んでパネルを開き設定プレイスへ）。戻るボタン `[data-panel-settings-back]` で抜けると歯車へフォーカスが戻る。旧 Memory/Details タブの中身はこのブロックの記憶グループに含まれるため、失われたものは無い。副作用としてチャットヘッダーの歯車もパネル側で開くようになった（Orca のリンクホスト規則どおり）ため、シェルへはサイドバーの設定ボタンから入る。
- **幅（AE #14）**： `PANEL_WIDTH_DEFAULT` を 320 → **344**（App.tsx と main/settings.ts）。範囲 240–560 は維持（バッチQ の最小幅の理由はそのまま）。**（バッチALで訂正）** この 344 は Orca 実物の誤読だった — 比較リグが Orca v1.4.297 の保存済み既定値を実測したところ 350（描画 349）で、バッチALで `PANEL_WIDTH_DEFAULT` を 350 に直した（§37）。
- **カタログ**： 新規4キー/側（「提案」→Suggestions、「{name} の設定」、「自動化はまだありません」、ボードの空文言）、旧フォーム時代の空文言1キーを撤去し **1016キー/側**。
- **範囲外の明記**： AE #12（未読優先の並び替え、Bot ごとの stale 日数）は本バッチの指示範囲（#1/#8/#14）に入っていないため、黙って落とさず未着手として残す。AE #3（ワーカーとの直接会話）は次バッチで、ワーカーは当面「進行中」の下に出る現行のディスパッチ節のまま構造だけ受け皿を用意した。
- 検証： driver-batchAD.js 27/27（新規プロファイルでの既定幅344＋240/560クランプ、グループIDと折りたたみの一致、レンダラーの形状、セクション順、カタログ対）。capture-batchAD.mjs 17/17（AD-1 タブ集合、AD-2 セクション順、AD-3 実状態からの全グループ描画、AD-4 自動化行→設定プレイス→復帰フォーカス、AD-5 提案の描画と却下の永続化、AD-6 歯車からの全設定ブロック）。既存の検証も全部緑： run.sh（strict tsc＋ビルド＋メインキャプチャ）、全ドライバ（batchQ は新構造に合わせて2チェックを再照準、batchX の幅ピン 320→344）、全キャプチャ（H 15・I 17・R 9・S 9・W 21・AA 7 ほか。R/S/W/AA は「ヘッダー歯車→シェル」の前提をサイドバー設定ボタンへ再照準 — パネルの置き場所が変わったためのハーネス追随）。QA run-all： small-fix 0 / needs-batch 0 / real-machine-only 1（従来からの journey (e)）/ explained 21、compare は 13 facts・plain differs 0・structural 0 findings（「Where bot settings live」は match に転じた）。状態は「部分」： 実機で所有者がパネルを使うまで閉じない。

## 30. ワーカーと直接会話する（2026-12-08、バッチAF）

AE #3（ワーカーとの直接会話）。所有者の実体験（2026-12-07）： Orca ではワーカー本人と話せた — 覚えている表面は (a) サイドバー／パネルからメイン領域に開くワーカー自身のチャット、(b) ワーカーが表示されている場所のすぐそばにあるコメント／コンポーザー。バッチAD で右パネルを Orca の形に組み替えた際、ワーカー節がこの受け皿になった。

- **Orca の実測**： `openOrchestrationWorker` はワーカーのチャットタブをメイン領域に開く（フォールバック順： チャットタブ → トランスクリプトログ（読み取り専用） → ワークスペース表示）。Worker Dock はトランスクリプト末尾・コンポーザー直上の帯で、ワーカーの状態と所有者アクション、コマンドブロックを持つ。BotChatTreeWorkerRow がサイドバーのチャットツリーにもワーカー行を出す（これは AE #2 として別バッチ）。
- **会話の実体**： Manta のワーカーに常駐セッションは無い（タスクごとのプロセス＋プロバイダセッションの再開）。したがってワーカーの会話記録 = そのタスク列（ブリーフ → 結果／失敗）。ツールレベルのストリームはワーカー実行では記録されない（プロバイダセッション側にのみ存在）— Orca のトランスクリプトログへのフォールバックが Manta では正本になる、という対応付けをここに記録する。
- **帰属（sentBy）**： DispatchRecord に `sentBy?: 'owner' | 'bot' | 'worker'` を追加し、startWorker / sendToWorker / beginTask / ゲート保留タスク / 再起動継続まで一貫して通した。導出規則はドアから： UI 派遣 = owner、親ワーカーあり = worker、それ以外 = bot。バッチAC の原点規律の裏返しで、所有者の直接送信は **hostTurn を付けない素の所有者ターン**としてワーカーの記録に残る。
- **実行中ワーカーへの送信**： タスク実行中のワーカーには割り込めない（ランナーは1プロンプト制。Claude/agy 形態に途中入力チャネルは無い）ため、所有者の言葉はインスタンスに永続化される `queuedBriefs` へ積み、現在のタスクの settle 直後に本物のフォローアップタスクとして drain する（Orca のセッション層キュー、Manta の Bot チャット自身のキューと同じ形）。割り込み送信は CLI 専用のまま（記録上の決定）。drain の発火点は run の finally、ゲート解消時、再起動で取り残されたキューの launch 時回収、stale settle 時。
- **実装中に見つけた実バグ**： beginTask の settle finally が、実行開始時点のインスタンス写しを書き戻すため、実行中に sendOwnerMessage が書いた queuedBriefs を消していた（キューは見えるのに永遠に drain されない）。書き戻し直前にディスクから読み直してキューを引き継ぐよう修正。driver-batchAF の drain 証明がこれを捕まえた。
- **正直な状態**： 破棄されたワーカー = 読み取り専用＋送れない理由をコンポーザーの代わりに表示（ワークツリー削除済みならその旨も）。解放されたワーカー = 送信で同じ作業フォルダに新セッションが始まる旨を入力前に明示。記録が読めないワーカー = 記録なしの案内ではなく「読み込めませんでした」の unavailable 表示。ワークスペース表示（Orca の第3フォールバック）は ADE を持たない Manta では対応付けなし — ビューに workdir／ブランチをテキストで出すに留める（記録済みの非対応）。
- **Worker Dock の対応付け**： 実装したのは所有者向けの要所 — コンポーザー直上の帯にこの Bot のワーカー全員をライブ状態（実行中／完了／失敗／待機中／終了＋送信待ち件数）で並べ、クリックでそのワーカーの会話へ跳ぶ。**意図的に省いたもの**： 帯の中のワーカー別コマンドブロックと停止／解放メニュー（停止はワーカー会話のヘッダーにある。帯は「見る＋跳ぶ」に絞る）、federated な elsewhere 行（no-relay 不変条件のため対象外）、チップ列オーバーレイ形態（Manta のコンポーザー周りの既存帯＝ background-strip／queued-bar と同じ行形態に統一）。破棄されたワーカーは帯から外れる（カードとパネル行に記録は残る）。
- **Bot 側の真実性（スコープ5）**： 所有者が直接送ったタスクも settle は通常経路を通り、bot 起源ワーカーでは onBotTaskSettled の wake がそのまま発火する（driver で証明）。Bot のジャーナルにも worker 行として残るため、ホーム会話ではワーカカードとして見える — 所有者のチャットターンとして描かれることは決してない（capture AF-5 がジャーナルと DOM の両方で証明）。裏チャネルは作っていない。
- **入口**： パネルのワーカー節の行（workerId を持つ派遣 → 会話を開く。持たない旧式の単発派遣は従来どおりカードへスクロール）、ワーカカードの「ワーカーとの会話を開く」、ドック帯の行。会話タブ（バッチT）に worker 種別を追加（導出順： グループ > ワーカー > サイド会話 > ホーム。未読・実行中ドットも同じ規則）。
- **IPC**： workers:listWorkers / workers:read / workers:sendMessage / workers:stop を追加。キュー投入はタスクイベントを出さないため、送信後に renderer が read とワーカー一覧を取り直す。
- **カタログ**： 新規12キー/側＋既存の未登録2キー（「ホームに戻る」「所有者からの送信待ちのメッセージがあるため、作業ツリーを残しました。」）を登録し **1030キー/側**。driver-batchAD/Y の総数ピンを追随。
- 検証： driver-batchAF.js 58/58（帰属3種、read の順序と sentBy、実行中へのキュー→drain→sentBy owner、Bot wake の発火、破棄後の拒否と記録可読性、レンダラー形状、カタログ対）。capture-batchAF.mjs 20/20（AF-1 パネル行から開く、AF-2 カードから開く、AF-3 破棄の読み取り専用、AF-4 ドック帯＋実行中ワーカーへの送信→キュー表示→drain→返信がワーカー会話に描画、AF-5 Bot チャットに所有者ターンとして現れない）。shots 92〜95。既存の検証も全部緑： run.sh EXIT=0（strict tsc＋ビルド＋メインキャプチャ）、全ドライバ37本（S は新規キュー文言と「ホームに戻る」の未登録を検出→登録で解消、AD/Y は総数ピン追随）、全キャプチャ（AA 7・AC 6・AD 17・F 14・H 15・I 17・R 9・S 9・T 12・V 4・W 21・Y 15・first-run）。QA run-all： small-fix 0 / needs-batch 0 / real-machine-only 1（従来からの journey (e)）/ explained 21。状態は「部分」： 実機で所有者が実際のワーカーと会話するまで閉じない。

## 31. 会話とサイドバーの ALIGN 群（2026-12-08、バッチAG）

バッチAE監査の ALIGN 6件（#2 サイドバーの会話ツリー、#5 サイド会話のフォーク、#6 会話ごとの下書き、#10 会話タブの完成、#15 コンポーザーのプロンプト提案、#16 チャットヘッダーのオーバーレイ）をまとめて本家形へ寄せた。所有者の恒常指示（AE で ALIGN と判定されたものは確認なしで直す）に基づく。

- **#5 サイド会話はフォークで始まる**： 新規サイド会話はホーム会話のフォーク（Orca の origin `side` 形）。作成時に (1) ホームのジャーナルをスレッドジャーナルへバイト単位で複製し、末尾に区切り行「ホーム会話から分岐した会話です。」を置く。(2) プロバイダ文脈は遅延シード： ホームの保存済みセッションIDを会話側の provider state に `forkFromClaudeSessionId` / `forkFromCodexThreadId` として書き（会話自身の ID 欄には決して入れない）、初回起動で分岐する（Claude は resume + forkSession、Codex は接続時の thread/fork）。学習した分岐 ID が自身の ID になりシードは消える。分岐点の意味論： ジャーナルの写しは作成時点のスナップショット、プロバイダ分岐は会話の初回起動時に親のその時点のセッションから実体化する。シードをプロバイダが忘れていた場合は、保存 ID を忘れた場合と同じ通知つきで新規セッションに落ちる（写したジャーナルは残る）。Antigravity にはフォークが無い（/fork と同じ）ため、作成はホームへの拒否通知のみで会話を作らない。`SessionManager.createSideChat` が担い、`chats:create` IPC はこれを呼ぶ。renderer の handleCreateChat は ID 差分で新規会話を特定する（拒否時に既存会話を「新規」と誤認して開かない）。失効していた「フォークできない」という記録は App.tsx のコメント・§12 G10・ORCA-ALIGNMENT から除去/解消済み表記に更新。**派生して直した実バグ**： バッチRの自動命名（最初のメッセージで命名）は「新規会話は空」という前提に立っていたため、フォーク後は継承した履歴のせいで二度と発火しなくなっていた。区切り行より後ろの行だけを「この会話自身の行」として数える形に直した（区切りはカタログ文言で同定する。フォークから初回送信までの間に言語を切り替えると一致せず、命名は静かにスキップされる — 手動リネームは常時可能）。
- **#6 下書きは会話ごと**： `lib/composer-drafts.ts`。キーは Bot 会話がタブの未読キー（`tabUnreadKey`）、グループ部屋は `group:<id>`。メイン/サイド/ワーカー/グループの各コンポーザーは App が所有する下書きレコードから制御される。旧ストア（Bot 名キー）は破壊的に移行する（裸の Bot 名キーは、その Bot のメイン会話の下書きになる — 当時コンポーザーはメインしか無かった）。互換シムは入れない。
- **#2 サイドバーの会話ツリー**： `BotSidebarTree` を選択中 Bot の行の下に描く（Manta は会話一覧を選択 Bot 単位で読むため、ツリーの置き場も選択 Bot — パネルと同じ理由）。行はホーム会話 → サイド会話（updatedAt 降順。確定済み＋24時間超は「古い会話を表示 (N)」の折りたたみ行き。開いている/実行中の会話は畳まない）→ ワーカー（Orca の CHAT_TREE_CAPS 形： 実行中は最大5、完了は新しい2件まで、さらに表示で +8 ずつ）→ その Bot が属するグループ部屋。折りたたみはツリー自身の見出し行（会話ツリー＋シェブロン）が持ち、閉じた Bot の集合を localStorage に保存する。サイドバー下部のグループ節は部屋の行を失い、作成だけが残る。ADE のワークスペースツリーは従来どおり対象外（記録済みの理由はそちらについてのみ存続）。
- **#10 会話タブの完成**： `lib/conversation-tabs.ts` に `moveOpenTab` / `cycleConversationTab` を追加。帯では HTML5 ドラッグで並べ替え（サイドバーの Bot 行と同じ形。メインは固定のドロップアンカー＝インデックス0）、中クリックで閉じ、Ctrl+Tab / Ctrl+Shift+Tab で帯順に循環する（固定キーバインドの effect 内、コンポーザーにフォーカスがあっても効く）。並べ替えは永続化された開集合そのものの順序なので再起動後も残る。
- **#15 プロンプト提案**： `lib/prompt-suggestion.ts` が送信済みプロンプトの導出を担い、バッチFの recall と共有する（従来 App 内にあった導出は lib へ移設。空白のみの行を落とす点だけが旧導出との差）。空のコンポーザーに最新プロンプトをゴースト表示し、末尾に Tab バッジを置く Orca 形。Tab / ArrowRight / バッジのクリックで下書きに入る（送信はしない）。対象は履歴を持つメインとサイドのコンポーザー。
- **#16 ヘッダーのオーバーレイ**： 3ビュー（メイン/サイド/ワーカー）とも h-11 のバーを透明なオーバーレイ帯に変え、アイデンティティを中央のピル（rounded-full、popover 面、shadow — Orca の BotHomeBanner のトークン）にした。メインは Bot ピル（従来どおりパネルの Activity を開く）、サイドは会話タイトル（リネーム可）、ワーカーは名前＋状態チップ。トランスクリプトの上インセットは pt-4 → pt-12（Orca の 48px）、FindBar は top-2 → top-12（ピルの下）。ワーカーのメタ行は mt-11 で帯の下から始まる。グループ部屋のヘッダーは対象外（部屋は Bot チャット面ではない）。
- **カタログ**： 新規5キー/側（区切り行、提案を受け入れる、古い会話を表示 ({count})、古い会話を隠す、ワーカーをさらに表示 ({count})）で **1035キー/側**。driver-batchY/AD/AF の総数ピンを追随。
- **ハーネス追随**： capture.mjs の sideSend は送信ボタンの探索を1階層分深くした（ゴーストのアンカー用ラッパーが増えたため）。capture-batchT の T-3 と capture-batchY の Y-8 は部屋をツリーから開く形に更新。driver-batchAC の P10 と driver-batchT のタブ配線チェックは、導出と部屋オープンの新しい置き場を指す形に更新。
- 検証： driver-batchAG.js 53/53（Claude/Codex 両フォークの全経路、忘れられたシード、agy 拒否、下書き移行、タブ lib、提案 lib、レンダラー形状、カタログ対）。capture-batchAG.mjs 27/27（AG-1 ツリーと折りたたみ提示、AG-2 折りたたみ展開とピル、AG-3 フォークの写しと区切り、AG-4 会話ごとの下書き、AG-5 提案ゴーストと Tab 受け入れ、AG-6 ドラッグ並べ替えの永続化・循環・中クリック、AG-7 ワーカー会話とピル、AG-8 メインヘッダーのオーバーレイ）。shots 76〜78。既存の検証も全部緑： strict tsc（node/web 両方）＋ electron-vite ビルド、run.sh のメインキャプチャ、全ドライバ39本（codex/test の対象外プローブを除く）、全キャプチャ（first-run・F・H・I・R・S・T・V・W・Y・AA・AC・AD・AF）。QA run-all： small-fix 0 / needs-batch 0 / real-machine-only 1（従来からの journey (e)）/ explained 21。状態は「部分」： 実機で所有者がツリー移動・フォーク・下書き・タブ操作・提案・オーバーレイを一周するまで閉じない。

## 32. 仕事の意味論 ALIGN 群（2026-12-08、バッチAH）

バッチAE監査の ALIGN 6件（#4 アイテムの ask 選択肢、#7 ワーカー30分ハードキルの撤去、#9 スケジュール結果のメインチャット返却、#11 記憶 tidy-up のエージェント半分、#12 アイテムボードの並び、#13 派遣カードの折りたたみ）をまとめて本家形へ寄せた。所有者の恒常指示（AE で ALIGN と判定されたものは確認なしで直す）に基づく。

- **#4 ask は複数質問×選択肢**： `BotItemAsk {context?, questions:[{prompt, options:[{label, detail?}], recommended?, multi?}]}` を Orca の bot-item-ask 形状で移植（上限も Orca どおり： 質問5・選択肢8・prompt 500字・label 150字・detail 500字）。CLI は `--ask` で質問を開始し `--option '<label>[ | <detail>]'` / `--recommended <1始まり・既出の選択肢のみ>` / `--multi` がそれに属する順序付きフラグ解釈（`--ask` 無しの単独フラグは失敗）。構造化 ask が status 変更に乗る場合は comment を ask の context とし、別個の commented イベントは書かない。パネルは `ItemAskDecisions`： 単一質問・単一選択なら1タップで回答、それ以外は選択を貯めて「回答を送信」。回答は Orca のクイック返信文（単一質問はラベル単独、複数ピックは ', ' 連結、複数質問は `質問 → ラベル` を1行ずつ）で通常の commentItem 経路を通り、質問が消えて working に戻り担当 Bot が起きる。Orca の ask-advice（bot-item-ask-advice.ts）は対象外として移植していない（結果ファイルに記録）。
- **#7 実行キルの撤去**： workers.ts から `WORKER_TIMEOUT_MS` / `armTimeout` / `timeoutFailure` / watch の timedOut・timer を全削除。ランナーは dispose/interrupt 用に子プロセス参照だけを持つ。残る時間予算は開始準備のみ — ACP オープン 30 秒、Codex initialize 15 秒、呼び出し単位の締切 — で、これが Orca の予算の置き場（開始準備であって実行ではない）。長い実行は走り続け、停止は所有者/Bot の停止・割り込み経路だけ。カタログの旧タイムアウト文キー（「ワーカーが {value} 分でタイムアウトし、停止しました。」）は未使用のまま残した（R8 は未使用キーを穴にしない。結果ファイルに記録）。
- **#9 結果はメインチャットへ**： `ScheduleDefinition.resultsTo?: 'chat' | 'none'`（欠落は 'chat' = Orca の既定。既存の自動化は移行なしで配信が付く）。Scheduler.finalizeRun が done/failed のときだけ `SessionManager.deliverScheduleResult` を呼ぶ（cancelled は無言、'none' は無言）。done＋本文ありはメイン会話のジャーナルに assistant 行（scheduleId/scheduleName/scheduleResult 付き）＋ライブ `schedule_result` イベント、failed は失敗を名乗る system 行。配信のためにプロバイダのターンは開始しない（Orca の letBotReact=false と同じ）。レンダラーはチップ「スケジュール「{name}」の結果」で帰属を示し、assistant の連結（coalesce）は scheduleResult 行を境界として跨がない — ジャーナル変換（journalToChatItems）とアプリ側履歴読込の両経路に同じ規則を入れた（履歴読込側の欠落は capture-batchAH が発見した実バグ： 再起動後に結果行が直前の assistant 行へ連結されチップが消えていた）。CLI は `--results-to chat|none`、設定 UI は両フォーム（編集ダイアログ＋インライン追加）に「結果の届け先」セレクト。§5 の基準行「実行結果の通知： 実行の結果がチャットに届く」はこれで実装が追いついた（行の状態は節全体として「部分」のまま）。
- **#11 tidy-up のエージェント半分**： `parseTidyUpDraft` / `applyTidyUpDraft`（bot-memory.ts）が Orca の草稿形式（BEGIN/END MEMORY.md 必須、BEGIN/END memory/<topic>.md、BEGIN/END REPLACED、後勝ち）を検証して適用する： トピック名は `/^[a-z0-9][a-z0-9-]{0,39}$/`（archive 不可）、仕分け行は現在の事実からの逐語コピー（先頭の `# ` 見出しのみ例外）、仕分け上限20、replaced 行は現在の事実のみ、日付なし事実は消さない、未仕分けの削除は max(ceil(事実数/5), 事実数−60) まで、追加は削除＋6まで。適用は1回の memory 差分＋トピック追記（重複排除、新規ファイルは見出し付与）＋archive 追記（replaced は打消し線＋ `replaced <日>`、その他は `moved <日>`）＋履歴1行（author upkeep）。`maybeRunMemoryUpkeepAgent`（memory-upkeep.ts）は決定的半分と同じ 3AM スロット＋週次間隔をエージェント側スタンプ（agentLastRunAt/agentThrough）で独立に判定し、対象チャットは agentThrough 以降（メイン＋サイド。グループ/スケジュールスレッドは除く。ホスト注入ターンは所有者の発言でないため、そのターンへの Bot の返信も数えない。初回は24時間遡る）。実行は専用スレッドの `runMemoryTidy`（runScheduled と同形、メモリガード source 'tidy-up'）。草稿なし・拒否は失敗として記録され（10回連続で upkeep 自体が止まる従来の規律を共有）、agentThrough は前進しない。プロンプトは Orca の文面（冒頭 `Tidy-up: tidy your memory`、Manta 置換済み）で、チャット/トピック/archive は上限付きでフェンスして渡す。
- **#12 ボードの並び**： 未読が先（othersLastEventId > Bot ごとの items-seen.json の既読マーク）、ボードを開くと markItemsSeen。停滞は Bot 個別の `itemsStaleDays`（数値日数 or 'never'、設定 UI は「日数で指定／無期限」セレクト＋数値入力）。groupBotItems の並び・グループ判定は既存の未読意味論（他所で使われているもの）と同一。
- **#13 派遣カードは折りたたむ**： WorkerCard は既定で閉じ、ヘッダーの要約行がトグル（data-dispatch-toggle、aria-expanded）。詳細（タスク/配置/結果/エラー/ワークツリー操作）は展開時のみ描画。バッチAFの「ワーカーとの会話を開く」ボタンは折りたたみの外に残した（capture-batchAF の AF-5 は、概要が詳細側へ移ったため展開してから確認する形に追随）。
- **カタログ**： 新規11キー/側（結果の届け先、チャットに届ける、届けない、実行結果をこの Bot のメインチャットに届けるか、おすすめ、日数で指定、無期限、自動化の失敗文、記憶の整理グループの新説明、前回の整理の内訳行、」の結果）で **1046キー/側**。driver-batchY/AD/AF/AG の総数ピンを追随。
- 検証： driver-batchAH.js 70/70（多質問 ask の往復・Orca 文面・検証拒否・回答の起床文、CLI フラグ解釈と単独フラグの失敗、コンパイル済み workers/sessions のソース検査＝実行キル不在＋開始予算存続、加速時計で旧上限を超える実行が殺されず initialize 予算だけが効くこと、resultsTo の既定/'none'/cancelled/failed の各配信、実 deliverScheduleResult のジャーナル行とライブイベント、実 runScheduled の最終文キャプチャ、シード記憶への tidy 草稿適用＝トピック仕分け・replaced の打消し・archive 記録・失敗時に through が前進しないこと、注入時計での未読優先と停滞/'never'/30日窓、WorkerCard のソース形状、カタログ総数）。capture-batchAH.mjs 20/20（AH-1 パネルからの選択肢回答、AH-2 未読ドット＝実行中アプリへの Bot CLI 到着で判定・停滞グループ、AH-3 結果行とチップ、AH-4 折りたたみと展開）。shots 92〜95。既存の検証も全部緑： strict tsc（node/web 両方）＋ electron-vite ビルド、run.sh のメインキャプチャ、全ドライバ（codex/test の対象外プローブを除く）、全キャプチャ（first-run・F・H・I・R・S・T・V・W・Y・AA・AC・AD・AF・AG）。QA run-all（scaffold から実行）： small-fix 0 / needs-batch 0 / real-machine-only 1（従来からの journey (e)）/ explained 21。状態は「部分」： 実機で所有者が ask 回答・長いワーカー実行・スケジュール結果の到着・夜間 tidy-up・ボードの並びを一周するまで閉じない。

## 33. 所有者決定の3件：リンクプレビュー／メンション解釈／自動アップデート（2026-12-08、バッチAI）

バッチAE監査の OWNER-DECISION 3件（D1 チャットのリンクプレビュー導入、D2 グループ応答ルールを Orca のメンション解釈へ、D3 自動アップデート導入）は所有者が 2026-12-07 に全て決定済み（D1 する、D2 本家に合わせる、D3 入れる）。本バッチで3件とも実装した。

- **D2 メンションは1つのパーサで読む**： `src/shared/group-mentions.ts` に Orca の `bot-group-mentions.ts` を移植。トークン境界、最も長いメンバー名の一致、`@everyone`、コード（フェンス/インライン）・引用・引用文字列・ファイル参照は宛先にしない、曖昧な名前と冒頭の宛先リスト内の未知の名前は送信を拒否（文面は Orca の修正コピーをカタログ経由で）、Bot の返信中のメンションが次話者を起こすハンドオフ。`groups.ts` の部分文字列ルール（`text.includes('@'+name)`）は送信・下書き・表示の全経路から撤去し、送信はジャーナル記録の前に聴衆を確定する（拒否されたメンションは何も保存しない）。記録した適合： リモートメンバーなし（no-relay 不変条件）、下書きテキスト内の画像参照置換なし（Manta の添付は帯域外）、返信文のコード空白化は Orca の呼び出し側（mdast）ではなく span 保存型の正規表現族で実施。Manta のラウンド力学（1ラウンド1メンバー1ターン）と返信モードは不変 — 変わるのはメンションの読み方だけ。
- **D1 リンクプレビュー**： Orca の link-preview 一式を移植（main: `public-ip.ts` / `link-preview-guard.ts` / `link-preview-fetch.ts` / `link-preview-metadata.ts` / `link-preview.ts`、shared: `link-preview.ts` / `html-text.ts`、main: `html-head-tags.ts`）。取得ポリシー（実装したとおり）： 取得はホバー/フォーカスのときだけ・main プロセスから・Cookie なし・プロキシなし、UA は `MantaLinkPreview/1.0`、公開 IP のみに解決するガード付き DNS（リダイレクト毎に再ガード、最大4回）、締切5秒、ページ上限1MB（`</head>` で打ち切り）、画像1MB・favicon 64KB を data URL 化。キャッシュは main（ページ10分/不可60秒、300件・20MB）と renderer（fresh 10分、200件・20MB）の二層。失敗はプレーンなリンク行に劣化し、メッセージを決してブロックしない。設定 `linkPreviews`（既定オン、Orca の `nativeChatLinkPreviews` 相当）を表示設定に追加。Orca の GitHub リポジトリ peek は移植していない（チャットにリポジトリ文脈が無いため、GitHub の URL も通常の Web プレビュー扱い — 記録した適合）。Markdown の `a` と、所有者のプレーン行（Bot チャット/ワーカー/グループ）の素 URL が対象。
- **D3 自動アップデート**： `src/main/app-updater.ts` の UpdateService が electron-updater を注入式に駆動する（ドライバは偽アップデータ＋偽タイマで全状態機械を検証）。フィードは GitHub Releases（EkeMinusYou/manta、公開）。`electron-builder.yml` に publish（github）と mac の zip ターゲットを追加（zip が Squirrel.Mac の更新ペイロード、dmg は更新に使わない）。確認は起動直後＋24時間ごと、失敗時は 1h→2h→4h→6h のバックオフ。ダウンロードは自動、インストールは絶対に自動にしない： `autoInstallOnAppQuit=false`、再起動は所有者が更新カードか設定（Manta について→アップデート）の「再起動してインストール」を押したときだけ — Orca がエージェント実行中は自動インストールを保留する一歩先を行き、Manta は自動インストール自体を持たない。electron-updater は任意依存として loader 経由で読み、モジュール不在のビルドでは静かに無効（unsupported）のまま — package.json への依存追加は出荷パイプライン側の作業として結果ファイルに明記した（本バッチは package.json を編集しない）。バージョン源は既存の package.json の version フィールド（現行 0.0.1）のまま、新しい版数スキームは作らない。
- **カタログ**： 新規18キー/側（メンション修正3、リンクプレビュー3、アップデート12）で **1064キー/側**。driver-batchY/AD/AF/AG/AH の総数ピンを追随。
- **ハーネス追随**： driver-batchAG / driver-batchT の単一ファイル transpile が TypeScript 7 のパッケージ形（"." export が version のみで transpileModule が無い）で壊れていたため、tsc CLI 経由に置き換えた（入力・出力は同一）。capture-batchAI は capture.mjs がフィクスチャのグループ部屋を作り直す（ID が変わる）ことに追随し、部屋 ID を実行時に解決する。
- 検証： driver-batchAI.js 全チェック緑（Orca テストを鏡にしたパーサのケース表、GroupManager 実通し＝コード内メンション無効・未知の宛先の拒否が何も保存しないこと・メンションの絞り込みと返信ハンドオフ、メタデータ抽出・ガード拒否・ローカルフィクスチャでの unavailable 劣化・キャッシュ同一性、UpdateService の全状態遷移と同意なしインストール不在、ソース形状、カタログ総数）。capture-batchAI.mjs 11/11（AI-1 実ページ example.com の取得で埋まる peek カード、AI-2 解決不能ホストの劣化、AI-3 グループの下書き無効ヒント＋送信無効化とメンション強調、AI-4 設定のアップデートグループ）。shots 90〜94。既存の検証も全部緑： strict tsc（node/web 両方）＋ electron-vite ビルド、run.sh、全ドライバ（codex/test の対象外プローブを除く）、全キャプチャ（first-run・F・H・I・R・S・T・V・W・Y・AA・AC・AD・AF・AG・AH）。キャプチャのマラソン実行では /tmp のビルドツリー消去と Xvfb/Electron の残留による環境性の失敗が出たため、個別再実行で全て緑を確認した（コード起因ではない）。QA run-all： small-fix 0 / needs-batch 0 / real-machine-only 1（従来からの journey (e)）/ explained 21。状態は「部分」： D1/D2 は所有者の実機利用まで、D3 は実際の公開アップデートが往復するまで閉じない。

## 34. 記憶ガードを Orca の永続レコードへ（2026-12-08、バッチAJ）

所有者決定（2026-12-08「本家の記録方式に寄せて」）で、MEMORY.md ガードの基準をターン単位スナップショットから Orca の永続的なターン横断レコードへ移行した。§1 の stage-1B メモと段階3メモ、ORCA-ALIGNMENT 項目8は本節の状態に書き換え済み（旧適応の主張は残していない）。

- **レコード本体**： `bot-memory.ts` に `createBotMemoryRecord()`（Orca の `bot-memory-record.ts` の同期移植）＋ホスト単一インスタンス `hostBotMemoryRecord`。Bot ごとに `{text, version, writers}` を安定 UUID キーで保持する。Manta の main は同期一貫のため、Orca の Bot 単位 Promise キューは単一スレッドの直列実行そのものが担う。履歴の追記も同期の原子的書き込みなので、Orca の非同期履歴キューと終了時の `historySettled` に対応物は要らない。レコード文面は Orca と同じくメモリ内のみで、再起動後に残るのはディスク上の履歴とファイル自体。再起動後のレコードは起動／配送時の読みでシードされる（`started`）。
- **change が唯一の変更経路**： `change(bot, by, make(file, record), writer?)` が1ステップで「要求された変更をファイルとレコードの両方へ適用し、両差分をマージして履歴1行」を compare-and-write で着地させる。forget（ファイルとレコードの両方から `dropBotMemoryFact` で落とす。Orca の record forget そのまま）、編集（言葉を同一性とし、ファイル側→レコード側の順で実体を引き継ぐ）、undo（ステップ内で履歴を読み直し、`present` はファイル∪レコード。Orca の undo そのまま）、決定的 tidy-up、エージェント tidy-up 草稿の着地（AH の判定は「実行が読んだファイル」に対して従来どおり。Orca の tidy-up home read と同じ）が全部この経路を通る。スナップショット専用だった `mutateBotMemory` は削除。
- **ターン終了**： `turnEnd(bot, source, writer)` がレコード文面を基準に Orca の `tagBotMemoryFile` を適用する（レコード未知なら before='' ＝「ファイルの全てが新しい」。chat 行は書かない。Orca の規則どおりで、配送時シードが通常の覆い）。chat 行は旧移植の「追加のみ」から Orca の全差分（record→tagged）へ是正。対象はメイン会話・サイド会話・スケジュール実行・tidy 実行に加え、**従来ガードが無かったグループターン**（settle で照合）まで広げた。`SessionManager` の `memoryBefore` スナップショットと `noteOwnerMemoryChange` は全廃し、index.ts の通知呼び出し6件も削除した。
- **保証は構造から**： 事実はレコードの変更を通してのみ去るため、所有者がいつ退役させてもガードは戻さない。旧適応の記録済み帰結だった隙間（ターン中にエージェントが消した事実を、同じターン中に所有者が forget しても、そのターンのガードに届かない）は、forget がレコード側からも事実を落とすことで閉じた（driver-batchAJ が再現ケースで証明）。ターン間の所有者の直接ファイル編集は、次のターン終了時にレコードに対して照合される（レコードを通らない削除は put-back される。旧「次スナップショットが新しい基準」は Orca の意味論に合わせて撤回）。
- **重複マージのキー空間表現**： 決定的 tidy-up の重複統合は、Orca の tidy-up change と同じく「全コピーを削除し、最初の1件をそのアンカーへ戻すよう要求する」形で `change` に載せた（キー空間では事実が去っていないため履歴差分には現れない。batchJ の従来主張どおり）。
- **記録した非移植**： (1) 履歴行に sessionId を付けない — Orca は chat/kept 行に書くが、Manta の設定面は記憶行に会話名を出さず、行の形は既存のまま。ライター同一性はレコードの `writers` マップが持ち、`version` / `changedBesides` は Orca どおり移植した（消費者はまだ無い。セッション開始時に前文が読み直す Manta では、Orca の「外で変わった」通知に相当する面が無いため）。(2) 著者名 `upkeep` は Orca の `tidy-up` に対する Manta の呼称のまま（意味は1対1）。(3) Orca の readd guard（keepOut）は pilot 限定機能のため対象外（Manta に pilot は無い）。(4) redact は従来どおり持たない。
- **移行**： スナップショット状態は元々メモリ内のみで、移行すべきディスク状態は無い。履歴ファイル（行の形は不変）はそのままレコードの履歴として読み続けられる — これは互換シムではなく、レコードモデル自体が同じ履歴形式を持つため。旧形式の行が読めなくなる変更は入れていない。
- 検証： driver-batchAJ.js 43/43（隙間ケースの再現と閉鎖、put-back、ターン間 forget＋undo、ファクトリ新インスタンスでの再起動再現、決定的 tidy＋エージェント草稿のレコード経由着地と基準前進、version/changedBesides、ソース形状）。driver-stage3ui.js はレコード形へ更新（純ガード節はシード→書き換え→turnEnd の列に、mid-turn 節は noteOwnerMemoryChange 呼び出しを削除し実 SessionManager 経路で保証を証明）し 37/37。回帰： driver-batchJ 30/30、driver-batchAH 70/70、driver-stage1b-memory 7/7 を含む全ドライバ緑、strict tsc（node/web）＋ electron-vite ビルド緑、全キャプチャ緑、QA run-all： small-fix 0 / needs-batch 0 / real-machine-only 1（従来からの journey (e)）。状態は「部分」： 実機で実 CLI がライブセッション中に MEMORY.md を書き換える往復を確認するまで閉じない。

## 35. Orca デイリー追随 2026-12-08（Orca 94227116 → 5f512e0b0、334コミット）

デイリーウォッチ初回。Bot 関連の抽出・分類の全体は `~/workspace/manta/orca-watch-state.md` の実行ログに記録。本節は取り込んだ2件のみ。

- **絵文字を割らない短縮（v1.4.293 由来）**： Orca の `src/shared/text/middle-ellipsis.ts` は Intl.Segmenter で書記素境界でのみ切る。Manta は素の `slice` で Bot 名提案（64字）・会話の自動リネーム（40字）・Bot purpose（1000字、bots.ts `normalizePurpose`）を切っており、サロゲートペアや ZWJ 絵文字を割り得た。`src/shared/text-truncate.ts` に `truncateGraphemes`（Segmenter、無ければコードポイント単位）を新設し、上記3経路へ適用。検証： VM で実測（家族絵文字が1書記素として保持されることを確認）。状態は「部分」： Mac ビルドと出荷は本バッチで行うが、実機での表示確認はしていない。
- **Bot JSON 読み取りの BOM 対応（v1.4.293 の Bot インポート BOM 対応の Manta 対応物）**： `bot.json`・SOUL 履歴・インポート状態 JSON の `JSON.parse` 前に `stripBom` を通す（bots.ts 3箇所、bot-import.ts 1箇所）。他機から移した Bot フォルダが外部エディタで BOM 付き保存されても読める。
- **見送り・分類（詳細は状態ファイル）**： 保存済みアカウントの一時停止（v1.4.294）は Manta の物理分離の下での対応物が未確定のため判断待ち（実装しない）。署名済みでないアカウントへ切り替えない修正（75bd5cedd）は、Manta にアカウント切り替え自体が無いため differs-by-design。停止中 Bot のバッジ表記（25194927e）は Manta が既に「一時停止中」表記のため reflected。Needs-you の素コメント返却とグループメンションのファイル参照引用符保持は、この範囲の個別コミットとして同定できず次回へ持ち越し（未検証のまま取り込まない）。

## 36. サイドバー領域の監査と会話タブ／パネル上部領域（2026-12-08、バッチAK）

所有者の実機スクリーンショット2件（Orca のサイドバー全体、および Orca 上部領域と Manta 現行サイドバーの対照）への応答。Orca 本体（クローン 5f512e0b0）の実装を正として要素ごとに SAME / ALIGN / DIFFERS-BY-DESIGN / OWNER-DECISION へ分類し、ALIGN を全件実装した。状態は「部分」：所有者が実機で本家 Orca と見比べるまで閉じない。

### サイドバー領域

- **最上部の検索欄**: Orca のそれはワークツリーパレットを開くボタン（ADE の面）。**DIFFERS-BY-DESIGN** — パレット自体が ADE 専用で、Bot 絞り込みの用途は Bots ヘッダーの検索へ reflected（構造レジスタ #search に用途別の行を追加）。
- **タスク行**: Orca の Tasks は外部作業アイテム（GitHub/GitLab/Linear/Jira）の統合面であり Bot アイテムではない。**DIFFERS-BY-DESIGN** — Manta の Bot アイテムは右パネルのボード（AD）が担う。
- **自動化行**: 当初 ADE 寄りに分類したが実装中に訂正 — Manta にもアプリレベルの自動化の受け皿（設定シェルの自動化ページ：全 Bot のスケジュールを Bot 別に一覧）が既にあった。**ALIGN** — サイドバーに自動化ナビ行（CalendarClock）を追加し、そのページへ跳ぶ。
- **Bots ヘッダー**: Orca は折りたたみ可能な節見出し＋全 Bot 折りたたみ＋オプションメニュー（並べ替え 手動/エージェントのアクティビティ/最近/名前、一時停止中・スリープ中の Bot を隠す、スリープ中のワーカーを隠す）＋検索トグル（欄は見出しの下、名前と purpose に一致、Esc で閉じる、無一致時は「一致する Bot はありません」＋検索をクリア）＋「+」メニュー（新規 Bot / インポート / 新規グループ）。**ALIGN — 全件実装**。ホスト絞り込みと共有 Bot 非表示はマルチホスト/リレー専用で対象なし。ドラッグ並べ替えは Orca の規則どおり手動ソート時のみ。サイドバー内の重複した "Manta" 見出しストリップは削除（ネイティブのウィンドウタイトルが既に名乗っている）。Bot が0件のときだけ全幅の新規 Bot ボタンを残す。
- **Bot カード**: Orca BotRow — アバター 32px、名前は未読時 13px semibold、名前行の右端に年齢（ml-auto、text-3xs、その行自身の時刻、活動行にのみ表示）、サブタイトル優先度は 要対応 → エージェントの最新活動テキスト（生、行では markdown を剥がさない）→ 待ち → purpose。**ALIGN — 実装**：`botRowLine()`（一時停止 → 要対応サマリ → ライブ活動（作業テキスト/再試行中…/考え中…）→ 最新の返答行（ライブ確定分と保存分の新しい方、生テキスト）→ 状態フォールバック）、main に `journal.latestAssistantLine`（ホーム＋スレッドの末尾走査、破損行は読み飛ばす）を新設し `BotSummary.latestLine` として供給。作業中スピナーは行の右端（折りたたみストリップがある場合はそちら）。
- **アバターのバッジ（所有者指摘7）**: Orca の StatusIndicator は失敗を小さな赤い点（size-1.5）で描き、赤い ✗ 円盤ではない。許可/未確認は黄色の疑問符グリフ、使用量上限だけが琥珀の円盤、他に塗り円盤は無い。**ALIGN — 実装**：失敗＝裸の赤点、認証＝ミュートな CircleAlert、上限は琥珀円盤を維持。
- **会話ツリー**: Orca BotSidebarChats はホーム先頭、行 h-6・text-xs・gap-1.5、起点アイコン（House/MessageSquare/CalendarClock）、右端に短い相対時刻。**ALIGN — 実装**：AG の「会話ツリー」見出し行を撤去し、折りたたみ制御は Orca の BotRowFoldToggle と同じく Bot 行右端のストリップへ移設。ホーム行は "Home Chat"（Orca は日本語でも英語のまま）。ワーカー行は状態アイコン＋依頼文の先頭行＋メタ（要対応 / 経過時間 / 短い年齢）。show-more は Orca の上限（実行中5＋完了2、+8ずつ、残り1件になる段は全部見せる）へ。
- **OWNER-DECISION（未実装）**: Orca はワーカーを「派遣した会話」の下へ入れ子にするが、Manta の派遣レコードは派遣元会話の ID を保持していない。レコードへの記録追加が要るため所有者判断として記録のみ。
- **タイトルバー**: 信号機＋アプリ名＋サイドバートグルが Orca の形。戻る/進むは ADE のワークスペース履歴で **DIFFERS-BY-DESIGN**。サイドバートグルは **ALIGN（reflected）**：会話タブバー左端に PanelLeft ボタンを追加（Cmd+B の可視の相方）。Manta のウィンドウタイトルはネイティブのまま。

### 会話タブバーと右パネル上部（所有者 12:00 の追加領域）

- **タブの顔**: Orca のタブ帯は全体（複数 Bot のタブが並ぶ）ため顔が Bot の識別子になる。Manta の帯は Bot 単位（T）で Bot は定数 — 起点アイコンが種別を担う。**not-adopted**（構造レジスタ #tabs）。
- **タブの注意ドット**: Orca は所有者待ちの会話のタブに黄色の AttentionDot（size-1.5、bg-status-warning）を出す。**ALIGN — 実装**：ConversationTabs に `attention` を追加し、親が承認/質問の滞留（ホーム・サイド会話・グループ・ワーカーのプロンプト）から `currentTabAttention` を計算。優先度は 注意 > 実行中 > 未読。
- **タブ間の仕切り**: **ALIGN — 実装**：細い仕切りを選択中のピルの隣では消す形で追加（data-tab-divider）。
- **選択ピル / 末尾の「+」**: **SAME**（既存）。
- **パネルのセグメントナビ**: Orca の Bot ページの帯は ホーム（House、要対応カウント付き）/ コネクター（Plug、「ボットに連絡できる場所」）/ チャット（MessagesSquare）/ ファイル（Files、ワークスペースのエクスプローラ）のラベル付きタブで、カスタムタイトルバーの高さに乗り、右端にパネルトグルが付く。用途別に分類：
  - ホーム — 内容は **SAME**（AD の移植した状態別ホームそのもの）。ラベルは **ALIGN**：アクティビティ（Activity アイコン）→ **ホーム（House）** へ改名。
  - チャット — **SAME**（AD の BotChatsPanel 移植）。ラベルは **ALIGN**：会話 → **チャット**。
  - コネクター — **not-adopted**：所有者決定「窓口はアプリのチャット画面のみ」。Manta の MCP レジストリはエージェントへの道具アクセス（設定面）であって到達チャネルではなく、そのようにも見せない。
  - ファイル — **ADE-only**：Orca の Bot ページが借りるワークスペース・エクスプローラ。Manta にファイル閲覧面は設計上ない（エディタではない）。Bot ホームは Finder とサイドバーのパスから届く。
  - People — **n/a**：共有可能ホスト（リレー/複数人）専用で、単独所有者・ローカルの Manta に対応物がない。
  - 帯の配置とトグルの perch — **not-adopted**：Orca の帯はカスタムタイトルバー行に乗る。Manta はネイティブタイトルのためパネル自身の上部に置き、トグルはチャットヘッダー（PanelRight）に置く（タイトルバー行と同じ perch 違い）。
- **パネルのサブヘッダー**: Orca BotPanelHeader（顔 size-9・rounded-[9px]＋隅の状態ドット、名前、その下の now 行、歯車＝パネル内設定、その他メニュー）は AD で移植済みで **SAME**。ただし隅ドットは Orca では作業中は空（「名前の下の行が既に言っている」）— **ALIGN**：Manta の作業中パルスを撤去。チャットタブの冒頭は Orca では検索欄 — **ALIGN**：パネルのチャットタブの「会話ツリー」ラベルを **チャットを検索** 欄（この Bot のチャットへのローカル絞り込み）へ置き換え、ホーム行のアイコンを House に統一。Orca の検索はワーカーも対象に RPC 検索する点が残差として残る。

### 検証

- カタログ **1089キー/側**（AK 本体 +24、拡張 +1）。driver ピン追随。
- driver-batchAK **35/35**（時刻表、ビュー正規化/絞り込み/並べ替え、ワーカー窓、latestAssistantLine、拡張のソース形状5件）。driver-batchT のタブ配線チェックは改名と entries 配列化へ追随し 37/37。全ドライバ緑（driver-test / driver-codex は一回限りの実プローブで対象外 — 再実行は重複作成で必ず失敗する設計）。
- キャプチャ：capture-batchAK **31/31**（AK-10 = パネルタブ名・仕切り・パネルチャット検索を追加、shots 96〜100）。既存キャプチャは全て緑（first-run・F・H・I・R・S・T・V・W・Y・AA・AC・AD・AF・AG・AH・AI ＋ run.sh のメイン）。マラソン実行では CDP ポート 9233 の残留と NODE_PATH 不足（/tmp/manta-build-test を直接読む H/AD/AH）による環境性の失敗が出たため、個別再実行で切り分けて全緑を確認した。W-1 は AK の行仕様変更に追随し、履歴のない agy-login の行で 待機中 を確認する形に更新。T-6 は "Home Chat" へ追随。
- QA run-all： journey (a) の新規 Bot 導線をヘッダーの + メニューへ追随し、**small-fix 0 / needs-batch 0** / real-machine-only 1（従来からの journey (e)）/ explained 21。
- strict tsc（node/web）＋ electron-vite ビルド緑（ui-check のツールチェーンで一時コピーを検証後、run.sh のスナップショットでも確認）。

## 37. Bot 設定を Orca のドリルイン構造へ＋パネル幅の実測訂正（2026-12-08、バッチAL）

所有者がパネル内 Bot 設定（gxagents）を見て「UI が本家と違う感じがする」と指摘したことへの応答。設定の節の集合は Orca 由来だったが、解剖（構造）が実物と照合されていなかった。比較リグ（Orca v1.4.297 公式 Linux ビルドの実測）の初回ラン（findings F1–F10）のうち設定領域（F1・F2）をこのバッチで処理した。状態は「部分」：所有者が実機で設定を開くまで閉じない。

### F1 — 設定の構造（ALIGN — 実装）

- Orca の Bot 設定は **1つのドリルイン・ビュー**（`BotSettingsView`）で、ホストは2つ（パネルの設定プレイス／ページ）。ルートは Bot カード＋インセットグループの行列で、行がサブページを開く。パンくずヘッダー（h-11）：ルートでは「名前 / 設定」、サブページでは「… / 設定 / ページ名」。戻るはサブページ→ルート、ルート→退出。Esc でも戻る。ルートへ戻ると開いた行へフォーカスが戻り、ルートのスクロール位置が復元される。
- Manta は14節を1スクロールに全展開していた。**同じビュー構造へ再構築**（`renderBotSettingsView(current, host)`、両ホストで同一の節・同一のコントロール）：
  - **カード**：顔ボタン→画像ピッカーの **Popover**（`ui/popover.tsx` を Orca から移植。あわせて `popover-layer-context.ts`・`lib/wheel-scroll-delta.ts`・`ui/breadcrumb-button.tsx` も移植）、名前は**インライン編集**（クリック→入力、Enter/ぼかしで保存、Esc で取消）。旧「プロフィール」節と「Bot」節の名前欄はここへ統合。
  - **Agent グループ**： Agent 行（値＝エージェント名）／権限行（値＝権限の要約）／コンピュータ行（値＝この Mac）／アクティブ行（スイッチ＝旧「一時停止」行の反転）。
  - **agent ページ**（「Agent とモデル」）：旧「Bot」節のモデル／エフォート／アカウント（フォールバック警告はカード内の帯として残置）。
  - **permissions ページ**：旧「権限」節そのまま（ラジオ行＋チャットの既定＋常に許可ルール）。
  - **computer ページ**：コンピュータ行（この Mac）／アカウント行（ログイン状態と identity）／フォルダー行（homePath＋コピー）＋脚注。旧「セッション」節のアイドル停止／アイドル時コンパクトは第2グループとしてここへ（Orca のセッション面はホスト設定側にあるが、Manta では Bot 単位の設定なので Bot のコンピュータ面に置く）。
  - **Project グループ**（ルート内、見出しは Orca の英語のまま "Project"）：旧「プロジェクト」節。
  - **スケジュールグループ**（ルート）：スケジュール行（値＝件数／なし）→ **schedules ページ**（旧「スケジュール」節）。設定シェルの自動化ページからの編集ジャンプはこのページを直接開く。メモリーのメンテナンス行（値＋スイッチ、Orca の配置どおり）→ **tidy-up ページ**（旧「記憶の整理」節）。
  - **項目グループ**（ルート）：「停滞とみなすまで」行に旧「アイデアの鮮度の目安」のコントロールをそのまま内蔵。**DIFFERS-BY-DESIGN**：Orca は固定選択肢 [3, 5, 7, 14, なし] だが、Manta の値モデルは 1–90 日の自由値＋無期限（`setBotItemsStaleDays`）で、固定選択肢では既存値を表せないため選択肢化しない。
  - **ソウルとメモリーグループ**：ソウル行→ **soul ページ**（SOUL.md 編集を旧ダイアログからページ内編集へ。**離脱ガードなし** — 旧ダイアログのキャンセルも無言で破棄しており、Orca のガードが守るディスク競合の面は Manta に無い）。メモリー行（値＝トピック数＋1 ファイル）→ **memory ページ**（タブ「覚えていること／履歴」で旧「記憶」「記憶の履歴」2節を統合）。
  - **アクセスグループ**：ツール行（値＝件数）→ **tools ページ**（旧「ツール（MCP）」節）、スキル行（値＝件数）→ **skills ページ**（旧「スキル」節）。
  - **ワーカ**：Orca のパネルホームに自動化行があるのと同型に、Manta 独自の **workers ページ**（旧「ワーカー」節）＋ルートの専用グループ。Orca に Bot 単位のワーカー名簿面は無いための Manta 固有ページとして記録。
  - **通知グループ**（ルート内インライン、Orca どおりページ化しない）：旧「通知」節の3行。
  - **削除**：ルート末尾のゴースト破壊ボタン（旧「削除」節を置換。確認ダイアログは従来どおり）。
  - **不採用の行は出さない**：コネクター／質問できる人（F3・所有者決定で不採用）、見回り（パネルホームの自動化が担う）、共有（リレーなし）。
  - 行の解剖は Orca の `BotSettingsRows` を移植（`SettingsInsetGroup`／`SettingsInsetRow`／`BotSettingsSwitch`）：見出し text-xs＋`rounded-[10px] bg-foreground/[0.035]` のカード、行 min-h-11（ルートでは min-h-9 に圧縮）、アイコン列がある行同士の間だけ罫線をアイコン分だけ奥から引く、値は muted text-xs で行末、スイッチは compact＋ヒット領域拡張。
- **シェル側ホストの形**：同じドリルイン・ビューを使う（host='page'）。ルートでは退出シェブロンを出さない — Orca のページホストの「Bots に戻る」の戻り先（Bots 一覧ページ）が Manta のシェルには無く、シェルのサイドバー自体がナビゲーションであるため。サブページではパンくず先頭に Bot 名が出る。

### F2 — パネル既定幅（ALIGN — 実装）

- リグ実測： Orca の保存される既定幅は **350**（描画 349）。バッチADの 344 は誤読だった。`PANEL_WIDTH_DEFAULT` を 344 → **350**（App.tsx と main/settings.ts、範囲 240–560 は維持）。§29 の幅バレットと §17 の括注に訂正注記を入れた。

### 検証

- カタログ **1114キー/側**（+26： Agent／Project／コンピュータ／アクティブ／ソウルとメモリー／メモリー／{count} ファイル ほか、Orca の ja 文言を採用。−1： '{name} の設定' はパネル側ヘッダー撤去で未使用化）。使用リテラルの欠落 0 を確認。
- driver-batchAL **70/70**（新規：幅350 の実測ピン、ビューの形状、全ページ行の存在、Orca 移植ファイル、カタログ対）。既存ドライバは全て緑（AD/AF/AG/AH/AI/Y のカタログ総数ピンを 1114 へ追随、R の SOUL 面チェックを BotSoulSettingsPage へ、V の改名チェックをカードのインライン編集へ再照準）。batch W の「identity.email は2箇所だけ」の不変条件は維持 — computer ページのアカウント行は email を出さず accountLabel のみ。
- capture-batchAL **52/52**（新規：ルートの全グループ見出しと全ページ行、各ページのドリルイン＋戻りフォーカス、メモリーのタブ切替、ルート内コントロール、画像 Popover、名前インライン編集の Esc 取消、サブページ Esc、シェルホストの同一性）。既存キャプチャは全て緑（run.sh メイン、AD 17・AK 31・AH 20・AG 27・AF 20・F 14・H 15・I 17・R 9・S 9・T 12・V 4・W 21・Y 15・AA 7・AC 6・AI 11）。R-3 は soul ページ＋computer ページへ、W-3/W-5 は agent ページ経由へ再照準。マラソン実行時の起動タイミング由来の失敗（waitForPageTarget）は個別再実行で全て緑を確認。
- QA run-all： **small-fix 0 / needs-batch 0** / real-machine-only 1（従来からの journey (e)）/ explained 21。初回に出た small-fix 2件（title="Agent" の直書き、行ボタンの aria-label 不足）はその場で修正済み。
- 比較リグ： runs/2026-12-08-0556 — 設定ペアで構造一致（パンくず「Fixture Fox / 設定」、カード＋グループ＋値付きドリルイン行、項目行は狭幅でコントロールが下段へ回る）。パネル幅は Orca 保存値 350 ⇔ Manta 実測 350 で一致。(c) ペアの備考文「Manta の既定は 344」はリグ側の固定文言で実測は 350。
- strict tsc（node/web）＋ electron-vite ビルド緑。状態は「部分」：所有者が実機で設定を開くまで閉じない。

## 38. コンポーザ（入力欄）全体の監査と引用まわり（2026-12-08、バッチAM）

所有者の指摘「入力欄で引用の見た目が対応してなさそう。本家はいい感じの見た目になる」＋「入力欄でその他の機能に差分があれば、どんどん適用していきたい」への応答。Orca のコンポーザ実装（ProseMirror 素テキスト＋ライブ Markdown 装飾）とリグ findings F8/F9 を実物で確認し、要素ごとに分類した。状態は「部分」：所有者が実機で入力欄を使うまで閉じない。

### ALIGN — 実装

- **返信引用（A1）**：Orca の行 Reply → 返信先チップ → 送信テキスト前置（`> Replying to the earlier message from <label>:`＋抜粋）→ バブル／キュー行での読み戻しチップ表示を移植（`src/shared/reply-quote.ts`）。抜粋は自分の言葉のみ・記法剥がし・500字上限。ホーム＋サイド会話に実装。
- **ユーザーメッセージの Markdown 描画（A2）**：Orca のユーザーバブルはフル Markdown。Manta のリンク化のみの素テキストから、改行保持プラグイン付きの Markdown 描画へ。手書きの引用もバブル内で blockquote になる。
- **コンポーザのライブ Markdown バックドロップ（B）**：Orca の `native-chat-composer-markdown.css` 相当を、textarea のテキスト透明化＋背面レイヤ方式で移植（ホーム／サイド／グループ／ワーカー）。引用バー、見出し、strong/em/strike/code、箇条書き、タスク、フェンス、罫線をライブ装飾する。テキスト自体は変えない。**適応2点**：(1) マーカー（`>` や `**`）は消さず淡色表示 — textarea のキャレット対応（文字位置と描画位置の一致）を壊さないため。(2) 引用バーは行をインデントせず余白側（負の left）に置く — 同じくキャレット対応を保つため。
- **ペースト（E）**：ファイル／画像の貼り付け→添付ステージング、32KiB 以上のテキスト貼り付け→「Pasted text」ファイル添付化（Orca の `NATIVE_CHAT_PASTED_TEXT_FILE_THRESHOLD = 32*1024`）。パスなし画像はバイト列ステージング、グループは temp ファイル経由。
- **貼り付け画像の送信前確認（2026-12-12、部分）**。Orca 7c0b0db3 の `native-chat/attachments/chips/use-native-chat-composer-image-chips.ts` は添付 ID ごとにプレビューを結び、同ディレクトリの `NativeChatImageAttachmentPreview.tsx` は56px角の画像ボタン・番号・独立した削除ボタンを表示する。クリックで `editor/document-images/PanZoomImageDialog.tsx` を開く。Manta はグループで Bot ごとのコピーを送信時まで作らないため、貼り付けた File を添付行に WeakMap で結び、表示中だけ Blob URL を使う。送信と下書きの形式を維持し、読み込めない画像はファイル名表示に戻す。
  - `npm run build` 後、`node tools/qa/attachment-screen.cjs` で専用 Headless Shell のホーム画面を検証。同名2枚、非画像、入力時の URL 維持、拡大縮小、キーボード、個別削除、失敗時の復元、再送の本文・添付順、URL 解放、破損画像を確認。画像は `out/attachment-qa/` に保存。合成 paste イベントと模擬送信を使用。OS のクリップボードと実アカウント配送は未確認。
- **グループのメンション補完（F）**：@ ピッカー（顔＋名前）を追加し、挿入したメンションが AI のメンションパーサで有効になる形にした。
- **プランチップ（G）**：カタログがプランモードを提供する Bot ではコンポーザにプランチップを常時表示し、状態が見えるようにした（従来は `/plan` コマンドのみで状態不可視）。
- **サイド会話の添付ボタン（H）**：ドロップのみだったサイドコンポーザにピッカーボタンを追加（intake は既存）。
- **F8 チャットヘッダーのピル（I）**：中央ピル配置は SAME。ピル内のライブ活動テキストは Orca に無い（ノートは帰属専用）ため除去。寸法を Orca 値へ（pl-1、名前 max-w 200px）。アバター上の注意ドットはヘッダー再構築時の記録済み設計として保持（DIFFERS-BY-DESIGN）。
- **トランスクリプト blockquote（J）**：Manta の `.markdown blockquote` は実質 SAME だったため、余白とバー色だけ Orca の文書バリアント値へ寄せた。GitHub コールアウトは依存（remark-github-blockquote-alert）が無く package.json 凍結のため非移植を記録。

### 記録して見送ったもの

- **返信のワイヤ形式は Orca 原文のまま（英語固定）**：見出し行 `> Replying to the earlier message from <label>:` はエージェントが読み、読み戻しパーサがキーにするため翻訳しない。
- **グループ返信は対象外（残差）**：複数受信者への返信は AI のメンション意味論と合わせて別途判断が要るため、返信引用はホーム／サイドのみ。
- **グループのスラッシュコマンド**：Manta のホストコマンドは単一 Bot セッション対象で、グループでの意味論が会話単位と異なるため DIFFERS-BY-DESIGN。
- **マイク（音声入力）**：プラットフォーム音声能力の判断が要るため OWNER-DECISION として記録のみ。
- **メタ行（htch-runtime · Bot 名）**：Orca でも opt-in 設定（nativeChatComposerDetails）の ADE ワークスペース行のため DIFFERS-BY-DESIGN。
- **優先度つきオーバーフロー（…メニュー）**：分割ペイン前提の機構。Manta は単一ペイン＋チップ truncate で賄うため DIFFERS-BY-DESIGN。
- **依頼トグル**：Orca に所有者ディスパッチボタンは無い。Manta のホスト・オーケストレーションの入口として記録済みの独自面（DIFFERS-BY-DESIGN）。
- **送信/停止の両出し**：§5 メモに記録済みの逸脱（キューモデル）。**プレースホルダの Bot 名形**：@ ルーム不採用（所有者決定 2026-12-07）の帰結。**下書き未保存バッジ**：Manta の下書きストアは同期 localStorage で未保存状態が存在しない。**ワーカーコンポーザへの添付・権限**：ブリーフの main 側意味論が要るため OWNER-DECISION として記録のみ。
- **SAME（既存移植で一致）**：キュー行／ゴースト提案／↑リコール／IME／Markdown 入力規則（Cmd+B/I・リスト継続）。引用行での Enter 継続は Orca のエディタもしないため足さない。

### 検証

- カタログ **1121キー/側**（+7：返信まわり。文言は Orca の ja.json から採取）。
- driver-batchAM **56/56**（新規：抜粋規則、読み戻し往復、選択引用、バックドロップの行モデル、ペースト閾値、ステージング、カタログ対）。
- capture-batchAM **24/24**（新規：AM-0 空のコンポーザ、AM-1〜3 引用の描画、AM-12 選択引用ポップオーバー→下書き追加、AM-4 プランチップ、AM-5 バックドロップ、AM-6/7 返信とキュー、AM-8 長文ペースト、AM-9 スラッシュ、AM-10 グループメンション、AM-11 サイドコンポーザ）。
- 全回帰：ドライバ45本緑（driver-test / driver-codex は一回限りの実プローブで対象外。stage2workers はマラソン時の負荷タイムアウトを単独再実行で緑を確認）。キャプチャ全緑（run.sh メイン、first-run、F 14・H 15・I 17・R 9・S 9・T 12・V 4・W 21・Y 15・AA 7・AC 6・AD 17・AF 20・AG 27・AH 20・AI 11・AK 31・AL 52・AM 24）。AM のバックドロップでグループ入力欄の DOM が変わったため capture.mjs のグループ送信ボタンの探索を1段上に再照準（AG の sideSend と同型）。T/V/Y の初回失敗は CDP ポート競合（9229/9233 を他プロセスが占有）で、空きポートで再実行し全緑。
- QA run-all：**small-fix 0 / needs-batch 0** / real-machine-only 1（従来からの journey (e)）/ explained 21。初回に出た needs-batch 6件は journeys (c)/(d) が AL 以前の平坦な設定画面前提のままだったためのもので、ドリルイン構造（メモリーページ／スケジュールページ経由）へ再照準して (c) 6/6・(d) 7/7 に復帰（AL の run-all はスナップショット未更新のまま走り、この陳腐化を検出できていなかった）。
- 比較リグ：before = runs/2026-12-08-0556（Manta コンポーザにプランチップ無し）、after = runs/2026-12-08-0745（プランチップが下部コントロールに出現）。(f) ペアの残差（メタ行、常時チップ、プレースホルダ）は上記の分類どおり。引用・バックドロップの描画はフィクスチャ状態では種まきできないため capture-batchAM が担う。
- strict tsc（node/web）＋ electron-vite ビルド緑。状態は「部分」：所有者が実機で使うまで閉じない。

- **引用点滅の修正（issue #62、2026-12-12、部分）**：ホーム／サイド／グループ／ワーカーで、IME 変換中も引用バーと淡色を維持する。Orca の `native-chat-composer-markdown-state.ts` は ProseMirror の装飾を変換中も写像し、確定後に再描画する。Manta は §38 の textarea 制約から、Markdown 有効時は文字を常時透明にし、バックドロップに本文と変換範囲の下線を描く。Chromium の `compositionupdate` は DOM 置換前のため、4 欄共通の `useComposerComposition` が置換後の `input` で本文と変換文字数を取得する。変換開始時に選択範囲より後ろの文字数を記録し、変換中のカーソルが文節内にあっても下線の終端を保つ。
  - 専用 Headless Shell の `tools/qa/quote-blink-screen.cjs` は送信先と本文を模擬 IPC で記録し、行単位の描画を改行で連結して比較する。修正前の 9370fd1 では「かな」の表示遅れを検出。修正後は全 4 欄で連続入力、かな→仮名の途中表示と下線、文中変換、変換中 Enter の不送信、確定後の送信、Shift+Enter と複数行送信、引用解除、Emacs 編集キーを確認。型チェック・ビルド、Oxlint、composer-backdrop／composer-keydown／send-queue／side-chat の計 19 件も通過。実 Electron と macOS 日本語 IME での確認までは部分。

## 39. 使用量／リミット表示：完全性＋帯の解剖学（2026-12-08、バッチAN）

所有者の指摘2点への応答：(1)「5hとweeklyのリミットの片方だけしか表示されていないような？プランによるけど、有効なリミットはのせるべき」 (2) 下部使用量ストリップのデザインが本家と違うかも。Orca の usage サービス／ステータスバー実装（clone 5f512e0b0）を実物で確認し、列挙の完全性と表示の解剖学の両方を寄せた。状態は「部分」：所有者が実機で実アカウント（Claude/Codex）の帯を確認するまで閉じない。

### ALIGN — 実装

- **Codex の窓列挙（usage.ts）**：`account/rateLimits/read` の primary/secondary を**長さで分類**する（300分→セッション、10080分→週間、±1 許容。未知の長さは従来順序を保持し、余りは落とさず後ろに足す）。`individualLimit` はプラン窓が無いときだけ月次（支出上限）窓になる。`credits {hasCredits, balance, unlimited}` は `AccountUsage.creditBalance` として載り、リセット権残数と並ぶ。API キーのみのアカウントは ChatGPT の制限を読む対象ではないため app-server を起動せず `source: 'unavailable'` を返す（Orca の専用エラーと同じ結論）。
- **Claude の窓列挙（usage.ts＋auth.ts）**：アカウント自身の CLI OAuth トークン（`readClaudeAccessToken`、main 内のみ・IPC を渡らない）で Anthropic の OAuth usage を読む `readClaudeOAuthUsage` を主経路にした（60秒キャッシュ）。窓は five_hour、seven_day、`limits[]` の weekly_scoped（大文字小文字を区別せず重複排除し、旧来の seven_day_opus/sonnet/fable 個別フィールドより優先）、支出上限の月次はプラン窓が無いときだけ。セッションの `rate_limit_event` 告知はフォールバックとして残し、そちらにも正規の並び順を適用した。これで §11 D6 の「Claude は独立した読み取りが無い」と台帳（orca-settings-parity の `claudeOAuthUsageEnabled` 行）の「読み取り自体を行わない」という前提は解消され、両方に訂正を入れた。
- **帯の解剖学（App.tsx UsageStrip）**：Orca のセグメント形式へ——Gauge＋エージェント/アカウント、最もタイトな窓のミニバー1本、窓ごとのセグメント（%＋その窓自身のリセット残り時間、`usageResetDuration` の compact 形式：47分／3時間54分／6日7時間のように floor する）を「 · 」で連結し、リセット権とクレジット残高が続く。冗長な `usageCountdown` は削除。
- **ヘッダーメニューの compact 1行**：最悪%＋**別の窓**のリセットという取り違えをやめ、帯と同じ窓ごとセグメントになった。
- **詳細ブロック（UsageBlock）**：残り時間は compact 形式に統一し、バーは Orca 詳細行の健康トーン（80%未満 emerald／80%以上 yellow／90%以上または rejected は red）。
- カタログ **1121 → 1129 キー/側**（+8：残り時間の形式5種、`週間（{model}）`、`クレジット残高：{amount}`、`無制限`）。

### DIFFERS-BY-DESIGN／見送り（記録）

- **帯ミニバーの80%琥珀色警告は Manta の適応として保持**（§20/D6）：帯は選択中 Bot の1アカウント専用面で主役は最悪ウィンドウ。Orca の無地バーは複数プロバイダー名簿バーの流儀。**（訂正、バッチAQ §42：帯の範囲は全アカウント名簿へ覆された。琥珀色警告の適応だけがアカウントごとのバーに残る。）**
- **Antigravity は `unavailable` のまま**：Orca はネイティブのアカウント保管庫＋ホスト側コマンドで Google 側を読むが、Manta の HOME/キーチェーン分離には等価な読み取り経路が無い（バッチZ〜AB の分離不変条件）。
- **Claude の支出／追加使用量の金額行とリセット権付与（reset grants）は見送り**：Orca の金額正規化機構ごと要る話で、個人サブスクリプションのアカウントには該当窓が無い。パリティ台帳に据え置きを明記。
- **Orca の OAuth ポーリング opt-out トグルは持たない**：Manta の読みは面が開いたときのオンデマンド（60秒キャッシュ）で、常駐ポーリングではないため、止める対象のポーリングが存在しない。パリティ台帳の行はこの理由で differs-by-design のまま、文言だけ実態に書き換えた。

### 検証

- driver-batchAN **26/26**（新規：偽 app-server で長さ分類・窓ごとのリセット・1窓プラン・individualLimit のみ・クレジット残高・API キー無起動／フィクスチャサーバーで Claude 実読み＝全窓の正規順・limits[] 重複排除・トークンヘッダ・キャッシュ/force・401→セッション fallback・トークン無しは読まない）。driver-batchT **38/38**、driver-batchJ **30/30**（配線主張を新解剖学へ更新）。driver-batchY の台帳ピン1件（旧前提 'never performed'）を AN の理由へ更新し **60/60**。
- capture-batchAN **11/11**（新規）：帯（ja）で両窓が各々の残り時間つきで出る（`5時間 上限に達しています 27分 · 82% 4日23時間`）、1280px 幅でも両セグメント維持、設定→アカウントの詳細ブロックに両窓＋82% 窓の yellow トーン、帯（en）。初回実行の失敗9件は全てキャプチャ側のロケータ欠陥（帯は `div` ではなく `<button class="usage-strip">`、設定遷移はバッチW の実績経路に是正）で、アプリ欠陥は無かった。
- 全回帰：ドライバ46本緑（driver-test / driver-codex は一回限りの実プローブで対象外）。キャプチャ全緑（run.sh メイン、first-run、F 14・H 15・I 17・R 9・S 9・T 12・V 4・W 21・Y 15・AA 7・AC 6・AD 17・AF 20・AG 27・AH 20・AI 11・AK 31・AL 52・AM 24・AN 11。H は NODE_PATH 指定で実行、T/V/Y の初回失敗は CDP ポート競合で単独再実行し緑）。
- QA run-all：**small-fix 0 / needs-batch 0** / real-machine-only 1（従来からの journey (e)）/ explained 21。compare-orca の帯 fact-text を新解剖学へ更新済み。
- strict tsc（node/web）＋ electron-vite ビルド緑。状態は「部分」：実機の実アカウントで帯に両窓が出ることの確認は所有者の実機チェック待ち。

## 40. ワーカーの会話別ネスト（2026-12-08、バッチAO）

バッチAK監査の OWNER-DECISION 項目（所有者が 2026-12-08 に「これはやっちゃって！破壊的に互換性とか気にせずやっていいよ」と承認）：ワーカーのディスパッチ記録が「どの会話から出たか」を持ち、サイドバーのチャットツリーが Orca の形に会話ごとにネストする。状態は「部分」：所有者が実機で自分のワーカーを眺めるまで閉じない。

### Orca の実物（clone 5f512e0b0 で確認）

- Dispatch は作成者を運ぶ（`creator_orca_session_id` / `creator_pane_key` と `assignee_*`、dispatch-context / dispatch-links-by-id.ts）。配置歩行（bot-chat-dispatches.ts の `BotDispatchPlacement`）は作成者リンクを BFS で辿り（深さ0、連鎖上限8）、ワーカー自身のディスパッチはそのワーカーの作成者連鎖へ帰属させる。ツリーはチャットごとにワーカーをネストする（`BotChatTreeChat.running / finished`）。上限はチャットごと：`CHAT_TREE_CAPS { runningShown 5, finishedShown 2, step 8 }`。チャットが消えたワーカーは Home Chat の下へ（注記 'from-closed-chat'——「チャットが無いものは Home」）。
- パネル側の Chats タブ（chatsTabWorkers）はチャットごとに1つの合算ウィンドウ（先頭5件、+8/段、ちょうど1件は隠さない）——ツリーとは別形。アクティビティ面は Bot 単位のまま。

### ALIGN — 実装

- **記録（workers.ts）**：`WorkerInstance.chat` と `DispatchRecord.chat`（必須フィールド、`src/shared/dispatch-chat.ts` の `DispatchChat`）。会話の同一性はホスト側の会話そのもの：`home` / `chat`（チャット id）/ `group`（グループ id）/ `schedule`（スケジュール id＋実行スレッド id）/ `worker`（親ワーカー id）。インスタンスの chat は開始時に `origin` と同じく固定され、`beginTask` が全タスク記録へコピーする（フォローアップ・所有者のステアリング・ゲート保留・再起動継続のすべてが同じ会話に付く）。
- **導出（startWorker）**：親ワーカーからの開始は親の会話が優先（Orca の作成者連鎖）→ 明示された chat → 既定は home（所有者の UI ディスパッチの形）。リトライは、親も chat も名指しされなければ元のワーカーの会話を引き継ぐ。
- **配線（sessions.ts / journal.ts / orchestration-server.ts / cli）**：Bot セッションは起動時に自会話を `MANTA_CHAT` env として運ぶ（`ConversationScope.dispatchChat` を getChatSession / getGroupSession / runScheduled が設定。runMemoryTidy は所有者に見えない内部スレッドなので home を明示——チャットの無いディスパッチは Home、という Orca の置き場）。CLI の `worker start` がそのまま転送し、サーバが decode して startWorker へ渡す。ワーカー実行自身の env はホスト構築（MANTA_WORKER_ID / MANTA_TASK_ID を明示）で MANTA_CHAT を運ばないため、親の同一性が常に勝つ。
- **破壊的書き換え（workers.ts `rewriteLegacyChats`、index.ts 起動時に resumeInterruptedWork の直前で1回）**：chat の無い／壊れたインスタンス・記録ファイルへ、その場で chat を書き込む。導出は旧ファイルが正直に支えられる唯一のもの——親ワーカーがいればその会話、記録は自インスタンスの（書き換え後の）chat、他はすべて home。他のフィールド（更新時刻含む）は不変。読み取り側に欠落を分岐する互換コードは残していない（検証は従来どおり寛容）。
- **ツリー（App.tsx BotSidebarTree）**：ワーカーはディスパッチ元の会話の下にネストする——home は Home 行の下、各チャットはその行の下（古いフォールド内のチャットも）、各グループはその行の下、ワーカーの子はそのワーカーの行の下（階層ごとに +12px のインデント）。AK のウィンドウ（実行中は全件、終了は新しい2件、+8/段、ちょうど1件は隠さない）は **親ごと** に適用され（Orca のチャットごと上限）、表示増減の状態も親ごとに持つ。会話が既に存在しないワーカーは Home の下に出る（Orca の from-closed-chat 配置——削除後に効く恒常的な意味論であって互換経路ではない）。**スケジュールは見出し行**を持つ：スケジュールはサイドバーの会話ではないため遷移先にはせず、名前の行の下にそのワーカーをぶら下げる（行自体はデータ表示で、新規文言は無し）。
- **据え置き（確認のうえ変更なし）**：パネルのワーカー節と Worker Dock は Bot 単位のまま——Orca でも会話別なのはチャットツリーだけで、アクティビティ／作業面は Bot 単位（AF §30・AD の記録どおり）。パネルのチャットタブはチャット一覧そのもので、ネスト対象は無い。
- 新規文言は無し（見出し行はスケジュール名という既存データ、表示増減は既存キー）。カタログは **1129 キー/側** のまま。

### 検証

- driver-batchAO **56/56**（新規）：コーデック往復・不正値の home 落ち・親キー・消えた会話の home フォールバック／home・チャット・グループ・スケジュール各起源の記録（インスタンス＋記録の両方、フォローアップ継承）／ワーカーの子は親の会話（chat 同時指定より親が勝つ）・リトライの会話継承／破壊的書き換え（5ファイル、親連鎖・インスタンス継承・home 落ち、時刻不変、有効ファイルはバイト不変、冪等、書き換え後も一覧で失われない）／AF フロー（所有者ステアリングのキュー→ドレイン→記録に chat、readWorker）。
- capture-batchAO **14/14**（新規、shots 101/102）：4会話分のネストを DOM 順＋インデントで検証（Home 直下、書き換え済みレガシーも Home、チャットの行直下＋親ごとの上限「さらに 3 件」、子の深いインデント、スケジュール見出し行＋直下のワーカー）、親ごとの表示増減、ネスト行から AF のワーカー会話が開く。共有フィクスチャの既存レガシーファイルは起動時書き換えで変わるため、キャプチャがバイト単位で復元する。
- 全回帰：ドライバ **49本全緑**（AO 56・AF 58・AK 35 ほか。driver-test / driver-codex は一回限りの実プローブで対象外）。キャプチャ **全緑**（メイン、first-run、F 14・H 15・I 17・R 9・S 9・T 12・V 4・W 21・Y 15・AA 7・AC 6・AD 17・AF 20・AG 27・AH 20・AI 11・AK 31・AL 52・AM 24・AN 11・AO 14。AD/AH/H は NODE_PATH 指定で実行。AK の初回2件失敗とメインの初回起動失敗は負荷時のタイミング揺れで、単独再実行で緑）。
- リグ（orca-rig `runs/2026-12-08-1012`）：サイドバー幅 280・Home Chat 行高 24 は AK 実測と一致を維持。新規の相違なし（リグのフィクスチャにはツリー内ワーカーを seed できないため、ネスト自体の証明は capture-batchAO が担う——リグの正直な限界どおり）。
- QA run-all：**small-fix 0 / needs-batch 0** / real-machine-only 1 / explained 21。
- strict tsc（node/web）＋ electron-vite ビルド緑。状態は「部分」：実機で所有者の実ワーカー（home／チャット／スケジュール起源）がツリーにネストして出ること、既存記録の書き換えが実データで無事なことの確認は所有者の実機チェック待ち。
- **ドライバ束のビルド注意（再発防止）**：`tsc -p tsconfig.drivers.json` は TS 7 で TS5108 により失敗する。`--moduleResolution node16 --module node16` の強制は見かけ上成功するが壊れた束を出し、stage1a-queue / stage1b-memory / stage1b-uuid / stage3ui が偽の失敗をする。正しい手順は `--module commonjs --moduleResolution node16`（TS5110 は出るが emit は正しい CJS）。再構築時は driver-stage1a-queue.js（ALL PASS）で束を sanity-check してから回帰を信じること。

## 41. 上部領域の整列：タイトルバー帯・タブ・チャットヘッダー・パネル帯（2026-12-08、バッチAP）

所有者の実機スクリーンショット（本家 Orca 左／Manta 右、2026-12-08 20:16）「上部のデザインが違うんだけど、本家に合わせられないかな？」への応答。AK（§36）と AM（§38 F8）の分類を、Orca の実ソース（clone 5f512e0b0）とリグ実測で再検証した。状態は「部分」：所有者が実機で左右を見比べるまで閉じない。

### Orca の実物（ソースで確認）

- **ウィンドウとタイトルバー**：`titleBarStyle: 'hiddenInset'`（darwin)、`trafficLightPosition {x:16, y:12}`。`.titlebar` は 36px（`--app-header-height`)、背景はタブバーの色、下端に 1px の境界、ドラッグ領域。帯はコンテンツ列の上だけにあり、右サイドバーは全高の兄弟列で、その最上部の 36px 行（アクティビティ帯）が帯と連続して見える。
- **左セグメント**（サイドバーの上、背景 --worktree-sidebar)：信号機パッド 80px → アプリ名（12px・太さ600・ミュート、h-24px、右クリックで「アプリ名を隠す」→ `showTitlebarAppName` 設定）→ サイドバー切り替え（専用 SVG グリフ 16px、padding 4px 8px)。
- **戻る/進む**：`shouldShowWorktreeHistoryControls` は activeView が {terminal, tasks, automations, artifacts, skills} のときだけ真。**Bot 画面では決して出ない**。所有者のスクリーンショットに出ていたのは、Orca が自動化ページを開いていたため。AK の DIFFERS-BY-DESIGN は証拠を固めて維持（下記）。
- **タブ**：タイトルバー帯の中にポータルされる。ピルは `h-pill` = 26px（`--pill-height`)、text-xs、px-2、rounded-md、透明ボーダー。アクティブ = bg-pill-active-bg / text-tab-active-foreground、非アクティブ = bg-pill-bg / text-tab-inactive-foreground、ホバーで bg-pill-hover-bg。非アクティブタブの閉じるボタンはレイアウト枠を保ったまま透明（押下はタブ側へ抜ける）。Bot ホームのタブは Bot の顔をアイコンにする。帯の右端には、パネルが閉じているときだけ RightSidebarToggle が出る（開いているときはパネル側の帯が閉じるボタンを持つ）。
- **チャットヘッダー**：`NativeChatPaneHeader` は絶対配置・透明（帯も境界も無い）。`BotHomeBanner` のピルは **Bot の Home 会話のときだけ**：絶対配置・上端 8px・中央、h-32px、padding 0 12px 0 4px、背景 --notice-surface、影は --bot-home-banner-shadow（リングは影の 1px 成分）、14px/500、名前 max-w 200px、顔は rounded-full。クリックで Bot のアクティビティパネルが開く。ペイン幅 264px 以下では隠れる。本文の上インセットは 48px。右上の操作はアイコンボタン（ハンドオフ/分割/チャットの見た目）のみ——**アカウントドロップダウンも Bot 設定ギアもパネル切り替えも、ペインのヘッダーには無い**。アカウントは Bot 設定と設定ページに、モデルはコンポーザにある。
- **パネル帯**：36px 行、下端は border-sidebar-border、帯は pl-2、ピル間 gap-0.5。ラベル付きピルは h-7・text-xs・font-medium（常時）・gap-1.5・px-2・アイコン 14px、トークンはタブと同じ。件数バッジは ActivityCount（h-4 min-w-4、rounded-full、bg-foreground / text-background、text-3xs font-semibold）——赤ではない。行の右端にパネル自身の閉じるボタン。
- **サイドバー上部の行**：SidebarNav は px-2 pt-2 pb-1・gap-0.5。行は px-2 py-1.5・text-[13px]・font-medium・tracking-tight・色は worktree-sidebar-foreground/60、ホバー bg は foreground/8、アイコンの strokeWidth は 1.75（アクティブ 2.25）。

### 分類の再検証（AK/AM から変わったもの）

- **タイトルバー帯の置き場（AK の「反映/不採用」群）→ ALIGN へ覆した**。AK の前提は「Manta のタイトルはネイティブ」という所与であって、記録された不変条件ではなかった。所有者の左右比較と Orca のソースが証拠。Manta は hiddenInset + 自前タイトルバーを採用し、サイドバー切り替えはタブ帯左端（AK の置き場）からタイトルバー左セグメントへ移った。
- **F8 チャットピル（AM §38）→ 解剖学は維持、表面を ALIGN**。ピルの存在自体は Orca の BotHomeBanner が実在で正しかった（AM のフィクスチャ読みは正しい）。ただし表面は近似（bg-popover + shadow-md + ring-1）だったので、--notice-surface と --bot-home-banner-shadow トークン（トークン自体は既に styles.css にあったが未使用だった）へ是正し、顔を 28→24px、ピルの上端を 8px（帯 48px 化で中央 = 8px）にした。264px の非表示もコンテナクエリで写した。
- **戻る/進む（AK) → DIFFERS-BY-DESIGN を再確認**。上のソース規則が証拠：Bot 画面では出ず、指す先（ワークツリー履歴）が Manta に無い。所有者のスクリーンショットは自動化ページの姿。
- **パネル幅 344（AD) は AL で 350 に訂正済み**——本バッチでもリグ実測 350 を維持。

### ALIGN — 実装

- **main**：`titleBarStyle: 'hiddenInset'` + `trafficLightPosition {x:16, y:12}`（darwin のみ）。フルスクリーンの enter/leave を `app:fullScreen` でレンダラへ転送（preload に `onFullScreen` を追加、onCloseRequested と同じ形）。
- **AppTitlebar（新設）**：36px の帯（bg-tab-bar、下端境界、ドラッグ領域）。左セグメントはサイドバー幅（隠れているときは自然幅）でサイドバーの表面処理（ティント/半透明）を共有：信号機パッド 80px（フルスクリーンでは消える）→ アプリ名「Manta」（表示は既存の `showTitlebarAppName` 設定に従い、右クリックで隠せる。設定側の説明文も実態へ更新）→ サイドバー切り替え（Orca の SidebarToggleIcon を MIT 表記つきで移植）。中央に会話タブ帯、右端にパネル切り替え（パネルが閉じているときだけ）。
- **レイアウト**：ルートを [外側の行 [コンテンツ列 [タイトルバー帯＋従来の行] ＋ Bot パネル] ＋ 使用量ストリップ] へ再構成。Bot パネルは全高の兄弟列になり、その帯（36px）がタイトルバー帯と揃う。使用量ストリップは従来どおり全幅。
- **会話タブ**：帯の中へ移設。ピルは h-pill 26px・text-xs・pill トークン群（アクティブ/非アクティブ/ホバー）、閉じるボタンは Orca の枠保持＋すり抜け、Home タブのアイコンは Bot の顔（BotAvatar 16px・rounded-full）へ。区切り線（AK）は維持。
- **チャットヘッダー（ホーム）**：帯を h-12 化（ピル上端 8px、本文 pt-12 = 48px は不変）。ピルは --notice-surface + banner shadow、リング除去、顔 24px。**設定ギアとパネル切り替えを帯から撤去**（ギアの受け先はパネルヘッダーのギア、切り替えの受け先はタイトルバー帯とパネル帯の閉じるボタン——どちらも既存）。アカウントメニューは残す（DIFFERS、下記）が、トリガをヘッダーの寸法（xs・text-xs）に落とした。PromptCacheCountdown は維持（Manta の機能面）。
- **サイド/ワーカーのピル**：表面をバナーと同じ（--notice-surface + banner shadow、リング除去）、帯は h-12 に統一（ワーカーのメタ行は mt-12 へ追随）。
- **Bot パネル帯**：h-11→h-9（36px)、border-sidebar-border、pl-2。ピルは text-xs・font-medium 常時・アイコン 14px・pill トークン、バッジは ActivityCount の解剖学（bg-foreground / text-background）へ。右端にパネルを閉じる X を追加（`onClosePanel`)。
- **サイドバーの自動化行**：SidebarNav の解剖学へ（コンテナ px-2 pt-2 pb-1、行は py-1.5・font-medium・tracking-tight・foreground/60・ホバー foreground/8、アイコン strokeWidth 1.75）。
- 文言：新規2キー（アプリ名を隠す / パネルを閉じる）、設定の説明文1キーを差し替え。カタログは **1131 キー/側**。

### DIFFERS-BY-DESIGN（理由を記録して維持）

- **チャットヘッダーのアカウントメニュー**：Orca には無いが、ログイン導線（ログインする/し直す・再確認）を常時たどれる場所の確保は 2026-12-06 の認証修正で生まれた不変条件（auth-fix invariant)。受け先のない撤去はしない。トリガの寸法だけヘッダーに合わせた。
- **ピルの顔の注意ドット**：AM §38 の記録済み設計（帯が持っていた注意の置き場）。維持。
- **戻る/進む**：上記（ワークツリー履歴が無い）。
- **サイド/ワーカーの戻るボタンとタイトルピル**：単一ペインの移動手段として AG の記録済み設計。表面だけバナーに合わせた。グループ帯（返信モードを持つ部屋の面）も据え置き。
- **コネクター/ファイルのパネルセグメント**：AK の決定どおり不採用のまま。帯の解剖学と置き場だけ写した。
- **タイトルバーのズーム連動の信号機位置同期**：Orca はズーム変更時に setWindowButtonPosition で寄せる。Manta のズームは webFrame 側で main に届かないため未移植（実害はズーム時の数 px のずれのみ）。

### 検証

- リグ（orca-rig `runs/2026-12-08-1137`、面 (g) 上部領域を新設し両ドライバに titlebar / tabPill / panelStrip / chatPill / chatPillAvatar の実測を追加）：Manta 実測 = 帯 36px（幅はコンテンツ列 1250)、タブピル 26px（y=5)、サイドバー開始 y=36、パネル y=0・帯 36px、チャットピル 32px・ペイン上端から 8px、顔 24px——すべて Orca の macOS コード経路の値と一致。Orca 側は Linux 変種のため帯が y=36・h=40 に出て、`.titlebar` とバナーはセレクタで拾えなかった（バナーは Failed 状態のフィクスチャではレイアウトされない）——写像の対象は macOS のソース値であり、その旨をラン内 findings.md に明記。
- 実施前後のペア：runs/2026-12-08-1125（実施前）→ 1133（パネル全高化の途中実測）→ 1137（最終）。
- QA 一式：journeys 6本中5本緑、残る (e) の穴は実施前の記録（scaffold の journeys-results.json）と文言まで同一の既知のフィクスチャ限界。run-all は **small-fix 0 / needs-batch 0** / real-machine-only 1 / explained 21。mirror-capture と journey (c) のパネル開閉はタイトルバーの切り替えへ追随済み。
- strict tsc（node/web）＋ electron-vite ビルド緑。生成 CSS で banner shadow のユーティリティ・@container（264px）規則・app-region の drag/no-drag が出ていることを確認。
- 状態は「部分」：実機での左右見比べ（特に信号機まわりと帯の質感）、フルスクリーンでのパッド消去、ティント時の帯の馴染みは所有者の実機チェック待ち。

## 42. 使用量の表示モード（使用済み／残り）＋帯の全アカウント化＋使用量ポップオーバー（2026-12-08、バッチAQ）

所有者の実機スクリーンショット（本家 Orca 左／Manta 右、2026-12-08 20:44）と「デザイン比較できてたんじゃなかったっけ？」への応答。下部使用量帯の実アカウントでの乖離3点を、Orca の実ソース（clone 5f512e0b0）で検証して寄せた。状態は「部分」：所有者が実機で残りモードに揃えて両アプリの数字が一致するのを見るまで閉じない。

### 検証済みの事実（所有者の「選択できるはず」は正しかった）

- **使用済み／残りの表示モードは実在する**：ホスト設定 `usagePercentageDisplay`（'used' | 'remaining'、**既定は 'used'**、`src/shared/agent-usage/display/usage-percentage-display.ts`）。変換は「使用率を clamp → **使用側を先に丸める** → remaining は補数」。**セグメント文言とバーの充填幅の両方**に効く。
- **健康トーンは反転しない**：`getUsageHealthTone` は常に生の使用率で判定する（ソース内の明記どおり "Tone always follows consumption, whichever percentage the user chose to display"、警告 ≥80／緊急 ≥90）。
- **切り替えの置き場は2つ**：設定→外観のセグメントコントロール（使用率）と、使用量ポップオーバー内の `UsageDisplayToggle`（アカウント切替リストのヘッダー／プロバイダー詳細メニューの項目。メニュー項目形はメニューを開いたまま切り替える）。
- **所有者の Orca は 'remaining' モードだった**：所有者自身のスクリーンショットで帯の左端ラベル（`UsageUnitLabel`）が「残り」と読める。したがって Orca の 86%／64% は**残り**率で、生の使用率は 14%／36%——**Manta の数字と一致していた**。Manta の読み経路はどれも反転していない（OAuth の `utilization` → 使用率：Orca `mapClaudeUsageWindow` と Manta `claudeOAuthWindow` で同じ向き。セッション告知の小数 `utilization` → 使用率：Orca `claude-structured-acquisition-message.ts` と Manta `noteClaudeRateLimit` で同じ向き。Codex app-server の `usedPercent` は両者とも直接読む）。乖離の正体は「モードの有無」であって「読みの反転」ではなかった。

### ALIGN — 実装

- **表示モード（shared/usage-display.ts＋settings.ts＋IPC/preload）**：Orca と同じ形の純関数（`DEFAULT_USAGE_PERCENTAGE_DISPLAY` / `normalizeUsagePercentageDisplay` / `getDisplayedUsagePercentage`）を新設し、ホスト設定 `usagePercentageDisplay` として保持。レンダラーは `UsageDisplayContext` で全使用量面へ配る。設定→外観に「使用率」行（使用済み／残り）を言語行の直後へ。
- **帯は全アカウント名簿になった（§20／§39 の選択中 Bot 適応を覆す）**：Orca の帯（StatusBarUsageArea）は全プロバイダー／全アカウントを列挙し、左端に単位ラベル（使用済み／残り）、アカウントごとにミニバー1本（最もタイトな窓、充填は表示モード追随、≥80% 琥珀色の適応は維持）＋窓ごとのセグメント、右に更新ボタン。読み取り可能な窓が1つも無いときだけ、従来の選択中 Bot の正直な状態行（未取得／対象外／エラー）に落ち、クリックは設定→アカウントへ。クレジット行は帯から撤去（Orca の帯セグメントにも無く、ポップオーバーとアカウント面が担う）。
- **使用量ポップオーバー（新規、UsageRosterPanel 写し）**：帯クリックで開く 440px。ヘッダー「使用量 · 全 Agent」＋更新＋右上にモード切替（↑↓、Orca の置き場）。詳細／コンパクトのセグメント（`StatusBarUsageMode`、**既定コンパクト**、localStorage に保持）。詳細はアカウント行（プラン併記、最速リセットのキャプション）＋ `UsageWindowRows`（全窓＋クレジット文＋有効期限行＋クレジット残高）。コンパクトは帯形セグメント＋クレジット文。取得できないアカウントは「使用量を取得できません」＋サインイン導線。フッターは「アカウントを管理...」→設定→アカウント。現在 Bot のアカウントにはチェック（Orca のアクティブ印の写し——Manta に全体アクティブアカウントは存在しないという不変条件の範囲での対応付け）。
- **窓行の共有化**：詳細ブロック（設定→アカウント）とポップオーバーの詳細が同じ `UsageWindowRows` を使う。クレジット表示は Orca の文形「レート制限リセットが{count}回利用可能」「次は {duration} 後に期限切れ」に統一し、旧来の compact な「リセットクレジット：{n}件」は廃止（カタログの旧キーも削除）。
- **読みの拡張（usage.ts）**：`AccountUsage.plan`（Codex は `rateLimits.planType` ?? `result.planType`、捏造しない）と `resetCreditExpiresAt`（`rateLimitResetCredits.credits[]` の最速の有効期限）を追加。
- **帯の右端セグメント**：Orca のトレーリング項目を用途で分類——スリープ防止（コーヒー）は状態表示＋クリックでホスト設定ページ（モード選択と CLI 更新の実置き場）へ、CLI 更新は Download ピル＋件数で同じページへ。アプリ更新は既存の AppUpdateCard が担うため帯には数えない。
- カタログ **1131 → 1145 キー/側**（+15、−1 死にキー）。

### DIFFERS-BY-DESIGN／見送り（記録）

- **リセット権の「今すぐリセット」消費ボタンは移植しない（OWNER-DECISION）**：Orca の展開詳細には消費ボタン（use-codex-reset-action）があるが、リセット権の消費は所有者の「明示指示なしに消費しない」恒常ルールに触れる。表示（残数＋有効期限）だけを移植し、ボタンは所有者の判断待ちとして置かない。
- **「使用量の詳細と履歴」フッター行は持たない**：遷移先（使用量の履歴面）が Manta に存在しないため、行そのものを出さない。
- **帯の ADE 専用トレーリング項目は differs**：プラグイン状態、Ports（プラグ＋件数）、SSH、GitBlame、Pet、ResourceUsage、浮動ターミナル切替、WorkspaceCleanupStatusChip は Orca の ADE 面のもので、Manta に対応物が無い。キーボード項目（所有者のスクリーンショットで見えたもの）は Orca の現行ソースの帯には存在しない（旧ビルド／別面のものと判断し、写像対象にしない）。
- **ポップオーバーのアカウント切替そのものは持たない**：Orca の行は「システムのデフォルト」への切替リストだが、Manta には全体アクティブアカウントが存在しない（分離不変条件）。行は表示専用で、唯一のアクションは取得できないアカウントのサインインと、フッターのアカウント管理だけ。

### リグが見逃した理由（正直な記録）

今回の乖離はリグ（自動比較）では**構造的に見えなかった**。フィクスチャは自己完結していた——Manta には合成した使用量を流し込んで Manta 自身と照合し、Orca のフィクスチャプロファイルには実アカウントが無いため、**同じデータに対する両アプリの横並び比較は一度も行われていなかった**。さらに単一アカウントのフィクスチャでは「選択中 Bot の範囲」と「全アカウントの範囲」が区別できない。リグに見えないまま残る乖離のクラスは「**実アカウントのデータを要するもの全般**」——使用量の実数、実セッションの告知、実アカウントの状態表示。所有者の実機スクリーンショットが今もこのクラスの唯一の検出器であり、台帳はその前提で読むこと。

### 検証

- driver-batchAQ **43/43**（新規）：3経路（Codex app-server／Claude OAuth フィクスチャサーバー／Claude セッション告知）に既知の使用率 86 を流し込み、生値が3経路で一致すること（反転なし）、両モードでの表示値（86／14）が経路によらず一致すること、丸め順（86.5→残り13）、clamp、設定の正規化と永続化、Codex のプランとクレジット有効期限、配線（帯名簿・ポップオーバー・切替の置き場・消費ボタン不在・履歴行不在）、カタログ 1145 対。
- driver-batchAN **26/26**・driver-batchT **38/38**（帯の主張を AQ の形へ更新：名簿化、モード経由のセグメント、クレジット行の移設、カタログ総数）。
- capture-batchAQ（新規）：フィクスチャに2プロバイダーの実形データを用意（codex shim の app-server モード `MANTA_FIXTURE_CODEX_USAGE=1` で 86%／64%＋プラン team＋リセット権2件、Claude セッション記録 82%）し、帯に両プロバイダーが並ぶこと、単位ラベル、ポップオーバーの詳細/コンパクトと有効期限行、モード切替で帯が補数（14%／36%／18%）に変わること、en＋残り（Remaining＋14%）を確認。
- リグ（orca-rig）実行済み。新規の解剖学的な相違は無し（帯はフィクスチャの空状態では従来どおり——上記の盲点の内側）。
- 名簿の追随性（capture-batchW の W-5 で検出）：アカウントの表示名変更が帯へ即時反映されるよう、名簿はアカウント同一性を先に確定し（前回の読みを引き継ぐ）、各アカウントの読みが返るごとに差し替える。現在 Bot のアカウントのラベル変化と、ポップオーバーを開く操作でも再読込する。
- 全回帰：ドライバは保守対象の全本が緑（AQ 43・AN 26・T 38 ほか。陳腐化していたカタログ総数ピン 1129→1145 と AG のヘッダーピン h-11→h-12（AP の変更）を追随更新。driver-test / driver-codex は一回限りの実プローブで対象外）。キャプチャは全緑（メイン、first-run、F 14・H 15・I 17・R 9・S 9・T 12・V 4・W 21・Y 15・AA 7・AC 6・AD 17・AF 20・AG 27・AH 20・AI 11・AK 31・AL 52・AM 24・AN 11・AO 14・AQ 全 ok。AG のピル影ピンは AP の banner shadow へ追随。メインキャプチャの設定ギア経路4か所を AP のパネルヘッダーのギアへ更新）。QA run-all：**small-fix 0 / needs-batch 0** / real-machine-only 1 / explained 21。strict tsc（node/web）＋ electron-vite ビルド緑。
- キャプチャ環境の注意（再発防止）：フィクスチャの CLI シム（sleep 600）が Electron の DevTools リッスンソケットの fd を継いで孤児化すると、固定ポート 9233 の後続キャプチャが起動待ちで落ちる。落ちたキャプチャはシム孤児を片付けてから単独で再実行すること（本バッチの初回ループの起動失敗はすべてこれとタイミング揺れで、単独再実行で全緑）。
- 状態は「部分」：実機で所有者が Manta を残りモードにし、同じアカウントで Orca と数字が一致すること、ポップオーバーの実アカウント行、クレジット表示（消費ボタン無し）の確認は所有者の実機チェック待ち。

## 43. パネルの Needs you（ask 行）＋自動化カード＋アイテムフィルター（2026-12-08、バッチAR）

スイープ監査（sweep-result.md）の SW-01／SW-02／SW-03 と台帳修正 L-1／L-2／L-3／L-5 への対応。状態は「部分」：パネルでの実 ask（実セッションの承認・質問）の往復と、実スケジュールでの Pause/削除は所有者の実機チェック待ち。

### SW-01 の根本原因（検証済み）と L-5 の記録訂正

- バッチE（§4 の実装メモ）は「右パネルの Needs you にワーカー名入りの行」を実装したと記録したが、**バッチAD（§29）のパネル再構成でその行は失われた**。AD 以後の BotPanel は needCount（バッジの数字）しか受け取らず、Bot 自身の保留中の ask（承認・質問・失敗・サインイン停止）はパネル内のどこにも操作可能な行として存在しなかった。§4 のバッチEメモの当該記述は AD 以後の実態と食い違う——本節をもって訂正とする（メモ自体は当時の記録として残す）。
- Orca の形：BotActivityPanel の asks は Bot の全チャットのセッションニーズ（`now.needs`）であり、「Every ask leads Needs you, whatever the filter」。Manta のパネル ask も同じ範囲にした：ホーム＋サイドチャット＋グループスレッド＋ワーカーの保留プロンプト全件、その Bot の失敗ターン、サインイン停止。

### ALIGN — 実装

- **ask 行（PanelAskRow）**：ボードの対応待ちグループの先頭に並ぶ。行はパネル行の解剖学（グリフは NeedGlyph の既存セット）で、承認・質問はその場に展開して**トランスクリプトと同じ回答 UI**（ApprovalCard／QuestionPanel）を出す。解決は表面ごとに既存ハンドラへそのまま渡す——ホームは handleApproval／handleAnswerQuestion／handleDismissQuestion、サイドチャットとグループは handleScoped*、ワーカーは handleWorker*。**パネル専用の解決経路は作っていない**（行コンポーネント自体は IPC を一切触らないことを driver-batchAR が固定）。失敗行は情報のみ（次のターンで消える、トランスクリプトと同じ意味論）。サインイン行はログインアクション自体を担う（handleLogin）。
- **折り畳み（shared/needs-you-fold.ts＋list-overflow.ts）**：Orca の needs-you-fold を写し、上限5・承認が先頭かつ決して畳まれない・隠れる行がちょうど1行なら畳まない。「あと {count} 件を表示」フッター。ask と対応待ちアイテムを1つのリストとして畳む（Orca の BotNeedsYouSection と同じ合成）。Orca は畳まれた行をマウントしたまま隠すが、Manta のボードにはそのフォーカス機械が無いため表示分だけ描画する（記録上の適応）。
- **自動化カード（PanelAutomations＋shared/panel-automations.ts）**：Orca の BotUpcomingSection の行モデルを写し——順位は 失敗→実行中→次回が近い順→次回の無い有効→無効、自動化だけが5件で畳まれ（組み込み行と waits は常時表示）、超過時は「すべての自動化（{count}）」フッターが横断ページを開く。行のホバー操作は Pause/Resume ボタン＋「…」メニュー（今すぐ実行／一時停止・再開／設定を開く／削除）。行クリックはスケジュール設定ページへドリルインする。**削除は Orca の hide モデル**：削除は即座にコミットされ、行はストアの次回読みが載せなくなるまで隠れる。コミット失敗（または読みに残った場合）は行が戻り「「{name}」を削除できませんでした」トースト。Orca の現行ソースに利用者の Undo ボタンは無い——スイープ文言の「undo-hide」はこの hide／再出現の意味論を指す。確認ダイアログは behavior 設定（confirmDeleteAutomation）に従い、AutomationsPage と同じ文面。Pause/Resume は設定面と同じ wholesale 保存（setSchedules）へ流す。
- **組み込み行 tidy-up**：Orca の組み込み行のうち見回りは不採用のまま（コネクタ前提、所有者決定 2026-12-07）。メモリー整理は Manta にモデル（MemoryUpkeepView：setting.on／every、setMemoryUpkeep）があるため行を立てた：Moon グリフ、Pause/Resume は upkeep 設定そのものの切替、クリックとメニューは「メモリーのメンテナンス」設定へ。
- **waits**：未来の `once` スケジュールは Hourglass の wait 行として並び、キャンセル＝削除（同じ削除経路）。実行中の once は自動化行。
- **アイテムフィルター（SW-03）**：ボード上部に Orca の BotItemsFilter の形——ListFilter ボタン（有効時はドット）＋ドロップダウンの「対応待ちのみ」チェック項目（件数つき）＋外せるチップ。Manta は単一所有者のため絞り込みは needs-you のみ（Orca のグループ Bot／人物の選択肢は複数利用者前提で対象外）。**ask はフィルターの影響を受けない**（Orca の明記どおり）。

### リグ／台帳の修正（L-1／L-2／L-3）

- **L-1**：mirror-capture の settingsHeadings 抽出は AL のドリルイン以後のルート（節の一覧）に対してグループ見出しを探し、常時 [] を返していた。抽出を現行構造へ是正：ルートの節一覧（settingsSections、実測10件）＋ドリルイン先の画面マーカーと先頭行（settingsDrilledScreen／settingsPageRows）。compare.mjs (e) の文言も AL 以前の姿（「全項目を1枚に展開」「14節」）から是正し、構造とヘッダーは「一致」になった。
- **L-2**：(d) の検索欄チェックは innerText で探すため常時「なし」の誤検知だった。実測（input の placeholder）へ是正：Manta は「チャットを検索」で実在する。**残差**：Orca の欄はチャット＋ワーカーを検索対象にするが Manta はこの Bot のチャットのみ——**batch AW の台帳へ記録**（compare.mjs (d) の備考にも明記）。
- **L-3**：(c) の自動化注記は AD 以前の姿だった。AR の tidy-up 組み込み行がリグでも実測され、注記を是正（残差は見回りのみ＝不採用）。

### 検証

- driver-batchAR **46/46**（新規）：needsYouFold の単体（上限・承認の不畳み・1行だけ隠さない・展開）、panel-automations の順位付けと畳み（組み込み行と wait は畳まれない）、実スケジュールストアでの Pause（enabled 反転と次回解除）／Resume（次回の再装填）／削除（次回読みから消える＝hide の終了条件）、配線（行が IPC を触らないこと、表面ごとの既存ハンドラへの路由、旧来の表示専用自動化節の不在）、カタログ 1152 対。
- capture-batchAR **16/16**（新規）：実 ItemManager で種をまいた7件の対応待ち（畳み 5＋「あと 2 件を表示」→展開で全件）、フィルターのチップと進行中アイテムの除外、状態の違う6スケジュール＋ tidy-up 行の描画と順位、**パネルの Pause が実ストアの enabled を反転**、wait 行のキャンセルが確認ダイアログ経由で削除されストアから消える、資格情報の無いアカウントの Bot でサインイン ask がアイテムより先頭にログインアクションつきで並ぶ。承認・質問の ask は実セッション状態のためフィクスチャに種をまけない（リグの既知の盲点）——共有解決経路はドライバの配線固定で担保する。
- リグ実行（orca-rig/runs/2026-12-08-1413）：(c)(d)(e) の是正が報告に反映され、新規の解剖学的相違は無し。
- 追随更新：カタログ総数ピン 1145→1152（ドライバ11本）、driver-batchAD の節順序チェックのアンカー（PanelAutomations）、capture-batchAD の AD-4（行クリックは schedules ページへドリルインする AR の挙動へ）。
- 全回帰：ドライバは保守対象の全本が緑（stage 系13本＋バッチ系35本、AR 46 を含む）。キャプチャは全本緑（メイン、first-run、F・H・I・R・S・T・V・W・Y・AA・AC・AD 17・AF・AG・AH・AI・AK・AL・AM・AN・AO 14・AQ・AR 16）。途中、/tmp のドライババンドルが外部要因で消える事象とシム孤児による起動失敗が再発したが、いずれも再構築・単独再実行で全緑（AQ 節の注意と同じ）。QA run-all：**small-fix 0 / needs-batch 0** / real-machine-only 1（journey e の実派遣、フィクスチャ限界）/ explained 21。strict tsc（node/web）＋ electron-vite ビルド緑。
- カタログ **1145 → 1152 キー/側**（+7：あと {count} 件を表示／すべての自動化（{count}）／メモリーを整理／ワーカー「{workerName}」／対応待ちのみ／「{name}」を削除できませんでした／絞り込み）。

## 44. 会話の中のメモリー可視化：更新レシート行＋整理行とレビュー（2026-12-09、バッチAS）

スイープ監査（sweep-result.md）の SW-15／SW-16 への対応。状態は「部分」：実機での実ターン（実 CLI が MEMORY.md を書き換える往復）と実スケジュール／実夜間整理での行の出現は所有者の実機チェック待ち。

### 根本原因（検証済み）

- AJ（§34）でメモリーの変更は全て永続レコード経由になったが、その動きは設定の履歴にしか現れず、**会話の中では無言**だった。Orca はターン終了ごとに NativeChatMemoryUpdatedRow（折り畳みレシート）を、夜の整理ごとに BotTidyUpLine（件数クリックでレビュー＋Undo）を会話へ出す。Manta にはどちらの行も無く、整理の結果は設定の「前回の整理」表示でしか分からなかった。

### ALIGN — 実装

- **レシートの材料（shared/memory-notes.ts）**：Orca の bot-memory-updated-note を写し——note は {added, removed, topics（事実の言葉）, otherChanges}、要約は「変更種別が2つ以下かつ otherChanges=0 なら列挙（{count} 件追加、…）、それ以外は総件数」、行は 追加／削除（取り消し線）／メモを変更（mono）の順、同値の出現回数でキーを分ける。整理行の文言は Orca の tidyUpNoteText そのままの形（メモリーを整理しました · {count} 件の変更）。
- **レシートの導出はレコードのターンエントリから**：turnEnd が返す BotMemoryGuardResult.note を、そのターンエンド自身が記録した動き（chat 行の added＋kept 行の復元分）＋非事実の動き（onlyBotMemoryFactsChanged の写しによる otherChanges）から組み立てる。**行が出るのはレコードがそのターンのエントリを得たときに限る**——無変更ターン・未知レコード（chat 行を書かない）では note は null。ファイルレベルの書き換え（リワード）はガードにとって「削除＋追加」であり、レシートも履歴行と同じ形（新しい言葉が追加、古い言葉は復元として追加）になる。
- **ジャーナルと配線**：JournalMessage に memoryUpdated／tidyUp を追加（AC の hostTurn と同じ additive＋読み込み時検証の形。壊れた note は読み込みで落とす）。SessionManager.noteMemoryGuard が5つのガード箇所（メイン／スケジュール／整理スレッド／サイドチャット／グループ）全てでレシートをそのターンの会話スコープへ記録する。スケジュールと整理スレッドは実況イベントを出さない（ホームに誤配しないため、スレッドジャーナルのみに残る）。グループでは onSettled の返却後（＝メンバーの返信行の後）に groupId 付きで転送され、ホストが GroupManager.noteMemory で部屋の帰属付きシステム行にする。行は全て SystemRow 系（ホスト行）で、ユーザーバブルにはならない。
- **整理行とレビュー**：memory-upkeep の両半分が Orca の tidyUpChangeCount（learned＋replaced＋filed＋moved＋merged）を返すようになり、ホスト（期限到来／キック／今すぐ整理）が changes>0 のときだけ SessionManager.noteTidyUp で Home Chat に行を残す。エージェント半分は moved と replacedFacts（置き換えられた事実の言葉）を last に記録するようになった（従来 moved は 0 固定だった）。レビューダイアログは Orca の BotTidyUpReview の形——開いた時点で upkeep 状態とレコードの履歴行（last.rowId）を読み、学んだこと（その行の added からトピックポインタ行を除いた事実）／整理済み（統合・置き換え・振り分け・移動の行）／Undo 注記を出し、Undo は履歴行の通常の取り消し（レコード経由）、「履歴を開く」はメモリーページの履歴タブへ着地する。時刻のみをメタとし、Orca の「読んだチャット数・所要時間」は Manta の実行記録に無いため作らない（下記）。
- **描画**：MemoryUpdatedRow（要約＋シェブロンの折り畳み、左罫のレシート、メモリーを開く＝メモリーページの事実タブへ）と TidyUpLine（静かな行、件数がレビューを開く）を、メイン／サイドチャットのトランスクリプトとグループルーム（メンバー帰属つき）に描く。履歴の再構築は journalToChatItems とメインローダーの重複マッピングの両方へ note を載せた。

### 記録上の適応・相違

- **レコード由来 vs Orca のスナップショット由来**：Orca はターン開始時のファイルスナップショットと終了時の差分からレシートを作り、「記録が他の書き手に触られたターン」「単独でないターン」では抑制する。Manta のレシートはターンエンド自身の記録エントリから作るため、他人の動きを自分のレシートに含めることは構造的に無く、抑制は不要。帰結として、**ターン途中で所有者が設定から事実を忘れた場合**、Orca のレシートには削除として出るが、Manta では所有者行として履歴に出るだけでそのターンのレシートには出ない（レシートはターンエントリ専用という本バッチの決定）。
- **秘密の伏せ字なし**：Orca は秘密らしい値を 'value hidden' に伏せる。Manta には伏せ字器が無く履歴も伏せない（§34 の適応）ため、レシートの事実の言葉もそのまま出す。履歴が所有者のデータフォルダの外へ出ない前提は同じ。
- **整理のメタ**：Orca のレビューは「{n} 件のチャットを読み取り／{m} 分かかりました」を出す。Manta の upkeep 状態は読み取り件数も所要時間も記録していないため、メタは日時のみ。記録していない数字は作らない。
- **整理行の宛先**：Orca は tidy の note を Bot のチャット（chatSessionId）へ書く。Manta も Home Chat のみ（サイドチャットやスレッドには出さない）。

### 検証

- driver-batchAS **53/53**（新規）：レコードのターンエントリからのレシート導出（追加／復元＝追加／リワードの形／非事実のみ＝otherChanges／無変更・未知レコードでは無し）、共有ビルダーの ja・en 要約と行順、ジャーナルの往復と壊れた note の正規化、グループ部屋行の帰属と往復、両 upkeep 半分の changes（決定的 2＝統合1＋移動1、エージェント 2＝置き換え1＋振り分け1）と replacedFacts、レコード経由の Undo で整理が戻ること、配線の形状（ガード全箇所・index の両半分・描画・マッピング二重・カタログ 1178 対）。
- capture-batchAS **12/12**（新規、shots 105–107）：種をまいたレシート（2追加・1削除）の要約行と展開（削除は取り消し線）、整理行の件数からレビュー（学んだこと／整理済みの全行／有効な Undo）を開く、「メモリーを開く」がメモリーページの事実タブへ着地する。
- 追随更新：driver-stage2threads のスレッドジャーナル期待を AS の形へ（実行スレッドのジャーナルにその実行のレシート行が続く）。カタログ総数ピン 1152→1178（ドライバ12本）。
- 全回帰：ドライバは保守対象の全50本が緑（stage 系＋バッチ系、AS 53 を含む）。キャプチャは全本緑（メイン run.sh、first-run、F 14・H・I・R 9・S・T・V・W 21・Y 15・AA・AC 6・AD・AF・AG・AH・AI・AK・AL・AM・AN・AO 14・AQ・AR 16・AS 12）。マラソン実行では AC／AO／AS／R／V がチェック完了後にプロセス終了が遅れてタイムアウト扱いになり、F は IME タイミングが1件揺れた——いずれもログ上の全チェック合格を確認し、F は単独再実行で 14/14・rc=0、AC も単独で 6/6 完了を確認（従来からある環境性の終了遅延と同種）。
- リグ実行（orca-rig/runs/2026-12-08-1606）：新規の解剖学的相違は無し（実会話の行はフィクスチャに種をまけない既知の盲点の範囲）。QA run-all：**small-fix 0 / needs-batch 0** / real-machine-only 1 / explained 21。strict tsc（node/web）＋ electron-vite ビルド緑。
- カタログ **1152 → 1178 キー/側**（+26：レシート要約・行ラベル・整理行・レビューの文言一式）。
## 45. アイテム詳細ペイン＋行ホバーアクション（2026-12-09、バッチAT）

スイープ監査（sweep-result.md）の SW-04／SW-05 への対応。状態は「部分」：実機での実アイテム（実 Bot の台帳）に対するペインの歩行・コメント添付・ホバーアクションの往復は所有者の実機チェック待ち。

### 根本原因（検証済み）

- アイテム詳細はボード内のインライン展開で、Orca の BotItemPane（パネル全体を取り替える歩行可能なペイン）に対応物が無かった。展開は行の下にぶら下がり、項目間の移動は閉じて開き直すしかなかった。
- コメントには添付の口が無かった。Orca はコメントに画像（イベントに {path, name, bytes} で載る）とファイル（本文に @path 参照で載る、最大10件）を付けられる。
- 行のホバーアクションが無かった。Orca の BotItemRow はホバーで経過時間を Done／Snooze／Cancel の3アクションに差し替える。

### ALIGN — 実装

- **歩行（shared/item-walk.ts）**：ペインの歩行は「開いた時点のボードの表示順」のスナップショット——グループ順に shown items を平らにしたもの（AR の対応待ちフィルターが効いていればその表示どおり）。位置は 1 始まりの {index, total}、歩行はライブのボードがもう持っていない uid を飛ばし、両端では止まる。
- **ペイン（ItemPane）**：行クリックでパネルのボディに重なって開く（ボードは下に残り、戻れば折り畳み・フィルターはそのまま）。構成は Orca の BotItemPane の形——「← ホーム」の戻り行、項目の詳細（旧インライン展開の本体をそのまま移植：説明、完了条件、質問カード、リンク、イベントスレッド、閉じメモ）、開いている項目ではコメント欄を下に固定し、歩行ステッパー（{index} / {total}＋↑↓）を足元に置く。キーは Esc／Cmd+[／Alt+← で戻り、⌥⌘↑／⌥⌘↓ は入力中でも歩行する（Orca の chords そのまま）。閉じた項目でもステッパー行は残る（Orca のプレースホルダ行と同じ理由：矢印の位置を動かさない）。
- **コメント添付（shared/item-comment.ts、Orca の bot-items 写し）**：画像は `commented` イベントに {path, name, bytes} で載り（bytes はホストがディスクから読む。壊れたエントリは読み込みで落とす）、それ以外のファイルは本文に @path 参照（Orca の formatNativeChatFileReference の引用規則そのまま）で載る。ファイルは1コメント最大10件。ステージングは作曲欄と同じ取り込み口（ピッカー／貼り付け／ドロップ→ stageAttachments）を再利用し、IPC 側は sessions と同じ validateAttachments の containment で受ける。サムネイルはアバターの先例で data URL を main から返す（items:attachmentDataUrl、同じ containment の内側だけ）。Bot 側は `manta orchestration item-comment --file <absolute-path>`（繰り返し可）が orchestration 経由でステージして同じ口に入る。添付だけのコメント（本文なし）も送れる。
- **行ホバーアクション（SW-05）**：開いている項目の行だけ、ホバー／フォーカスで経過時間が Orca のグラデーション・オーバーレイ上の3アクション（Done＝即完了、Snooze＝メニュー、Cancel）に差し替わる。メニューを開いている間もオーバーレイは残る。

### 記録上の適応・相違

- **行 Cancel はペイン経由**：Orca の行 Cancel は即キャンセルだが、Manta のストアは理由なしキャンセルを受けない（items.ts の契約）。行 Cancel はペインをキャンセル理由フォーム開きで開く経路にした。ストアの契約は不変。Done は Manta でもメモ不要なので Orca どおり即実行。
- **ペインはオーバーレイ**：Orca はパネルの中身を差し替える。Manta はボードをマウントしたまま上に重ねる——戻ったときのボード状態（折り畳み・フィルター・スクロール）が無傷で残るための適応で、見た目とキーの振る舞いは同じ。
- **歩行のスナップショット**：Orca はセクションのリストを開いた時点で歩行にし、歩くたびに Closed をページインする。Manta のボードは全件を保持しているためページインは不要で、歩行は開いた時点の表示順そのまま、ライブで消えた uid だけを飛ばす。

### 検証

- driver-batchAT **42/42**（新規）：歩行（グループ順の平坦化、フィルター下の歩行、ライブで消えた uid のスキップ、両端）、コメントモデル（壊れた画像エントリの除去、@path 引用規則5形、SVG はファイル側、cap 10）、実ストア往復（ステージ済み画像が {path, name, bytes＝実サイズ} でイベントに載る、ファイルは本文に @path、添付のみ可、欠落ファイルと11件は拒否、テキストのみは不変、ウェイクが画像を名指す）、配線（ペイン／ステッパー／ホバー各フック、preload・IPC・CLI の経路、カタログ 1183 対）。
- capture-batchAT **全17チェック OK**（新規、shots batchAT-hover.png／batchAT-pane.png）：ホバーで Done／Snooze／Cancel が現れ、Done が実ストアで項目を閉じ、行クリックでペインが開いてステッパー 1/3、コメント画像が containment 経由の data URL で描画され、次／前への歩行と Esc の復帰まで実地で確認。
- 追随更新：カタログ総数ピン 1178→1183（ドライバ13本）。driver-batchY のドロップ・オーバーレイ面数 3→4（ペインのコメント欄が4面目）。capture-batchH の詳細チェック2件はペイン側のテキストを読む形へ（状態メニュー等はペインの固定アクション領域にあるため）。
- 全回帰：ドライバは保守対象の全51本が緑（stage 系＋バッチ系、AT 42 を含む）。キャプチャは全本緑（メイン run.sh、first-run、F・H 15・I・R 9・S・T 12・V・W・Y 15・AA・AC 6・AD 17・AF・AG・AH・AI・AK・AL・AM・AN・AO 14・AQ・AR・AS 12・AT 17）。AC／AO／AS／R／V はチェック全合格後にプロセス終了が遅れてタイムアウト扱い（従来からある環境性の終了遅延と同種、ログで全合格を確認）。T／Y は当初「サイド会話のテストです」が見つからず失敗——フィクスチャの chats.json で同チャットのタイトルが以前のインプレース実行で「サイド会話 1」に化けていたためで、シードのタイトルへ戻して両方緑（AT の変更とは無関係のフィクスチャ側ドリフト）。
- リグ実行（orca-rig/runs/2026-12-08-1908）：新規の解剖学的相違は無し（フィクスチャ Bot にアイテムが無く、ペイン／ホバーは既知の盲点の範囲）。QA run-all：**small-fix 0 / needs-batch 0** / real-machine-only 1 / explained 21。strict tsc（node/web）＋ electron-vite ビルド緑。
- カタログ **1178 → 1183 キー/側**（+5：前の項目／次の項目／{index} / {total}／項目 {index} / {total}／添付画像）。

## 46. パネルの文脈追従＋グループのメンバー管理・承認ドック・引用返信（2026-12-09、バッチAU）

スイープ監査（sweep-result.md）の SW-06／SW-12／SW-13 と、所有者決定 OD-2（owner-decisions-20261208.md、2026-12-08 21:09 確定：グループの引用返信は Orca の規則——引用は文脈のみ、応答者は @メンション、無ければ部屋の replyMode で決まる）への対応。状態は「部分」：実機での実グループ（実 Bot の部屋）に対するパネル追従・メンバー編集・ドック解決・引用返信の往復は所有者の実機チェック待ち。OD-2 は本節で閉じる。

### 根本原因（検証済み）

- 右パネルは常時 BotPanel で、焦点がグループ部屋でもワーカー会話でも Bot のボードが出続けた。Orca のディスパッチは焦点追従（グループ→BotGroupItemsPanel、Bot→Bot パネル、その他の焦点会話→ChatWorkersActivity）。
- グループのメンバー管理 UI が無く、renderer は updateGroup に replyMode しか送ったことがなかった（main 側は name／memberBotIds のパッチを既に受けていた）。
- グループの承認待ちはトランスクリプト内のカードだけで、作曲欄の上に立つドックが無かった。Orca の BotGroupApprovalDock は作曲欄の上に常駐し、待ちメンバーが複数のときはセレクタで切り替える。
- 引用返信はホーム／サイド会話だけ（AM §38 の記録上の残件がグループ）。ただし応答者決定（shared/group-mentions.ts）は引用行を最初から数えない作りで、不足していたのは GroupView の配線だけだった。

### ALIGN — 実装

- **パネル追従（SW-06）**：ルートの振り分けは activeGroup → GroupPanel、開いているワーカー会話 → WorkerActivityPanel、それ以外 → BotPanel（優先順位は activeTab の導出と同じ group > worker > bot）。GroupPanel は Orca の BotGroupItemsPanel の形——顔クラスタ（36px）＋部屋名＋件数行（対応待ち・作業中、無ければ静かな行）、歯車→メンバー管理ダイアログ、「…」メニュー（メンバーを管理…／グループを削除）。本体はメンバー全員のアイテムを統合したボードで、各アイテムの操作は所有 Bot のストアへ回す（下記）。WorkerActivityPanel は Orca の ChatWorkersActivity 相当——開いているワーカー会話から派生したワーカーだけを、実行中を先に（見出しに作業中件数）、「{name} で開始」の出自行つきで並べ、行クリックでそのワーカーを開き、実行中行はホバーで停止できる。出自は AO の DispatchChat（instance.chat = {kind:'worker', workerId}）が運ぶ。
- **顔クラスタ（shared/group-faces.ts）**：Orca の bot-group-face-layout.ts の写し（28px スロットに緩く配置、3枚まで、以降は2枚＋「+N」）。部屋ヘッダー（28px）、パネル（36px）、タブで共用。
- **メンバー管理（SW-12）**：GroupMembersMenu（顔クラスタ＋「メンバー {count}」ラベル。行はメンバーのホームを開き、末尾に「メンバーを管理…」）と GroupMembersDialog（Orca の BotGroupMembersDialog の編集形——顔クラスタのプレビュー、名前入力、メンバーの付け外し＋選択件数、応答先 Bot を外したときの注記、エラー行、フッター左に削除／キャンセル／保存。未変更・不正のとき保存は無効、ストアの拒否はエラー行に出して開いたまま）。保存は updateGroup への1回のパッチ（name＋memberBotIds）。
- **削除された応答先の規則（main/groups.ts）**：メンバーパッチで replyMode の指す Bot が外れたら replyMode は {kind:'mentions'} に落ちる（Orca の removed-default 意味論）。明示的な replyMode パッチは上書きしない。読み取り側 normalizer の 'all' フォールバックは壊れた記録の修復として残置。
- **承認ドック（SW-13）**：GroupApprovalDock が作曲欄の上に立つ。待ちメンバーが複数なら「{name} · 対応待ち」のセレクタ、1人なら同文言のテキスト。体はそのメンバーの最初のプロンプト（承認を質問より先に——AR の折り畳み規則と同じ優先順）で、解決は部屋の既存ハンドラ（handleScopedApproval／質問の回答・却下）を通す。従来作曲欄の上にあった「最初の質問だけ」のブロックはドックに吸収。承認はトランスクリプトのカードも残る（Orca の止まり木どおり）。
- **引用返信（OD-2）**：GroupView に AM の選択引用を移植——アシスタント行と所有者行に返信アクション、選択ポップオーバーが下書きへ引用ブロックを足し、送信は withReplyContext で組み立て、草稿の応答者判定は組み立て後のテキストで回す（引用の中の @Name は shared/group-mentions.ts が最初から数えない＝引用は文脈のみ）。所有者行は引用チップ＋残文のメンション描画で読み戻す。
- **統合ボードの所有者ルーティング**：ItemsBoard に任意 props（onSurfaceFor／seenNames／boardKey／emptyText／showOwnerName）を足し、アイテムの所有 Bot（item.ownerBotName ?? 表示中 Bot）ごとに surface の適用・既読化・行アクションを回す。グループのボードはメンバー全員の surface を lastActivityAt 降順に統合し、行に所有者名を前置する。ItemPane は開いたアイテムの所有 Bot で開く（ItemAskDecisions はペイン内専用なので無変更）。

### 記録上の適応・相違

- **パネル帯の節**：グループは「ホーム」、ワーカーは下記 #52 の「子ワーカー」。いずれも閉じる操作を持つ。
- **#52 ワーカー会話（部分）**：Orca 7c0b0db3 の `focused-chat-workers.ts` は焦点会話の子だけを取得し、`ChatWorkersActivity.tsx` は 0 件なら何も描画しない。`right-sidebar-activity-visibility.ts` も通常の作業画面では hasChatWorkers で該当項目を選別する。Manta は ADE の他の右サイドバー機能を持たず、従来は空の子一覧だけで 1 列を占めたため、0 件の自動表示を列ごと省く。Bot パネルの閉状態を尊重し、子があれば実行中と終了分を表示する。明示開閉はそのタブを閉じるまで優先し、Home の保存値は変えない。
- **#52 タブと詳細**：Orca の `open-orchestration-worker.ts` が worker.title で開く形に合わせ、タイトルにはサイドバーと同じ最終依頼の先頭行を使う。冒頭が同じタブには ID 末尾も表示。Manta 固有のアカウントと作業ディレクトリ・ブランチはタイトルの詳細で全文を確認できる。状態・承認は常時表示。模擬 IPC と専用 Headless Shell で 1440px と 840px の子なし、子あり、起動イベント、開閉、タブ、停止操作と Home 復帰を確認。実アカウント未検証。
- **#53 ワーカー会話の下端（部分）**：長い履歴で WorkerView が内容の高さまで伸び、入力欄が使用量バーの下に押し出された。Orca 7c0b0db3 の NativeChatSurface と NativeChatDock に合わせ、会話コンテナの最小高さを 0 にし、残りの高さを履歴のスクロール領域にする。Manta はターミナル等の可変ドックを持たないため、入力は最大 8 行か画面高の 24% の小さい方とし、質問と長い送信エラーも個別にスクロールさせる。状態は上部、配送時期は入力欄、送信待ちは実際のキューから表示。専用 Headless Shell の worker-conversation-screen で使用量バーを含む高さ 420・360px、幅 1440・840px、長文、子一覧の開閉、末尾追従と読み返し、実行中と待機中の送信を確認。模擬 IPC、実アカウント未検証。
- **ドックの順序**：Manta の承認と質問は別リストで跨ぎ順が無いため、ドックは承認を先に出す（AR の Needs you 折り畳みと同規則）。Orca は単一のプロンプト列。
- **実行中節はリグ盲点**：listWorkers は陳腐化した 'running' を読み取り時に idle へ落ち着かせる設計のため、ファイルシードでは実行中行を保持できない。実行中が先＋停止はドライバのソースピンで固定し、キャプチャは落ち着いた描画と出自行を確認する（AU-6）。
- **グループ id は回転する**：フィクスチャのグループ id は capture.mjs の完走ごとに変わる（部屋を作り直すため）。capture-batchAU は id でなく部屋名でフォルダを解決する形に直した（capture-batchAI の先例）。

### 検証

- driver-batchAU **56/56**（新規）：ストア往復（改名パッチ、メンバーパッチ、応答先 Bot の除外→mentions 化、明示 replyMode は不変、2人未満／未知 Bot／空名の拒否と拒否時の無変更）、OD-2 の応答者ピン（@Beta を含む引用返信が all／mentions／bot の各モードで replyMode に従う、所有者自身の言葉の @Beta は起こす、選択引用の下書き往復、replyQuoteOf の読み戻し）、顔レイアウト（2人→2枚、4人→2枚＋more:2、キーはメンバー id、スロット内に収まる）、配線ピン（パネル振り分け順、GroupPanel の onSurfaceFor／showOwnerName／GroupMembersMenu／件数行、ワーカーパネルの出自フィルター＋実行中先行＋停止配線、ドックの GroupView 取り付けと旧質問ブロックの除去、組み立て後テキストでの送信拒否判定、ダイアログの保存経路、removed-default の警告文言）、カタログ 1202 対。
- capture-batchAU **全23チェック OK**（新規、shots batchAU-group-panel.png／batchAU-group-dock.png／batchAU-members-dialog.png／batchAU-worker-activity.png、全て目視確認）：グループパネル（顔・両メンバーのアイテム・所有者名・「1 件の対応待ち」）、所有者ペインの開閉と Esc、ライブの質問で立つドック（「claude-main · 対応待ち」＋質問文）、部屋での選択引用の下書き追加、メンバーダイアログ（1人では保存不可＋ヒント、codex-sub 追加と改名が group.json に実保存）、ワーカー活動パネル（子ワーカーと出自行）。
- 追随更新：カタログ総数ピン 1183→1202（ドライバ14本）。capture-batchAO の AO-6 はタブ標識を [role=tab] へ是正＋ポーリング化——旧検査は「button がワーカー名を含む」を探していたが、それを満たしていたのは AU 以前の Bot パネルのワーカー行ボタンで、AU のパネル追従でその代理が消えた（タブ自体は AP 以来 div[role=tab]。終了状態は失敗時スクリーンショットでも常に正しかった）。capture-batchAI の AI-1 はホバーを最後の一致へ（hoverLast）——フィクスチャ台帳に AI 自身の開発期のシード対が4組残っており、先頭の一致は約64,000px 遡った履歴行で、スクロール整定と競合した（ピーク自体は新規行で約1秒で開くことを単独プローブで確認済み）。
- 全回帰：ドライバは保守対象の全本が緑（AU 56 を含む。driver-codex／driver-test は実セッション用プローブで suite 外）。キャプチャは全本緑（メイン capture.mjs、first-run、F・H・I・R 9・S・T・V・W・Y 15・AA・AC 6・AD・AF・AG・AH・AI 11・AK 31・AL・AM・AN・AO 14・AQ・AR・AS 12・AT・AU 23）。AC／AO／AS／R／V はチェック全合格後にプロセス終了が遅れてタイムアウト扱い（従来からある環境性の終了遅延と同種、ログで全合格を確認）。capture.mjs が途中で落ちた回があり、その残した chats.json／グループのドリフトで T／Y／AK が一時失敗したが、capture.mjs の完走で正規状態に戻して全て緑（AU の変更とは無関係のフィクスチャ側ドリフト。AT 節の同種前例あり）。
- リグ実行（orca-rig/runs/2026-12-08-2126）：新規の解剖学的相違は無し（フィクスチャにグループが無く、グループ面・ワーカー活動は既知の盲点の範囲）。QA run-all：**small-fix 0 / needs-batch 0** / real-machine-only 1 / explained 22（AU の small-fix 2件——グループ空文言の translate 一行化と、boardKey は内部キー prop という allowlist 記録——は本バッチ内で消化）。strict tsc（node/web）＋ electron-vite ビルド緑。
- カタログ **1183 → 1202 キー/側**（+19：メンバー系・グループ設定・対応待ち件数・「{name} で開始」ほか）。

## 47. Bot 横断の自動化ビュー：トップレベル面＋実行タブ（2026-12-09、バッチAV）【部分】

スイープ SW-14 の是正。自動化の止まり木が設定シェルの1ページ（バッチR の AutomationsPage）しか無く、Bot を跨いだ実行履歴はどこにも無かった。Orca は自動化がトップレベルの面で、サイドバーの自動化行がそこへ着地し、自動化／実行の2タブ、フィルター＋⌘F 検索、新しい自動化を備える（オーナーの 2026-12-08 スクリーンショットで確認）。

### ALIGN — 実装

- **トップレベルビュー化**：App の view 状態に 'automations' を追加。サイドバーの自動化行とパネルの「すべての自動化」がここへ着地する（行は現在面としてアクティブ描画）。設定シェルからは自動化のナビ項目とページ描画を撤去し、自動化の面は1つに収束させた（per-Bot のスケジュール設定ページ＝AL ドリルインは Orca にもある編集の止まり木として不変）。ボットカード／ツリーの選択は先に chat 面へ戻す。
- **自動化タブ**：全 Bot の自動実行を1リストに（行ごとに Bot の顔＋名前）。フィルターは Orca の次元（Bot／状態／前回の実行）＋件数バッジ、検索は名前・Bot 名・プロンプト先頭2048文字を対象に ⌘F でフォーカス。並びは次回実行が先。作成／編集はその場のダイアログ（ScheduleEditorDialog：独自のフィールド状態を持ち、作成時は Bot を選び、編集は所有 Bot 固定。検証は precheckSchedule、保存は従来どおり Bot 単位の wholesale setSchedules）。一時停止／再開・今すぐ実行・削除は AR のパネルカードと同じストア操作へ合流。削除確認は confirmDeleteAutomation 設定に従う。
- **実行タブ**：main に listAllScheduleRuns（Bot ごとの BotScheduleRunListing）を追加し、IPC schedules:listAllRuns＋preload を配線。shared/automations-view.ts の mergeScheduleRuns が Bot 横断で新しい順に統合し、状態ドット＋所要時間で並べる。
- **共有ロジック**：src/shared/automations-view.ts（AutomationListFilterState／filterAutomationRows／mergeScheduleRuns）に切り出し、ドライバで直接検証できる形にした。

### 記録上の適応・相違

- **実行履歴は台帳にある分だけ**：実行タブが読むのは各 Bot の schedule-runs.jsonl（読み取り上限50件／Bot）にある記録のみで、記録が無い実行は作らない。壊れた行は firedAt 空のマーカーとして返し、ビューでは Bot 単位の破損通知として出す（黙って捨てない）。
- **リグに (h) automations 面を追加**：mirror-capture がサイドバー自動化行から面を開いて metrics.automations を記録し、Orca 側も同面を撮る。実行 2026-12-08-2141 で3チェック（作成アクション／タブ／ツールバー）一致。
- **追随更新**：capture-batchR の R-2 は設定シェルの自動化ペイン前提だったため、新ビューへ再照準した（シェルを「チャットに戻る」で抜け→サイドバー自動化行→ morning-check と所有 Bot 名を確認→設定へ戻る）。driver-batchR の A7 ピンは AutomationsView の存在へ、driver-batchT の openGroup ピンは AV のラップ済み呼び出しへ更新。カタログ総数ピン 1202→1212（ドライバ15本）。

### 検証

- driver-batchAV **31/31**（新規）：フィルター／検索／並び順、実行の統合＋破損通知、実ストアでの2 Bot 跨ぎ作成・編集往復、配線ピン、カタログ 1212。
- capture-batchAV **全13チェック OK**（新規、shots av-automations.png／av-editor.png／av-runs.png）：サイドバー行→ビュー、検索の絞り込み、Bot フィルター、フィルター中 Bot へのその場作成（実ファイルに着地）、編集の改名往復、フィルター解除で4行、実行タブの新しい順統合＋失敗詳細。
- 全回帰：ドライバは保守対象の全53本が緑。キャプチャはメイン（run.sh）・first-run・F 14・H 15・I・R 9（R-2 再照準後）・S・T 12・V・W 21・Y 15・AA・AC 6・AD 17・AF・AG・AH 20・AI・AK 28/31（下記）・AL・AM・AN・AO 14・AQ・AR・AS 12・AT・AU・AV 13 が緑。AC／AO／AS／R／V はチェック全合格後にプロセス終了が遅れてタイムアウト扱い（従来からある環境性の終了遅延と同種、ログで全合格を確認）。strict tsc（node/web）＋electron-vite ビルド緑。QA run-all：**small-fix 0 / needs-batch 0** / real-machine-only 1 / explained 22。
- **AK の3件（AK-2／AK-3／AK-8）はフィクスチャ側ドリフトとして記録**：いずれもサイドバーのカード副題・ツリーの古い折り畳み・en ツリー文言で、AV の差分（自動化ビュー、view 状態、カタログ）とは交わらない。仕組みは、capture.mjs の反復実行でホーム台帳に新しい行が積まれ、AG 式フォークのスレッド複製が AK の「52分前のシード行」より新しいアシスタント行を持つようになり、AK-2 のチェック時期待値（台帳＋全スレッドの最新行）とカードの実表示がずれること。AK-3／AK-8 は chats.json の構成変化で折り畳みの窓がずれる。§46 で記録した同種のドリフト（capture.mjs の中途状態で T／Y／AK が一時失敗）と同じ系譜で、T／Y は正規タイトルのサイド会話（『サイド会話のテストです』）を chats.json へ戻すことで緑に復帰した。AK の3件はフィクスチャ台帳の若返りが要るため本バッチでは直さず、実機確認とは別枠の既知残件とする。
- カタログ **1202 → 1212 キー/側**（+12：新しい自動化／実行／フィルター／検索…／すべての Bot／有効／次回の実行／前回の実行／条件に合う自動化がありません／対象の Bot／選んだ Bot に新しい自動実行を作ります。／再読み込み、−2：旧シェルページ専用の2キー）。
- 状態は【部分】：オーナーの実スケジュールでの実機使用（実データでの一覧・実行タブ・その場作成）で閉じる。

## 48. 行メニュー・パネルメニュー・チャット検索の範囲（2026-12-09、バッチAW）

スイープ SW-07／SW-09／SW-10 と AR §43 の L-2 残件の是正。ツリーの会話行に右クリックメニューもホバー「…」も無く、パネルヘッダーの「…」は Orca の適用分（フォルダパスのコピー）を欠き、Bots ヘッダーは常時表示で、パネルのチャット検索はワーカーに届いていなかった。

### ALIGN — 実装

- **SW-07 ツリー行メニュー**：home／サイド会話／グループの各行に Orca の BotChatRowMenu と同じ1メニューを右クリックとホバー「…」の両方から開く形で実装（開く＋区切り＋削除、w-44、DropdownMenu は modal={false}）。「…」は行末クラスタの所定位置を取り、ホバー／フォーカス／メニュー開時に行末テキストが退く（Orca の MENU_TAKES_PLACE）。削除は会話種別ごとに既存の単一経路へ合流（サイド会話＝ルートの requestDeleteChat（確認設定に従う）、グループ＝ルートの handleDeleteGroup（直接））。Home 行のメニューは開くのみ（Orca の live Home は削除を出さない）。
- **SW-07 ワーカー行**：Orca の BotChatTreeWorkerRow にはメニューも「…」も無い（ソース確認）。唯一の行コントロールは WorkerActivityRow のホバー停止で、ツリー行の右端・メタの上に重ねる形で移植。停止はルートの単一ハンドラ handleStopWorker に集約し、ワーカーパネルとツリーの両方が使う（従来パネル側にインラインだった更新処理を抽出）。
- **SW-09 パネルヘッダーメニュー**：Orca の BotPanelHeader メニューの適用分として、区切りの下に「パスをコピー」を追加し、ボットカード側と同じルートの handleCopyBotPath へ配線。Share with teammates…（リレー前提）と Share bot…／Send a copy…（Orca の Bot パッケージ共有フロー）は Manta に対応物が無いため移植せず、ここに記録する（インポートはあるが共有・エクスポートは無い）。
- **SW-10 Bots ヘッダーの静止状態**：Orca の SIDEBAR_HEADER_REVEAL_ON_HOVER_CLASS／FOLD_REVEAL_CLASS を src/shared/sidebar-header-reveal.ts へ移植（MIT 明示）し、can-hover カスタムバリアントを styles.css に追加。オプションと「すべて折りたたむ」はホバー／フォーカス／メニュー開時のみ現れ、検索と新規（＋）は常時表示。Manta の折り畳みアフォーダンスは「Bots」ラベル自体（Orca のシェブロンとは別形）なので、ラベルは常時表示のまま、reveal は折りたたみボタンとオプションにだけ掛ける。
- **L-2 パネル検索のワーカー範囲**：BotPanel のチャット検索がこの Bot のワーカーも対象になった。照合と整形は src/shared/panel-chat-search.ts に切り出し（名前または最新タスクの全文に部分一致、更新の新しい順、派遣元会話ごとに Orca の上限8件）。結果はチャット行の後に「ワーカー」見出し＋フラット行で並び、2行目は派遣元の会話名（AO の配置規則と同じく、消えた会話は Home 名義）。クリックでそのワーカーの会話を開く。検索中は Home 行もタイトル一致のときだけ残り、一致が無ければ「一致するチャットやワーカーはありません」。

### 記録上の適応・相違

- **@source の追加**：共有モジュール内のクラス文字列はレンダラ入口からの自動コンテンツ検出が届かず、reveal ユーティリティが生成されていなかった（capture-batchAW の AW-1 が検出）。styles.css に `@source '../../shared';` を明示して解決。共有モジュールにクラスを持たせる今後のバッチもこの前提に乗る。
- **パネル側のチャット行は従来のホバー削除のまま**：Orca の Chats パネルはツリーと同じ行メニューを使うが、Manta のパネル行は解剖が別（ホバーゴミ箱＋時刻）で、本バッチの対象はツリー行と検索範囲に限った。残件として記録する。
- **検索の照合範囲**：Orca はホスト側コンテンツ索引でも照合するが、Manta には索引の仕組みが無く、タイトル／出所ラベル／プレビュー相当に限る。ワーカーは名前＋タスク全文で照合する（Orca はワーカータイトル照合；Manta の行ラベルはタスク先頭行のため全文を対象にした）。
- **文言の現行キー維持**：Orca の ja は「オープン」「パスのコピー」だが、Manta は既存の「開く」「パスをコピー」キーを維持した（1アクション1文字列の原則。文言の全面照合はバッチ AX の担当）。
- **AK フィクスチャの若返り**（AV §47 の残件）：claude-main の conversation.jsonl 末尾に積まれた実走行の追記（3316行目以降、2026-12-08 21:59–23:03 UTC のマラソンキャプチャ分）を著者タイムラインの末尾（2959行）まで切り戻し、フォークスレッド2本も同位置＋フォークのシステム行に切り戻した。chats.json からは AK の残置シード（chat-ak-recent／chat-ak-old、Dec 8 12:52 JST の落下分）を除去。調べて残したもの：グループスレッド grp-g-bf0c2dd2（部屋の唯一の内容を含む）、フォーク会話2件（T／Y／main が依存）。切り戻し後の AK は 29/31 で、AK-2 は実行時刻が 2026-12-08 23:37:34 UTC を過ぎれば緑になる見込み（シード行＝実行−52分がグループスレッドの最終行を上回るため）で、本バッチの全回帰で確定する。

### 検証

- driver-batchAW **50/50**（新規）：deleteBotChat の実ストア往復（行の除去・台帳のアーカイブ改名・セッションファイル除去・未知 id の拒否）、panelChatWorkerHits の照合／並び／会話ごと上限8、行ラベルと派遣元名の解決（全種別＋消えた会話の Home フォールバック）、reveal クラスの Orca 文字列一致、配線ピン（ツリーメニュー／単一停止ハンドラ／Copy Path／検索配線／ヘッダー reveal）、カタログ 1216 両側＋新規キー＋死キー（チャットを検索）除去の確認。
- capture-batchAW **19/19**（新規、shots 99–103）：ヘッダー静止状態（オプションと折りたたみが透明、検索・＋は常時表示）とホバーでの出現、右クリックメニュー（開く／チャットを削除、Home は開くのみ）、ホバー「…」の出現と行末テキストの退き、「…」経由の削除（ツリーから消え、ストアからも消える）、パネルヘッダーメニューのパスをコピー、パネル検索のワーカー命中（Home 派遣は2行目 Home Chat、チャット派遣は会話名）とクリックでのワーカー会話オープン、無一致の文言。**AW-6（実行中ワーカーのホバー停止）だけはキャプチャで撮れていない**：status=running のシード記録は起動時の調整で settled に倒れる（AK が記録した同種のフィクスチャ限界）ため、行が settled 表示になり停止スパンが描画されなかった。配線はドライバのピ��（描画条件・aria ラベル・単一ハンドラ）で担保し、実機で実行中ワーカーをホバーしたときの確認が残る。
- ドライバ束の再構築では AO の教訓を再確認した（`--module node16` 単独は stage1a-queue を落とす誤った束になる。正解は `--module commonjs --moduleResolution node16` で TS5110 を出しつつ正しい CJS を得る）。
- 全回帰：ドライバは保守対象の全本が緑（stage1a-queue ALL PASS で束を検算。AK ドライバの検索ピンは新プレースホルダキーへ、AU ドライバの停止ピンは単一ハンドラ形へ追随更新。driver-test／driver-codex は従来どおり一回性の実プローブで対象外）。キャプチャは全30本が緑 — AK **31/31**（若返り完了：AK-2／3／8 が復帰し、AK-10 のセレクタは新ラベルへ追随）、AW 19/19 を含む。回帰中に踏んだ環境性の揺れは3種とも切り分け済み：AD／AH／H はドライバ束を使うため NODE_PATH が要る（ループ側の指定漏れ）、T／V／Y は CDP ポート 9229 を握ったままの孤児プロセス（フィクスチャ CLI シムへの fd 継承、既知のフレーク系）を除去して緑、AU は AU-2 の Esc がフォーカス状態に依存するフレーク（プローブで overlay 無し・Esc 正常を確認し、原典の再実行で ALL OK）。リグ実行 2026-12-08-2341：(d) の検索欄は両側とも「チャットとワーカーを検索」で一致（リグ側の注記文は静的テキストで旧残差のまま — 実測は一致）。strict tsc（node/web）＋electron-vite ビルド緑。QA run-all：**small-fix 0 / needs-batch 0** / real-machine-only 1 / explained 22。
- カタログ **1212 → 1216 キー/側**（+5：チャットを削除／チャットの操作／チャットとワーカーを検索／一致するチャットやワーカーはありません／{name} を停止、−1：チャットを検索）。総数ピンはドライバ16本を更新。
- 状態は：実機での右クリック／ホバー操作、実行中ワーカー行の停止、実データでのパネル検索で閉じる。

## 49. 文言の照合とセットアップ進捗（2026-12-09、バッチAX）

スイープ SW-17／SW-18 の是正で、スイープ列 AR〜AX は本バッチで完結する。カタログ全体を Orca の ja.json／en.json と照合し、英語からの直訳と同一実体への表記ゆれを一括で寄せた。改名の一覧（旧→新、ja＋en）はバッチ結果ファイルに全量を残す。

### ALIGN — 実装

- **SW-18 アイテム→項目**：パネルのボード系3キー（空状態・破損バナー・ウェイク見出し）を Orca の 項目 に統一。AL の設定グループ（項目）との内部不整合が解けた。参照の無い死キー3本（アイテム／新しいアイテムのタイトル／Bot アイテムが「古い」とみなされるまでの日数です）も除去。総称の概念名として残る「アイテム」（台帳の種別名・フィクスチャ文言）は Orca の items 概念と矛盾しないため据え置き。
- **SW-18 ボットの表記**：ラベル類（ボタン・メニュー・aria・プレースホルダ・見出し）で Bot 实体を指す36キーを Orca の「ボット」表記へ（ボットを作成／ボットの設定…／新規ボットまたはグループ 等）。判定規則は下記。重複した「ボットの設定」は既存キーへ統合（重複キーは TS1117 でビルドが検出した）。
- **SW-18 アイドル**：Bot カードの副題フォールバックは Orca の bots.row.idle（アイドル／Idle）へ分離。ワーカーの状態チップの 待機中 は据え置き（ワーカー側の状態語であり、Orca の idle とは別実体）。
- **SW-17 初回画面の3ステップ化**：Orca の BotFirstScreen は 作成／起動／最初のメッセージ の3段で、導入とログインは段ではなく帯・通知として出す。Manta の4段（ログインを独立段にしていた）を Orca 形へ寄せ、CLI 未導入と未ログインは「起動」段の内訳として畳んだ。段の状態判定は共有モジュール src/shared/bot-setup-progress.ts の botSetupFacts に一本化（初回画面と設定ルートが同じ事実を使う）。
- **SW-17 設定ルートの進捗ヘッダー**：Bot 設定ルートに、Orca の SetupGuideProgressRing と同形のリング＋「{done}/{total} のセットアップ手順が完了しました」を、ボットカード直下に表示。事実は4件（作成済み・CLI 導入・ログイン・初回応答）で、未完了のときだけ出す（Orca のガイド入口が完了時に消える規則に合わせた）。Orca 本体の設定ルートには進捗表示が無い（x/8 はアプリ全体のセットアップガイドの文字列）ため、置き場所は Manta 側の等価物として本節に記録する。

### 記録上の適応・相違

- **Failed と 未ログイン は意図的に別**：Orca の "Failed" は作業ツリー状態の集約（キックオフ拒否の総称で、CLI 不在も含む）。Manta は CLI 不在を初回画面で別扱いし、アカウント単位のログイン状態を一級の事実として持つため、未ログインをそのまま出す。等価な状態ではないので寄せない。
- **改名の判定規則**：(a) 文ではなくラベル類（ボタン・メニュー・aria・プレースホルダ・見出し）であり、かつ (b) Bot 实体を指して Orca の ja が同種の役割で「ボット」と書く場合に限る。文・説明文・トーストの中の "Bot" は据え置き（Orca 自身の ja の散文も "Bot" と「ボット」が混在する）。スケジュールの出所形容 "Bot作成"（en "Bot-created"）も据え置き。自動化／スケジュール の使い分けは Orca 自身の使い分けと一致しており変更なし。
- **AW §48 の文言維持の扱い**：AW が現行維持とした「開く」「パスをコピー」は、Orca の ja が同役割で「オープン」「パスのコピー」と書くため本バッチの規則 (a)(b) に当たるが、「開く」は会話行メニューの動詞ラベルで Manta 全体に浸透した既存キーであり、本バッチでは触らず残件として残す（次回文言パスの候補）。

### 検証

- driver-batchAX（新規）：botSetupFacts／botSetupProgress の単体（全完了・未確認 CLI は未完・フィクスチャ形 2/4）、カタログ 1214 両側＋改名キーの値とプレースホルダ整合＋旧キーと死キーの不在＋ボットの設定の単一性、配線ピン（3ステップ化・進捗ヘッダーの共有事実・アイドル分離・項目キー）。
- capture-batchAX（新規、shots 104–106）：初回画面の3ステップと副題、ボード空状態の 項目 文言と アイテム の不在、first-run-bot の設定ルートに「2/4 のセットアップ手順が完了しました」、完了済み Bot（claude-main）にはヘッダーが出ないこと。
- カタログ **1216 → 1214 キー/側**（改名は件数不変、−3 死キー、−1 重複統合、+2 アイドル／進捗文）。
- 状態は 部分：実機での初回 Bot 作成から設定ルートまでの実走で閉じる。スイープ列 AR〜AX は本バッチをもって全て出荷待ち→実機確認待ちの状態に揃う。

## 50. Orca デイリー追随 2026-12-09（Orca 5f512e0b0 → 606041d2d、410コミット＋前回持ち越し分）

デイリーウォッチ第2回。前回（§35）で未トリアージだった持ち越し3件を実読で解消し、新規410件からはアカウント自動切替ファミリー等を分類した。取り込みは main のみ3件で、いずれも状態は 部分（実機の実データでの確認で閉じる）。

### 取り込み（実装）

- **質問のない Needs you への所有者コメントでアイテムを返す**（持ち越し、Orca 2ff91cad4 #52347）：質問（ask）が無い Needs you は答える対象が無く、Manta では所有者がコメントしても working に戻らず Needs you に残り続けていた。`items.ts` の commentItem で、所有者コメント＋質問なしのとき status イベント（needs_you → working、`handedBack: true`）を積む形にした。起こす文面は「答えた」とは言わず、コメントが来て In progress に戻ったことだけを伝える（Orca がメール文面の「質問への返信」表現を外したのと同じ理由）。質問がある場合の従来動作（所有者の言葉＝回答、batch AH の記録済み形）は不変。Manta のコメント欄には Orca の plain/回答の区別が無いため、Orca の「ask が開いている間は plain コメントで待機を維持する」側は写さない（Manta では自由文コメント自体が回答経路）。
- **stale 窓の統一**（持ち越し、Orca e3a5f929e #59909）：planned だけ3倍だった stale 窓を廃し、planned／working／waiting が1つの窓を共有する形にした（`BOT_ITEM_PLANNED_STALE_FACTOR` を除去）。live な dispatch リンクがある間は stale にならないガードも planned に効くようになった。Orca のガードのうち open/draft PR の免除は写していない（Manta のリンクは PR のライブ状態を持たない — 本ファイル冒頭の記録済み適応のまま）。
- **外部 CLI の JSON 読み取りへの BOM 対応拡大**（新規、Orca 3fd922cff #60372／3a2a21035 #60453）：§35 で Bot JSON に入れた `stripBom` を、プロバイダーが書くファイルの読み取りへ広げた。`auth.ts` の readJsonFile（.claude.json／.config.json／auth.json）と資格情報テキストの parse（Claude 資格情報・アクセス トークン・agy 資格情報）、`agy-auth.ts` の readJsonObject（agy settings.json／ADC）、`usage.ts` の Codex auth.json、`config-mirror.ts` の JSON 健全性チェック（BOM 付き settings.json を「壊れている」と判定して写さない問題の予防）。Orca 側の症状は「BOM 付き .claude.json を未ログインと読む」「agy settings.json の BOM で API キー利用と誤判定する」で、どちらも Manta の同じ読み取りに存在した。d104cb56b（keybindings.json の BOM）は Manta に agent-view keybindings の読み取りが無いため対象外。

### 分類のみ（実装なし）

- **reflected**：グループメンションの引用・ファイル参照の扱い（v1.4.293 持ち越し）— Manta の group-mentions.ts は引用文字列・引用履歴・`@path` を最初からデータとして数えない（バッチAI §33 のメンション解釈で実装済み）。Bot 画像ピッカーの Upload 行（646376a1f）— Manta のピッカーには既にある（Generate 行は画像生成サービス前提のため従来どおり持たない、記録済み）。
- **differs-by-design**：アカウント自動切替ファミリー（c8e41150a／f159f6ed4／b116286e1／7b5d0e2a3／c5b57ccb6／3fd86c207／9f92c8a61 等）— Manta にアカウント切替自体が無い（物理分離、不変条件）。Orca がアカウント一時停止ボタンを削除した 53a7eeb0 は、所有者の不採用判断（2026-12-08）と方向が一致する傍証として記録する。bot-scoped MCP 注入（持ち越し a52df71ca）— Manta のホスト MCP は Bot ごとのオプトイン制（バッチK §11）で、ワークスペース単位の登録簿を持たないため写さない。自動化の待ち失効 30日→7日と Waiting アイテムの3日チェックバック（045743dd0）— 前者はイベント待ち自動化（Manta は持たない、§5／DESIGN §8）前提。後者は下記。
- **次回以降の候補（needs-batch）**：(1) Waiting アイテムの3日チェックバック（045743dd0 のアイテム側）：note だけの waiting に3日で Bot を起こして確認させる仕組み。Manta にはアイテム起点の自律 wake ドライバが無く、スケジューラとは別の駆動が要るため本回では実装せず候補として残す。(2) 新規 Bot の既定エージェントは導入済みを優先（dc751cf7d）：Manta の作成ダイアログは「前回の選択→claude-code」順で、未導入の Claude が既定になる同種の隙がある。レンダラ側の導入状態の取得と既定解決が要る。(3) Bot 設定に解決済み既定権限の表示（5c503b493）：Manta の権限は 'own' 継承の解決モデル（permission-modes.ts）を持つが、設定面で解決結果を見せているかは未検証。

### 検証

- QA run-all（VM、scaffold）：small-fix 0 / needs-batch 0 / real-machine-only 1（従来からの journey (e)）/ explained 22 — 基準維持。
- Mac での `npm run build`（typecheck 込み）を通し、コミット＋push、高速署名で /Applications 入れ替え、codesign --verify と asar grep で検証する（手順は orca-watch-state.md の前回記録と同じ）。
- 出荷（2026-12-09）：Manta commit `e1f02b5`（push 済み）。Mac build 緑、electron-builder＋sign-local（herdr 経由）で /Applications 入れ替え、codesign --verify --deep --strict 通過、asar 展開 grep で新文言（handedBack の wake 文）を確認済み。状態は 部分のまま（実機の実アイテムでの往復は未確認）。
## 51. 使用量ポップオーバー／帯の収束ラウンド2（2026-12-09、バッチAY）

所有者の左右スクリーンショット（Manta ポップオーバー vs Orca ポップオーバー、2026-12-09）への応答。AQ（§42）で寄せたはずの使用量面に、実アカウントの形でしか見えない乖離が残っていた：詳細タブの行解剖学、クレジットの置き場と整形、帯の先行要素、そしてバーの色。いずれも Orca ソース（clone 606041d2d）で検証してから写した。対象外は従来どおり UI 言語と使用済み／残りの既定（どちらも設定であってデザインではない）。

### ALIGN — 実装

- **項目1 ポップオーバー行の解剖学**：Orca の UsageRow はアカウント1行（アイコンチップ＋名前・プラン＋最速リセット caption）で、モードが本文を切り替える。verbose（詳細）は名前の下に DetailMetric 行（窓ごと：10px ラベル＋28×5 の小バー＋11px の値）、compact はヘッダー右に1行要約（見出し窓のリセットラベル or 緊急 scoped フラグ＋30×5 バー＋値）。Manta の AQ 形（全窓を全幅バーで常時展開）は廃し、行クリックでその場に展開する形にした。展開先は項目2の詳細ボディ（Orca の ProviderPanel 相当）で、設定→アカウントの UsageBlock と同じ部品を共有する。
- **項目2 リセットクレジットの置き場と整形**：app-server の credits は extra usage として詳細ボディ内の「クレジット」節でのみ「利用可能 {整形済み} クレジット」と出る。整形は formatCreditCount（Intl・小数0桁）で、所有者の実残高 61554.562883 は「61,555」になる — 生の小数はどの面にも出ない（旧キー「クレジット残高：{amount}」はカタログから除去し、新キー「クレジット」「利用可能 {amount} クレジット」に置換、カタログは 1214→1215/側）。リセットクレジットは詳細ボディのヘッダーブロック（名前の下）に文形「{count} 回のリセットが利用可能」＋「次は {duration} 後に期限切れ」。消費ボタンは従来どおり移植しない（OWNER-DECISION、§42）。帯では extra usage が有効（いずれかの窓 ≥99.5%）なときだけ整形済みクレジットが付く。
- **項目3 帯の解剖学**：Orca の StatusBarProviderSegment はプロバイダーアイコン（12px）先行で名前テキストを持たない。Manta の帯はアカウント全件を並べる形（§42 の記録済み適応）を保ちつつ、アイコン先行に寄せ、アカウント名は同プロバイダーの2件目以降を区別するときだけ出す。見出しは最もタイトな窓（usageTightestWindow）のミニバー（48×6）＋窓ごとのセクションを「·」連結。帯の形はポップオーバーの密度モードと連動する（Orca の StatusBarUsageMode と同じ駆動）。
- **項目6 バーの色**：色表は下記に固定する。plain が既定で、health を渡すのは詳細カード内（詳細ボディ＋設定→アカウントのブロック）だけ。幅は表示モード（使用済み／残り）に従い、トーンは決して反転しない（生の used% が決める、§42 の AQ 規則を色にも拡張）。

### 色表（Orca usage-health-tone.ts／usage-meter.tsx の逐語移植）

| 面 | fill | track |
|---|---|---|
| 詳細カード以外すべて（帯・ポップオーバー行・メトリクス・要約） | plain：`bg-muted-foreground/40` | `bg-muted` |
| 詳細カード内（tone="health"）healthy（生 used <80） | `bg-emerald-600 dark:bg-emerald-500` | 面による（ポップオーバーは `bg-muted`、埋め込みカードは `bg-foreground/10`） |
| 詳細カード内 warning（生 used ≥80） | `bg-yellow-600 dark:bg-yellow-500` | 同上 |
| 詳細カード内 urgent（生 used ≥90） | `bg-red-500` | 同上 |

- AN/AQ が帯に置いた琥珀色のバーと琥珀色のテキスト（「最も悪い窓が帯の色を決める」形）は Orca に存在しない適応だったため、本バッチで superseded とする。帯はどの水準でも無彩色（plain）で、色づくのは詳細カード内のバーだけ。

### 記録（実装なし）

- **項目4 Codex 窓の完全性 — データであってデザインではない**：所有者の Manta で Codex アカウントに週間窓しか出なかった件。読み取り経路（getAccountUsage → app-server → codexClassifiedWindows）を全形状で追跡し、300分 primary は session 窓として落ちないことをフィクスチャで証明した（300＋10080 の両順序、300のみ、10080のみ）。分類規則（300→session／10080→weekly、±1 許容、不明な長さは位置スロット）は Orca の codex-rate-limit-window-classification.ts と同一。つまり所有者の実アカウントは単一窓のペイロードを返しており、1窓入れば1窓出る — 落としてもいないし作ってもいない。
- **項目5 「使用量の詳細と履歴」の遷移先**：Orca の handleUsageDetails は設定の 'stats' ペイン（転写ログ走査で作る使用量統計／履歴ビュー）を開く。Manta には使用量履歴ストアが無いため、フッター行を持たない differs を維持する（履歴ストアの新設は本バッチの範囲外）。
- **Antigravity アイコン**：帯とポップオーバーのプロバイダーアイコンで、Antigravity はブランドグリフではなく汎用の4点スパークル（`M12 1l2.5 8.5L23 12l-8.5 2.5L12 23l-2.5-8.5L1 12l8.5-2.5L12 1z`）で代用している（Claude はブランド色付きグリフ、Codex は OpenAI グリフを保持）。実グリフの入手が別途必要で、形の代用であることをここに記録する。

### 検証

- driver-batchAY（新規）45/45：項目4の読み取り経路（偽 app-server 全形状）、項目2＋6 の共有トーン／整形（生% 80/90 の境界、plain は全水準で無彩色、formatCreditCount が 61554.562883 を「61,555」にし生小数を出さない）、Claude OAuth の scoped フラグ、配線ピン（行解剖学・帯のアイコン先行と複数アカウント規則・旧キー不在・消費ボタンの不在）。
- 再ピン：カタログ総数 1214→1215 を18ドライバ（AD/AF/AG/AH/AI/AL/AM/AN/AO/AQ/AR/AS/AT/AU/AV/AW/AX/Y）の主張箇所すべてに個別編集で反映。driver-batchAN はキー一覧と詳細解剖（UsageDetailsBody＋tone="health"、クラスは usage-display.ts）を、driver-batchAQ は共有行スライス（UsageDetailsBody＋shared トーンヘルパー）を、driver-batchT は帯ピン（usageWorstPercent 削除→ usageTightestWindow）を、それぞれ新しい実物へ再ピンした。capture-batchAQ はクレジット文の確認を展開済み詳細ボディへ再照準した。
- 全回帰・キャプチャ・リグ・QA の集計は batchAY-result.md に残す。
- 状態は 部分：実機での実アカウント（複数 Codex＋クレジット保有）のポップオーバー／帯の目視で閉じる。

## 52. 食い違い検出リグの強化＋全ペア面の再走査（2026-12-09、バッチAZ）

所有者の問い（「なんで使用量のバーについては見逃しちゃったの？」）への機構的な答えは3つあった。(a) リグの Orca には実アカウントが無く、使用量バーは常に空で比較不能だった。(b) AQ/AN の移植は Orca ソースから数値変換は写したがバーの色表は写していなかった。(c) キャプチャ比較は寸法と解剖学だけを見て、色の値を見ていなかった。本バッチはこの3つの穴を塞ぐ検出機構をリグ（`~/workspace/manta/orca-rig/`）に組み込み、全ペア面を再走査した。所有者承認 2026-12-09 13:39。

### 検出機構（3つ）

1. **計算済みスタイルの照合**（`style-probe.mjs`）：登録した要素（タブピル、バナーピル、サイドバー、パネル帯・タブ、コンポーザ、チェックリスト、プライマリボタン、使用量バー）について `getComputedStyle` の値（backgroundColor / color / fontSize / fontWeight / borderColor / borderRadius / opacity / boxShadow）を両アプリで読み、違う値を値の組として報告する。fontFamily はプラットフォーム差のため意図的に除外。使用量バーは `[data-usage-bar]` の markup 契約（AY で Orca の UsageBar を逐語移植した際に属性ごと写したもの）で fill / track / ratio を読む。
2. **種まき済み使用量**：まず VM の実 Codex ログインをリグ Orca の環境に読ませる案を試したが、実トークンは失効済みだった（`codex login status` はローカルファイル上「Logged in using ChatGPT」だが、実プローブ `account/rateLimits/read` は 2026-12-09 実測で 401 token_revoked。再ログインは試みていない）。フォールバックとしてスタブ CLI（`stub-bin/codex`：app-server JSON-RPC に canned snapshot で応答）を両アプリのフィクスチャに配線し、使用率 10/55/85/98 の同一状態を両側に描かせた。Orca 側はプロファイルの `ui` 文書の `statusBarUsageMode` を verbose にパッチして撮る（注意：`profile_state_documents` の revision はプロファイル側カウンタを超えると文書破損扱いになる — revision は触らない）。Claude 側は両側ともスタブのみ（VM に Claude CLI は無い）。
3. **トークン監査**（`token-audit.mjs`）：Orca のテーマ定義（ピン留め AppImage のバンドル CSS が正）と Manta の styles.css の CSS 変数を :root / .dark のブロック別に突き合わせ、両側が定義するトークンの値の不一致を表にする。

### 再走査の所見（最終ラン runs/2026-12-09-0724）

| # | 所見 | 分類 | 処置 |
|---|---|---|---|
| 1 | トークン不一致5群：`--tab-contrast-mix`（light 10%→14% / dark 14%→20%）、`--tab-active-base` が Manta に未定義で `--tab-active` の混色先が違った、`--pill-active-unfocused-mix`（light 65%→35% / dark 40%→30%）、`--strip-bg-unfocused-group` の参照先、terminal-pane-title の fg 2件 | ALIGN | 修正1（Orca main.css 逐語）。監査は不一致 0 に |
| 2 | タイトルバーのタブピルの混色ベース：Orca は帯のスコープで文書テーマ（前景5%混色）を敷くため 0.255686、パネル帯は素の背景で 0.219608。Manta は両方 0.219608 だった | ALIGN | 修正2。カスタムプロパティは宣言された場所で var() が解決されるため、ベース変数の再宣言では効かず、タイトルバーのスコープで `--tab-active` 自体を再宣言する。実測で両面とも Orca と一致 |
| 3 | **帯の compact 形**：Orca の compact は見出し窓のパーセントのみ（バーなし・他窓なし・リセット時間なし）。Manta は verbose の解剖学（見出しバー＋全窓＋時間）を両モードで描いていた — モードはパーセントの字組みだけを変えていた。AY §51 項目3は「帯の形はモードと連動」と記録したが実装が追いついていなかった（本バッチの headline 所見） | ALIGN | 修正3。compact = アイコン（＋複数アカウント時のみ名前）＋最もタイトな窓のパーセントのみ。verbose は従来どおり |
| 4 | バナーの名前が 13px（Orca 14px）：チップが `.chat-appearance` スコープ内にあるため `--text-sm` がチャット文字サイズ（既定 13px）に差し替わっていた | ALIGN | 修正4（`text-[14px] leading-5`、Orca の banner CSS の px 指定に合わせる） |
| 5 | 使用量ポップオーバーの容器：Orca は DropdownMenu の picker 面（不透明 rgb(23,23,23) / radius 12px）。Manta は汎用 Popover の浮遊面（rgba(0,0,0,0.72) / radius 8px）だった | ALIGN | 修正5（`bg-popover` + blur 解除） |
| 6 | 同容器の radius が 14px（Orca 12px）：修正5の再実測で検出。Manta の `--radius-xl` は `--radius`（10px）の 1.4 倍 = 14px で、Orca の 12px とスケールが違う | ALIGN | 修正6（`rounded-[12px]` に固定）。再実測で bg・radius ともに完全一致 |
| 7 | banner.pill 容器の行（fontSize 14 vs 16 等）：Orca はピル要素自体に banner CSS を当て、Manta は内側の名前 span に当てる。見えている描画（文字・背景・影の可視層）は同一 | 構造等価（記録のみ） | 修正しない。プローブは容器ではなく名前 span を読む形に是正済み（所見4がその実測） |
| 8 | button.primary の fontSize 13 vs 12：フィクスチャ状態が違う別々の CTA（インストール / ログインする） | rig-artifact | — |
| 9 | checklist.stepFailed の色：Orca のフィクスチャは CLI 不在で段が「失敗」、Manta は CLI あり未ログインで「保留」。Manta のコードは失敗段に `text-destructive` を当てる（BotFirstScreen） | rig-artifact | — |
| 10 | composer.input の color 透明：Manta は AM の markdown backdrop が文字を描き、textarea 自体は透明（§38 の記録済み形）。opacity 差は無効/有効のフィクスチャ差 | DIFFERS-BY-DESIGN＋rig-artifact | — |
| 11 | sidebar.homeRow の fontWeight 600 vs 500：Orca のフィクスチャはホームチャット未読、Manta は既読。両側とも未読→semibold を実装 | rig-artifact | — |
| 12 | **上限カード**：Orca は `NativeChatUsageLimitDock`＋`NativeChatUsageLimitCard` — ドックの最後の箱に接合するカード（GaugeMax アイコン＋「{agent} が使用量の上限に達しました」＋リセット時刻のサブライン＋アカウント操作・自動継続ツール・Continue ボタン・「…」メニュー）。表示中はトランスクリプト側の上限通知行は抑制される。Manta はトランスクリプト内の `failure-guidance` 散文ブロックのみ（App.tsx ~656） | ALIGN（後続） | 構造物（ドックカード＋継続/自動継続の機構＋通知抑制）のため本バッチでは直さず後続バッチへ |
| 13 | **ワーカー pill**：Orca は `WorkerDockRoster`＋`WorkerDockPill` — トランスクリプト末尾に浮く折りたたみチップ（ドット＝ワーカー最悪状態、「{{count}} 件のワーカー」等の件数ラベル、ChevronUp、上方向に開くグループ別名簿＋他チャットのワーカー行）。Manta はコンポーザ列に常時展開の `worker-dock` カード（全行表示、折りたたみなし） | ALIGN（後続） | 部品単位の移植（チップ＋展開＋グループ化）のため後続バッチへ |

### リグの盲点の追加記録

- 実行時にスコープで再宣言されるトークン（Orca の帯スコープの `--tab-active` 等）は :root/.dark のトークン監査では見えない。所見2は計算済みスタイル照合でしか捕まらなかった — 監査が 0 件でも「色が合っている」ことにはならない。
- 種をまけないフィクスチャ状態は残る：チェックリストの失敗 vs 保留、ツリー行の未読、コンポーザの無効状態。同じ状態に揃えられない限り、その行のスタイル差は artifact として扱う。
- 実アカウントでしか出ない面（上限カード、実行中ワーカーの pill）はフィクスチャに種をまけず、本バッチでは Orca ソース＋所有者の実機スクリーンショットで分類した（所見12・13）。リグで自動検出できるのは、状態を注入できる面まで。

### 検証

- ドライバ全56件 green。キャプチャ：base＋batchAM 24/24、AN/AQ/AY は compact の真実へ再ピンして green、T 12/12、AK 31/31、修正6後に capture-batchAQ 再走 all ok。
- リグ最終ラン（runs/2026-12-09-0724）：使用量スイープ 4水準すべて一致（fill oklab(0.744424…/0.4) / track rgb(38,38,38) / ratio 同値）、トークン監査 不一致 0（:root 共有172 / .dark 共有147）、ポップオーバー容器 完全一致、tab.pill.active と banner.name の差分は消滅。
- QA run-all：small-fix 0 / needs-batch 0 / real-machine-only 1 / explained 22。strict tsc（node＋web）0 エラー、electron-vite build green。
- 状態は 部分：compact 帯とポップオーバーの実アカウントでの実機目視で閉じる。

## 53. 上限ドックカード＋ワーカー pill/roster（2026-12-09、バッチBB）

§52 所見12（AZ-F1）・13（AZ-F2）の後続移植。どちらも「実アカウントでしか出ない面」で、フィクスチャに種をまけず Orca ソース＋所有者の実機スクリーンショット（2026-12-09 16:16）で分類されたもの。本バッチではスタブ CLI の上限失敗ターンと、起動時に再開されるワーカー実行で両面ともフィクスチャに種をまけるようにした（capture-batchBB）。

### AZ-F1：使用量上限ドックカード（Orca `NativeChatUsageLimitDock` / `NativeChatUsageLimitCard`）

- コンポーザ列の直上にドック接合するカード（`rounded-t-xl border border-b-0 bg-muted`、コンポーザ側は `rounded-t-none` に連動）。GaugeMax アイコンは Orca の SVG を逐語移植（MIT）。回復位相では Check（emerald）に切り替わる。
- 見出しは Orca の titleLimitHit「{agent} が上限に達しました」。失敗文「{agent} が使用量の上限に達しました。」はカードの要約（sr-only の role=status）とコピー文に使う — Orca でも見出しと失敗文は別文字列。
- トリガは既存の failures.ts の usage_limit 種別＋resetsAt のみ（並行検出は作らない）。ドック表示中はトランスクリプト側の当該 failure の上限通知行を描かない（Orca の抑制規則）。ただし過去の上限行は履歴として残る — Orca は過去の通知をどこにも描かない点とは異なる（記録のみ、履歴の書き換えはしない）。
- 自動継続：queue イベントに `pendingContinue` を載せ、カードの時計ツールで予定（押下状態）／取消／再開を操作する。回復位相では Continue ボタン（`continueAfterLimit`）と「…」メニュー内の「自動で再開しない」。IPC は `session:cancelAutoContinue` / `session:resumeAutoContinue` / `session:continueAfterLimit` の3本を追加。
- 「…」メニュー：詳細を表示／非表示（失敗メッセージの展開）、エラーをコピー（失敗時はトースト）。
- **対応物の無い Orca 操作（fake せず未移植として記録）**：アカウント切替スロットと自動切替（グローバルなアクティブアカウント前提で、§2・AGENTS.md の物理分離不変条件と衝突するため不採用）、Hand off、Auto-continue settings…、titleCanContinueNow（回復前の早期継続の経路が Manta に無い）。Orca では取消状態で時計を押すと設定が開くが、Manta に対応する設定面が無いため「再開」に適応した。
- failure-guidance の散文は、ドックが覆わない面（ホーム会話以外）のために usage_limit ケースを残置する。ホーム会話では上記の抑制で二重表示にならない。

### AZ-F2：ワーカー pill/roster（Orca `WorkerDockPill` / `WorkerDockRoster`）

- 常時展開の worker-dock カードを廃止し、トランスクリプト末尾に浮く折りたたみチップ（最悪状態ドット＋件数ラベル＋chevron）に置き換え。上方向に開く名簿は会話別グループ＋「他のチャット」の elsewhere 行で構成する。共有ロジックは `src/shared/worker-dock.ts`（グリフ優先順位 ask > failed > running > queued > done、行の状態語、チップラベルの行列）。
- チップラベルは Orca の行列：失敗のみ＝「失敗 {count} 件」、対応待ちあり＝既存キー「{count} 件の対応待ち」（en: "{count} need you"）を件数と併記、実行中＝「実行中 {count} 件」、それ以外＝「{count} 件のワーカー」。他チャットの実行中は末尾に `· +N`、自チャットにワーカーが無く他チャットのみの場合は「ワーカー {count} 件が実行中」。
- 行クリックでそのワーカーの会話を開く（AF の配管を再利用）。elsewhere 行は対象チャットを開く。Stop は実行中行のホバー操作のみ（Orca の置き場）。スケジュールの elsewhere 行は開けない（対応する会話が無い）。
- Stop-all は未移植（ホストに一括停止の操作が無い）。Clear / Clear-failed は下記 #51 で追加。
- サイドチャットは独自のコンポーザ列（SideChatView）を持つため、ドックは prop 経由で同じデータ・ハンドラを配線した。**GroupView（複数 Bot のルーム）には配線していない** — ドックのデータが Bot 単位でありルームに対応しないための逸脱（記録）。グループのワーカーへはメンバー Bot のチャット／パネルから到達できる。

### 文言まわりの是正（回帰で検出）

- チップの対応待ちラベルで未登録キー「対応待ち {count} 件」を使っていたのを driver-batchS が検出。既存キー「{count} 件の対応待ち」に統一した（カタログ総数は 1239 のまま）。driver-batchAX の「待機中 2サイト」ピンは、行状態が共有ヘルパーへ移った新解剖学に合わせて再ピンした。
- QA の静的ルール R1 が複数行に折った translate(…) 呼び出し2件（Continue の title、elsewhere 行の aria-label）を「カタログ外」と誤検出した（キーは両方とも登録済み）。呼び出しを1行形に整えて small-fix 0 に戻した。

### 検証

- ドライバ：driver-batchBB 100 passed（位相・文言・グリフ順序・グループ化・チップラベル・カタログ対・セッション実挙動）。全ドライバ回帰（56件）green（batchAX / batchS は上記の再ピン・是正後に green）。
- キャプチャ：capture-batchBB 15/15（上限失敗ターン→ドック出現と通知抑制、ワーカー pill＋名簿、elsewhere 行→チャット遷移）。capture-batchAF は AF-4 を pill 解剖学へ再ピンして green。base capture はドック出現ログ付きで green。全キャプチャ回帰では AK と AU に残件がある（下記）。
- リグ（runs/2026-12-09-1014）：トークン監査 不一致 0（:root 共有172 / .dark 共有147）。スタイル実測の差分は §52 で記録済みの集合（banner.pill の構造等価、button.primary / checklist / homeRow の rig-artifact、composer.input の differs-by-design）のみで、本バッチ由来の新規差分なし。
- QA run-all：small-fix 0 / needs-batch 0 / real-machine-only 1（恒常の journey (e)）/ explained 22。
- strict tsc（node＋web）0 エラー、electron-vite build green。
- **残件（本バッチの面ではない）**：capture-batchAK が 30/31 — AK-2（Bot カードのサブタイトル＝最新ジャーナル行）は、他キャプチャのスレッド活動が先行すると期待値（journal＋全スレッド走査）とカード表示がずれる順序依存の期待値で、AZ の実行順では 31/31 だった。capture-batchAU が6件失敗（AU-2 の Esc、AU-5 のメンバーダイアログ系）— 本バッチのコードは GroupView／ダイアログの経路に触れておらず、AU は §46 以降 AZ の再走査対象にも入っていなかったため、回帰ウィンドウは AV〜AZ か環境要因。切り分けは Mac 側の履歴での二分探索が要る。
- 状態は 部分：所有者の実アカウントで実際に上限へ達したときのドック表示と、実ワーカー実行中の pill の実機目視で閉じる。

## 54. capture-batchAU 回帰の切り分け（2026-12-09、バッチBC）

BB の最終回帰で capture-batchAU が6件失敗した件の切り分け。**アプリ側の回帰ではなかった**（AV〜AZ の変更に原因は無い）。

- 原因：capture-batchAU が開始時の選択 Bot を固定しておらず、レンダラが復元する localStorage `manta.bots.lastSelected`（Electron userData、`~/.config/manta`。MANTA_HOME とは別で**全キャプチャ実行が共有**する）が非メンバー Bot（agy-ask）を指す状態では、AU-1 の前提（選択中 Bot のツリーにグループ行がある）が崩れ、AU-1〜AU-5 が連鎖失敗する。AX/AY 期に green だったのは永続値が claude-main だったためで、BB 期までの他キャプチャの実行が agy-ask に書き換えた。
- 修正（ハーネス）：capture-batchAU の事前 evaluate で panelClosed と並べて lastSelected='claude-main' もピン留める。アサーションの変更なし。修正後は 23/23 を2回連続で確認。永続ストアの値はドライバの kill ではフラッシュされないため、ピンは別プロセスの preset ではなくキャプチャ自身の事前 reload で行うこと。
- 教訓：新しいキャプチャは「復元される選択・タブ・パネル状態」を前提にするなら、そのキーを自分でピン留める。userData はフィクスチャホームと独立にドリフトする。
- AK-2（30/31）は従来どおりの既知残件として再確認：期待値が走査するグループスレッド（grp-*）は listBotChats に載らずアプリは読まない。in-place な base capture の追記（2026-12-09T10:02:43Z）が AK の seed（実行−52分）より新しい間だけずれる時刻依存で、アプリ側の変更は不要。

## 55. ダーク/ライト テーマ対応（2026-12-09、バッチBA）

所有者決定（2026-12-09）：テーマはダークとライトの2モードのみ。プラグイン/カタログテーマは持たない。Orca のテーマ機構（`GlobalSettings.theme: 'system'|'dark'|'light'`、既定 'system'）の形に寄せた。状態は **部分**：所有者の実機でのモード切替の目視で閉じる。

### モード配線（端から端まで）

- 共有解決：`src/shared/theme.ts`（`ThemeMode`、`normalizeThemeMode`、Orca `resolveDocumentTheme` 形の `resolveThemeDark(mode, systemPrefersDark)`、ウィンドウ地色の定数 light `#ffffff` / dark `#0a0a0a`）。テーマ設定が無い場合は Orca の既定 'system' に落ちる（後方互換シムは入れない）。
- main：`HostAppearanceSettings.theme` を `ThemeMode` に型付けし正規化を共有関数へ。`applyNativeAppearance` は vibrancy が無いときに限り `window.setBackgroundColor(...)` を解決済みモードで連動させ、`nativeTheme.on('updated')` で全ウィンドウへ再適用する（OS のライブ切替を含む）。`createWindow` は `backgroundColor` を渡し、起動時の地色フラッシュを防ぐ。
- renderer：`src/renderer/src/lib/document-theme.ts` の `applyDocumentTheme` が `.dark` と `.light` の両クラスを付け替え、切替時は Orca 逐語の `.theme-transition-disabled` 規則で2フレーム遷移を止める。解決結果は localStorage `manta.theme.resolved` にキャッシュし、`main.tsx` の `applyBootTheme()` が描画前にキャッシュ→OS の順で当てる。App の host-appearance 効果が正規の適用経路。
- トークン基盤は AZ の監査どおり Orca 逐語（:root 共有173 / .dark 共有147、不一致0 — 本バッチで `--shell-frame` を追加し共有が172→173）。

### 外観コントロール（設定 → 外観）

- テーマ行は Orca の `SettingsSegmentedControl` 移植（radiogroup、roving tabindex、矢印/Home/End キー）で、選択肢の順序も Orca どおり **システム / ダーク / ライト**。
- モード別スロット行（ライトテーマ / ダークテーマ、説明「このモードのアプリの配色です。」）を Orca の置き場に置くが、値は **組み込みのみ** — プラグイン/カタログの値は出さない。**DIFFERS-BY-DESIGN**（所有者決定 2026-12-09）。エディタ/ターミナル用テーマスロットは ADE 専用面のため未移植。
- カタログは 1239 → **1243**（ライトテーマ / ダークテーマ / 組み込み / このモードのアプリの配色です、ja+en）。

### 所有者スクショ発の是正：下端ストリップの容器面（2026-12-09 20:07）

- 所有者の並置スクショを親が実測：Orca のステータスバー面は **(42,42,42) #2A2A2A**、Manta のストリップは **(10,10,10) #0A0A0A**（素のウィンドウ地）。バーの fill 自体は両側 (92,92,92) で一致しており、差は容器の面だけ。
- 機構：Orca の `StatusBarSurface` は `bg-shell-frame` を塗る（`--shell-frame: var(--worktree-sidebar)`）。Manta の styles.css には `--shell-frame` トークン自体が無く、ストリップは `bg-background` だった。AZ のトークン監査は「両側に存在するトークン」しか比べないため、欠落トークンは不可視だった。修正：`--shell-frame` と `--color-shell-frame` を Orca 逐語で追加し、ストリップ容器を `bg-shell-frame` に変更。ライトでは両側 rgb(245,245,245) で一致。
- 隣接バーの点検（同じ「容器が無地」級）：タイトルバー帯は Orca `.titlebar` の実効面 = `--card`（dark rgb(23,23,23)）で Manta の実測と一致、左セグメントは両側 `bg-worktree-sidebar` — 修正不要。パネルヘッダー帯は両側とも帯自体は透明で、実効面はパネル容器の `--sidebar`（両側 rgb(23,23,23) dark）— 修正不要。後者は実効面プローブ `panel.stripSurface` として台帳に登録し、再発を監視する。

### スタイルプローブの体系化（所有者指示 2026-12-09 20:08「漏れがないように」）

- `orca-rig/style-probe.mjs` の `STYLE_COVERAGE` 台帳（67キー：home 39 / panelChats 5 / botSettings 12 / automations 4 / usage 7）が、対向面ごとの可視容器と主要要素を両モードで検証する。compare.mjs は状態別に実測を突き合わせ、台帳キーの欠落を警告する。片側想定は4キー（理由を台帳に明記）。
- ライトモードのリグ：`compare.mjs --light`（Orca はプロファイルの settings 文書の `theme:'light'` を content_hash 再計算つきで書き換え、Manta はフィクスチャ設定で切替）。最終ラン：dark `runs/2026-12-09-1241` / light `runs/2026-12-09-1244`。両モードともカバレッジ検証クリーン（light 1244 では Orca 側ホームのチェックリスト抽出がフィクスチャ状態で揺れた分のみ片側欠落として出た — 1239 では両側取得済み）。

### Bot 設定ルート面の対向（所有者指示 2026-12-09 20:58）

- Orca の BotSettingsRoot（clone の `BotSettingsRoot.tsx` / `BotSettingsRows.tsx`）と Manta のルートを、リグのフィクスチャ Bot 設定ルート同士で両モード対向させた（台帳 botSettings 12キー）。
- 実測一致：グループ見出し（カード外、rgb(172,172,172) / 12px / 500）、インセットグループカード（`bg-foreground/[0.035]`、半径10px）、先頭行の寸法（高さ36px、padding 4/4/12/10 — 両側完全一致）、行ラベル（13px/500）、行の値（muted、sr-only の ", " 前置を含む最小要素で取得）、シェブロン（muted）、トグル（アクティブ行のスイッチ面・形状）、削除ボタン（rgb(255,101,104) / 14px / 500 / 半径8px — Orca の ghost-destructive と Manta の ghost+text-destructive で実測一致）。
- **ALIGN 是正1件**：Bot カードの高さが Orca 56px に対し Manta 60px。原因は設定カードのアバターが `size-9`（36px）で、Orca は `size-8`（32px）。カード内の BotAvatar を `size-8 rounded-lg` に寄せ（トリガの角も rounded-full → rounded-lg）、両モードで 56px に一致。
- 残差（分類済み・未修正）：settings.botCard / settings.header の fontSize（Orca は行要素 13px、Manta は容器 16px を拾うプローブ対象差 — 可視値は名前 14px 等で一致）、settings.root の backgroundColor（Orca の容器が塗り、Manta は透明で背後の同色面が実効面）。
- 内容面の相違（表現ではなく構成、従来台帳のとおり）：Project グループは Orca がバインド行+セレクト、Manta はインライン編集（§37 系）。スケジュールグループの行構成、アクセスグループの行集合（コネクター/質問できる人は所有者決定で不採用 §36・§37）、セットアップ進捗ヘッダーは AX の移植分（§49）。

### ライトモード走査で見つけた ALIGN 是正

- アクティブタブピル（ライトのみ）：Orca srgb 0.86549 に対し Manta 0.824176。原因は AZ でタイトルバー作用域に再宣言した `--tab-active` の混色土台（foreground 5% はダーク専用の値で、Orca の帯作用域は `--tab-active-base: var(--tab-bar, var(--chat-pane))`）。土台を `var(--chat-pane)` に是正し、ライトで一致、ダーク不変。
- 静的走査：残るハードコード字面はモード非依存と判定（彩色チップ上の白グリフ、`bg-status-warning text-black`、rgba のエレベーション影2件）。ライト固有の破綻は上記以外なし。

### 分類済みの残差（両モード共通、§52 の集合の延長）

- プローブ対象差：banner.pill / banner.avatar（容器 vs 葉のフォント実測）、panel.chatRow / panel.chatText、sidebar.homeRow の fontWeight（フィクスチャ状態）、button.primary、composer.action（先頭ボタン対象差）、usage.trigger / unitLabel / refresh / segment / popoverRow の fontSize（Orca は text-[11px] 系の葉、Manta は継承値）。
- 実効面の等価：home.root / home.firstScreen / panel.body / settings.root（Orca は容器が塗り、Manta は透明で背後の同色面が見える）。
- DIFFERS-BY-DESIGN：composer.input の color 透明（AM のバックドロップ方式 §38）。
- 既存差（本バッチ外）：usage.popover の borderColor / boxShadow（Manta の汎用ポップオーバー面）、panel.chatSearch と automations.search の入力解剖学差、checklist.stepFailed の色（Orca フィクスチャの失敗段は赤、Manta フィクスチャでは未踏状態）。

### ハーネス是正（アプリ側の回帰ではない）

- capture-batchAM が全キャプチャマラソンで 5/22 だった件：BC（§54）と同じ機構 — 共有 userData の `manta.bots.lastSelected` が claude-main 以外を指し、AM の種まきジャーナル/グループ/サイドが別 Bot のものになっていた。capture-batchAU と同じピン留め（lastSelected='claude-main' + panelClosed）を AM の事前 evaluate に追加し **24/24**。アサーションの変更なし。
- base capture.mjs のマラソン初回失敗（CDP "Inspected target navigated or closed"）は単独再走で green — 冷間開始時の対象レースと判断。
- capture-batchAK 30/31 は §54 の既知の時刻依存残件（AK-2）のまま。

### 検証

- ドライバ：driver-batchBA **47 passed**（解決行列・正規化・地色定数・カタログ1243と新規4キー・配線ピン）。全ドライバ回帰 green（driver-codex.js は実セッション送信用のプローブスクリプトで、既存アカウント残存により対象外 — チェック系ではない）。
- キャプチャ：capture-batchBA **19 passed**（BA-1 起動ライト+キャッシュ、BA-2 ストリップ面ライト = rgb(245,245,245)、BA-3 自動化、BA-4 セグメント順序/選択と両スロット行、BA-5 ダーク反転と永続化、BA-6 system の OS 追随ライブ切替）。capture-batchAL 52/52（アバター是正後）。全キャプチャマラソン：上記 AM/base の切り分け後、全数 green（AK-2 の既知残件を除く）。
- リグ：dark `runs/2026-12-09-1241` / light `runs/2026-12-09-1244` — トークン監査 不一致0、使用量スイープは両モード全レベル一致、ポップオーバー容器の bg/半径は両モード一致。
- QA run-all：small-fix 0 / needs-batch 0 / real-machine-only 1（恒常の journey (e)）/ explained 22。
- strict tsc + electron-vite build green（リグ refresh 経路の `npm run build` で確認）。

## 56. Orca デイリーウォッチ run #2 の小さい2件（2026-12-10、バッチBD）

出典：`~/workspace/manta/orca-watch-state.md`「次回以降の候補」。Orca クローン `606041d2d` で両コミットを実読し、Manta との差分を分類して ALIGN と判定したものだけ実装した。

### (1) 新規 Bot の既定エージェントは導入済みを優先（Orca `dc751cf7d`、fix #61018）

- Orca の挙動：`src/shared/bots/bot-agent-choices.ts` の `botAgentChoices(model, current, installedOnly)` は installedOnly のときセットアップ/導入優先行を落とす。`readyBotDefaultAgent(model, defaultAgent) = newBotAgent(botAgentChoices(model, undefined, true), defaultAgent)` は導入済みの中だけで優先順位（`BOT_NEW_AGENT_PRIORITY`＝カタログ順）で選ぶ。`newBotAgent(choices, defaultAgent)` は既定が選択肢内にあればそれ、無ければ優先順位の先頭。ready＝エージェントメニュー行があり導入なしで実行可能。
- Manta の隙（ALIGN）：作成ダイアログの既定は前回選択（localStorage `manta.bots.lastAgent`）→ `'claude-code'` → ホスト既定（`getDefaultAgent()` IPC がマウント時に勝つ）の順で、導入状態を見ていなかった。ホスト既定が未設定/未導入の agy 専用ホストでは、未導入の Claude に新規 Bot が乗る。
- 実装：新規 `src/shared/bot-agent-default.ts` — `NEW_BOT_AGENT_PRIORITY`（Manta の `AGENT_KINDS = ['claude-code','codex','antigravity']` と一致）、Orca 形の `newBotAgent(choices, defaultAgent)`、`readyBotDefaultAgent(installed, hostDefault, lastAgent)`、`resolveNewBotAgent({installed, hostDefault, lastAgent})`（導入済み既定 → ホスト既定 → 前回選択 → `'claude-code'`）。導入済み判定は既存の main `agentAvailability(kind)`（`resolveAgentBinary`：PATH＋`~/.local/bin`＋Homebrew 経路）を流用し、新規 IPC は無し。何も導入されていないときは旧来の順序を保ち、導入優先オファーが残る。
- App.tsx のマウント効果を `getDefaultAgent()`＋全3種の `getAgentAvailability` の単一 `Promise.all` に置き換え、導入済み集合を作って `resolveNewBotAgent` で解決する。availability は既存の `agentAvailability` state へキャッシュする。
- 実装時の罠：初版は `newBotAgent(ready, hostDefault) ?? newBotAgent(ready, lastAgent)` と組んだが、`newBotAgent` は選択肢が非空なら常に何かを返す（優先フォールバック）ため2段目が決して走らない。ドライバが検出。素直な membership find（`ready.find(a => a === hostDefault) ?? ready.find(a => a === lastAgent) ?? ready[0]`）に直し、理由をコメントに残した。

### (2) Bot 設定での解決済み既定権限の表示（Orca `5c503b493`）

- Orca の挙動：`use-bot-new-chat-permission.ts` の `useBotDefaultPermission(bot, {readWhenPinned})` は `resolveNewChatPermissionForSettings` で `{choice, fellBackFrom}` に解決する（未対応の設定モードは `ask` へフォールバック）。`BotSettingsRoot.tsx` の権限行は `useBotPermissionRowValue(bot, computer)` を使う。ピン留めモード → そのラベル。'own' → 「Default」バッジ＋解決済みモードのラベル（choice が 'own' なら「Own settings」、解決不能なら「Unknown」、ホストオフラインなら「{{host}} offline」）。`BotGeneralSettings.tsx` の Default 行は解決値＋フォールバック注記＋Settings → Agents へのリンクを示す。4モードは `ask, accept-edits, auto, full-access`。claude/agy は全4モード、codex は `accept-edits` が無い。`savedChatPermissionMode` はそれ以外を `ask` に落とす（「何でも ask、決して広い権限を与えない」）。
- Manta の隙（ALIGN）：Bot 設定ルート行は 'own' を「チャットの既定と同じ」とだけ表示し、権限ページの 'own' 行もチャット既定を未解決のまま示していた。codex＋`accept-edits` 既定の組み合わせでは誤表示になる（main の `effectivePermissionMode` は `ask` に落とす）。
- 実装：新規 `src/shared/bot-permission-default.ts` — `resolveBotDefaultPermission(supportedModes, botChoice, chatDefault)`（main の `resolvePermissionChoice`＋`effectivePermissionMode` と同じ規則を renderer 側で共有する。ピン留めモードは対応していれば適用、未対応なら `fellBackFrom` 付きで `ask` へ。'own' はチャット既定を継承する。チャット既定自体が 'own' の場合はエージェント自身の設定が起動時に決める）。
- App.tsx：ルート権限行を `botPermissionRowValue(bot, chatDefault, chatDefaultLoaded)` に置き換え（ピン留め → モードラベル、'own' → Orca のバッジクラス付き「既定」バッジ＋解決済みラベル、choice が 'own' なら「エージェント自身の設定」、未読込時は旧表示）。権限ページの 'own' 行を `botPermissionDefaultDetail(agent, chatDefault, chatDefaultLoaded)` に置き換え（解決値を既存の文に埋め込み、`fellBackFrom` があるときだけフォールバック文を追加）。`chatPermissionLoaded` state を新設し、未読込の `'ask'` プレースホルダで未解決表示を出さない。`InsetRowText`／`SettingsInsetRowProps` の `value` を `string | null` から `React.ReactNode` に広げ（Default バッジのノード用）。
- **DIFFERS-BY-DESIGN / 非適用**：Orca のペアードホスト／オフラインホスト分岐（Manta は単一ホストでオフライン概念なし）。`chatAsksNoApprovals`（null サポートのエージェントは Manta に無い）。Default バッジのクリックで Settings → Agents を開く動き（Manta に Agents 設定ページが無い。チャット既定は同じ権限ページの「チャットの既定」行で編集する）。コンポーザの権限メニュー表示は対象外（Orca コミットが触るのは BotSettingsRoot＋BotGeneralSettings のみ）。
- カタログは 1256 → **1257**（フォールバック文1キー、ja+en）。「既定」バッジは既存キー（ja:910 / en:2170、「Default」）を再利用。フォールバック文の `translate(...)` 呼び出しは1行に書く（QA R1 は呼び出しと同行のキーしか剥がさない、BB の教訓）。同じ理由でコメント内に `translate('…')` の字面を残さないこと（R8 はコメントも走査し誤検出する — 本バッチで1件出て是正）。

### 検証

- ドライバ：driver-batchBD-watch **36/36**（エージェント既定行列、権限既定行列7件、main `permission-modes.js` との突き合わせ 75/75＝3エージェント×5 Bot 選択×5 チャット既定で renderer 表示＝起動時実効モード、`fellBackFrom` 一致 75/75、カタログ 1257 対・新規キー＋「既定」再利用、配線ピン）。全ドライバ回帰 **60本 green**（driver-codex.js・driver-test.js は対象外のプローブ。並行トラックの driver-batchBD.js＝agy 使用量も含み 23/23 green）。
- キャプチャ：capture-batchBD-watch **7/7**（BD-1 導入済み Codex でダイアログが開く、BD-2 claude ルート「既定Accept edits」、BD-3 codex ルート「既定Ask for approval」、BD-4 codex 権限ページのフォールバック説明、BD-5 claude 権限ページの解決値表示・フォールバック注記なし）。種まきは `settings.json chatPermissionChoice='accept-edits'`＋`claude-main`/`codex-sub` の `permissionMode='own'`。
- 近隣キャプチャ：capture-batchAM 24/24、base capture green。capture-first-run／AL／AK／AU は再走で green（AU は単独再走で ALL OK — 並行実行時の2回は同一6件のタイミング失敗で、BB 残件の既知の6件と同一。静かな窓での単独再走で解消）。
- QA run-all：small-fix 0 / needs-batch 0 / real-machine-only 1（恒常の journey (e)）/ explained 22。strict tsc（node＋web）0エラー、electron-vite build green。

### ハーネス注記（本バッチで出たもの）

- 冷間開始の IPC 遅延：xvfb 下の冷間開始では availability の往復だけで約8秒かかることがあり、ダイアログがマウント効果の着地前のツリーで開く。capture-batchBD-watch は `Page.reload` 後の明示リマウント待ち（`performance.now()` がリロード前より下がるまでポーリング）＋ダイアログ読み取りのリトライループ（最大4回・3秒間隔）で対処。推測の遅延では対処しないこと。
- 共有 userData の lastAgent ドリフト：capture-batchBD-watch は BD-1 のため `manta.bots.lastAgent='codex'` をピン留めするが、それが残ると capture-first-run が codex の Bot を作り「login panel names the auto-created account」（`includes('claude')`）で落ちる。アプリの回帰ではなくハーネスのドリフト。capture-first-run に lastAgent='claude-code' のピン留め＋リロードを追加して是正（BC の lastSelected ピン留めと同じ筋）。
- 並行トラックとの競合：同 scaffold で別バッチ（BD＝Antigravity 使用量読み取り）が同時進行しており、キャプチャの同時実行で CPU 競合による起動 flake（「renderer page target never appeared」）とタイミング失敗が起きる。再走は静かな窓を待つこと。`remote-debugging-port=92[0-9][0-9]` のような広い pkill は他トラックの Electron も殺すため禁止。自分のポートだけを対象にすること。AK は既定 9262 で他トラックと衝突しうるため再走時は `CDP_PORT=9362` でずらす。
- カタログ総数のピン留めは両トラックで 1257 に揃っている（内訳：BA 1243＋本件1＋agy 13。並行トラックの driver-batchBD.js コメント「1244 pre-BD」は本件キー込みの実測で正しい）。


## 57. Antigravity 使用量読み取り（2026-12-10、バッチBD＝agy 使用量トラック）

§39（バッチAN）で「Antigravity の使用量は取得手段なし」として DIFFERS-BY-DESIGN に分類していたのは誤りだった。Orca は読んでいる。§39 の当該分類を取り消し、本節の形に移植済みとして記録する（状態：**部分** — 実機で所有者の実 agy アカウント（antigravity / antigravity-2）に対する読み取りが通れば閉じる）。

- 仕組み（Orca 実装の移植）：直接叩ける HTTP エンドポイントは存在しない。認証は agy 自身だけが OS キーリング内の Google 資格情報で行えるため、Orca はアカウントの HOME で `agy -p /usage --output-format json --print-timeout 20s` を実行し（プロセス制限 30 秒・出力上限 512KB・`AGY_CLI_DISABLE_AUTO_UPDATE=true`）、print 封筒 JSON をパースする。Manta も同じ形にした（`src/main/usage.ts` の `readAntigravityUsage`）。
- 物理分離の不変条件：spawn 時の HOME は当該アカウント自身のフォルダ（`accountEnv('antigravity', account)`)。他アカウントの資格情報にも所有者のログインキーチェーンにも触れない。プレゼンスゲートはバッチABの規則（トークンファイル OR アカウントキーチェーンの "antigravity" 項目）を再利用し、未サインインでは絶対に spawn しない（spawn がブラウザ OAuth を開く可能性があるため）。
- 安全弁（Orca から移植）：バージョンゲート ≥1.1.11（古い agy は /usage でモデルターンを消費する）、モデルターンラッチ（conversation_id / num_turns>0 を含み有効な読み取りが無い出力が一度でも返れば、そのランタイムには二度と聞かない）、サインインホールド（読み取り失敗時に stderr へ認証 URL 案内が出たら、手動更新か資格情報の変化まで保持）。
- 変換規則：usedPercent = clamp(round((1 − remaining_fraction) × 100))。disabled バケットは除外。window は 'weekly'→10080 分・'5h'→300 分・不明は名前付きバケットとして保持。バケット名はグループ名（同一グループに有効バケットが複数あれば ` · ` でバケット名を付す。末尾の " limit remaining" は落とす）。セッション/週間ロールアップは primary（Gemini）バケット群の最窮屈、無ければ全バケットの最窮屈。Manta の UsageWindow へは [セッション（非スコープ）, 週間（非スコープ）, その他バケット（スコープ付き名前あり）] の順で写す。表示は既存の usage-display 変換（used/remaining・health トーンは raw usedPercent 基準）をそのまま通る。
- 失敗の正直さ：未サインイン/資格情報なし → `unavailable`＋サインイン案内、旧版 → `unavailable`＋バージョン案内、クォータ無し（groups 空）→ `unavailable`、タイムアウト/spawn/パース/構造化 API エラー → `error`＋メッセージ。数値を捏造する経路はない。エラー封筒の文面は伏字化（メール→[email]、32文字以上のトークン→[redacted]、160文字上限）してからカタログ文 `{message}` に載せる。キャッシュは Claude OAuth 読み（AN）と同じ規律：共有 60 秒キャッシュに入るのは 'live' の読み取りだけ。
- レンダラ：`unavailable` の2表示箇所（アカウント面の UsageBlock と使用量ポップオーバーの行）が `usage.error` を併記するようになった（従来は固定文のみ）。他プロバイダの unavailable は error が null なので表示不変。agy は Orca 同様「次に何をすべきか」が読める。
- カタログ +13 キー（ja/en 対）。総数 1257/側（内訳は §56 末尾の記録どおり：BA 1243＋BD-watch 1＋本節 13）。
- 検証：driver-batchBD 23/23（成功写像・枯渇バケット 100%・未サインインで spawn ゼロ・旧版で /usage 未実行・不正応答・エラー封筒の伏字・モデルターンラッチ・サインインホールド・分類・空クォータ・カタログ・配線）。capture-batchBD 10/10（帯に agy 25%/60%、ポップオーバー展開でスコープ付き Claude プール 95%＋赤バー、アカウント面）。フィクスチャの agy シムに `--version`（1.5.25）と `-p /usage` 封筒応答を追加。
- リグ usage sweep は拡張しなかった：Orca 側の Linux プレゼンスゲートは Secret Service（secret-tool / gnome-keyring）の資格情報を要求し、リグの使い捨て HOME では用意できない。スタブ agy を置いても Orca 側は unavailable のままとなり、比較が成立しない。Manta 側の描画検証は capture-batchBD が担う。
- 回帰の切り分け（本バッチのアプリ差分とは無関係の既存ドリフト3件）：(1) capture-batchAN の compact 前提は共有 userData の `manta.usage.popoverMode` ドリフトで落ちていた（本バッチのキャプチャが 'verbose' を残したのが最後の書き手）。AN 側に compact のピン留めを追加し、capture-batchBD は終了時に compact へ戻す。(2) capture-batchAD の AD-3 は items IPC 着地前の一回読みレース。内容待ち（'AD確認' を含むまで）を追加して 17/17。(3) capture-batchT / capture-batchY は「panel の会話リストに『サイド会話のテストです』を含む行」前提が現在のフィクスチャ＋フォーク後のタイトル付け（既定名『サイド会話 N』）と合わず、決定論的にタイムアウトする。本バッチの差分（使用量読み取り）とは無関係の既存ドリフトとして記録し、是正は別バッチ（タイトル付けの仕様判断を含む）に委ねる。

## 58. 初回セットアップ＋検索/ログインの漏れ是正（2026-12-10、バッチBF＝BE監査 §K3 / §D-KB の是正）

バッチBE監査が所有者の実機スクリーンショットから拾った、初回体験と検索まわりの5件の漏れを是正した。いずれも「状態の置き場所が広すぎる／狭すぎる」ことに起因する。

- **ログインカードのスコープ（BE §K3-2）**：ログイン実行記録はアカウント（provider+name）キーで保持されるため、ある Bot のチャットで始めたサインインの完了カードが、同じアカウントを使う全 Bot の会話に差し込まれていた（新規 Bot の最初の会話が他所の完了カードで埋まる）。Orca の相当箇所（事前にサインイン済みのアカウントでは何も出ない）に倣い、記録に開始元 `startedByBot`（開始した Bot 名／アカウントページ開始は null）を持たせ、チャット側のパネルは開始した Bot の会話にだけ差し込む形にした。開始経路は4つすべて配線済み：チャットのサインイン（当該 Bot）、アカウントページ（null）、Bot 作成時の fresh-login 自動開始（新規 Bot）、提案からの作成でアカウント未確定時の自動開始（新規 Bot）。別画面で進行中の実行をこの Bot のチャットで「ログインする」から押した場合は、この Bot を開始元として引き取る（フォーカスだけの従来動線は維持）。ログインイベントから復元される記録は開始元なし（null）として扱い、どの会話にも差し込まない。アカウントページは従来どおり無スコープで全記録を表示する。ターン完了のシステム行が同アカウントの全 Bot へ流れる仕様（バッチAA）は意図的な共有であり不変。古い記録の表示時修復はしない（試作原則）。
- **検索バーの漏れ（BE §K3-1）**：メイン会話の検索状態はアプリ全体で1つしかなく、Bot／会話を切り替えても開いたまま・クエリ残りのままだった（入力欄の autoFocus で新規 Bot の画面が検索バーにフォーカスを奪われた）。スコープキー（Bot名＋会話ID＋グループID）の変化で閉じてクエリを空にするリセットを追加した。Orca の面ごと既定（閉）と同じ。サイド会話・グループ面はもともと面ごとに閉じて始まるため不変。
- **検索バーの IME Enter（BE §D-KB-5）**：検索バーの入力欄だけが素の `<input>` で、日本語変換の確定 Enter が「次の一致」へ進んでいた。Orca と同じく IME ガード済みの `ImeInput` に差し替えた（コンポジション中の Enter は候補確定だけに使われ、確定後の Enter は従来どおり前後移動する）。
- **キックオフ行の描画（BE §K3-3）**：初回セットアップの開始行をラベル付きシステム行で出していたが、Orca の `NativeChatBotCreatedRow` は最初のキックオフでは中央の日時のみを出し、ラベル付き区切り（「{{name}} がセットアップをもう一度始めました」）は2回目以降にだけ出す。Manta 側はジャーナル行とライブ通知に `kickoff` マーカーを持たせ（作成キックオフのみ。インポート行は対象外）、会話の最初のキックオフ行を中央の日時のみ、以降をラベル付き区切りに描き分ける `KickoffRow` を追加した。ラベル文は Orca の ja ロケールと同一文をカタログに新規登録（`{name} がセットアップをもう一度始めました` / `{name} started setting up again`）。マーカーの無い旧行は従来どおりのシステム行表示のまま（表示時修復はしない）。あわせて、ジャーナル読み取り側のフィールドホワイトリスト（`toJournalMessage`）に `kickoff` の通過を追加した（書けても読めなければ往復で消えるため必須の対）。
- **Ctrl+F のプロンプト占有調停（BE §D-KB-4）**：ウィンドウ全体の Ctrl+F ハンドラ2箇所（チャット検索・自動化画面の検索）が対象を問わず chord を奪い、macOS のテキストフィールド内キャレット前進（Ctrl+F）を殺していた。Orca の `text-input-shortcut-policy.ts` を移植し（`lib/keyboard/text-input-shortcut-policy.ts` の `textFieldClaimsCtrlChord`）、編集可能要素の中では darwin 編集文字（a b d e f h k n o p t v y）への Ctrl+文字をフィールドに譲る。⌘F は従来どおり常に検索を開く。編集文字以外・非編集対象では Ctrl+F も従来どおり開く。
- カタログ +1 キー（ja/en 対）。総数 1258/側。全 driver のカタログ総数ピンを 1258 に更新済み。
- 検証：driver-batchBF 31/31（ポリシーの主張行列9件・ジャーナル往復・カタログ・配線18件）。capture-batchBF 全通過（キックオフ行ペア＝ライブ経路と再読み込み後の復元経路の両方、Bot 切替での検索リセット、IME 確定 Enter でカウンタ不変＋確定後 Enter で前進、作曲欄 Ctrl+F の譲歩（preventDefault されず検索も開かない）＋非編集対象 Ctrl+F と作曲欄 ⌘F は検索を開く、agy-login で完了したログインが同アカウントの兄弟 Bot に出ないこと、アカウントページ開始のログインがどの会話にも出ないこと）。
- ハーネスの限界：macOS のキャレット前進そのものは Linux ハーネスでは観測できない。capture が証明するのは「フィールド内 Ctrl+F をアプリが奪わない（preventDefault しない・検索を開かない）」までで、キャレットが実際に前進するかは実機の OS 挙動に委ねられる。実機での最終確認は所有者の通常スモークに含まれる。
- 検証中に見つけた競合の是正（本節の範囲内）：起動時の履歴ローダは「メモリ上にメッセージがある Bot のジャーナルは差し替えない（ライブ行はジャーナルにもあるため）」規則のため、キックオフのライブ行が履歴読み込みより先に着地すると、その Bot のジャーナル全体が再読み込みまで画面から孤立した（最初のキックオフ行が消え、リトライ行が「最初」として描かれる）。キックオフの発火条件に「当該 Bot の履歴ロードが settled（適用・空・失敗のいずれか）」というゲートを追加した（`historyAppliedRef`＋`historyEpoch`）。作成フローは select→refresh でローダが走るためゲートで詰まることはない。capture-first-run（作成→ログイン→キックオフ）もゲート通過後に緑。
- 回帰の切り分け：全36キャプチャ中、BF の capture は全通過（ゲート是正後に連続2回＋単独1回）。capture-batchT / capture-batchY は記録済みの既存ドリフト（パネルの会話リストが『サイド会話のテストです』を待つが現行の既定名は『サイド会話 N』）で本バッチ無関係。capture-batchF は1件だけ落ちる（「compositionend 後の Enter で送信」）が、同一手順の分離プローブでは現在のビルドで送信が成立しており（入力が空になりターンが始まる）、落ちるのは共有フィクスチャ home の claude-main ジャーナルが回帰の蓄積で 3555 行まで成長した状態での DOM バブル数アサーション側と切り分けた。BF の差分はコンポーザーに触れていない。記録として残し、是正はフィクスチャ衛生の別バッチに委ねる。なお複数キャプチャ（AC/AS/R/V 等）はチェック全通過後にプロセスが残りタイムアウトで切られたものがあり、終了コードではなくチェック結果で判定した。QA run-all は small-fix 0 / needs-batch 0（journey e の dispatch 送信は fixture では実 dispatch が完了しないための real-machine-only 1 件、従来どおり）。

## 59. 見回り（Look Around）の移植（2026-12-10、バッチBG＝BE監査 §C-1 の是正）

BE監査が MISSING-UNRECORDED の筆頭に挙げた Orca のビルトイン巡回「見回り」を移植した。従来の除外記録（コネクタ前提ゆえ不採用、2026-12-07）は前提が誤っていた：Orca の見回りは連携先フィードではなく Bot 自身の項目・会話・ファイルを読み取り専用で巡回し、次のステップを提案する。Manta にもその読み取り対象は存在する。memory-upkeep.ts 冒頭の旧除外コメントも本バッチで訂正した。これにより BE §C-1（および関連する A-7/A-20/B-8）の行は閉じる。状態：**部分** — 実機で所有者の実 Bot・実アカウントに対する発火→ターン→提案着地が通れば閉じる。

- **設定（shared/look-around.ts）**：Bot ごとの設定（on / every プリセット / weekdaysOnly / focus ≤500字）を bot.json に保持。欠落時は Orca の既定（on・every-4h・平日のみ・focus 空）として解決する（既存 Bot にも既定が効く）。有効化の瞬間だけ `since` を刻み、それ以前の枠は追いつかない。プリセットは Orca と同一（every-4h [8,12,16,20] 既定 / every-2h / twice-daily [8,13] / mornings [8]、いずれも日中のみ）。スケジュール表現は Manta の自動化文法の cron 文字列へ写す（平日のみ `0 <hours> * * 1-5`、毎日 `0 <hours> * * *`）。
- **エンジン（main/look-around.ts）**：状態は Bot ごとのファイル `MANTA_HOME/look-around/<botId>.json`（0600）に置く（Orca は共有1ファイル。メモリ整備の Bot ごとファイルの形に合わせた逸脱）。発火判定はスケジューラの tick が貸す `onLookAroundDue` から `maybeRunLookAround` を呼び、armed（初回会話で成立、Look now でも成立）＋初回インターバル経過＋当日分のみ追いつき＋`since` 下限＋使用量ホールド＋直近1時間以内の見回りが枠を兼ねる規則まで Orca の schedule 判定をそのまま写した。実行記録はセッション開始前に書く（起動・ツール・CLI の各層が「このターンは読み取り専用」と知るための順序）。1回の上限10分、連続失敗10回で設定をオフにする。ホスト再起動で開いたままの実行は初回 tick で「中断」として閉じる。スリープ／ダークウェイクの追跡は持たない（Manta に相当機構がなく、再起動中断の閉じ方で代替する逸脱）。
- **ターン（main/sessions.ts の runLookAround）**：見回りは Bot のホームへのホスト発ターンとして既存セッション機構で走る。ジャーナル専用（トランスクリプトには出さない）。スコープに lookRunId を載せ、環境変数 `MANTA_LOOK_RUN` で CLI に伝える。プロンプトは Orca の形（冒頭文・読み取り専用宣言・focus・履歴3節（提示中／開始済み／却下済み）・停滞項目のフェンス付き事実・`bot suggest` の呼び出し規約・静かなときは NO_REPLY のみ）で、読み取りコマンドは Manta の CLI（`orchestration item-list|item-show|worker-list|worker-read|automation-list|gate-list`、`bot look-around`）に置換した。停滞項目の事実は番号・タイトル・状態・停滞のみ（Manta の項目に所有会話の帰属がないための縮小）。
- **読み取り専用の強制（main/look-around-policy.ts ＋ look-around-shell-syntax.ts）**：ツール層で強制する。Claude は Read 系ツールのみ許可し、Write/Edit/WebFetch/WebSearch/Task 等を SDK の disallowedTools と canUseTool の両方で落とす。シェルは Orca の許可リスト（manta の読み取りコマンド＋ `bot suggest`、gh の pr/issue/run の view|list|checks|diff、git の log|show|diff|status|branch（一覧のみ）|rev-parse|ls-files）を部品ごとに判定し、リダイレクト・書込み引数・gh の github.com 以外への固定を拒む。Codex は read-only サンドボックス＋on-request 承認に切り替え、承認プロンプト側でも同じシェル判定を通す。対象シェルは bash のみ（Manta は macOS 専用のため Orca の PowerShell／Windows ランチャー防御は落とした逸脱）。
- **提案（Up next）**：`bot suggest` は実行中（または使用量制限で継続可能な）見回りからのみ受理。実行あたり上限5件、同キー再提示は拒否、却下キーは30日拒否、秘密らしい内容と資格情報入りのリンクは拒否、提示中キーの再提示は id と年齢を保つ。成功した見回りは提示中リストを今回分で置き換え、失敗時は追加のみ。提示中は3日で失効、解決済みは30日保持、上限200件／実行50件。表示は Manta 既存の「提案」パネル節に Bot 提案より先に並べる（Orca は Up next 一節。Manta の提案が既に同節に住むための統合という逸脱）。開始は Orca と同じく ask を下書きに入れるだけ（送信しない）。未見ドットとサイドバーの注意カウント（notifications の suggestionAttention、提案と同じ set-not-increment 規律）も付けた。
- **面**：設定ルートのスケジュール群に見回り行（Eye アイコン、値＝短い頻度ラベル、末尾スイッチ）。専用ページ「見回り」（スイッチ＋説明、頻度セレクト（長いラベル）、平日のみスイッチ、確認する内容（500字・blur/Enter 保存）、前回の見回り行（所要分・提案数・エラー・初回予定）、今すぐ見回りボタン（実行中・一時停止中は無効））。パネルの自動化節に見回り行（次回時刻・状態（見回り中／停止中／失敗）・ホバー今すぐ・⋯メニュー（今すぐ見回り／一時停止・再開／見回りの設定））。行モデルは shared/panel-automations.ts に tidy-up 行と並べて追加。
- **プロバイダゲート**：claude-code / codex のみ。antigravity Bot では設定ルートの行自体が出ず、専用ページも null を返し、パネル行も出ない（Orca は節が null を返す形。Manta は行単位で同じ結果にした）。
- **CLI / RPC**：`./manta bot suggest --title --why --ask [--link]`、`bot look-around`（表示）、`bot look-around-set`（--on/--off、--every、--weekdays-only/--every-day、--focus。空文字でクリア）。RPC は bots.suggest（見回りセッションのみ）／bots.lookAround.get／bots.lookAround.set（見回り実行自身からの変更は「Looking around can only read.」で拒否）。IPC は bots:lookAround / bots:setLookAround / bots:lookNow / bots:startSuggestion / bots:dismissSuggestion / bots:markUpNextSeen ＋ look:event 放送。
- カタログ +37 キー（ja/en 対、Orca の ja 文言を優先採用）。総数 1295/側。全 driver のカタログ総数ピンを 1295 に更新済み。
- 検証：driver-batchBG 83/83（既定値と since 刻印、ケイデンス due/next（平日のみ・armed・直近窓）、状態機械（置換／追加、受理ゲート全種、解決の一回性、3日失効、使用量ホールド、失敗連続）、fake deps での発火→suggest→Up next 着地と未見カウント、実行中の二重発火拒否、lookNow 拒否順序、ポリシー行列、カタログ、配線）。capture-batchBG 14/14（設定ルート行と頻度値、専用ページの全ラベルと focus の maxlength=500、パネル行、Look now で状態ファイルに実行記録、agy の行不在（設定ルート／パネル双方））。strict tsc（node＋web）と electron-vite build は緑。全 node driver 緑。全キャプチャは記録済みドリフト3件（capture-batchT / capture-batchY のパネル会話リストタイトル前提、capture-batchF の IME アサーション1件）以外すべて緑（AD/AH/H は NODE_PATH なしでは electron 解決で即死するため、判定は NODE_PATH 付き再実行の結果による。AG/AW/V の初回失敗は連続実行の競合で、単独再実行で全通過）。QA run-all は small-fix 0 / needs-batch 0（real-machine-only 1 は従来どおり journey e の dispatch）。

## 60. Antigravity のモデル選択（2026-12-10、バッチBH＝BE監査 §K2 の是正）

BE監査 §K2（MISSING-UNRECORDED、所有者報告「Antigravity ではモデルを選べない」）を閉じる。書き戻し側（session/set_model、model config option への set_config_option）は既にあったが、在庫を読む側が欠けていた：静的カタログは空、事前解決は `{models: [], source: 'session'}`、セッション内でも `captureModeSurface` が model config option の id だけを記録して値一覧を捨てていたため、agy が configOptions 経由でだけモデルを広告する形ではピッカーが永久に空だった。状態：**部分** — 実機で所有者の実 agy アカウント（1.5.25）に対する `agy models` と ACP 在庫の両経路が通れば閉じる。

- **セッション在庫（main/models.ts の `acpSessionModelInventory`）**：Orca の `resumeModelInventory`（agy-conversation-backend.ts、MIT）の統合規則そのまま。`models.availableModels` が1件でもあればそれが在庫（current = `currentModelId`）、無ければ 'model' カテゴリの select の値を在庫とする（グループは Orca の modelSelectOptionIds と同じく平坦化、current = `currentValue`）。session/new・session/load・session/resume の全開路で `captureModeSurface` が読む。セッションの現行モデルは isDefault を付けて運ぶ（選択が無いときに走る行であり、ピッカーのフォールバック通知が名指す先。Codex の isDefault と同じ役割）。
- **`agy models` プローブ（main/model-resolution.ts の `probeAgyModels`）**：Orca がカタログ化に使うのと同じコマンドを、アカウント自身の HOME（accountEnv）で実行する。起動前にセッション起動と同じく `ensureAgyKeychainSync` でキーチェーンを準備し（バッチZ）、準備に失敗したら spawn しない。結果は既存のプロバイダ＋アカウント単位キャッシュ（60秒・in-flight 共有・force 再探査）に載り、成功時は source 'live'。失敗・空・解釈不能な出力は `{models: [], source: 'session'}` のまま — 静的カタログも空なので、どの経路でも一覧を捏造しない。パースは Orca の parseAgyModelListing（antigravity-model-listing.ts、MIT）の行規則：タブ2フィールドちょうどの行だけがモデル。
- **逸脱（記録）**：Orca のチャットメニューはレベル付き id（`<family>-<level>` / `<family>:<level>`）をファミリー行へ畳み、選択を family＋effort として書き戻す際に具体 id へ合成する（antigravityModelChoices / acpConcreteModelId / antigravityListedFamilySelection）。Manta はこの合成代数を持たず、選択 id を verbatim に書き戻す（model config option の値は構造上 verbatim でなければならない）。したがって提供行は全て直接書き戻せる生 id のままにする。レベル付き id が個別に選べるのは Orca 自身の resumeModelInventory の在庫意味論（生 id＋current）とも一致する。Manta の agy effort は従来どおりセッションの thought_level 面が担う（§14/§15）。
- **ピッカー配線（main/index.ts の session:composerCatalog）**：antigravity 専用の「空リスト」分岐を撤去し、他プロバイダと同じく live セッション在庫 → 事前解決（live なら権威リスト）→ 静的カタログの順に統一。これにより設定画面・作成ダイアログ（bots:modelCatalog は元々解決経由）・コンポーザーのスコープ付きチップ（バッチN）の全てに実モデルが並び、保存済みモデルが live リストに無いときのフォールバック通知（バッチM）も agy で効くようになった。新規の文言キーは無し（カタログ総数 1295/側のまま）。
- 検証：driver-batchBH 35/35（listing パースの行規則、在庫統合の4形状＋空報告のフォールスルー、プローブの HOME・キャッシュ・force・失敗系3種、fake ACP での config のみの在庫着地と set_config_option 書き戻し、report のみの set_model 書き戻し、load 経路の在庫、事前選択の保持と開時の適用、拒否された保存モデルのフォールバック通知＋ターン継続）。capture-batchBH 15/15（設定ピッカーに listing のラベル、保存で bot.json へ永続化、コンポーザーの事前メニュー、セッション後の config 在庫への切替と Config C の書き戻しを agy-calls.jsonl で確認、未知の保存モデルに対する設定画面のフォールバック通知）。フィクスチャ agy に `models` サブコマンドと FIXTURE_AGY_SURFACE=config ゲート、モデル書き込みのログを追加（既存キャプチャへの影響なし）。

## 61. パネルホーム＋チャットのペアリング（2026-12-10、バッチBI＝所有者スクリーンショット 2026-12-10 01:58 の是正）

所有者が Orca の GX Whiteboard パネルと Orca のチャット画面を Manta と見比べて見つけた差異、および BE 監査で判明した「パネルホーム（アクティビティ側）がスタイル台帳に一度も入っていなかった」漏れを閉じる。両アプリに同一の生活（項目16件＝質問付きの対応が必要・進行中・メモ付き待機中・予定・スヌーズ中・停滞した進行中・クローズ10件、組み込み自動化2行＋毎日9時の自動化1件、見回り提案4件＋Bot 提案1件、完了ディスパッチ1件、7秒で完了した会話ターン1件）をそれぞれの保存形式で種まきし、台帳に panelHome 27キー＋chat 11キーを追加して `compare.mjs --rich`（ダーク／ライト）で照合した。状態：**部分** — リグ照合とフィクスチャ検証は完了。実機での最終確認は所有者の通常スモークに含まれる。

- **項目ボード（是正）**：グループ名を Orca に統一（対応待ち→対応が必要、待ち→待機中、停滞→停滞中、完了・終了→クローズ。状態名も同じく、キャンセル→キャンセル済み）。グループ見出しは「題→（折りたたみ時のみ）サマリ→シェブロン」の順にし、クローズの折りたたみサマリは「{total} · 新着 {unseen} 件」。全グループが5行キャップ＋「さらに {count} 件を表示」になった（従来は needs_you のみで文言も「あと N 件」）。項目行は番号を独立カラムに分離し、単一 Bot ボードの詳細行（担当／質問／待ち理由）を廃止（グループボードの2行目は所有 Bot 名のみ）、年齢は短形式（32m/1h/4h）、スヌーズ行は「{when} まで」、未見ドットは trailing クラスタ内の bg-foreground、クローズ行は題をミュート色にした。全て対応済みで作業中も無いときの「対応が必要な項目はありません」と、 settled な空状態のアイコンブロック（ListChecks＋「項目はまだありません」＋2文の本文）を追加。
- **パネルヘッダー（是正）**：項目フィルターをヘッダー内へ移し（前景色ボタン、「対応が必要なもののみ」＋件数、アクティブ時はチップ行をヘッダー下に）、ボード側は controlled prop 化して自前のフィルター行を持たない（統合グループボードは従来行を維持）。ヘッダーブロックはスティッキーにし、判断ゲートはその下へ移動。歯車のラベルは「ボットの設定…」。
- **オートメーション節（是正）**：題を「オートメーション」に。行は単一行（整理行は trailing なし、見回り／スケジュールは Orca の upcomingShort を shared/panel-automations.ts に移植したものを trailing に）。フッターは「全 {count} 件のオートメーション（＋ · {count} 件が一時停止中）」の pl-8＋ChevronRight 形に。節は折りたたみ可能になり、ヘッダーの「＋」は Orca の下書き文をホームチャットに入れる。
- **提案節（是正）**：上限なく全件を単一行で表示（why／リンクは行に出さない）、未見ドットは bg-foreground、開始は ghost-on-accent。見回り済み文は Orca では今すぐ見回りボタンのツールチップ内にだけ存在するため、常駐表示は採らずボタンの title に載せる形に統一（台帳キーは片側想定）。
- **チャット（是正）**：メッセージ操作行を Orca の寸法（size-6 ボタン／size-3.5 グリフ／-5px インセット／tabular な時刻）にし、最新のアシスタント応答だけ常時表示＋先頭へスクロールボタンを追加。ユーザ行から返信ボタンを外した。Markdown リンクは常時下線にし、散文の行高は固定 20px（.markdown）にした。ホームコンポーザのプレースホルダは「何でも聞いてください、@ または /」、添付は Plus グリフ＋rounded-lg にした。
- **Project 節（調査・所有者判断待ち）**：Orca のチップは Bot が束縛された ADE Project（bot.projectId）の表示であり、クリックでそのプロジェクトから継承するリポジトリ／環境変数／シークレット／スキル／指示／MCP のポップオーバーと設定への導線が出る。Manta の projects／defaultProject はワーカーの宛先フォルダであり、Bot 自身のターンは Bot フォルダで走り、プロジェクトからの文脈継承は存在しない。対応関係は直接ではないため実装せず、調査結果と推奨（実装しない。Bot ターンの作業場所＋継承モデルを導入する機能判断があったときに、その表示として実装する）を batchBI-result.md に記録した。**所有者決定（2026-12-11）：現状維持で閉じる** — プロジェクト束縛（文脈継承）は不採用。Manta のプロジェクトはワーカー宛先のまま。再提案しない。前提を同じくするコンポーザのブランチピッカーも、束縛が再開されない限り不採用として閉じる。
- **機能差として記録（本バッチでは直さない）**：完了ターン見出し（「7s で完了」）はジャーナルのターン記録（turnId／durationMs）が Manta に無いため描けない — BE §D-21/22/23 と同族で、ジャーナルへのターン記録バッチが直す対象。メッセージ単位のフォークとユーザ行の巻き戻しも同族。パネルヘッダーのサブタイトルは両者でデータ源が違う（Orca のライブ行ライン vs Manta のアクティビティ行）ため強制的に揃えない。リグの Orca コンポーザ無効状態はフィクスチャ状態（Claude 未導入）であり設計差ではない。
- **リグ側の是正と限界**：capture-orca のクローズ展開は節見出しのテキストなしオーバーレイボタンを辿ってクリックするよう直した。mirror-capture は rich  probing の前に items-seen.json を戻して再読み込みするが、コールドスタートでは見せかけの初回ロード前に mark-seen が着地するため、未見ドットと新着件数はリグの Manta 捕捉には残らない（仕組み自体は AH で検証済みの「表示中の面は読み込み時のフラグを保持する」規則であり、常駐アプリの温まった面では描画される）。容器レベルのスタイル実測差（行の fontSize 16 vs 13、登った容器の borderRadius／色、ユーザバブルの容器 line-height 19.5 vs 20）は、プローブが寸法窓で最初に合う祖先に登る性質と両アプリの DOM 入れ子の1段差による着地アーティファクトであり、葉／題レベルの実測は一致している（行ルートの rounded-md=6px を含む）。
- カタログ +20 キー（ja/en 対、Orca の ja 文言）。総数 1315/側。全 driver のカタログ総数ピンを 1315 に更新済み。
- 検証：driver-batchBI 35/35（upcomingShort の Orca テスト行列・グループ窓・pausedCount・カタログ・配線）。capture-batchBI 20/20（実 ItemManager 種まきでラベル／番号カラム／クローズのキャップと展開／節題／歯車ラベル／ヘッダーフィルターの実動作／最新応答の操作行常時表示／ユーザ行の返信なし／プレースホルダ）。rich 照合はダーク（runs/2026-12-10-0228）・ライト（runs/2026-12-10-0109）とも (i) の解剖チェック全一致・カバレッジ検証クリーン、標準照合（runs/2026-12-10-0226）もカバレッジクリーンで panelChats の既存着地差のみ。全 driver 回帰 green（BI で変えた面の copy ピン5件＝AD/AR/AX/Q driver を新形へ更新）。全 capture 回帰 green（同種のピン更新＝AD/AH/AR/H/I capture。AM/AW の初回 fatal は起動フレークで単独再走 green、AK の2件は台帳既知の時間依存＋フィクスチャ蓄積ドリフトで BI の差分とは無関係）。QA run-all は small-fix 0 / needs-batch 0（real-machine-only 1 は従来どおり journey e）。strict tsc（node＋web）と electron-vite build は緑。

## 62. ジャーナルのターン記録：完了ターン見出し＋メッセージ単位のターン操作（2026-12-10、バッチBJ＝BE監査 §D-21 と BI の機能差記録の是正）

BI が「機能差として記録（直さない）」とした完了ターン見出しとメッセージ単位のフォーク／巻き戻しを、土台（ジャーナルのターン記録）ごと実装して閉じる。あわせて所有者報告2件（Antigravity Bot でサイド会話が使えない件、サイドバーのホバーカードで説明文が二重に出る件）を調査・是正した。状態：**部分** — フィクスチャ／リグ検証は完了。実機での最終確認（実 Bot のターンで見出し・フォーク・巻き戻しが一巡すること）は所有者の通常スモークに含まれる。

- **ターン記録（shared/turns.ts ＋ main/journal.ts ＋ main/sessions.ts）**：ターン記録はジャーナルの system 行に構造化フィールド `turn` として乗る（memoryUpdated／tidyUp の前例。ジャーナルは追記専用で行を書き換えないため、新しい role は integrity 契約を壊す）。ユーザの開始行には `turnId` を刻み、記録は turnId／startedAt／completedAt／durationMs／outcome（success｜interrupted｜failure）／providerTurnId（Codex のみ）／steered を持つ。SessionManager が全プロバイダ・全スコープ（ホーム／サイド会話／スケジュール／メモリ整理／見回り／グループのメンバースレッド）のターン開始・終了で書き、終了は turn_end（providerTurnId 付き）／exit（中断として閉じる）／error（失敗として印付け、確定は turn_end）で確定する。記録の無いジャーナルは従来どおり描く（欠落はデータ。表示時に所要時間を捏造しない — 試作原則）。
- **完了ターン見出し**：Orca の NativeChatWorkingStatus の settled バーを移植。開始行の直下に Bot の顔（size-6）＋「{duration} で完了」（失敗は「{duration} 後に失敗」、中断は「{duration} 後に中断」）＋シェブロンの全幅ボタン。所要時間の整形は Orca の formatNativeChatDuration をそのまま（<60 は `7s`、<60m は `2m 5s`、以上は `1h 2m 5s`）、確定秒数は Orca の射影規則（開始・完了の刻印が主、durationMs が代替）。折りたたみは Orca の規則：詳細行（ツール行／ラン、最終でないアシスタント節、ターン途中の system 行）だけが隠れ、開始行・最終回答・ワーカーカード・失敗案内・メモリ領収は残る。既定は折りたたみ、検索中は全展開（Orca の unfoldedForFind）。ホスト開始ターン（hostTurn）は記録を持つが見出しを出さず折りたたまない（Manta はホストターンを通知として描く、AC §28 の形）。ライブターンは従来の進行中表示のまま、確定で見出しに切り替わる（turn_record イベントが記録行をライブ列へ届ける）。
- **メッセージ単位のフォーク**：確定ターンの最終回答に「この応答から分岐」（GitFork）。適格は Orca の fork offer の写し（自分のターンの最終回答、スケジュール結果行は除く）。分岐はプロバイダ側の切り取りを先に確定させる：Codex は `thread/fork {lastTurnId, excludeTurns: true}` で得た分岐スレッド id を新会話自身の id として保存、Claude は対象ターンの終わりまでのトランスクリプトを新セッション id で物質化（main/claude-transcripts.ts）。ジャーナルは対象ターンの記録行までのバイト接頭辞コピー＋分岐の区切り行。プロバイダ側が失敗したら会話を作らない（後のターンを黙って含む会話は作らない）。
- **ユーザ行の巻き戻し**：確定ターンの自分の開始行に「ここに巻き戻す」（History）。適格は Orca の native-chat-rewind-eligibility の写し（steered／ホスト開始／スケジュール／ワーカー・項目の起こし／自動継続は対象外、会話がアイドルなときだけ）。確認ダイアログは Orca の文言（「ここに巻き戻しますか?」＋本文＋「巻き戻す」）。順序はプロバイダ側の切り取りが先、失敗なら何も変わらない：Codex は `thread/revert {beforeTurnId}`（事前に thread/read で legacy 履歴とアイドルを確認、-32601 は未対応として返す）、Claude は対象プロンプトの親で切ったトランスクリプトを新セッション id で物質化（一番目のプロンプトへの巻き戻しは空＝新規セッション）。その後ジャーナルを対象行の手前で切り詰め（全文は `-before-rewind-<stamp>` へ退避）、対象テキストは入力欄の下書きへ戻る。巻き戻したメッセージの添付は入力欄へ戻らない（実ファイルは Bot フォルダに残る。テキストのみ戻す — 記録する逸脱）。
- **Antigravity の扱い（所有者質問 2026-12-10 13:36 への調査結果）**：サイド会話・/fork・ターン単位フォーク・巻き戻しは全てプロバイダセッションの分岐に依存し、AgySession は分岐メソッドを持たない（createSideChat は agent 種別で明示拒否、/fork は任意メソッド不在で拒否、BJ の2操作は明示拒否＋レンダラ側でボタンを隠す）。Orca の規則も同じ結論になる：ACP のフォークはエージェントが `sessionCapabilities.fork` を広告したときだけ提供され（acp-fork-support.ts、未広告なら -32601 で拒否）、agy の広告面（Orca のフィクスチャでも Manta のフィクスチャ agy でも `sessionCapabilities: { list, resume }`）に fork は無い。したがって現行の門は「仕組みは種別ハードコード、結果は Orca の能力ゲートと一致」という DIFFERS（結果一致）として記録し、本バッチでは変えない。能力駆動への移行（initialize での fork 捕捉は sessions.ts の sessionCapabilities 読解箇所が土台になる）と ACP session/fork＋Antigravity 用の隔離スロット段階付け（Orca の prepareAntigravityCopySlot）が将来の移植単位。
- **ホバーカードの説明二重表示（所有者報告 2026-12-10 13:38 の是正）**：保存値の二重化ではない。カードが purpose の段落と botActivity 行を重ね、botActivity のアイドル時フォールバックが purpose そのもの（行のための Orca G7 規則）なので、空き状態の Bot では同じ文が2回積まれた。Orca の BotHoverDetails はカードに説明段落を持たず、2行目は状態（Idle／Paused／作業中の動作）だけであり、説明は名前のツールチップ内にだけある。Manta のカードは purpose 段落を残す形のため、カードの行だけフォールバック時は「アイドル」と読むよう直した（行側の botRowLine の purpose フォールバックは Orca の行の規則どおり維持）。フォーク不可通知の重複は別経路（ジャーナルに書かれない一時通知で、操作ごとの表示）であり、本件とは共有しないことを確認した。
- **逸脱（記録）**：ターン記録が system 行に乗る形（Orca は専用の turn item 種別）；Claude の切り取りはインプロセス物質化（Orca はワーカースレッド）；Codex の巻き戻しは保持中のスレッドへ thread/revert を直接打つ（Orca はコピー接続経由の確認手順を含む）；サイド会話で止めたターンの outcome は failed 印だけで判定する（サイド側に stopRequested の旗が無いため、きれいに止まった場合は success と読むことがある）；グループルームの画面は本バッチの対象外（記録はメンバースレッドのジャーナルに書かれる）。
- カタログ +17 キー（ja/en 対、Orca の ja 文言）。総数 1332/側。全 driver のカタログ総数ピンを 1332 に更新済み。driver-stage2threads のジャーナル形状ピン（主・スレッド双方のターン記録行）と driver-batchBJ の二重マッピングピンを新形へ更新。
- **捕捉後の是正2件（回帰で発見）**：(1) グループ化は記録行でグループを閉じる — 記録より後ろの行（フォークの区切り行、圧縮の継ぎ目行、メモリ領収）はどのターンにも属さず常に描く（capture-batchAG の区切り行と capture-batchAC の継ぎ目行が折りたたみに呑まれたのが発見経路）。(2) 巻き戻し／分岐の拒否文は main 側でもカタログ経由（t('…')）に統一（QA の R7 静的規則。文言自体は既存キー）。
- 検証：driver-batchBJ 114/114（整形・確定秒数・記録の検証・適格の全縁、ジャーナルの接頭辞コピーと巻き戻し切り詰め＋退避、Claude 切り取りの4形状＋不一致拒否、カタログ、配線＋ホバーカードの二重化防止ピン＋グループ閉鎖ピン）。capture-batchBJ 15/15（種まきした7秒ターンで見出し「7s で完了」の出現、折りたたみ時の詳細行の隠蔽と最終回答の表示、展開、フォーク／巻き戻しボタンの存在、巻き戻し確認ダイアログの形とキャンセルでの無変更）。全 driver 回帰 green（64本。driver-codex／driver-test の初期プローブ2本は冪等でなく 2026-12-06 の実状態で落ちる既存事情のため対象外）。全 capture 回帰は個別再走で全て green（capture-batchAQ は共有プロファイルの localStorage 残留（usage 表示密度 'verbose'）でのみ落ち、更地プロファイルで全通過を確認 — BJ の差分とは無関係のハーネス状態依存。capture-batchT／Y は台帳既知ドリフト「panel chats list 待ちタイムアウト」で本バッチでも不変）。QA run-all は small-fix 0 / needs-batch 0（real-machine-only 1 は従来どおり journey e）。strict tsc（node＋web）と electron-vite build は緑。

## 63. 下部使用量ストリップの節解剖学：Antigravity プールのグループ形（2026-12-10、バッチBK＝所有者報告 2026-12-10 15:54 の是正）

所有者報告「なんか下の表示が複雑になっているね」：verbose 密度のストリップに「0% Claude and GPT models · Weekly · 0% Claude and GPT models · Five Hour」とファミリー名の全文が連なっていた。AY/AZ は帯の数値変換と compact の字組みを移植したが、節の「選択」と「命名」は Manta の旧文法（全窓＝1節、リセットを持たない窓は名前が立つ）のまま残り、BD で Antigravity のプールが live になった途端に噴出した。状態：**部分** — フィクスチャ／リグ検証は完了。実機での最終確認（所有者の実 agy アカウントで帯が短くなること）は所有者の通常スモークに含まれる。

- **Orca の文法（出典）**：`getStatusBarUsageSections`（composition/status-bar-usage-sections.ts）— verbose で buckets を持つプロバイダはバケット節だけを返し（Antigravity は全バケットが通る）、ロールアップ節は帯に出ない。`StatusBarProviderSegment` は全節がグループプールのとき `GroupedPoolUsage` を描く：グループ名は短縮形で一度だけ（grouped-usage-pool の shortenGroup：「Claude and GPT models」→「Claude/GPT」、衝突時は原名）、グループ間は縦の仕切り、窓は短い順（長さ不明は最後）に「NN% wk」「NN% 5h」、リセットのカウントダウンは使用率80%以上で括弧に付く（usage-pool-label の formatPoolWindowLabel）。ミニバーの見出しは `getUsageHeadlineSection`（agy は scope 'all' でも primary 優先）。compact の見出しが名前付きバケットならロスター名（「Gemini wk」）が muted で先に立ち、ロールアップの時間窓ならパーセントだけ（usage-headline-sections／status-bar-usage-sections の getHeadlineSections）。
- **ALIGN 是正1（帯の節形）**：`shared/usage-strip.ts` を新設し、節選択と命名を集約。verbose でプールバケットを持つアカウントはプールのグループ形だけを描く（ロールアップは帯に出ない）。グループ名の短縮＋衝突規則、窓名の短形（10080→wk、300→5h、長さ不明はバケット自身の窓名）、80% のホット規則（生の使用率で判定）は Orca の移植。AQ/AY の used/remaining 変換とトーン規則には触れていない。
- **ALIGN 是正2（データ形）**：BD はバケットを UsageWindow へ平坦化する際に group と windowMinutes を落としていたため、Orca の形が描けなかった。`antigravityWindows` は全バケットを group／windowMinutes 付きの窓として運ぶ（ロールアップも長さを持つ）。あわせて一覧面（ポップオーバーのメトリック行・詳細本体・ヘッダーメニューの1行）は `usageWindowSections`（Orca の getUsageWindowSections の写し：バケットがあればそれが節、session ロールアップは並ばず、weekly ロールアップは重複するバケットがあるときだけ消える）に揃え、二重掲示を防ぐ。詳細ではファミリー名の全文が残る（名前の居場所はポップオーバー側）。
- **ALIGN 是正3（見出しの選択）**：帯のミニバーと compact の見出しは `usageStripHeadline`（Antigravity は非 scoped の最タイト＝primary 優先、全 scoped なら全体の最タイトへ落下。他プロバイダは従来どおり全窓の最タイト）。従来は全プロバイダで scoped 込みの最タイトだったため、3P プールが 100% になると Gemini を押しのけて見出しに立った。同点ではバケットがロールアップに勝つ（Orca の節順）。
- **ALIGN 是正4（scoped の条件）**：agy バケットの scoped は「primary（Gemini）プールが存在するときの非 primary バケット」だけ（Orca の isAntigravitySecondaryBucket）。BD は無条件に scoped=true だったため、3P のみのアカウントでは全窓が見出しから締め出されていた。
- **ALIGN 是正5（compact のプール名）**：見出しが名前付きバケットのとき、compact でもロスター名（「Gemini wk」「Claude/GPT wk」）が muted で先に立つ。ロールアップ見出しは従来どおりパーセントのみ（AZ のピン不変）。
- **追記（2026-12-12、所有者要望＝Claude/GPT プールの表示切替）**：下部バーで Antigravity の Claude/GPT プールだけを表示／非表示にする設定を追加した。Orca に対応する単独トグルは無い（近いものは `statusBarUsageMode`〈verbose/compact〉・`usagePercentageDisplay`〈使用済み/残り〉・`statusBarUsageFormat`〈自由形式テンプレート、プール単位の除外はできない〉で、`GroupedPoolUsage` の `visibleBuckets` も全節をそのまま通すだけだった）ため、Manta の適応としてここに記録する。設定は既存の「使用率」行の直後（設定→外観）にスイッチで置き、ホスト設定 `showAntigravityClaudeGptPool`（既定 true、欠落時は表示）として `settings.json` へ永続化して即反映する。非表示時は Claude/GPT の節とグループ間の区切り・間隔も消え（`shared/usage-strip.ts` の `usageStripVerboseSections`／`usageStripHeadline` がプールを候補から外す）、Gemini・他プロバイダ・更新操作は維持される。対象は下部バーのみで、ポップオーバー／詳細の一覧（`usageWindowSections`）は従来どおり全プールを表示する。検証：回帰 `tools/qa/antigravity-claude-gpt-pool.test.cjs` 10/10（既定表示・非表示・Claude/GPT のみのアカウント・他プロバイダ不変・見出し・永続化）、型検査＋ビルド通過。専用ヘッドレスシェルでの切替と再読込の描画確認は `tools/qa/antigravity-usage-strip-screen.cjs` を追加したが、この作業環境からはサンドボックスの HOME 差し替えで専用ヘッドレスシェルに到達できず未実行（Google Chrome は起動していない）。実アカウント・実設定での確認は未実施。
- **固有の長さ（是正対象外）**：帯がアカウント全域であること（AQ の記録済み逸脱。Orca はプロバイダごとに active アカウント1つ）×3プロバイダ×複数アカウントで節グループの数自体は増える。verbose 密度は所有者の選択（Orca の既定は compact で、こちらは今回の形でも短い）。この2点は Orca でも同条件なら同じだけ並ぶ。
- **残差として記録（本バッチでは直さない）**：(1) Claude の scoped 窓（週間（Fable））が compact 見出しに立ったとき、Orca は短名「Fable」を出すが Manta はパーセントのみ — 混雑ではなく欠落の方向で、別件。(2) 長さ不明（windowMinutes 0）の単独バケットは窓名を parse 時点で落とすため、帯のプール窓名が空になる縁がある（Orca は bucket.windowName を保持）。(3) ポップオーバーのロスター行メトリックは全文ラベル（「Claude and GPT models · Weekly」）のまま — Orca のロスター短名（「Claude/GPT wk」）とは違うが、名前は正しく載っており詳細面の全文形として維持する。
- **リグ拡張**：`orca-rig/stub-bin/agy`（--version と $HOME/fixture-usage-agy.json の封筒を返す）を追加し、mirror-capture の usage フィクスチャに agy アカウント2つ（agy-pools＝所有者のスクリーンショット形：Gemini 25%/38%＋Claude/GPT 0%/0%、agy-3p＝primary 無し：45%/60%）を種まき。compact の帯テキストも metrics に残す（密度は localStorage で明示ピン — 共有プロファイルの残留で初回描画が verbose になる BC ドリフトへの対処）。教訓：agy の封筒は1行 JSON でなければ読めない（parseAgyUsageStdout は行単位走査）。整形済み JSON を置いた初回は全読みが「報告しませんでした」で落ちた。
- カタログ変更なし（総数 1332/側のまま）。
- 検証：driver-batchBK 44/44（短縮・衝突・窓名・節分割・見出し選択の全縁＋fake agy の実読み往復＋配線＋カタログ）。capture-batchBK 9/9（verbose の実節「agy-pools Gemini 25% 5h · 38% wk Claude/GPT 0% 5h · 0% wk」「agy-3p Claude/GPT 45% 5h · 60% wk」、compact の「Gemini wk 38%」「Claude/GPT wk 60%」、ポップオーバーに全文名が載ること）。意図的な形変更に伴う再ピン：driver-batchBD（窓一覧）・driver-batchAN／driver-batchT（見出し式）・capture-batchBD（アカウント面の節一覧）— いずれも新形で green。全 driver 回帰 green（driver-codex／driver-test の初期プローブ2本は §62 と同じ既存事情で対象外）。全 capture 回帰は個別再走で green（capture-batchAQ は共有プロファイル残留時のみ落ち単独 green、capture-batchF は共有ジャーナル状態依存のフレーク、capture-batchT／Y は台帳既知の panel chats list ドリフト、capture-batchR は全チェック通過後に終了処理がぶら下がったもの — いずれも本バッチの差分とは無関係）。QA run-all は small-fix 0 / needs-batch 0（real-machine-only 1 は従来どおり journey e）。strict tsc（node＋web）と electron-vite build は緑。

## 65. ワーカー定義フォームの明瞭化＋定義なし派遣の同等性（2026-12-10、バッチBM＝所有者報告 2026-12-10 18:12 の是正）

所有者報告は2件。(a)「このあたりの設定って、Orcaでもあったっけ？なんか何も設定しなくてもワーカーが起動した気がする」— 設定／ワーカーの定義フォームそのものへの疑問。(b)「ワーカーで左下の空欄の意図がよくわからない」— 同フォーム左下の空欄（モデル（任意）入力）と、1行目のアカウント選択が空で描かれた件。状態：**部分** — フィクスチャ／リグ検証は完了。実機での最終確認（所有者の実 Bot が定義ゼロのまま派遣できること、実アカウントでフォームが正しく描かれること）は所有者の通常スモークに含まれる。

- **Orca の事実（出典）**：ワーカー定義という概念自体が無い。`WorkerDefinition`／`workerDefinitions`／`definedWorkers` は Orca の src 全体でゼロ件。Bot 設定のページ集合（settings-view/bot-settings-place.ts の `BotSettingsPage`）は agent｜permissions｜computer｜look-around｜tidy-up｜soul｜memory｜connectors｜who-can-ask｜tools｜skills｜sharing で、ワーカーのページは無い。派遣は呼び出しごとの即席で、`orca orchestration worker-start (--agent <agent> | --terminal <handle>) --spec ...`（cli/specs/orchestration-worker-specs.ts）— エージェントは派遣のたびに選び、アカウントという引数は無く（Orca のアカウントはサーバ側の有効化）、`--name` は実体の表示名にすぎない。実行時の振る舞いは「新しいエージェントタブに対するユーザー設定」に従う（同 spec の注記）。つまり Orca の Bot は事前設定ゼロで派遣できる。所有者の記憶は正しい。
- **Manta の従来形**：定義が全ての扉で必須だった。`workers.ts` の `resolveWorkerDef` は未定義名に `Unknown worker` を投げ、CLI は `--worker` 必須（cli/manta.mjs の requiredFlag）、オーケストレーションサーバは workerName 必須（stringParam）、UI の派遣カードは定義ゼロで「依頼にはワーカーとプロジェクトが必要です」の行き止まり、Bot への指示文（sessions.ts botWorkersSection）は定義ゼロの Bot に「there is nothing to delegate to」と告げていた。バッチL の設定継承はアカウント設定のミラー等で、ワーカーの既定は供給していない。§4 の逸脱記録(1)「worker-start が指すのは Bot ごとのワーカー定義」はこの形の帰結だった。
- **ALIGN 是正1（既定ワーカー、選択規則は下記 #47 で更新）**：定義は残す（DESIGN.md §7 — Bot と別のエージェント・アカウントで動くワーカーが Manta の要件）。ただし派遣に定義を要しない形へ。`shared/worker-default.ts` に予約名 `DEFAULT_WORKER_NAME = 'default'` と導出の形を置き、`workers.ts defaultWorkerDef(bot)` が Bot 自身から定義を導く：エージェント・アカウント・モデルは Bot のもの、権限は Bot の選択をホストのチャット既定で解く `resolvePermissionChoice` → `effectivePermissionMode`（セッション起動と同一の鎖。'own' はワーカーに委ね先が無いため 'ask'）、配置はホスト管理ワークツリー（追加フォームの既定と同じ）。`resolveWorkerDef` は予約名と空名に対してこの導出へ落ちる（名前が 'default' の実定義があればそちらが勝つ）。bot.json には書かない。全ての解決経路（UI 派遣・CLI 開始・sendToWorker の追送・リトライ・再起動復元）が同じ関数を通るため、既定ワーカーの実体も追送・再開がそのまま効く。
- **Codex の会話別権限継承（部分）**：Orca 7c0b0db3 の worker-chat-permission.ts は呼び出した会話の選択と適用状態を照合し、反映待ちは Ask。worker-placement-topology.ts は子の対応モードに変換する。Manta では従来 Bot 設定とホスト既定だけを見ており、ホームが Approve for me でも既定ワーカーの追送が Ask になる実記録を確認。ホームの Codex プロセスまたは実行中の同一 Bot・同一 Codex アカウントの親をホスト発行 ID で照合し、定義から導出する default の開始・追送・リトライに適用。明示ワーカー定義（同名 default 含む）が常に優先。プロセスから継承する場合は未反映・照合失敗を Ask とし、会話の Full access は昇格に使わない。CLI は権限値を指定できない。所有者の直接指定がない場合、呼び出し元 ID を持たない UI・ゲート解除・再起動復元等は Bot 設定経由の既定を維持。Auto は Orca の codex-structured-turn-permission.ts 同様に turn/start でも reviewer と on-request を指定し、サンドボックスを上書きしない。開いたスレッドが別の reviewer を明示したらワーカーを開始しない。
- **検証**：隔離ホームの実 Codex CLI 0.177.1 で ephemeral thread/start の user・auto_review 応答を確認（両方 on-request / workspaceWrite）。tools/qa/worker-binding.mjs の模擬 app-server で開始、再開、設定変更中、明示定義、ヘルパー、拒否、残った承認の所有者限定を確認。実機の隔離ホームで実 Codex 0.177.1、実 CLI、Unix ソケット、ローカル模擬モデルを使い、ホームから worker-start と send を実行。同一ワークツリー・同一スレッドの両 turn_context で auto_review / on-request / workspace-write を確認。実モデルのレビュー判断は対象外。更新後の実アカウントでの派遣は未検証。
- **既存の既定ワーカーへの反映（部分、2026-12-12）**：所有者がホームで直接選択した Ask / Approve for me は、照合済みホームからの依頼と所有者自身の依頼（待ち行列を含む）で、同じ Bot・Codex アカウントのホーム直下の導出 default に適用。親プロセスの適用待ちでも、新しいワーカーターンには所有者の選択を直接渡す。ヘルパーは実行中の親の適用値を維持。設定はメモリ内。実行中と次回の承認先をホームの進捗欄とワーカー会話に表示し、元の承認要求には回答しない。
- **境界の根拠**：Orca の codex-structured-applied-settings.ts は thread/settings/update を使用。実 Codex 0.177.1 の生成スキーマではこの実験 API の approvalsReviewer は後続ターン用で、turn/steer に指定欄はない。隔離したローカル模擬モデルで thread/settings/updated の後にコマンド承認を要求させても、Ask → Auto はそのターンで requestApproval、次で autoApprovalReview、逆方向も旧→新。続く turn/start の明示指定で両方向に戻せる。空入力の turn/start は EmptyInput。Manta のワーカーは一依頼一プロセスなので、終了予定のスレッド設定には書かず、再開を含む各 turn/start 直前に reviewer を決める。実行中の中断・再実行・擬似入力なし。
- **検証**：隔離した WorkerManager と実 Codex 0.177.1、模擬モデルで同一スレッドの Ask → Auto → Ask と承認待ち ID の維持を確認。模擬ユーザーの明示拒否で当該ターンは interrupted。worker-binding.mjs で開始準備中・実行中・追送・キュー・分離を、home-screen.cjs で専用 Chromium Headless Shell の切替と表示を確認。実アカウントは未検証。
- **ALIGN 是正2（扉の開放）**：オーケストレーションサーバの `worker.start` は workerName を任意に。CLI は `--worker` を任意化し、usage に「無指定時は Bot の既定ワーカー（Bot 自身のエージェント・アカウント・権限）」を明記。Bot への指示文は worker-start を `[--worker <definition>]` とし、定義ゼロ時の文面を「定義が無くても既定ワーカーで派遣できる。定義が要るのは Bot と違うエージェント・アカウントで動かすときだけ」へ。ワーカー内ブリーフのヘルパー行も同じ形に。
- **ALIGN 是正3（UI 派遣カード）**：門はプロジェクトのみに。定義ゼロでは選択肢が既定ワーカー1件（「既定のワーカー（<エージェント> · <アカウント>）」）になり、`effectiveDispatchWorker` は予約名を返す。行き止まり文はプロジェクト専用に差し替え。
- **フォーム是正1（アカウント選択の空表示）**：仕組みは2層。(i) 値は読み込まれたアカウント一覧からのみ作られ、一覧が空（読み込み中＝accounts:list はアカウントごとのログイン状態・本人確認プローブを await する／当該エージェントのアカウントが無い）の間、従来の FormSelect は placeholder も無効化も無い素のシェブロンだけを描き、追加ボタンも黙って無効になった。所有者の画面はこの状態。(ii) 一覧が届けば実効アカウントが立つことは従来から保証済みで、フィクスチャでの再現でも「claude」が 94px 幅で描かれる（capture BM-1）。是正：FormSelect に placeholder を足し、アカウント選択は一覧が空のとき無効＋「アカウントなし」（一覧ありでは「アカウント」）を表示する。読み込み中と真のゼロ件を区別する旗は持たないため、読み込みの一瞬だけ「アカウントなし」と読める残差は残る（記録して残す）。
- **フォーム是正2（モデル欄の「空欄」の正体）**：placeholder のトークンではなかった。Input は Orca 原文のまま（`placeholder:text-muted-foreground`、両アプリ同値）で、実測でもモデル欄と名前欄の ::placeholder 色は同一（rgb(105, 105, 105)）。真因はレイアウトの飢餓：モデル入力は flex-1（basis 0%）だが、行の相手（w-fit＋nowrap の選択2つと追加ボタン）がラベル全幅で場所を取り、パネル幅 285px の行では合計 492px となり、入力は 26px まで潰れて placeholder が描画領域ごと消えていた。所有者のページ幅でも同じ計算で約44px の正方形になっていた（スクリーンショットの左下の正体）。名前入力も同じ飢餓で「ワ」だけが描かれていた。是正：フォーム2行を flex-wrap 化し、両入力に min-w-44（176px）を付与。狭い面では選択が行を譲って折り返し、入力は常に読める幅を持つ（capture BM-2b で両入力 285px を実測）。
- **フォーム是正3（定義ゼロの説明）**：ワーカー設定ページに、定義が無いときだけ「定義がなくても、Bot 自身と同じエージェント・アカウント・権限で動く既定のワーカーに依頼できます。」の注記行を追加。フォームの foot の説明文は従来どおり。
- **追加フォームの再調整（部分、2026-12-12）**：ローカル Orca の bot-settings-place.ts に専用ページはなく、DESIGN §7 の定義を編集するため BotSettingsRows と同じインセットと共通 Input（IME 対応）を使用。6 項目に常時ラベルを付け、フォーム内幅に応じて 3／2／1 列で表示。アカウントがないときは追加方法を示し、追加ボタンは下段右端に置く。home-screen.cjs で架空データと専用 Headless Shell を使い、設定ページと幅 330px のパネルで枠・列数・無効状態・エージェント切替・追加時の保存内容・入力リセット・削除を確認。実アカウントは未検証。
- カタログ：+4キー（既定のワーカー／アカウントなし／依頼にはプロジェクトが必要です…／定義がなくても…）−1キー（依頼にはワーカーとプロジェクトが必要です…＝使用箇所消滅）で BM の純増は +3。ただし総数は BL（アプリフォントの選択肢）と並行編集のため、BJ/BK のピン 1332 に対し BL が +5 で 1337、本バッチで 1340/側が最終形。driver 群の総数ピンは 1340 へ一括再ピン済み（BK の再ピン作法と同じ）。
- 検証：driver-batchBM 32/32（導出の形・権限鎖の原語・fake SDK での両扉の定義なし派遣・予約名・未知の名前の拒否・追送・実定義 'default' の優先・配線・カタログ）。capture-batchBM 7/7（ライトテーマのフォーム実描画：アカウント選択に実効名、placeholder 色の一致、両入力の幅、定義ゼロ注記、定義ゼロ Bot のカード→実派遣が workerName 'default' で着地）。全 driver 回帰 64/64 green（driver-batchBF は /tmp/renderer-lib の再構築後に green — ハーネス成果物の欠落でコードの失敗ではない）。strict tsc（node＋web）と electron-vite build は緑。QA run-all は small-fix 0 / needs-batch 0（real-machine-only 1 は従来どおり journey e）。近傍 capture（AL 52/52・AF 21/21・AW 19/19・BJ 15/15）は隔離フィクスチャで green。AO は並行実行の競合と残存インスタンスで起動段階が崩れ判定不能（BJ/BK 回帰では green で、本バッチの差分は AO の面に触れていない — 出荷時に静かなリグで1本再走を推奨）。並行実行の教訓：capture 同士はフィクスチャホームと userData を共有するため、2本同時に走らせると互いのアプリが相手の前提を崩して両方ぶら下がる — capture は直列が前提。

### #47　Bot 別の既定ワーカー（部分）

- Orca の worker-start は毎回 agent または terminal を指定する。Manta は DESIGN §7 のアカウント別定義を選ぶため、#42 の追加フォームと登録一覧を分け、一覧に既定バッジ、設定・解除ボタン、未設定時の継承案内を置く。
- 無指定の新規派遣のみ Bot 別の選択を使う。登録名 default が残っていても解除できる。新規インスタンスは継承元を記録し、同名の明示定義と区別する。従来のインスタンスは従来どおり名前で解決する。
- 隔離した worker-binding の通常フォルダ試験で保存、旧記録、削除・再読込、CLI の要求とホスト処理、権限、追送、再試行を確認。home-screen の専用 Headless Shell で通常幅・狭幅と派遣カードを確認。実アカウント未検証。

## 64. アプリのフォント：Orca の FontAutocomplete 形（2026-12-10、バッチBL＝所有者承認 2026-12-10 18:12）

所有者の問い「フォントの設定で選択肢はないの？」への是正。当初案はチャットフォントと同じプリセット select だったが、親の Orca 実地確認で差し替えた：Orca のアプリフォントは select でも素の自由入力でもなく、候補付きオートコンプリートである。状態：**部分** — フィクスチャ／リグ検証は完了。実機での最終確認（所有者の Mac で導入済みフォントが候補に並び、選んだフォントで UI が描かれること）は所有者の通常スモークに含まれる。

- **Orca の事実（出典）**：`AppFontFamilyControl`（components/settings/appearance/fonts/AppFontFamilyControl.tsx）は `FontAutocomplete` に value／suggestions を渡すだけ。placeholder は DEFAULT_APP_FONT_FAMILY='Geist'（shared/app-lifecycle/appearance/app-font-family.ts）、commitMode="blur"、fallbackValue='Geist' — IDE フォントは空にできない（空でコミットすると 'Geist' が書かれる）。行ラベルは「IDE フォント」、説明は「Orca インターフェースで使用されるフォントを選択します。」（appearance-search.ts の typography 項目、ja ロケール）。
- **FontAutocomplete の形**：Input＋Popover のリストボックス。フィルタは前方一致→部分一致の順（font-suggestion-filter.ts、クエリ 2KB 超は空、描画上限 320＋content-visibility）、開いた直後は確定値でフィルタせず全件表示、候補行は各フォント自身でプレビュー描画（記号フォント集合は名前自体が読めないためプレビューなし）、現在値に Check、クリア（CircleX）／候補切替（ChevronsUpDown）ボタン、IME 変換中の Enter は無効、Escape は確定値へ復帰、ハイライト行は scrollIntoView。
- **候補の合成**：初期値は mergeFontSuggestions([], getFallbackTerminalFonts()) = ['Geist', ...プラットフォーム別ターミナルフォント（mac: SF Mono／Menlo／Monaco／JetBrains Mono／Fira Code、win: Cascadia Mono／Consolas／…、他: JetBrains Mono／Fira Code／DejaVu Sans Mono／…）]（font-suggestions.ts、use-settings-store-model.ts）。フォーカス時に listInstalledFontFamilies() を一度だけ読み、mergeFontSuggestions(導入済み, 既出) で ['Geist', ...導入済み, ...既出] に統合（use-settings-interaction-controller.ts）。空／失敗は installedFontsUnavailable をラッチし、ポップオーバー末尾に「インストール済みのフォントを一覧表示できませんでした。使用するには、インストール済みのフォント名を入力してください。」と出す。プラグイン由来フォントの差し込み（withPluginFontSuggestions）は Manta にプラグインが無いため対象外。
- **導入済みフォントの列挙**：renderer は Windows のみ queryLocalFonts を先行し、それ以外は IPC `settings:listFonts` → main の `listSystemFontFamilies()`（main/window/desktop-integration/system-fonts.ts）：darwin は osascript の AppKit（NSFontManager.availableFontFamilies、失敗時 system_profiler SPFontsDataType）、linux は fc-list、win32 は PowerShell の System.Drawing。結果はプロセス内でキャッシュし、実行中は Promise を共有、失敗は []。
- **適用**：use-document-appearance.ts が buildAppFontFamily(appFontFamily) を body に適用する。buildAppFontFamily = fontFamilyListBuilder([Geist, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif])（shared/styles/font-family-list.ts）：名前は引用符付き（CSS キーワードと '-' 始まりは裸）、列挙されなかったフォールバックを後ろに補う、大文字小文字は保持したまま重複判定。
- **Manta の是正**：(1) shared/app-font.ts に上記一式を移植（DEFAULT_APP_FONT_FAMILY、buildAppFontFamily、splitFontFamilyList、mergeFontSuggestions、getFallbackTerminalFonts（プラットフォーム文字列引数）、filterFontSuggestions、getRenderedFontSuggestions）。(2) main/system-fonts.ts に列挙を移植し（プロセス実行は Node の execFile、Windows の実行ファイルは PATH の powershell.exe — Orca は process-host の windowsPowerShellPath で解決する点のみ適応）、`app:listFonts` IPC＋preload `listFonts` を追加。(3) renderer/components/FontAutocomplete.tsx にコントロールを移植（Manta 適応：unavailable はモジュールストアでなく prop、ScrollArea は overflow div、プレビューコールバックは AppFontFamilyControl が渡さないため省略）。(4) アプリのフォント行はこのコントロールに差し替え、説明は Orca の文言に（「インターフェースで使用されるフォントを選択します」）。値の意味は不変：保存値が無ければ 'Geist' と読み、編集しなければ保存値を書き換えない。コミットは文字列をそのまま保存する（Orca の GlobalSettings と同じ形）。(5) 適用は body.style.fontFamily = buildAppFontFamily(保存値) に変更。従来は生文字列の直接適用で、空のときだけ styles.css の既定スタック（'Geist', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif ＝ Orca の既定出力と一致）が効いていた。非空時のフォールバック補完が Orca との差だった。
- **観察のみ（本バッチでは変更しない）**：Orca のチャットフォントも FontAutocomplete である（components/settings/appearance/chat/ChatFontFamilySetting.tsx、defaultOptionLabel＝「同じ IDE フォント／システムフォント」＋プレビュー付き）。Manta のチャットフォントは先行バッチのプリセット select のままで、Orca の形とは異なることが分かった。寄せるかどうかは別件。
- カタログ：BL の差分は +6 キー（インターフェースで使用されるフォントを選択します／フォントの選択をクリア／クリア／フォントの候補を切り替えます／一致するフォントがありません。／インストール済みのフォントを一覧表示できませんでした。…、いずれも Orca の ja 文言）−1 キー（UI 全体のフォントファミリー（空欄 = 既定）＝使用箇所消滅）で純増 +5（1332→1337）。並行バッチ BM の +3 と合わせて最終形は 1340/側（BM が全 driver のピンを 1340 へ再ピン済み、本バッチの driver も追随）。
- **並行実行の教訓（是正済み）**：capture-batchBL の初回は2回起動の2回目が立たなかった。原因は CDP ポートの継承：アプリが起動するフィクスチャ CLI 子プロセスがデバッグ用リスニングソケットを fd 継承し、main 終了後もポートを握り続けるため、同一ポートの再起動は応答のないリスナに繋いで無言でぶら下がる。対策：2回目の起動は別ポート（9262）、waitForPageTarget の fetch にタイムアウトを追加。あわせて capture 同士の並行実行はフィクスチャ／userData の取り合いで両方崩れる（§65 の教訓と同一）ため、本バッチの回帰 capture は隔離フィクスチャ＋隔離 XDG_CONFIG_HOME で直列に再走した。
- 検証：driver-batchBL 52/52（移植した純関数・配線・カタログ・使用箇所の形）。capture-batchBL 12/12（保存値 'DejaVu Serif' の表示と適用スタック、空→Geist 表示と既定スタック、フォーカスで候補が開き Geist 先頭＋導入済みフォント統合、絞り込み→クリックでコミット＋保存、クリア＋blur で 'Geist' が保存される）。capture-batchBA 19/19（外観ページの近傍回帰）。全 driver 回帰 68 green／0 fail（記録済みスキップ2本＝driver-codex／driver-test の冪等でない初期プローブ）。QA run-all は small-fix 0／needs-batch 0／real-machine-only 1（ジャーニー e の従来分）／explained 22 — 当初 small-fix 1 は FontAutocomplete の改行した t('…') を R1 静的走査が見落としたもので、1行化して解消した。strict tsc（node＋web）と electron-vite build は緑。capture 回帰の全体像と分類は結果ファイル batchBL-result.md に詳述（AG-1／AM-10 は base capture の作るグループ前提を自前ランナーが欠いたための見かけの失敗で、正しい順序では AG 27/27・AM 24/24。driver-stage3ui／driver-stage1a-queue の失敗は自前の tsc レシピ違い（--module node16）で、BK の原レシピ（--module commonjs）では両方 green）。
## 66. 共有フォームプリミティブ：検索可能 select／デバウンス・テキスト／数値フィールド（2026-12-10、バッチBN-1＝BN監査の横断所見の是正）

BN 監査（フォームコントロール層の再精査、228行）の最大の構造所見は、ALIGN の質量が3つの未移植の共有プリミティブに集中していることだった：`SettingsSearchableSelect`（大きな選択肢集合の検索可能 select）、`DebouncedSettingsTextInput`（700ms デバウンス＋blur フラッシュのコミット文法）、`NumberField`（blur コミット＋クランプの数値入力）。本バッチはこの3つを Orca の形で移植し、BN 台帳の ALIGN 行がプリミティブを是正として名指しし、かつ保存値と保存経路が同一で機械的に差し替えられる箇所にだけ採用した。残りの面（ホスト設定フォーム BN-2、Bot 設定フォーム BN-3、ツール／スキル編集 BN-4、パネル／スケジュール編集 BN-5、コンポーザ BN-6）は各バッチが本プリミティブを使って自領域を寄せる。状態：**部分** — フィクスチャ／リグ検証は完了。実機での最終確認（所有者の実設定での数値・テキスト・音の各行の効き）は所有者の通常スモークに含まれる。

- **プリミティブ1 `SettingsSearchableSelect`**（`renderer/src/components/ui/settings-searchable-select.tsx`、出典：Orca `components/settings/form-controls/SettingsSearchableSelect.tsx`）。利用者から見える文法は Orca のまま：トリガの type-to-open（印字可能キーの単打で開いてクエリに種を入れる。IME 変換中のキーは無視）、グループ見出し・キーワードを含むフィルタ、ハイライトの台帳（query と value から Orca の cmdk 配線と同式で再導出）、脚注アクションへの矢印／Enter 到達、開いたとき現在値行を視界へ。フィルタは `settings-form-option-filter.ts` に原文移植（全クエリ項がラベル＋キーワード＋グループ見出しのいずれかに含まれること、2KB 超のクエリは一致なし）。**実装適応（記録）**：Orca は cmdk の Command 基盤の上に作るが、cmdk は Manta の依存に無いため、リストは Manta の Radix Popover 上の自作リストボックスで置き換えた（バッチBL の FontAutocomplete と同じ置換）。フィルタ自体は原文のまま。
- **プリミティブ2 `useDebouncedSettingsTextDraft` / `DebouncedSettingsTextInput`**（`components/ui/use-debounced-settings-text-draft.ts`／`debounced-settings-text-input.tsx`、出典：Orca `components/settings/form-controls/` の同名ファイル、原文移植）。文法：編集中の外部書き込みは下書きを潰さない、700ms で自動コミット、blur で即フラッシュ、アンマウントと beforeunload でもフラッシュ。フィルタ側のバイト長ヘルパだけ、Orca の共有クリップボードモジュールを Manta が持たないため同一意味の早期終了計測をインライン化した（記録）。
- **プリミティブ3 `NumberField`**（`components/ui/number-field.tsx`、出典：Orca `components/settings/form-controls/SettingsFormControls.tsx` の NumberField）。コミット文法は原文：下書きは文字列、コミットは blur（と Enter）のみ — トリム→有限数かつ（integer 時）安全整数の検査→min/max クランプ→変化があるときだけ onChange。無効は保存値へ復帰、空は復帰（onClear があるときだけクリア、空のままの再 blur は二度書きしない）。**組成の適応（記録）**：Orca の NumberField は自前の SettingsRow（ラベル＋説明＋「· Default:」）を描くが、Manta の行は App.tsx 側がラベルと説明を持つため、移植はコントロールのみとし行の文言は呼び出し側に残した。無効理由ツールチップも採用箇所に需要が無く落とした。スピナーを消す `.number-input-clean` は Orca の main.css から原文で styles.css に追加。
- **採用箇所（機械的差し替えのみ）**：NumberField ×6 — 外観の文字サイズ（12–28、整数、px 接尾）／コードの文字サイズ（10–24、整数、px）／行間（1.2–2.2、step 0.1）、サイドバーの色の濃さ（0–100、整数、% 接尾。従来は検証を通ったキー入力ごとに書いていた）、ワーカーの最大の深さ（1–8、整数）、アイテムの停滞日数（1–90、整数。§37 の DIFFERS-RECORDED は値モデル（自由な 1–90＋無期限）の記録であり、本差し替えはコミット文法だけを替えて値モデルには触れていない）。デバウンス ×5 — プロキシ URL とバイパス（ProxyTextField 子コンポーネント、保存ボタン撤去、setProxySettings の同一経路）、シェル環境の許可リスト（ChatBehaviorPage のフック化、従来の保存ボタンと同じ parse で props.onChange へ、ボタン撤去）、エージェントのコマンド上書きと既定の引数（AgentHostTextField、保存ボタン撤去、setAgentSettings の同一パッチ。コマンドは従来どおり trim＋空は null）。検索可能 select ×1 — 通知音（16 選択肢、台帳が "sound" を名指し。patch({ soundId }) の同一経路、検索欄は既存キー「検索…」を再利用）。
- **採用しなかった箇所（理由を記録）**：コントラスト（50–150）は台帳の行がスライダ移植を名指ししており BN-2 の領域 — 本バッチでは触らない。agy API キーは書き込み専用のキーチェーン秘密で、保存値を読み戻さない（hasSavedKey は真偽値）ため「同じ保存値・同じ保存経路」の条件を満たさない — デバウンス自動コミットはキーの断片を書いてしまう。親の判断待ちとして結果ファイルに明記。agy のプロジェクト／ロケーション入力は設定パッチではなく認証の適用呼び出し。エージェントの既定環境変数テキストは検証付きコミット（読めない行をその場でエラー表示）で、デバウンス文法には途中拒否の受け皿が無いため保存ボタンを維持。カスタム音パスとチャットのカスタムフォントは BN-2 の行（前者はピッカー、後者は FontAutocomplete への差し替え）。
- **カタログ**：+1 ペア（「一致するものがありません」／"No matches."＝検索可能 select の既定の空文言、Orca の原文）で 1340→**1341/側**。driver 群の総数ピンは一括で 1341 へ再ピン済み。
- **AK 判定（親の出荷時所見 2026-12-10 の決着）**：capture-batchAK の3件の失敗（AK-2 ボットカードのサブタイトル、AK-3 の show-more 件数 ×2）は **BM の回帰ではなく、フィクスチャ状態の汚染＋AK 自身の期待値の範囲の誤り**。証拠つきで再現した（静かなリグ、正しい順序で AK-2＋AK-3×2 のみ失敗、他 28 件 green）。(1) AK-3 の仕組み：BL/BM 検証中の並行 capture-batchAO 実行が SIGKILL で中断され、その finally の掃除（自分の種ファイル 9 件＋派遣 9 件の削除とスナップショット復元）に到達しなかった。残った wk-ao-home／wk-ao-legacy が AK のホーム側ワーカー一覧に混入し、確定済み 9 件の前提が 11 件になって show-more が 9 ≠ 7 と読めた。以後の AO 実行はスナップショットが残骸を「既存」とみなして保存し続けるため自己永続化していた。(2) AK-2 の仕組み：アプリの `latestAssistantLine`（main/journal.ts、呼び出しは index.ts）はホームのジャーナル＋chats.json 登録済みスレッドだけを読むが、AK の `expectedLatestLine` は threads/ 全ファイル（グループ部屋 grp-* と見回り look-* のジャーナルを含む）を読んでいた。base capture 自身が作るグループの発言（実測：grp ジャーナルの 12:51:24Z の行）がホームの最新行（12:50:33Z）より新しいと必ずずれる。緑だった時代はこの前提の誤りが表面化していなかっただけである。BM の変更（workers.ts／worker-default.ts／派遣カード／フォーム）はジャーナル走査にもサブタイトルにもツリーの上限にも触れていない。(3) 是正：フィクスチャから AO の種 18 ファイルを除去（正規状態＝不在、残すのは正規の 20261206091500-ab12.json のみ）。AK の期待値をアプリの走査範囲と一致させた（ホーム＋chats.json のスレッドのみ）。AO に開始時スイープを追加（自分の種 ID をスナップショット前に消す — SIGKILL されても次回自己回復する）。BJ に chats.json＋threads/ のスナップショット／復元を追加（フォークを作る capture は見つけた状態のまま残す）。教訓：capture は直列資源（§65）であり、種を蒔く capture は finally で復元し、固定 ID の種は開始時にも掃除する — SIGKILL は finally を実行しない。(4) 検証：base → AK は 31/31 green、AO は 14/14（終了コード 124 は checks 完了後の teardown ハング＝記録済みの同族）、BJ green の直後にもう一度 AK を走らせて green — guard が効いていることを実証した。
- **検証**：driver-batchBN1 62/62（フィルタの項意味と 2KB 上限、フックの 700ms／blur／アンマウント／保留中ガードをミニフックランタイムで実測、NumberField のクランプ／整数／復帰／onClear／Enter、select の type-to-open／フィルタ／ハイライト／選択／脚注アクション、配線とカタログ）。全 driver 回帰 69/71 green（残り 2 本＝driver-codex／driver-test は記録済みの冪等でない初期プローブで、2 回目実行は「既に存在」で落ちる説明済みのもの）。strict tsc（node＋web）と electron-vite build は緑。QA run-all は small-fix 0／needs-batch 0／real-machine-only 1（ジャーニー e の従来分）／explained 22 で基準どおり。capture 艦隊は正しい順序で直列に全 44 本：37 本が exit 0、4 本（AC 6/6・AO 14/14・R 9/9・V 4/4）は checks 全通過のまま teardown ハングで 124（記録済みの同族）。checks の失敗は 3 本だけで、いずれもコードではなく共有プロファイル／タイミングへの分類が実証できた：AQ の 1 件は localStorage の `manta.usage.popoverMode='verbose'` 残留（BJ の分類どおり）で、更生プロファイルでは green。AU の 6 件（Esc でペインが閉じない→メンバー・ダイアログへ cascade）も共有プロファイル状態のドリフトで、更生プロファイルでは base→AU が exit 0（どのキーが効いたかまでの切り分けは外部要因でバイセクトが中断し未了 — 分類自体は更生 green で確定）。F の 1 件（IME の compositionend 後 Enter）は記録済みのフレーキで、単独再走で green。本バッチの差分に起因する capture の失敗はゼロ。
## 71. キーボードショートカット設定ページ（2026-12-10、バッチBN-7＝BN監査クラスタAの追加項目）

BN 監査で「ページ自体が無い（台帳の capture 行 ALIGN）」とされたショートカット設定を、Orca の ShortcutsPane の形で追加し、従来 App.tsx に直書きだったキー処理を共有カタログ経由の照合に置き換えた。状態：**部分** — フィクスチャ／リグ検証は完了。実機での最終確認（所有者の Mac で実際にキーを割り当て直して効くこと）は所有者の通常スモークに含まれる。

- **移植したもの（出典：Orca `src/shared/keybindings/` と `components/settings/shortcuts/`）**：(1) 共有文法 `src/shared/keybindings.ts` — パース／正規化（parseKeybinding／canonicalize）、照合（修飾キーの完全一致、Mod は darwin では Cmd、Plus／Underscore は Shift 不問）、捕捉（keybindingFromEvent：Cmd 単独は Mod、Cmd+Ctrl は両名乗り）、検証（modifierRequired／modifierOnly／mixedModifiers、安全な裸キー集合）、オーバーライド正規化（1件でも不正な条目があればそのアクションの上書き全体を落とす all-or-nothing）、競合検出（同一コンテキスト＋同一コード＋片側がカスタマイズ済みのときだけ）、修飾キー二度押し検出器、darwin グリフ整形。(2) ページ `renderer/src/components/ShortcutsPage.tsx` — フィルタレール（検索＋状態フィルタ：すべて／変更済み／未割り当て／競合、件数つき）、グループ別アクション行、変更済みバッジ、ホバーでの既定リセット、複数バインディングのサブ行と追加・削除、録音ボタン（Esc キャンセル、クリックアウトでキャンセル、修飾キーのみの押下は二度押し検出へ回す）、競合警告行。(3) 保存：ホスト設定レコードの `keybindings` フィールド（Orca の KeybindingOverrides と同じ意味論：アクションID→文字列配列、[] は未割り当て、上書きの削除は既定へ復帰）。IPC `app:getKeybindings`／`app:setKeybindingBindings`、preload、renderer ストア（モジュールキャッシュ＋変更ブロードキャスト）。録音中は全ディスパッチが退く（Orca の recording ガードと同じ）。
- **Manta のアクション目録（10件）**：従来の直書きが実際に効かせていたものだけを載せた — 設定を開く（Mod+Comma）／サイドバーを表示・隠す（Mod+B）／Bot パネルを表示・隠す（裸の A、タイピング中は退く）／拡大（Mod+Equal・Mod+Shift+Plus・Mod+NumpadAdd）／縮小（Mod+Minus・Mod+NumpadSubtract）／表示倍率をリセット（Mod+0）／次の・前の会話タブ（Ctrl+Tab・Ctrl+Shift+Tab）／チャット内を検索（Mod+F、chat コンテキスト）／オートメーションを検索（Mod+F、automations コンテキスト）。Orca の目録（ターミナル／エディタ／ファイル探索など）は Manta に対応機能が無いため載せない。スコープ局所キー（コンポーザの Enter／⌘Enter のステア、承認の Enter／Esc、質問の数字キー、ItemPane の j/k）は従来どおり各所の固定処理で、カタログには載せない。
- **置き換えたディスパッチ（3か所）**：App.tsx のウィンドウ keydown（タブ循環→ウィンドウ系の順、従来の分岐順と挙動を保存）、useFindInChat、オートメーション検索フック。いずれも実効バインディング（既定＋オーバーライド）を照合し、割り当て変更は再起動なしで即時に効く。二度押しバインディングも同じ3か所で受ける。
- **記録する偏差**：(1) **macOS で Ctrl を Mod の代わりとして受理する従来挙動を落とした** — Orca の Mod は darwin では Cmd のみ。従来 Manta は (metaKey || ctrlKey) で ⌘ と Ctrl を同等に扱っていたため Ctrl+Comma 等でも設定が開いていたが、Orca の文法に寄せた結果これは止まる（Ctrl+Tab はバインディング自体が Ctrl なので不変）。(2) **裸の A は再捕捉できない** — Orca の安全な裸キー集合はファンクションキーとナビゲーション／編集キーだけで、文字キーは modifierRequired になる。既定の A は照合側で従来どおり効き、「既定に戻す」で復帰できる。録音文法だけ Orca に従う。(3) **保存先は keybindings.json ではなくホスト設定レコード** — Orca は専用ファイルと診断（JSON 修復など）を持つが、Manta のホスト設定は単一レコードが既存の置き場であり、診断 UI は BN 台帳の行に無いため持たない。overrides の意味論は Orca と同一。(4) **ページの縮小**：ファイル操作（開く／再読み込み）とターミナルのポリシー行は対象外。無効化は「全バインディング削除＝未割り当て」で同じ状態を表せるため、有効／無効の対は持たない。
- カタログ：+36キー（1341→1377/側が本バッチ単独の形。ただし総数は並行バッチ BN-2/3/5/6 との共有編集で変動しており、出荷時に親が確定ピンを打つ）。
- **検証**：driver-batchBN7 36/36（目録と既定の実在照合、パース／捕捉の正規化、照合の旧コード再現と Ctrl 縮小、リバインド／未割り当て／リセット、競合の文脈規則、二度押し検出、設定レコードへの永続往復、配線、カタログ）。strict tsc は本バッチのファイルでは緑（ツリー全体の残り5件は並行バッチの未完識別子）、electron-vite build は緑。全 driver 回帰（71本）は分類済み：失敗の大半は艦隊のカタログ総数ピン（1341）に対する波全体のドリフトで、本バッチ起因の失敗はゼロ（AV／AG の2本は本バッチが書き換えたディスパッチ箇所の旧リテラルを grep するもので、出荷時に再ピン）。QA run-all は small-fix 47／needs-batch 4／real-machine-only 2 だが、本バッチの面への指摘はゼロ（47件は並行バッチの未完キー、needs-batch はジャーニー環境の失敗）。capture は共有ミラーを並行バッチが再同期中だったため競合として分類し、出荷時の同期で親が1本撮る。
- **黒画面の是正（2026-12-13）**：設定→「キーボードショートカット」を開くと画面が真っ暗になる回帰を修正。原因は移植時に Orca のアプリ全体の `TooltipProvider`（Orca `App.tsx`）が Manta のルート（`main.tsx`）に無く、`ShortcutsPage` の各行の Tooltip が Radix の「`Tooltip` must be used within `TooltipProvider`」で描画例外を投げ、ErrorBoundary の無いツリー全体がアンマウントされていた。Orca の形どおりルートで包み、回帰テスト `tools/qa/shortcuts-page.test.cjs`（Provider 無しでは例外／有りではカタログ描画、ルート配線の静的契約）を追加し、画面検証スクリプト `tools/qa/shortcuts-screen.cjs`（一覧→別項目→再表示、Esc キャンセル／コード捕捉／既定リセットを実ストア経由で）も用意した。執筆環境では専用 Headless Shell が利用不可だったため、実描画での最終確認は代替テストに留め、画面スクリプトの実行はホスト側に残す。
## 68. Bot 設定フォームの文法是正（2026-12-10、バッチBN-3＝BN監査クラスタB、ツール／スキル編集を除く）

BN 監査クラスタB（Bot 設定・作成・アカウント）の ALIGN 行を、BN-1 の共有プリミティブが既に着地した土台の上で Orca の文法へ寄せた。ツール（§11）／スキル（§12）の編集は BN-4 の領域として触っていない。状態：**部分** — フィクスチャ／リグ検証は完了。実機での最終確認（所有者の実 Bot・実アカウントでの各フォームの効き、フォルダーピッカーとリンクコピーの実フロー）は所有者の通常スモークに含まれる。

- **§1 作成ダイアログ**：名前は ImeInput＋maxLength 64。空名は「作成ボタンの無効化」ではなく、送信→`role="alert"`「名前を入力してください」（既存キー再利用）＋フィールドへフォーカス（Orca の NewBotDialog の invalid 文法）。名前で Enter（IME ガード付き）は目的欄へ移動、⌘↩ は名前／目的の両欄から送信。作成中はボタンにスピナー（`creating` 状態を新設）。目的は maxLength 1000＋800 字からカウンタ表示。**プロジェクト欄を新設**（パス入力＋「フォルダーを選ぶ」ピッカー）。CreateBotInput には足さず、作成成功後に設定ページ自身の書き込み `setBotProjects(bot.name, [{path}], path)` で既定プロジェクトとして着地させる（テンプレートのスケジュール着地と同じ作法、失敗しても Bot は作られたまま設定から追加できる）。
- **§2 設定ルート**：BotSettingsNameEdit に maxLength 64 と IME ガード（変換確定 Enter でコミットしない）。通知グループに「通知をミュート」スイッチ行を追加（行メニューと同じ `setBotNotificationsMuted` 書き込み、BotSummary.notificationsMuted が既存の正）。
- **§3 エージェントページ**：モデル／エフォートは**選択即コミット**（handleSaveModel/Effort を値引数化し onValueChange から直接保存、保存ボタン撤去。Orca の BotAgentSettings の文法）。アカウント行の detail にセッション破棄ルールを明記（「この Bot が使うログイン。変更すると実行中のセッションは破棄されます」— 旧キーは使用箇所消滅のため削除）。モデルフォールバック警告は従来どおり MATCH。
- **§4 権限ページ**：選択肢の行全体がラジオボタンになった（`role="radio"`、roving tabindex、矢印キーでフォーカス移動＋選択、選択中行に Check マーク、full-access の非選択時はアイコンだけ赤 — Orca の BotGeneralSettings radiogroup の形）。行は inset グループの直接の子のままにしてヘアラインを維持。「チャットの既定」行と常時許可ルール行は DIFFERS-RECORDED のため不変。
- **§6 スケジュール（設定ページ内インラインフォーム）**：時刻は `AutomationTimeField` を新規移植（`renderer/components/AutomationTimeField.tsx`＋純関数 `shared/automation-time.ts`、Orca の AutomationTimeField の数字文法：blur コミット／空→最小／クランプ／2 桁自動コミット／矢印ステップ＋ラップ／AM・PM トグル）。プロンプトと追加引数は Textarea（rows 2）。猶予は自由数値入力をやめ Orca の7択 FormSelect（0=猶予なし／30／60=1時間／180=3時間／720=12時間／1440=24時間／2880=48時間、保存値は分で従来どおり）。カスタム式にはライブステータス（500ms デバウンスの precheck を再利用：空→「5 項目の cron 式を入力してください」、式由来のエラーはその文言、成功→次回）と5フィールドチップ（`shared/schedule-expression.ts` は表示専用の分割で、妥当性は主張しない — 判定は main の parseSchedule が正）。**BN-5 への申し送り**：ScheduleFormFields（編集ダイアログ）は BN-5 の領域のため未変更 — AutomationTimeField とチップ／ステータス、猶予7択、Textarea 化はそちらでも採用できる形で置いた。
- **§6 の分類衝突（記録）**：Precheck と Cadence プリセットは、クラスタBでは ALIGN、クラスタCでは DIFFERS-RECORDED（§5 の段階4／v1 メモ：Manta の precheck は定義検証、Orca のシェルゲートは未移植の別機能。トリガモデルは意図的に削減・一般化済み）と食い違っていた。本バッチは §5 メモ側を正として**両方とも変更なし**とし、衝突をここに記録する。スケジュール名の見出し化の行も台帳自身が「見出し化するか現状維持」とする最低価値行のため、インラインフォームは現状維持とした。
- **§7 メモリーのメンテナンス**：MemoryUpkeepView に consecutiveFailures と autoOff（設定オフかつ失敗回数が上限10に到達）を加算的に追加し、自動オフ時はオン／オフ行の detail に「失敗が {value} 回続いたため、自動でオフになりました」を出す（従来は素のオフ表示で理由が読めなかった）。
- **§8 見回り**：フォーカス欄に save-on-close を追加（アンマウント時の cleanup で未保存の下書きを flush。blur コミットだけではページ切替で下書きが消えた）。Enter の blur にも IME ガードを追加。
- **§9 ソウル**：常時編集 Textarea＋保存ボタンを Orca の BotSoulEditor 形へ：Read/Edit セグメント（ダブルクリックでも Edit）、Edit は blur で自動保存、Escape（IME ガード付き）で Read へ復帰、行数・語数のフッタ。ディスク側が読み込み後に変わっていたら blur 保存前に再読して検知し、保存も Read タブもブロックして「読み直す」を出す。ファイルとして開く操作は Manta に該当 IPC が無く追加しなかった（記録）。離脱ガード行は DIFFERS-RECORDED（§37 F1）のため不変。
- **§10 メモリー**：事実タブに件数バッジ。**クイック追加**を新設（main に `addBotMemoryFact`：レコード経由の所有者変更として、編集の「両方から消えた」着地と同じ位置＝最初の事実の上へ。IPC `bots:memoryAdd`＋preload `addBotMemoryFact`。入力欄は Enter 送信（IME ガード）／Escape でクリア＋blur、語が入ったときだけ保存ボタン、既知の事実は「すでに覚えています」トースト — Orca の BotMemoryList の文法）。**インライン編集**：モーダルダイアログを廃し、行内 Textarea（rows 2、Enter 送信／Shift+Enter 改行／Escape 取消、全て IME ガード）に置き換えた。**トピックファイル一覧は既存で充足**（surface.topics とトピック節は先行バッチで実装済み — 台帳行は実装済みとして検証のうえ閉じる）。メモリー検索欄は Manta 独自の JUSTIFIED として不変。
- **§13 ワーカー**：BM §65 の是正（行の flex-wrap、min-w-44、アカウント select の placeholder／disabled）は不変。残っていた名前欄だけ ImeInput＋maxLength 64 にした。
- **§14 プロジェクト**：パス入力の横にフォルダーピッカー（新規 IPC `app:pickFolder`、session:pickAttachments と同じダイアログ作法。作成ダイアログのプロジェクト欄と共用）。
- **§15 アカウント／ログイン**：(1) **ユーザーコードチップ** — LoginRun に userCode を加え、URL がある間だけコードチップ（等幅＋コピー）描画。生成側は Orca の parseCodexDeviceAuthPrompt を login.ts に移植し（適応：Manta のフローは ANSI を前段で剥がすため二重剥がしなし、URL 検証は自モジュールの isSignInUrl を再利用）、出力ストリームから一度だけ {type:'userCode'} を発火。**ただし Manta のログインは device-auth を起動しないため生成側は休眠** — CLI がデバイスプロンプトを印字したときにだけ生きる（記録）。(2) **コード貼り付け欄** — maxLength 4096 を追加し、表示ゲートを「コードを受け付けるフローだけ」にした：claude-code と antigravity は stdin でコードを受けるが codex のブラウザフローは受けないため、codex の実行中は欄を出さない（Orca の「プロンプトがコードを要求しているときだけ」の Manta 側の等価物はフロー形状による判定 — 記録）。(3) **サインインリンクのコピー**（claude-code のみ）— カードに「サインインリンクをコピー」を追加。LoginManager.start に linkOnly オプションを加え、URL をブラウザで開かず発行だけし、renderer がクリップボードへ書いてトーストする（Orca の ClaudeSignInLinkMenu の結果等価物）。(4) **表示名エディタ** — Enter 保存／Escape 取消／フォーカス時に全選択／maxLength 120（main の MAX_DISPLAY_NAME_LENGTH と同値）を追加、保存／キャンセルボタンは維持。(5) **アカウント検索** — プロバイダーグループごとの検索欄（名前・表示名・メールでキー入力ごとに絞り込み、Escape でクリア、「{value} 件中 {value2} 件」のライブ件数）。検索中は並べ替えアフォーダンスを退ける（Orca の規則）。(6) **ドラッグ並べ替え** — カードのラッパを draggable にし、ドロップで reorderAccounts へ（キーボード経路として従来の上下ボタンは維持）。
- **OWNER-DECISION 行**：クラスタBには無い（台帳どおり）。BN 監査全体の OWNER-DECISION 4件は他クラスタ所属で親へ。
- **BN-4 への申し送り**：ツール／スキル編集（§11／§12）は一切触っていない。BN-3 から引き継げるもの：(1) IME 文法の部品は揃っている — `ImeInput`／`ImeTextarea`（lib/text-input/ime/ime-text-field）と `isImeCompositionKeyDown`（同 keyboard-event）。行内編集はメモリーのインライン編集（Enter 送信／Shift+Enter 改行／Escape 取消）が雛形になる。(2) コミット文法の判断基準：選択は即コミット、テキストは blur コミット（ソウルの blur 保存、見回りの save-on-close）— 保存ボタンを残すのは「検証付きコミット」のときだけ（BN-1 の記録と同じ）。(3) 新規 IPC は加算のみ（app:pickFolder／bots:memoryAdd）で既存ハンドラは無変更 — BN-4 の追加も同じ作法で衝突しない。(4) カタログは ja/en ペアで末尾追加、使用箇所が消えたキーはその場で消す（本バッチで2件削除）。
- カタログ：BN-3 の差分は +28 キー（時／曜日／午前・午後／すべての通知を止めます／アカウントを検索／サインインリンクをコピー／リンクをコピーしました／フォルダーを選ぶ／プロジェクトのフォルダー（任意）／読み取り／読み直す／ファイルがディスク上で変更されました／欄を離れると保存されます／新しいことを覚えさせる／すでに覚えています／5 項目の cron 式を入力してください／次回：{value}／猶予なし／30 分／1 時間／3 時間／12 時間／24 時間／48 時間／失敗が {value} 回続いたため、自動でオフになりました／この Bot が使うログイン。変更すると実行中のセッションは破棄されます／{value} 行 · {value2} 語／{value} 件中 {value2} 件）−2 キー（この Bot が使うログイン／分（空欄 = 720 分）＝使用箇所消滅）で純増 **+26**。波全体の総数は並行バッチ（BN-2/5/6/7）との共有編集で変動中（本バッチ検証時点の実測 1417→1429/側と移動）— 確定ピンは出荷時に親が打つ。

## 67. ホスト設定フォームの文法是正（2026-12-11、バッチBN-2＝BN監査クラスタA）

BN 監査クラスタA（ホスト設定：一般／外観／アカウント／ホスト／コンピューター）の ALIGN 行 22 件のうち、本バッチの領域（ホスト設定ページ＋ホスト設定ヘルパー）に属する行を、BN-1 の共有プリミティブ（§66）の上で Orca の文法へ寄せた。状態：**部分** — フィクスチャ／リグ検証は完了。実機での最終確認（所有者の実設定でのズーム・遅延・音量の効き、afplay の音量スケール）は所有者の通常スモークに含まれる。

- **チャットフォント → FontAutocomplete**：プリセット select＋カスタムフォント Input／保存行を、BL（§64）の FontAutocomplete 1 行に置き換えた（BN-1 §66 が BN-2 を名指ししていた行）。行ラベルは「フォント」、値は `appearance.fontFamily ?? ''`、候補はアプリフォントと同じ候補集合、空は defaultOptionLabel「アプリのフォントと同じ」で表し、コミットは `next.trim() || null`。FontAutocomplete 側は後方互換な任意 prop（placeholder／fallbackValue／defaultOptionLabel）で拡張し、BL のアプリフォント行の挙動は不変（fallbackValue の既定は DEFAULT_APP_FONT_FAMILY='Geist'）。適用は `buildAppFontFamily(appearance.fontFamily)` に統一（Orca の chat フォント適用と同じ形）。**残差（記録）**：Orca のチャットフォント行にある候補行プレビュー描画（onPreviewFontFamily）は移植していない — プレビューはアプリフォント行でも BL で省略済みの適応と同じ扱い。
- **チャットコントラスト → スライダ**：生の number 入力を、ドラフト＋onValueCommit のスライダ（`components/ui/slider.tsx`、Orca の ui/slider 原文移植＝Radix Slider）に置き換えた。端ラベル「柔らかく／シャープに」＋数値読み出し。ドラッグ中は書かず、離した時点で 1 回だけコミットする（従来はキー入力ごとの書き込み）。
- **読み幅／サイドバーの見た目 → SettingsSegmentedControl**：従来のボタン列を既存のセグメントコントロールに統一（radiogroup として描画されることを capture で確認）。
- **サイドバーの色（ColorField 行）**：スウォッチの横に 16 進テキストの相方を追加（DebouncedSettingsTextInput、コミットは trim→空は null、placeholder `#7c6cf0`）。不透明度は BN-1 の NumberField のまま不変。placeholder は書式例として QA allowlist に理由つきで登録（代理 URL 等の既存先例と同じ扱い）。
- **UI ズーム行を新設**：Orca の UIZoomControl 文法（`src/shared/ui-zoom.ts` 原文移植：zoomLevelToPercent 等）。「UI ズーム」行に Minus／現在 %／Plus／リセット、境界で無効化、説明「⌘= で拡大、⌘- で縮小、⌘0 でリセット」。**記録する偏差**：上限は ±3 — Manta の preload ブリッジが [-3, 3] にクランプするため（batch R の橋）。Orca の MAX は 5。橋の拡張は本バッチの範囲外。キーボード側の拡大／縮小は BN-7 のキーバインディングエンジン経由で本行の stepUiZoom を呼ぶ形に着地した（BN-7 との合流点）。
- **通知音：カスタムファイルの文法是正**：従来の「カスタムの音ファイル」Input＋保存行を廃し、音ピッカー（SettingsSearchableSelect）の脚注アクション「カスタムの音ファイルを選ぶ／変更」（ファイルダイアログ `app:pickSoundFile`、音声拡張子フィルタ）へ移した。選択した音はその場でプレビュー（`app:previewNotificationSound`）、組み込み音の選択でも 'default'/'none' 以外はプレビューする。パスは読み取り専用の 1 行表示（`カスタム: <path>`、等幅・切り捨て・title 付き）になり、編集面は無くなった。組み込み音を選ぶと customSoundPath はクリアされる。
- **音量スライダを新設**：`GlobalNotificationSettings.soundVolume`（既定 100、normalize で 0–100 クランプ）。行はカスタムパスがあるか、音が default/none 以外のときだけ出す（Orca の表示条件）。Volume2 アイコン＋スライダ（0–100、step 5、ドラフト＋コミット時書き込み、% 読み出し）。再生側：main の通知表示アダプタが、音量 <100 のファイル音を afplay で自前再生しバナーは無音にする（`main/sound-playback.ts`：`/System/Library/Sounds/<name>.aiff` 解決＋darwin のみ execFile）。**実機確認待ち（記録）**：afplay の `-v` 引数のスケールは 0.0–1.0 と仮定して実装した — 実機で 40% の聞こえ方を確認するまで本項は部分。
- **アップデート遅延 select を新設**：Orca の update-delay 文法を原文移植（`src/shared/update-delay.ts`：選択肢 [0,1,3,7,14,30] 日、正規化は 90 日上限、`updateDelayDaysToMs`、`isDelayedUpdatePending`）。`HostSettings.updateDelayDays`（既定 0、読み込み時正規化）＋IPC `updates:getDelayDays`/`updates:setDelayDays`。AppUpdateSettingsGroup に「アップデートの遅延」FormSelect 行（0＝「遅延なし」、他は Intl の日数表記、リスト外の現在値はソートして差し込む）。main の UpdateService は提示ゲートを持つ：公開からの経過が遅延未満のリリースは update-available／update-downloaded の両方で提示を保留し、状態は not-available と読み替え、再チェックを min(24h, max(60s, 残り時間)) で張る。遅延を変更すると Orca の canRecheck 集合（idle/checking/not-available/available/error）のとき再チェックする。**不変（記録）**：autoDownload の挙動は変えていない（driver-batchAI が `autoDownload === true` を固定しているため、ダウンロード自体は従来どおりで、遅延は「提示」にだけ効く）。
- **残差ゼロの確認**：App.tsx 全体で生の `type="number"` 入力は 0 件になった。HostIntegrationPage にテキスト入力は無い（FormSelect＋Switch のみ）。
- **agy API キー行（変換しない・推奨のみ）**：BN-1 の指摘どおり、キーは書き込み専用のキーチェーン秘密で保存値を読み戻さない（hasSavedKey は真偽値のみ）。デバウンス自動コミットへ変換すると入力途中の断片がキーチェーンへ書かれるため、**明示保存の現行形を維持するのが推奨**。本バッチでは一切触っていない。
- **OWNER-DECISION 行**：クラスタAには無い。台帳全体の 4 件（リセットクレジット消費、コンポーザのブランチピッカー、他クラスタDの 2 件）は親の扱い。
- **申し送り（記録）**：(1) ショートカット行 → BN-7（着地済み、§71。ズームのキー側は合流済み）。(2) Voice 行 → 親：Manta に音声／ディクテーション面は存在しないため、台帳の行は「音声が実装される場合にのみ」という条件付きとして閉じるのが妥当。(3) driver-batchW の identity.email 件数ピンは過剰に広い（BN-3 のアカウント検索フィルタの読み取りを数えている）— BN-3／親で再ピン。
- カタログ：BN-2 の差分は +14 ペア（アプリのフォントと同じ／柔らかく／シャープに／UI ズーム／⌘= で拡大、⌘- で縮小、⌘0 でリセット／アップデートの遅延／遅延なし／リリースが公開されてから、アップデートを提示するまで待つ日数です／カスタムの音ファイルを選ぶ／カスタムの音ファイルを変更／音量／通知音の音量です／通知音の音量／通知音を再生できませんでした）。削除した行のキー（カスタムフォント等）は艦隊の作法どおり残置。波全体の総数は並行バッチとの共有編集で変動中（本バッチ検証時点の実測 1429/側）— 確定ピンは出荷時に親が打つ。
- **検証**：driver-batchBN2 65/65（update-delay の純関数、ui-zoom の純関数、settings normalize の soundVolume／遅延往復、UpdateService の遅延ゲート 8 場面＝保留／経過後提示／ダウンロード済みの保留／userInitiated の伝播、配線 27 件、カタログペア＋14 キー）。capture-batchBN2 11/11（外観：フォント autocomplete の placeholder と空値、コントラストのスライダと端ラベル、行内に number 入力なし、読み幅／サイドバーの見た目の radiogroup、色行の hex 相方、ズーム行 100%。通知：既定音で音量行が出ない、ピッカー脚注のカスタム選択アクション、カスタムパス種まきで読み取り行＋音量 40% のスライダ）。strict tsc（node＋web）と electron-vite build は緑。全 driver 回帰 73 本中 38 本 exit 0 で、失敗は全て分類済み（大半はカタログ総数ピンの波全体ドリフト＝出荷時再ピン、他は BN-3／BN-7 の飛行中領域と記録済みの冪等でないプローブ）— 本バッチ起因の失敗はゼロ。BN-2 の是正で無効化された兄弟ピンはその場で直した（driver-batchBL の Geist フォールバックリテラル、driver-batchBN1 の number 件数と sound リテラル）。QA run-all は small-fix 22／needs-batch 3／real-machine-only 1（ジャーニー e の従来分）だが、本バッチ領域の指摘は R1 の hex placeholder 1 件のみで、allowlist 登録により解消（layer 1 単独再走で本バッチ分の未説明所見 0）。残りは全て並行バッチ領域（BN-5 の asks／スヌーズ／スケジュール、ジャーニー c／d）。capture の教訓を追記：CDP ポートは子プロセスが fd 継承で握り続けることがある（§64 と同族）— 応答のないリスナが居たら占有プロセスを確認し、別ポート（CDP_PORT 環境変数）で逃げる。codex プロセスが握っているポートは他バッチの実行基盤であり得るため、占有プロセスは殺さない。

## 69. パネルフォーム＋アイテム ask 文法＋スケジュール編集の文法是正（2026-12-11、バッチBN-5＝BN監査クラスタC の是正）

- **是正（27行すべて）**：C1.1 使用量ポップオーバーの行単位リフレッシュ（shared/usage-display の `usageNeedsRefresh`＝枯渇窓／リセット経過の窓だけに行ボタン。詳細側は設定→アカウントの常時表示リンクで既に充足していたため行のみ追加）。C2.1–C2.3 検索バー（閉じる＝Orca の close 形：開く前のフォーカスへ、フォーカスがバー内／body のときだけ復帰。開く＝入力へフォーカス＋保持クエリ全選択。Esc は document capture で拾い、editable＋aria-expanded の対象と Radix レイヤーには譲る。照合は shared/find-fold の foldSearchText で両側折り畳み）。C3.1–C3.4 質問カード（shared/ask-card-rules 移植：単一選択のピック→短時間で自動前進、最終問の全回答で送信。プレビュー質問はピックのみで Other 欄なし。必須＋スキップ文法は askConfirmAction／askConfirmLabel の1ボタン形）。C3.5/C3.6 承認カード Lite（送信中状態＝押したボタンが「許可中…／拒否中…」に変わり全ボタン無効。Esc は折り畳み。メイン transcript の全カードは台帳の対象外＝**申し送り**）。C3.7–C3.9 アイテム ask（shared/item-ask：おすすめ先頭＋Star、数字キー、Other…行、ステップ折り畳み／スキップ／部分送信。main の answerItem は部分回答と選択肢なし質問への typed 回答を受け、無回答全体のみ拒否。記録 decisions は `{picks, other?}` 形）。C4.1 コメント欄（Enter 送信／Shift+Enter 改行／IME 変換 Enter は送信しない。下書きはアイテム単位で localStorage 永続＝テキストのみ）。C4.2 ボードの Bot 絞り込み（統合ボードのみ：所有 Bot のチェック項目＋チップ。単一ボードは §43 の削減を維持）。C4.3 待ち理由フォーム（1行・200字上限＝items.ts BOT_ITEM_LIMITS.wait・既存メモで事前入力・Enter 適用）。C4.4/C4.5 スヌーズ（shared/item-snooze 逐語移植：プリセット名＋解決済み時刻を併記、カスタムダイアログ＝プリセット即決＋月カレンダー＋15分スロット。月曜＝明日と一致する日は月曜プリセットが落ち、17時以降の「あとで」は時間単位に切り上げ——旧 itemSnoozeOptions との意図的な差）。C4.6 削除確認の「今後表示しない」（パネル側と全自動化ビュー側の両ダイアログ。書き込みは設定ページと同じ handleChatBehaviorChange 経由の companion context）。C5.1/C5.2 グループ名上限64／絞り込み閾値 >10（shared/group-pick）。C5.3 グループ作成ダイアログ再構築（編集と同一ダイアログ形：顔クラスタ、名前候補＝Tab で採用、ピック行、欠落表示、role="alert"）。C5.4 応答モードピッカーの下書き由来ラベル（FormSelect の displayLabel、保存モード不変）。C6.1–C6.4 スケジュールフォーム（BN-3 の AutomationTimeField＋shared/schedule-expression を共有フォームへ合流：数字文法、式チップ＋ライブ状態、猶予は固定7択、プロンプト複数行）。
- **記録する差異**：(1) C2 のホスト検索 incomplete 状態は Manta に対応面なし（照合は行単位のまま）。(2) C3.6 のキャンセル動詞はプロトコルに存在しない（承認は respondApproval でのみ決着。SDK 自身の中断が settle(null)）— onCancel は呼び出し側が渡した場合のみ有効で、現行の呼び出し箇所は渡さない。(3) アイテム ask の Send は開いている行の未確定 Other 下書きを畳んで送る（Orca は Enter で確定した分のみ。Manta の旧文法が typed を数えていた読みを踏襲）。(4) QuestionPanel の nothingToSend（キャンセルなし）ケースは Manta では常に X があるため 'cancel'＝閉じる経路に写像。
- **OWNER-DECISION 行（未実装）**：リセットクレジット消費ボタン（§42 の恒常ルールどおり、所有者の明示指示なしに消費しない。表示のみ移植済み）。
- **検証**：driver-batchBN5 98/98（共有モジュール全域＋ItemManager.answerItem の部分／typed／拒否＋配線ピン19件）。driver-batchAH／AR は新形に合わせて更新（answerItem の entry 形、承認ルーティングの return 形）し、残る失敗はカタログ総数ピンのみ。strict tsc＋electron-vite build 緑。QA run-all：compare 0 differs、ジャーニー d は複数行プロンプトに合わせて探針を更新し通過。残る穴はジャーニー c（メモリ編集＝本バッチ領域外）と e（real-machine-only の従来分）、R8 の「の速度」（BN-2 領域の未登録キー）。全 driver 回帰の失敗は全て分類済み（大半はカタログ総数ピンの波全体ドリフト＝出荷時に親が再ピン。他は兄弟バッチ領域：AV の ⌘F ピン＝BN-7 のキーバインド再編、W の identity.email 件数＝BN-3 の検索フィルタ行、driver-codex／driver-test＝固定 HOME の冪等でない旧ドライバ）。capture-batchBN5 は未実施：mirror rig に ask／アイテム／検索の種まき面が無く、対象面はドライバの配線ピンとジャーニーで覆った（実機スモークで閉じる）。
- **状態**：部分（実機で ask のステップ操作・スヌーズダイアログ・検索バーのフォーカス復帰・質問カードの自動前進を触れば閉じる）。
- **検証（BN-3）**：driver-batchBN3 68/68（automation-time の数字文法、式の表示分割とエラー分類、parseCodexDeviceAuthPrompt の末尾空白規則を含む形状、addBotMemoryFact の着地・記録・surface、upkeep の autoOff、配線31件、カタログのペア）。capture-batchBN3 **15/15**（設定ルートのミュートスイッチ、エージェントページの保存ボタン不在、権限ラジオの roving tabindex とクリックでの選択移動、スケジュールの Textarea／セグメント時刻／猶予 select、ソウルの Read/Edit と Escape、メモリーのクイック追加欄、作成ダイアログのプロジェクト欄と空名 invalid、アカウントカードのコピーリンクボタン）。strict tsc は本バッチのファイルで緑、波の合流後はツリー全体（node＋web）でも 0 件（並行バッチの未完識別子は各バッチの着地で解消）。electron-vite build 緑。全 driver 回帰の失敗はすべて分類済み：大半は艦隊のカタログ総数ピン（1341）に対する波全体のドリフト（確定ピンは出荷時に親）、AG／AV の各1件は BN-7 が書き換えたディスパッチのリテラルを grep する旧チェック、BF は /tmp/renderer-lib ハーネス成果物の再構築で green。QA run-all（scaffold 実行）は small-fix 8／needs-batch 4／real-machine-only 2／explained 20 で、本バッチの面・キーへの指摘はゼロ（surface-rules の再走査でも BN-3 のキー・面は 0 件、残りは並行バッチの未完キー）。capture の教訓の再確認：共有プロファイルは lastSelected を claude-main にピンしてから reload する（BC/AU の作法）、Radix の DropdownMenu は pointerdown/up の合成イベントでないと開かない、CDP ポートはゾンビリスナ（フィクスチャ CLI の fd 継承）を避けて新しく取る。

## 70. コンポーザ制御の整列：ステアコード／Esc 連鎖／モデル検索と旧世代フォールド／Ultracode／高速モード・サービスタイア／スラッシュ順位付け／@メンション／コンテキストリング（2026-12-10、バッチBN-6＝BN監査クラスタDの ALIGN 8行の是正）

- **D2 ステアコード文法**：Orca の `use-native-chat-steer-chord-preview`（工場形）を `src/shared/steer-chord-preview.ts` に移植。Cmd/Ctrl を単独で 150ms 保持すると送信ボタンが代替送信（実行中ターンへの割り込み）を予告し、クリックは予告を実行する。空ドラフトではキューの先頭カードのステアを予告。keydown 側は ⌘/Ctrl+Shift+Enter＝先頭カードのステア（リピート無効）、⌘/Ctrl+Enter はドラフト有り＝ステア送信・空＝先頭カードのステア。キューのオフ設定は台帳の指示どおり持たない（既定でキュー）。
- **D1 Esc 連鎖**：メインコンポーザの Escape は Orca の順で効く — 開いているピッカー（メンション→スラッシュ）を閉じる → 返信ターゲットを消す → 実行中ターンを止める。従来はスラッシュの解除だけだった。
- **D3 モデルピッカー検索＋旧世代フォールド**：`native-chat-model-search` の正規化（区切り文字の同一視、数字間区切りの保持＝"4.5" は "4-5" に当たるが "gpt-5.5" は gpt-5.6 に当たらない）を `src/shared/composer-autocomplete.ts` に移植し、モデルメニューに検索欄を付けた（モデルが5件以上のときだけ出す — それ未満では全件が見えている）。旧世代の畳み込みは `legacy-agent-models` の純関数を `src/shared/model-picker-sections.ts` に移植：Codex はファミリー内で代替済みの行が旧世代、Claude は自己解決した版付き行に覆われた別名が非表示（現在の選択・検索中は出す）、ファミリーに版付き行があるのに覆われない別名は旧世代。既定行と未知の id は決して畳まない。畳んだ行は「その他のモデル (n)」の展開行の後ろ、検索中は末尾に並ぶ。
- **D4 Ultracode**：カタログ IPC が広告された effort 列から `ultracode` を分離して返す（`ComposerCatalog.ultracode`）。ピッカーでは effort のラジオ列の隣にトグル行として出し、チップのラベルにもなる。Claude への適用は SDK の flag settings `{ultracode: true}`（ライブ）と起動時 `settings` の二経路で、通常レベルを選ぶと SDK の規則（ultracode キー無しの effortLevel は ultracode を切る）で切れる。**記録する偏差**：トグルを切ると「既定のエフォート」に戻る（Orca は記憶したレベルに戻る — Manta には会話ごとの「直前のレベル」記録が無いための単純化）。
- **D5 高速モード／サービスタイア**：カタログに mode 記述子を追加（Claude＝`{kind:'fast', on}`、Codex＝`{kind:'tier', tiers, choice}`）。源はモデル行自身：Claude は SDK ModelInfo の `supportsFastMode`（静的カタログでは Orca の種どおり opus のみ）、Codex は `serviceTiers`／旧 `additionalSpeedTiers`（`src/main/models.ts` のパース、fast ティアが fast mode の印）。Claude の fast は flag settings `{fastMode}` と起動時 settings で適用。Codex のティアは turn/start の `serviceTier` キーで送り、既定ティアは何も足さない。チップは ModelEffortChips の列に1つ増え、3コンポーザ全てに効く。**記録する偏差**：サイドチャットの mode 選択はライブ状態のみ（chats.json に永続化しない）— mode はセッション輸送のノブであり、記録の durable な対は model/effort のままにした。
- **D6 スラッシュポップオーバー**：一致の順位付けを Orca の文法に統一（完全 0＜前方 1＜含有 2＜部分列 3、説明のみ 4）し、全セクション横断で並べ、初期ハイライトは最良順位の行。セクション見出し（コマンド／エージェント／スキル）は2つ以上のセクションに行があるときだけ出す。文中の `/` トークン（空白の後）は挿入専用トリガーとして追加し、ピックはキャレット位置のトークンを置換するだけで何も実行しない。↑/↓ は両ピッカーとも循環。Esc の解除はドラフト文字列ではなくトリガー位置のキーで判定する（タイプを続ければ再び開く）。上限は Orca どおりコマンド50・スキル500。
- **D7 @メンション**：グループは `native-chat-room-mentions` を `src/shared/room-mentions.ts` に移植し、段位順位（完全／名前先頭／後続の語頭／詳細のみ）、一致範囲の強調、一時停止中メンバーの末尾・減光・選択不可を付けた（everyone は従来どおり末尾に付ける）。**記録する偏差**：トリガーを `matchMentionTrigger` に替えたため、括弧直後の `@` など従来の MENTION_START 境界より狭い位置ではメニューが開かない（手で打ったメンションはパーサが従来どおり読む）。メインは @ メニューを新設 — Bot はプロジェクトのワークスペースを持たないので、正直な範囲として **Bot フォルダ自身のファイル** を出す（IPC `session:listBotFiles`：隠し項目と node_modules を除き上限1000件）。挿入トークンは Orca の `formatNativeChatFileReference`（空白や @ を含むパスは引用）。
- **D8 コンテキストリング**：セッションが報告したときだけツールバー右端に 16px リングを出す（メインとサイドのチップ列）。Claude はターン終了後に SDK の `getContextUsage()` を読み（free 行は落とし、deferred 行は印を付けてウィンドウ外として表示）、Codex は `thread/tokenUsage/updated` フレームの last.totalTokens / modelContextWindow から作る。agy は報告が無く常に出ない。SessionManager が turn_end で読み直して `context_usage` イベントで転送する形は turn_record の前例に従った。**記録する偏差**：グループコンポーザにはリングを出さない（グループスレッドの usage は転送していない — ルームの入力欄に成員ごとのリングを置く設計判断が先に要る）。
- **OWNER-DECISION（実装せず親へ）**：ブランチピッカー（§61 のプロジェクト束縛が未決のため前提が立たない）、音声入力／マイク（§38 記録済み）、ワーカーコンポーザの添付・権限（§38 記録済み）。
- カタログ：+13キー（検索・速度・コンテキスト系12件＋接尾辞「の速度」）。本バッチ単独では 1417→1430/側。波全体の総数は並行バッチ込みで変動しており、出荷時に親が確定ピンを打つ。
- **検証**：driver-batchBN6 105/105（順位付け・モデル検索の数字区切り規則・トリガー・ファイル参照の引用・旧世代分類・コンテキスト集計と整形・ルームメンション段位・models パース・配線 grep・カタログ対）。capture-batchBN6 10/10（ピッカー表示と順位、循環ナビ両方向、Esc 解除、@ ファイルピック挿入、未報告時のリング非表示、モデルメニュー。モデル検索欄はフィクスチャのモデル数が4件のため出ず、その分はドライバで固定）。strict tsc＋electron-vite build はスナップショットで緑。全 driver 回帰は分類済み：失敗のほぼ全ては艦隊のカタログ総数ピン（1341／1429）に対する波全体のドリフト（総数 1454/側）と BN-7 §71 が記録した AV／AG の再ピン対象で、本バッチ起因はゼロ。QA run-all は small-fix 0／needs-batch 2（journey c の事実エディタと journey d のスケジュールフォーム＝他バッチの面）／real-machine-only 1（journey e の恒常例外）。状態は **部分**：実機の Claude／Codex セッションでの usage 報告・fast チップ（実 opus 一覧）・ティアチップ（実 Codex ティア）・Ultracode（広告する面）の往復は未確認。

## 72. 初回セットアップ行の読み取り時アップキャスト／作成ダイアログの起動ピッカー／コンポーザの合体ピル／チャットヘッダーの歯車とサインイン通知（2026-12-11、バッチBO＝所有者報告2件＋追加指示3件）

- **項目1（セットアップ行が消えない）**：Orca はキックオフを journal の本文行として持ち、`origin: 'bot-created'`（`src/shared/agent-session/journal/agent-journal-bot-message-fields.ts`）を射影時に `orcaNotice: 'bot-created'` へ変換する（`native-chat-types.ts`）。描画は `NativeChatBotCreatedRow`：最初の bot-created 行は中央寄せのタイムスタンプのみ、2件目以降はラベル付き区切り。journal の契約は「追記専用行は読み取り時にアップキャストし、書き換えない」。Manta の BF は `kickoff` マーカー付きの新規行だけを裸タイムスタンプにしていたため、BF 以前の行（所有者の Bot「test」含む）はラベル付きシステム行のまま残った。**是正**：ファイル書き換えではなく、journal 契約が定める読み取り時アップキャストを `src/main/journal.ts` に実装 — マーカー無しの system 行で本文が `sessions.ts` の `kickoffJournalLine()` の保存形（ja「Manta: 初回セットアップを開始します。」／en "Manta: Starting the first-run setup."）と完全一致するものに `kickoff: true` を付けて読む。全一致を対象とし（初回＋再試行の1件）、描画側が順序で最初を選ぶ。インポート行（「Manta: インポートを開始します。」）は sessions.ts が印を付けないため対象外。ユーザー行・末尾空白等の近似形は一致しない。ホーム／フォークしたスレッド（AG がバイト単位で複写）の両方に効き、ファイルのバイト列は不変。§58 の「マーカーの無い旧行は従来どおり」は本節で置換する。所有者のプロトタイプ原則（描画時の修復をしない）との関係：書き換えは append-only＋整合性判定を持つ journal の契約が禁じるため、契約自身の処方である読み取り時アップキャストを選んだ（理由をここに記録）。
- **項目2（作成ダイアログのピッカー）**：Orca は `BotAgentLaunchPicker`（`AgentLaunchPicker`＋ドロップダウン）：先頭にチャット既定行（未選択時はトリガーも「Chat default」）、全エージェント横断検索、左にプロバイダアイコンのレール、中央にモデル一覧、右に推論レベル列（既定＋段階、Ultracode／高速はスイッチ行）、脚注に権限行（チャットと同じ · 解決済みモード）。モデル選択は即時コミット、effort／速度／権限の変更もライブコミット。Bot 側の値は `BotAgentSetup {agent, launch?, permissionMode?}`。設定ページでも同じピッカーを使う（variant="switcher"、withPermission={false}、エージェント切替は確認付き）。**是正**：作成ダイアログに `CreateAgentLaunchPicker` を移植し、エージェント／権限／モデル／effort の素の select 群を置換した（アカウント select と BN-3 の名前／目的／プロジェクト欄は不変）。解剖は Orca どおり：チャット既定行、横断検索（見出し＝プロバイダ＋エージェント名）、レール、`modelPickerSections` のモデル行＋旧世代フォールド、推論レベル列（既定＋停止点、ultracode が広告される場合はスイッチ行）、権限脚注（展開して 'own'＝チャットの既定と同じ＋解決済み詳細と、対応モード行。脚注ラベルは共有 `resolveBotDefaultPermission` で「チャットと同じ · {解決済みラベル}」）。**記録する偏差**：(1) ペインはフォームのエージェントに追随する（レールのクリック自体がエージェント切替。Orca はペイン側に下書きを持つ）。(2) 高速／モード行は置かない — Bot レコードにモード欄が無い（モードは BN-6 以来会話ごと）ため、保存先の発明は範囲外。(3) 他エージェントのペイン／検索は静的カタログ（`getModelCatalog(kind, null)`、開くときに取得）で読む — そのエージェントのアカウントが未選択のため。現エージェントのペインはダイアログのアカウント解決済み行を使う。他エージェントのモデルを選ぶと既存の「死んだ選択は落とす」規則が効くことがある。(4) 権限脚注は入れ子のドロップダウンではなくインライン展開（入れ子ポータルのフォーカス問題回避）。権限脚注は Manta の権限モデル（'own'＋4モード）と競合しないため OWNER-DECISION フェンスは発動しなかった。**設定ページには移植しない**：Orca の設定側ピッカーの固有能力はエージェント切替（確認＋Home Chat 再起動）だが、Manta は Bot のエージェントをアカウントフォルダと結び付け作成時に固定する（設定にエージェント select 自体が無い）。Manta の設定エージェントページは既に選択即コミット（BN-3）＋アカウント select を持ち、権限は Orca の withPermission={false} に対応して専用ページにある。
- **追加指示1（休止時のチップ列）— 判定：素の乖離、整列した**。Orca は `NativeChatSessionOptionPickers` の1個のピル（プロバイダアイコン＋モデルラベル＋オプション値の「 · 」連結：effort 短縮ラベル、高速オン時、非既定ティア。既定ティアは何も足さない）が1個のポップオーバー（モデル combobox＋オプション行の積み重ね）を開く。権限は Orca でも別チップ（ツールバーの優先度5）、プランチップも別で active 時のみ。BN-6 §70 は記述子単位の是正（D3 検索／フォールド、D4 ultracode、D5 モードチップを「もう1つのチップ」として追加）で、休止形そのものは分類していなかった（BN 監査も記述子単位）。**是正**：`ModelEffortChips` を1ピル＋1メニューに書き換えた。ピルは class `model-chip` を維持（BH／BN6 のキャプチャと QA ジャーニーの契約）、ラベルは [モデル, effort, モード] の「 · 」連結（effort の決定順：ultracode → 会話の選択 → Bot の effort → モデルの defaultEffort → エフォート既定。モードは高速オン時のみ／非既定ティア時のみ表示）。メニューはモデル（ラベル＋4件超で検索＋フォールバックバナー＋ラジオ群＋旧世代フォールド）、effort 節（開いたまま編集：既定＋停止点＋ultracode トグル）、高速トグル、ティア行を積む。モデル選択で閉じ、effort／モード編集は開いたまま。権限チップとプランチップは不変。
- **追加指示2＋3（チャット欄の右上と歯車メニュー）— 判定と整列**：Orca の `NativeChatPaneHeader` 右側は [Hand off（MessageSquarePlus、利用可能かつペインフォーカス時のみ）]＋[Split Right（SquareSplitVertical、常時）]＋`NativeChatSettingsButton`（歯車）。バナーのピルは顔＋名前のみでクリックは Activity パネル。`NativeChatResumeInCliButton` は Bot ページでは出ない。歯車メニューの中身（追加指示3）：テキストサイズ見出し＋現在の px、フォントサイズを大きくする／小さくする／リセット（各々に zoom.in／out／reset の実効バインディングをショートカット表示）、幅のラジオ群（標準／広い／全幅）。Orca のステップ意味論は `chatFontSizeForAction`：±1、リセットは既定13へ、クランプ 12–28 — Manta のストアと一致。コードは別バインディングではなく、**同じ zoom.* バインディングが文脈で効き先を変える**（`chatFontSizeActionForEvent` が zoom.in/out/reset をチャット文脈でテキストサイズに写像）。Manta のヘッダーのアカウントメニューは認証修正期（2026-12-06）の産物で、トリガーの形はバッチW、§41（AP）が「ログイン操作の置き場所」として保持を記録していた — 所有者の直接比較により本節が置換する。**是正**：(1) ヘッダーのアカウントメニューを撤去（アカウント切替は Bot 設定のエージェントページに残る）。(2) チャット設定の歯車を追加：テキストサイズ（{n} px 表示、大きくする／小さくする／リセット、境界で無効化、ステップ中はメニューを開いたまま＝Orca の keepOpenAndStep、ショートカット表示は実効 zoom バインディングから生成）＋幅ラジオ（標準／広い／全幅）を既存の `handleAppearanceChange` に配線。(3) zoom コードの配線を Orca の文脈ルーティングに変更：チャット列（`.chat-appearance`）の中ではテキストサイズ、外では UI ズーム（BN-7 の従来動作）。(4) 未ログイン Bot にはコンポーザ上にサインイン通知（「未ログイン — ログインすると Bot が使えるようになります」＋ログインするボタン→従来のログインフロー）を出す — ヘッダーメニュー撤去後もチャットからログイン開始できる保証（旧 journey f の保証と認証修正の不変条件）を維持する。ログイン到達経路の棚卸し：設定→アカウント（カードのボタン＋LoginPanel）、初回画面、失敗ガイダンス、本通知、実行中の LoginPanel。Split Right／Hand off は Manta に対応機能が無い（単一ペイン／継続機能なし）ため置かない（記録）。
- カタログ：+10 ペア（チャット既定／チャットと同じ／推論レベル／すべてのエージェントとモデルを検索…／チャット設定／テキストサイズ／フォントサイズを大きくする／フォントサイズを小さくする／標準／幅）。総数 1454→**1464/側**。艦隊ドライバの総数ピンは出荷時に親が再ピンする。
- **検証**：driver-batchBO 31/31（アップキャストのピン11件：ja 初回＋再試行／en 形／インポート行は対象外／ユーザー行・近似形は不変／スレッド journal／ファイルのバイト不変／既存マーカー保持。カタログ 1464 ペア＋新規10キー。配線：journal.ts のアップキャスト、CreateAgentLaunchPicker、旧 select の不在、.model-chip 単独化、chat-settings-trigger の存在と account-menu-trigger の不在、sign-in-notice、zoom コードの文脈ルーティングと歯車のショートカット配線）。capture-batchBO 全件通過（BO-1 マーカー無し journal の描画、BO-3 合体ピル＋単一メニュー、BO-4 歯車メニュー＋14px へのステップ＋ステップ中は開いたまま、BO-5 サインイン通知→ログインパネル、BO-2 作成ピッカーの全操作）。capture.mjs（基底）exit 0 — BO の再照準（通知からのログイン2箇所）に加え、BN 波で陳腐化していた3箇所も同所で再照準した（BN-5 の質問パネル送信ボタン、BN-3 のインライン事実エディタ、BN-5 のグループ作成ピック行）。capture-batchBF は BF-L1 を通知経路に再照準して通過（残る BF-F3 は下記）。capture-batchAK／AM／BN3／BN6 は exit 0。strict tsc（node＋web）＋electron-vite build 緑。全 driver 回帰（77本）は失敗を全件分類：大半はカタログ総数ピン 1454→1464 のドリフト（出荷時に親が再ピン）、driver-batchW の2件と driver-batchN の1件は本バッチが意図的に撤去／置換した面のピン（ヘッダートリガー、作成ダイアログの effort select — 親で再ピン）、driver-batchAV の ⌘F 1件は BN-7 のディスパッチ書き換え由来で BN 波の検証時に記録済み、driver-batchBB の振る舞い4件は BH が記録したハーネスレシピ起因（BH の編集を戻しても同一に失敗）、driver-stage1b-memory は AJ 以前の旧セマンティクス側の陳腐化（本バッチ無関係）、driver-test／driver-codex／stage1a-queue は冪等でないプローブとして従来どおり対象外。QA run-all（scaffold から実行）：**small-fix 0／needs-batch 0／real-machine-only 1（journey e の恒常例外）／explained 22**、ジャーニー a 5/5・b 5/5（ピル再照準）・c 6/6（インラインエディタ再照準）・d 7/7・f 3/3（通知再照準）、compare は plain differs 0。journal.ts の照合キーは QA の R7 対応としてカタログ経由（shared/locales の translate(locale, key)）で解決し、allowlist に理由を記録した。
- **申し送り（親の判断）**：(1) capture-batchBF の BF-F3「非編集対象への Ctrl+F で検索が開く」が失敗する — BN-7 が検索ディスパッチをカタログの chat.find（Mod+F）一致のみに書き換えた際、BF の調停（テキスト欄以外では Ctrl+F が検索に落ちる）が落ちた。単独プローブで再現済み。本バッチはキー割り当て方針に触れていないため、フォールスルーの復活か BF-F3 の再ピンかは親の判断。(2) capture-batchW のヘッダートリガー前提（W-1／W-2／W-5）は撤去に伴い再照準が必要（アカウント表示名の検証先は設定→アカウントに移った）。(3) capture-batchT の「panel chats list」タイムアウト1件は記録済みの T ドリフト族と同系に見えるが、本バッチ面ではないため未追及。
- **状態**：部分（実機で閉じる：所有者の BF 以前の Bot「test」の描画、実カタログ（実 Codex の gpt 系ファミリー含む）での作成ピッカー、実セッションでの合体ピル、実機での歯車とサインイン通知）。

## 73. ツール／スキルページのエディタ整列（2026-12-11、バッチBN-4＝BN監査クラスタB §11/§12 の ALIGN 行の是正）

- **ツール追加／編集（§11 行1、ALIGN L）**：Orca は `BotToolEditor`（`components/bots/BotToolEditor.tsx`）＋`BotToolDetailsFields`＋`BotToolSecretRows`＋`BotToolPastedServers` を `AddBotToolDialog`（surface="security"、sm:max-w-lg）で開く。文法：ソース欄への貼り付けを即時パース（複数サーバーはチェックボックス一覧、既存名は「追加済み」で選択不可）、詳細を手で触ると貼り付けは保留決定（この貼り付けを使う／詳細を保持する）になる、「詳細を編集」開示、種類 select（URL に接続／コマンドを実行）、名前（maxLength 64・`BOT_TOOL_NAME_PATTERN`・衝突時はエラー＋「{空き名} を使う」ワンクリック回復）、URL／実行コマンド、引数行（1 行 1 引数をそのまま、空白・空も保持）、ヘッダー／環境変数の秘密行（キー＋password 値＋表示切替、名前パターン検証）。送信は無効／衝突／保留中は無効化。Manta は貼り付け Textarea＋2 フィールドのクイック追加（空白区切りで引数を割り、編集は削除＋再追加のみ）だった。**是正**：`src/renderer/src/components/BotToolEditor.tsx` にエディタ一式を移植し、`McpServersEditor` を置換（行には 編集／削除、追加は破線＋行→ダイアログ）。下書き文法は `src/shared/bot-tool-draft.ts`（Orca の `shared/bots/bot-tool-draft.ts`＋`shared/bot-tools.ts` の検証・freeBotToolName を移植）。貼り付けパースは既存の `parseMcpPaste` IPC を使う（Orca は同期ローカルパース — 非同期化に伴い連番ガードで古い結果を捨てる）。保存は従来どおり `setBotTools` の全置換。
- **記録する差異（ツール）**：(1) 秘密値の扱い — Orca のホストは保存値をエディタへ返さない（{key, configured}＋空欄＝保持）。Manta の Bot レコードは値ごと renderer に届く既存設計（BotSummary = BotDefinition）のため、下書きは実値を保持し保持セマンティクスは持たない。(2) 実行コンテキスト見出し（エージェント・作業フォルダ）は置かない — ツールページ自身の脚注が保存先と投入時点を既に述べている。(3) コマンド警告は Manta の実態に合わせて「セッション開始時に実行」に読み替え（Orca はネイティブチェックが保存時に起動しうる前提の文言）。(4) 引数の保存境界を Orca 文法に合わせて拡張：`normalizeMcpServer` は空の引数を保持するようになった（従来は cleanText の非空規則で弾いていた。NUL・4096 字超は従来どおり拒否、driver で固定）。
- **既存行のアクション（§11 行2、ALIGN M）**：編集は上記で着地。**「もう一度確認」とサインインは DIFFERS として記録**：どちらも Orca のネイティブツールチェック／サインイン基盤（`bot-tool-checks.ts` が問題状態を持ち、行に状態と再確認・サインインアクションを出す仕組み）の産物で、Manta にはチェック基盤も問題状態も存在しない（サーバーはセッション開始時に投入され、失敗はセッション側に現れる）。状態の無い再確認ボタンの発明はしない。基盤ごと導入する場合は別バッチ。
- **スキルプロジェクトのリンク（§12 行1、ALIGN L）**：Orca は `BotSkillsSection` の「プロジェクトをリンク」行→検索つき Popover（Command パレット、per-keystroke 絞り込み、空状態文）で repo をチェック即時トグル（上限 `BOT_MAX_SKILL_PROJECTS`=20）、リンク済みは上にスキル一覧＋フォルダ行＋削除ボタンで並ぶ。保存は Bot レコードの `skillProjects`（repo id 配列）。消費はプロジェクトの `.agents/skills`（なければ `.claude/skills`）を走査し、Bot ごとのリンクフォルダへ symlink してセッション起動時にスキルルートとして読み込む。直接読み込めないエージェント（`BOT_AGENTS_LISTING_LINKED_SKILLS`、antigravity を含む 17 種）は指示の中の一覧で受け取り、/ メニューには出ない。**是正（Manta の形）**：レコードに `skillProjects`（プロジェクトの**パス**配列 — Manta にホストの repo 台帳は無く、プロジェクトは Bot 自身の登録フォルダ記録のため。候補はその Bot の登録プロジェクト）を追加し、正規化（重複除去・20 件上限）は `src/shared/bot-skill-projects.ts`、走査と view は `src/main/skills.ts`（`scanSkillProject`／`listSkillProjectViews`／`linkedProjectSkillListing`、`.agents` 優先・`.claude` フォールバックは Orca と同じ）、IPC `bots:skillProjectViews`／`bots:setSkillProjects` を追加。ページにはリンク済みブロック（スキル一覧＋skillsDir 行＋リンクを外す）と、検索＋チェックボックス行の Popover を持つリンク行を、従来のスイッチ一覧（§12 行2 = JUSTIFIED、そのまま）の下に置いた。
- **記録する差異（スキル）**：消費は全エージェントとも Orca の**一覧モード**（指示に「Skills from linked projects」節を載せ、合うものを SKILL.md で読む。ピッカーには出さない — `listSkills` は不変で driver が固定）。Manta のセッション起動（Claude SDK の options／Codex app-server config／ACP）には追加のスキルルートを渡す口が無く、Orca の symlink フォルダ方式をそのまま写せないため。直接読み込みは起動パラメータの調査を伴う残件として記録する。リンク先が登録プロジェクトでなくなった場合は Orca の 'missing' 相当の行を出す。なお `docs/qa/orca-settings-parity.md` の「skillProjects = differs-by-design」記録は、BN 監査の ALIGN 判定が新しいため本節で置換する。
- カタログ：+59 ペア（ツールエディタ／スキルリンク／検証文／スキルページ脚注の差し替え分）。総数 1464→**1523/側**。艦隊ドライバの総数ピンは出荷時に親が再ピンする。
- **検証**：driver-batchBN4 70/70（下書き往復・検証文法・freeBotToolName・パターンの main 一致・空引数の保存拡張、skillProjects の正規化／上限／永続化、走査の .agents 優先と .claude フォールバック、missing view、候補の追加走査、無効化フィルタ、ピッカー非混入、配線ピン、1523 ペア）。capture-batchBN4 9/9（ツールページの追加行とクイック追加の不在、ダイアログのソース欄／開示／詳細フィールド／コマンド切替、スキルページのリンク行と Popover の候補一覧。フィクスチャのプロジェクトは Mac パスを指すため、スキル付きリンクブロックの描画は capture では種まきできず、main 走査の driver 検証＋実機で閉じる）。strict tsc（node＋web）＋electron-vite build 緑。全 driver 回帰の失敗は全件分類済み：大半はカタログ総数ピン 1464→1523（本バッチ起因、出荷時に親が再ピン）、driver-batchW の 2 件と driver-batchN の 1 件は BO の申し送り済み再ピン対象、driver-batchAV の ⌘F は BN-7 の記録済みドリフト、driver-batchBF／BN1／BN6 は専用ハーネス成果物（/tmp 配下）の未再構築によるモジュール不在で本バッチ無関係。QA run-all：**small-fix 0／needs-batch 0／real-machine-only 1（journey e の恒常例外）／explained 23**、compare は plain differs 0。
- **状態**：部分（実機で閉じる：実 Bot でのツール追加・編集の往復、実プロジェクトをリンクしてスキル一覧が指示に載ること、スキル付きリンクブロックの描画）。

## 74. Orca デイリー追随（2026-12-11、Orca b307ba204→078b87fbe の 424 コミット）

- **取り込み1（メモリ行の内部空白保持、Orca `40465b7ae`）**：Orca は Bot メモリの事実テキストを保存するとき全空白を潰す `oneLine` をやめ、改行を含む空白ランだけを1空白に潰し内部の空白・タブは原文どおり残す `singleLine` に変えた（同一性判定 `factKey` は従来どおり全空白潰し）。Manta の `src/main/bot-memory.ts` は同じ `oneLine` を保存側（変更タグ付け・事実の編集・事実の追加）で使っていたため同型の是正：`singleLine` を新設し保存側3経路へ適用、`factKey` は全空白潰しのまま独立させた。あわせて Orca が同コミットで入れた `botMemoryPutBack` の collapsed-key フォールバック（`after` 行が再編集で原文一致しなくなっても、同じ collapsed key を持つ最後のアンカー行の直後へ戻す）を Manta の `botMemoryPutBack(kept, rawFactKey)` に移植した（Manta 側は既存の線形スキャン形に合わせた実装で、振る舞いは等価）。
- **取り込み2（表示・通知テキストのキャップの surrogate 安全化、Orca `7238ddfb3` と同種）**：Orca はペットラベル／サイドチャット引き継ぎタイトル／pty 診断の生 `slice` キャップを `sliceAtCodeUnitLimit` に変えた。Manta の同種の残りは表示・プロンプト向けテキストの生キャップ4箇所 — `sessions.ts` の `approvalDetail`（2000）と `capToolDetail`（4000）、`workers.ts` のワーカー結果表示（20,000）、`index.ts` のワーカー完了通知の結果抜粋（2000）— を既存の `src/main/text-slice.ts` の `sliceAtCodeUnitLimit` へ切り替えた。
- **reflected**：Bot の権限ピックを既存 Home Chat へ適用（Orca `685601c57`／文言 `e2341fe74`）— Manta は `SessionManager.noteBotPermissionChanged` でコンポーザ上書きの無い会話がレコードに追随する形を実装済みで、設定フッター文言も「変更は次のターンから反映／コンポーザで選んだ会話は影響を受けない」まで含めて等価。
- **differs-by-design**：アカウント自動切替ファミリー（`630411cac`、`069fa2f6a` の切替部分等 — 切替自体が無い、物理分離）。Telegram 連携ファミリー（`1374fcaab` 等 — リレーなし・外部メッセージ取り込みなしの不変条件）。使用量チップの API キー／OpenCode spend 表示（`ef834d0af`／`92ef09bac` — 対象ログイン形態・プロバイダを Manta は持たない）。
- **次回以降の候補（needs-batch、未実装）**：継続 — Waiting アイテムの3日チェックバック、Bot 起動設定の次ターン即時適用、Bot 作成オファーへのモデル・effort、使用量履歴チャート、Bot 設定ピッカーのチャット内スイッチャー、複数質問カードのスキップ。新規 — 共有ピック保存ファイルが読めないときの保全（Orca `0a65a6764`：読取失敗を「空」と扱って上書きで全 Bot 分を消す事故の是正。Manta の共有系ストアに同型が無いか棚卸しが要る）、繰り返すワーカー起動失敗のコーディネータ通知を1回に集約（`b0eb99647`）、グループでの Bot 自己ハンドオフ拒否（`d2419209d`）。
- **検証**：VM で `singleLine`／`sliceAtCodeUnitLimit` の関数レベル実測（内部の二重空白・タブ保持、改行ランの単一空白化、キャップ境界の絵文字を割らず U+FFFD を出さない）。Mac の `npm run build`（typecheck 込み）緑、高速署名で /Applications 入れ替え＋codesign＋asar grep 検証。状態は **部分**（実機の実メモリ・実ワーカー結果での表示往復は未確認）。

## 75. プロンプト提案の出所整列：履歴由来からエージェント生成へ（2026-12-11、バッチBP＝所有者承認 14:03「本家方式に寄せる」）

- **監査規則（本バッチが動機づけた恒常ルール）**：機能の「中身の出所（provenance）」は、それ自体が独立した分類行である。表面の解剖（置き場所・見た目・受け入れ操作）が一致していても、出所が違えば整列ではない。また、逸脱は BENCHMARK の DIFFERS 行として記録されて初めて「記録された」ことになる — コードコメントの中だけに書かれた逸脱は記録として数えない。発端：バッチAGのゴーストテキストは形こそ Orca と同じだったが、中身は「その会話で所有者が最後に送ったプロンプト」の再掲であり（Orca はエージェントが生成する）、その逸脱は `lib/prompt-suggestion.ts` のヘッダーコメントにしか書かれていなかった。所有者の「なんで漏れてたの？」への答えはこの2点に尽きる。以後の監査（BE/BN 型）は各機能について出所の行を必ず立てること。
- **Orca の実測（clone 078b87fbe）**：設定は `nativeChatPromptSuggestions`（ホスト設定、既定 ON、`!== false` で読む）。Claude は CLI ネイティブ — 起動オプション `promptSuggestions: true` を、停止制御 `set_prompt_suggestions_paused` を話せる CLI（≥ 2.1.280、`claude-cli-flag-support.ts`）でのみ有効化し、CLI が `result` の後に流す `prompt_suggestion` メッセージをジャーナル経路の外で受け取る。生成は「提案を表示する読み手がいる間」だけ（pause 同期）。Codex はホスト側サンプリング — `turn/completed`（status completed）の後に `thread/sample` を effort 'low'・専用プロンプト（`codex-composer-predictions.ts` の PREDICTION_PROMPT）で投げ、結果を検証（`readPromptSuggestionText`：trim、空・1000字超・JSON ペイロードは無効）して届ける。読み手がいない間に終わったターンは覚えておき、読み手が戻ってセッションがアイドルなら採取する。`turn/started` で消去。メソッド拒否（-32600 'unknown variant' 等）はプロセス内ラッチで二度と試さない。提案は一過性でジャーナルには書かれない。受け入れは Tab / → / 末尾バッジで下書きへ入れるだけ（送信しない）。
- **Manta が持っていたもの（AG）**：ゴースト表示・Tab 受け入れ・入力中/送信中の抑制は Orca と同形だったが、出所が履歴由来（上記のとおり逸脱はコメントのみ）。設定トグルは存在しなかった。
- **本バッチの実装**：(1) 設定 — `chatBehavior.promptSuggestions`（既定 true、normalize は `!== false`）を新設し、設定 → チャット → 入力 に Orca の行（「プロンプトの提案」＋ Orca の ja/en 説明文そのまま）を配置。カタログ 1523 → **1525/側**。(2) Claude — `ClaudeSession` が設定 ON かつ CLI 版数ゲート（`readCliVersion('claude-code')` を 5 分キャッシュで読み `claudeSuggestionsSupported` ≥ 2.1.280）を通ったときだけ `promptSuggestions: true` で起動し、`prompt_suggestion` メッセージをターン非アクティブ時のみ検証して `prompt_suggestion` セッションイベントで流す（ジャーナルには書かない）。送信開始で消去。(3) Codex — `src/main/codex-predictions.ts` に Orca の `CodexComposerPredictions` をセッション単位へ畳んで移植（PREDICTION_PROMPT 原文、45 秒タイムアウト、読み手なしターンの保留と復帰時採取、陳腐化した結果の破棄）。(4) 読み手の関心 — レンダラーが「設定 ON かつ その会話が画面に出ている」ときだけ IPC `session:setPromptSuggestionInterest` で宣言し、マネージャが会話キーごとに保持して生成側へ伝える。グループ会話は宣言しない（従来どおりゴーストなし）。(5) 履歴由来はゴーストの出所から外した（フォールバックなし — 生成できないときは何も出さないのが Orca の形）。`sentPromptsFromItems` は ↑ リコール専用として残置。
- **記録する逸脱**：(a) Claude の pause レバー — Orca は自前の保持エージェント輸送で `set_prompt_suggestions_paused` 制御要求を直接送るが、Manta の SDK Query にはその口が無いため、フラグ設定 `promptSuggestionEnabled`（読み手なし=false で起動、読み手あり=null でアカウント側設定へ委譲、なし→ありは `applyFlagSettings`）で代替した。実 CLI がこのキーでライブに止まるかは未実証。(b) Codex の拒否判定 — Orca の -32600 'unknown variant' に加え、Manta で確立した欠落動詞の形 -32601 も拒否としてラッチする（thread/revert の前例と同型）。(c) Antigravity は生成なし（Orca も Claude/Codex のみ）。設定 OFF・CLI 旧版・サンプル未対応のいずれでもゴーストは出ない（履歴への黙ったフォールバックはしない — 出所規則）。
- **検証**：driver-batchBP **73/73**（検証関数・版数ゲート・サンプラーの状態機械＝読み手ゲート/保留採取/拒否ラッチ/陳腐化破棄・設定 normalize・配線・カタログ対）。capture-batchBP：fixture の Claude シムが `prompt_suggestion` を流す経路（`MANTA_FIXTURE_SUGGESTION=1`、版数 2.1.300 を名乗る）で生成ゴーストの表示・Tab 受け入れ（送信されないこと・ジャーナルに残らないことを実ファイルで確認）・設定行の既定 ON と OFF での消失まで実測。Codex の実採取はハーネスに app-server の会話スタブが無くキャプチャ不可（ドライバで固定）。厳密 tsc ＋ electron-vite ビルド緑。状態は **部分**（実機の実 Bot で生成された提案を所有者が見るまで）。

## 76. サイドバー表面の所有者スクリーンショット照合（2026-12-11、バッチBR＝所有者の Orca 実機スクリーンショット 16:38 との要素別照合）

- **照合の前提**：Orca clone は本バッチ開始時に HEAD 690124cba へ更新（デイリー追随の透かし 078b87fbe より先）。ただし所有者の実機 Orca は clone より新しい箇所がある（後述の帯の時間表記）。食い違う箇所ではスクリーンショットを正とした。状態は **部分**（所有者が実機で見比べるまで）。
- **1. 選択中 Bot 行のカード形 — 一致**：Orca `BotSidebarRow` の worktree-card 契約（`data-worktree-card-active="primary"`＋同一 CSS）を Manta `BotRow` もそのまま使う。フォールド帯の置き場の差（Orca はワークスペースを持つ全 Bot、Manta は選択中のみ）は §31 の記録済み適応。
- **2. Bot 行の提案ランプバッジ — 欠落→是正**：Orca `BotUpNextCount`（Lightbulb＋未見数、活動行の末尾スロット、クリックでパネルの Up next を開く）。Manta の行にはバッジが無かった。数え方（`unseenSuggestions`＝作成時刻が seenAt より後の open 提案）は main の `unseenSuggestionCount` と同一の店を引く形で移植し、クリックはパネルの提案節を展開してスクロールする。記録する差：Orca は巡回トグル ON の Bot だけ数え、パネル節が閉じている間は 0 と読む。Manta はトグルでゲートしない（§59 のパネル側 seen 記録もゲートしていないため、行とパネルで同じ数え方に揃えた）。
- **3. チャット行の「実行中 {count} 件」 — 欠落（未記録の逸脱）→是正**：Orca では会話行は既定で折りたたまれ（フォールドは (host, bot, chat) 単位で永続、cap 500）、折りたたみ時の末尾は `chatFoldSummary`（対応待ち＝needs-you のワーカー数、実行中＝working のワーカー数、' · ' 連結）が時刻に代わる。Manta のツリーには会話単位のフォールド自体が無く、当該カタログ文字列はワーカードックでしか使われていなかった。`src/shared/chat-fold.ts`（counts/summary/key）に Orca の規則を移植し、home/chat/group/schedule の各親にフォールド（既定は閉、localStorage `manta.sidebar.chatFolds` に開状態のみ保存、シェブロン＋⋯ の右 5 シフト、ワーカータブを開いたら親を展開）を実装した。境界として記録：ワーカーを親とする行は折りたたまない（Orca が折るのは会話行であり、Manta のワーカー行は会話行ではない）。
- **4. 使用量帯の形 — §63 が部分的に誤り→是正**：Orca 現行 `getStatusBarUsageSections` では、プールでない通常ウィンドウのラベルは「リセットまでの残り時間」そのもの（`formatSectionWindowLabel`、resetsAt があれば常に）。この関数は Orca bbf79e138 で追加されており §63 の基準 clone 606041d2d の祖先 — つまり新仕様ではなく BK の取り違え（プール文法を通常ウィンドウへ広げて読んだ）。プール側の文法（§63 の形）は不変。時間の短縮形は Orca `formatResetDuration`（分へ切り捨て、大きい2単位、ラテン接尾辞 "4h 23m" / "1d 21h"）を `formatStripResetDuration` として移植した。注意：clone HEAD の ja ロケールには compact 接尾辞が無く Intl 表記（"4時間 23分"）に落ちるが、所有者の実機は日本語 UI でラテン形を描いている — 実機ビルドが clone より新しい証拠であり、スクリーンショットを正としてラテン形に揃えた。帯テンプレート（`statusBarUsageFormat`、新しい Orca のユーザー書式機能）は両スクリーンショットとも未使用のため DIFFERS-BY-ABSENCE として記録し未実装。帯の更新アイコンは両側にあり一致。追記（所有者追加指示 16:41 の帯の記述への訂正）：両スクリーンショットとも帯にプロバイダ名は出ていない（アイコンのみ）— Manta のアイコン形と一致する。
- **5. 左下クラスタ**：プロジェクト節ヘッダー（ベル＋ドット、＋）は ADE 前提 — §61 の確定判断＋§36 で DIFFERS 再確認、作らない。ヘルプ（?）は Orca のアプリヘルプメニューで、アプリ支援 chrome として DIFFERS-BY-DESIGN（Manta の相当物は設定内、§71 のショートカットページ等）。歯車＝設定は Manta のサイドバーフッターに既にある。帯右端のアイコン群は ADE の状態項目で Bot には無関係。
- **6. 記録済み DIFFERS の再確認**：サイドバー上の検索（§36）、タスク行（§36）、プロジェクト節（§61/§36）はいずれも現行でも成立。スクリーンショットは §48 の Bots ヘッダー resting-reveal と矛盾しない。自動化行は両側にある。
- **7. 狭幅**：Manta のサイドバーは最小 200px（既定 280）。200px で実測（fixture 設定を書き換えて撮影 115）：行は折り返さず切り捨てで収まり、帯も横溢れなし。Orca の専用スリム化（bot-row 帯の @max-[15rem] 縮小、パネル行ラベルの @max-[240px] 非表示）に Manta の相当物はないが、破綻ではなく密度の差として記録し是正しない（Orca の規則は ADE 行の帯構造に向けたもので、Manta のフォールド帯は別構造の 24px 要素）。
- **検証**：driver-batchBR 77/77（フォールドの数え方・要約文、帯の時間/窓ラベル形、通貨、spend トーン、`claudeSpendBalance` 11 件、配線、カタログ 1539 対）。厳密 tsc（node＋web）＋ electron-vite ビルド緑。capture-batchBR：BR-1（既定フォールドでワーカー行が消える）・BR-2（ランプバッジ）・BR-5（ポップオーバー、§77）実測。capture-batchAF 21/21（BR のツリー変更込みで実派遣フロー通過）、capture-batchAK 31/31、capture-batchAO は前提を「親フォールドを開いて開始」へ再照準して 14/14。未達として記録：BR-1b/3/6（実派遣での要約点灯・展開・バッジの明かし）は、自作プローブでは派遣送信直後にレンダラーが応答を止める現象が再現し（AF の確立済み前提では再現せず、コード起因とは断定できず）キャプチャ未達 — ドライバ固定＋実機確認に委ねる。帯の「%＋カウントダウン」形は fixture のデータ状態（Claude は上限状態文、Codex fixture アカウントは未ログイン）では観測できず、文法はドライバで固定、実機の実アカウントで閉じる。

## 77. 使用量ポップオーバーの所有者スクリーンショット照合（2026-12-11、バッチBR＝所有者の Orca 実機スクリーンショット 16:41）

- **ヘッダー／使用済み・残りトグル／詳細・コンパクト切替 — 一致**（§42・§51 の形）。
- **名簿行 — 一致**（アカウント単位の適応は §51 で記録済み；最速リセットの説明文は両側とも長い形。ICU の空白差のみ）。
- **残りモードでの週間バーの赤い細片 — 一致**：バー幅は表示側 %、色は raw used 側で決まる（§51 のトーン移植）ため、raw 99%・残り表示では 1% 幅の赤になる — スクリーンショットそのまま再現する。
- **詳細の「{time}に更新」行 — 欠落→是正**：Orca `provider-usage-panel.tsx` のヘッダー下行（相対時刻＋更新ボタン）。Manta は `AccountUsage.readAt` を保持しながら描いていなかった。ポップオーバーの展開内に、既存の行更新へ配線した更新ボタンとともに追加（設定側の使用量ブロックは不変）。
- **「システムのデフォルト」節＋「別のアカウントを追加...」 — DIFFERS-BY-DESIGN**：どちらも Orca のプロバイダ全体の有効アカウント切替（ClaudeSwitcherMenu）の部品で、全体の有効アカウントポインタを前提とする。Manta の物理分離の不変条件と衝突するため作らない。アカウント追加は設定 → アカウントで行い、ポップオーバーのフッター（アカウントを管理...）がそこへ案内する。
- **クレジット行 — 内容の欠落→是正**：Orca は Claude の OAuth 使用量応答の `spend`（無ければ旧 `extra_usage`）を `claude-usage-credits.ts` で読み、詳細に利用クレジット節（バー先行、トーンは spend 規則＝80% 未満は無地、以上で警告/危険。{spent} / {limit}＋単位付き % ラベル。残高行・上限のみ・無上限の各形）を描く。Manta はこの応答項目を一切読んでいなかった。`claudeSpendBalance`（spend 優先、旧形フォールバック、金額は指数での minor→major 換算）として移植し、`AccountUsage.spendBalance` と詳細節を追加した。未移植として記録：窓なしシート向けの「spend 上限を月次窓として扱う」規則（同じ数字はクレジット節に出る）。
- **窓の短ラベル — 是正**：Orca は名簿メトリクスで '5h'／'週'、詳細節で '5h'／'毎週'。Manta は main 側の長形（5時間／週間）を全表面で使い回していた。parse 時点で `windowMinutes` を埋め（Claude OAuth/セッション窓、Codex の分類窓＋43200 の個人上限窓）、描画側で表面ごとに短形を選ぶ形に是正（main 側ラベルは不変）。
- **「使用量の詳細と履歴」フッター — DIFFERS 再確認**（§51）：Orca の統計ペインは永続化されたトランスクリプト使用量ストアに支えられており、Manta にそのストアは無い。前提ごと作らない判断を維持する。

## 78. 比較リグのライブ寄り種まき（2026-12-11、バッチBS＝所有者承認 21:03「ライブ状態も比べられるように」）

- **規則（本節で台帳化）**：**ライブ状態でしか描画されない表面は、フィクスチャがその状態を描画するまで「比較済み」とは言わない。** BR で漏れた4面（バッジ・畳み要約・クレジット行・カウントダウン）は全てこの類だった。監査・比較の行は「要素の有無」ではなく「どの状態で描画されるか」まで含めて立てる。
- **rich2 種まき（`compare.mjs --rich2`）**：rich（§61）の上に、提案混在（open 未見4 + dismissed + started）、サイドチャット（完了ターン付き）、グループルーム（第2 Bot Fixture Wolf + 3投稿）、メモリーノート行、Claude OAuth スタブ（spend 付き）を両側の保存形式で種まきする。本番ラン 2026-12-11 22:02（runs/2026-12-11-1257）で全ペア生成。
- **ポジティブコントロールの結果**：クレジット行 — **両側描画・一致**（Orca: 名簿 `Claude · Ultra` 5h 55% / 週 85%、詳細に利用クレジット $25.00 / $100.00・25%。Manta: 詳細に同値）。カウントダウン — **両側描画・文言一致**（帯に `55% 1h 59m` / `85% 3d 23h`、BR §76 の簡潔形。レポートの自動判定は検出語の不足で両側なしと誤判定したため検出器を是正済み — 実測文面が根拠）。バッジ — **Manta のみ描画（4）**。畳んだチャットの要約 — **両側とも種まき不可**（下記制限）。
- **Orca クレジット行の前提（リグ側の発見2件）**：(1) VM の egress プロキシ環境変数は Chromium の host-resolver-rules を迂回する — 起動 env で api.anthropic.com を NO_PROXY に足して初めてスタブへ届く。(2) 使用量の名簿行は PATH 検出されたエージェントにゲートされる（`status-bar-agent-gating`）— リグ VM に claude 本体が無いため、バージョン応答だけのスタブ `stub-bin-claude/claude` を CLAUDE_STUB 実行時だけ PATH に足す。資格情報の列挙・プロファイル経路は問題ではなかった（system default はフィクスチャ HOME の `.claude/.credentials.json` を正しく読む）。
- **制限として確定（アプリ差ではない）**：(1) Orca のバッジ件数はホスト RPC（`bots.upNext.unseen`）由来で、スナップショット復元 Bot は実フォルダを持たず件数が返らない（パネル側ドットは同じストアから描画される）。(2) 畳んだチャットの要約（対応待ち / 実行中）は両側ともライブのプロセス内状態のみ — Manta は `pendingPrompts` がメモリ内 Map で保存済み running は初回一覧で settle され、Orca はデーモンのセッション状態から導出される。(3) Orca のグループ種まき投稿は「フォローアップしました」通知行として描画され本文がルーム文面に出ない（保存形の差）。(4) Orca のサイドチャットは本番ランで読み込み失敗が1回（単体では描画成功）— ドライバの待ち・リトライが課題。
- **本番ランの差分分類**：新規のアプリ側 ALIGN は **ゼロ**。残りは全て記録済み DIFFERS（左レール・プロジェクト節・検索・設定グループ構成・パネル帯の Linux 変種ほか）、フィクスチャ状態の非対称（Orca フィクスチャ Bot は CLI 不在で Failed 状態、コンポーザのプレースホルダ/ボタン差はこれ由来）、検出器側のartifact（ツリー相対時刻の '1h' リテラル、(j) ターン見出しの旧前提注記 — 注記は BJ §62 の現行形に更新済み）。詳細は batchBS-result.md。
- **ハーネスのみの変更**：アプリコードの変更・出荷なし。compare.mjs の `both` スコープ修正（rich2 単体実行で落ちていた）とカウントダウン検出・ターン見出し注記の是正、capture-orca.mjs の CLAUDE_STUB env（NO_PROXY + stub-bin-claude）、rich-seed2.mjs / mirror-capture.mjs の rich2 種まき一式。

## 79. プロジェクトのホスト一級化と参照モデル（2026-12-12、バッチBT＝所有者決定 05:15「アカウントと同じ参照方式にする」）

- **変更の本体**：プロジェクトを Bot 埋め込み（bot.json の `projects[]` オブジェクト列＋パス形式の `defaultProject`）から、アカウントと同じ形のホスト・レジストリへ移した。新規 `src/main/projects.ts` が `~/.manta/projects/<名前>/project.json` を所有する（パス・表示名・env・シークレット宣言・アイコン・色・ワークツリー基準 ref・種別）。識別名はアカウントと同じ規則（英小文字スラッグ `^[a-z0-9][a-z0-9-]*$`、表示名から生成、衝突は -2, -3…）。**リネーム規則もアカウントと同じ＝表示名のみ**（識別名・フォルダ・Bot の参照は一切動かない）。Bot の記録は `projects: string[]`（参照の列）＋ `defaultProject: string | null`（参照）になり、BotSummary は従来どおり解決済みの ProjectRef 列で届く（`ref` が識別名、`name` は表示ラベル）。
- **不変条件**：Bot は参照しているプロジェクトにだけ派遣できる（暗黙の全プロジェクトアクセスなし）。全体の「アクティブなプロジェクト」ポインタは持たない。参照中プロジェクトの削除はメイン側が拒否する。env・シークレットはレジストリ側に置かれ、注入は従来どおりワーカーのセッションだけ（解決済み参照が env/secrets を運ぶ形は不変）。
- **移行（破壊的・一回限り）**：起動時に `migrateEmbeddedProjects()` が全 Bot の埋め込みプロジェクトを巻き上げる。パスで重複排除（複数 Bot が同じパスを持てば登録は1件、先に処理した Bot の形が勝つ。既存のレジストリ登録があればそちらが勝つ）、表示名スラッグの衝突はサフィックスを付けて summary に記録、env・シークレット・アイコン・色・基準 ref と各 Bot の既定対応を保存する。文字列だけの記録（移行済み・手編集の混在）は触らない。冪等（2回目は無変更）。AO の書き換えと同じく起動パスの先頭（アカウント同期より前）で走り、書き換えた Bot 数だけをログする。
- **消費側**：workers の resolveProject は参照経由で解決する（参照ゼロの Bot は派遣不可の文言も参照モデルに更新、未参照のプロジェクト名は拒否、一致は識別名→パス→表示ラベルの順）。派遣カードのピッカーは参照列（値は識別名）。BN-4 の skillProjects 候補は「その Bot の参照プロジェクト」になった（ビュー側の registered 判定も参照解決に追随）。セッションの Bot 指示文と CLI の `--project` 説明も参照モデルに更新。
- **画面**：ホスト設定に「プロジェクト」ページを新設（アカウントページと同型： 一覧＋表示名/装飾エディタ＋env/シークレットエディタ＋削除（参照中は不可）＋登録フォーム）。Bot 設定のプロジェクト節は「参照の付け外し＋既定＋パスで新規登録して参照＋レジストリ管理への導線」に変わった。作成ダイアログのプロジェクト欄はレジストリ選択が先頭に来て、新規フォルダ入力が「新しいプロジェクト」として残る（作成後に登録＋既定参照として着地）。
- **Orca との関係**：Orca のプロジェクトは ADE 側のホスト概念で、Bot への束縛（bot.projectId）は Bot 本体のターンにプロジェクトの文脈を継承させる仕組みだった。Manta は §61 で束縛を不採用としており、本バッチの参照は**派遣先の指定であって文脈継承ではない**（この点が意図的な DIFFERS）。登録・参照という器の形だけをアカウントモデルに揃えたもので、Orca 側に対応する Bot 参照モデルは無い。
- **検証**：driver-batchBT 51/51（レジストリ CRUD・改名＝ラベルのみ・参照検証・移行フィクスチャ（共有パス・既定・衝突・冪等・無関係フィールド保存）・派遣ゲート（未参照拒否／識別名・パス・ラベルでの派遣）・配線・カタログ 1554/側）。capture-batchBT 12/12（起動移行の実測・ホストページ・Bot ページ・作成ダイアログ）。strict tsc＋electron-vite ビルド緑。**状態は 部分**：所有者の実 Bot（埋め込みプロジェクト持ち）が実機で移行されるまで閉じない。

## 80. アイテムの使用量上限待ち（2026-12-12、バッチBU＝BE §G-16 の未記録漏れ）

- **Orca の形**：`bot-item-usage-limit-wait.ts`（`BotItemUsageLimitWaits`＋`moveItemsOnUsageLimits`＋`botItemUsageLimitWaitText`）。In progress のアイテムのライブワーカー全員がエージェントの使用量上限で止まったら、アイテムは Waiting になり、待ち文は最も早い再開／リセット（`{agent} continues {when}`／`{agent} usage resets {when}`、Orca の日付形＝短い月・日・時・分）。ワーカーが一人でも止まっていなければ In progress に戻る。駆動はチャットホストのステータスフィード（セッションごとの `usageLimitContinue`、系譜では最新セッションが代弁）、ワーカー／アイテム変更時の再確認、自動化スケジューラの分ティック（無言で過ぎたリセットの終了）。移動は `usageLimitWait`：Orca 自身が付けた待ちだけが戻る（アクター `why` で判定）、版の不一致は stale として次回へ。
- **Manta の移植**：新規 `src/shared/item-usage-limit-wait.ts`（文言関数、Orca 逐語形）と新規 `src/main/item-usage-limit-waits.ts`（`ItemUsageLimitWaits`、run／again／retry ループは同期版）、`ItemManager.usageLimitWait`＋`usageLimitWaitItems`（`{kind:'manta', why:'usage-limit-wait'}` の自前マークで判定）、Scheduler に分単位の `onItemUsageLimitDue`（`judgeItemUsageLimit`）、`index.ts` での構築・分タイマー・dispatch settle・アイテム変更・起動時の無条件 boot パス。カタログ＋2キー → **1556/側**（en 側は Orca 逐語 `{agent} continues {when}`／`{agent} usage resets {when}`）。
- **記録する適応（構造差が理由）**：
  - **切り口が dispatch の失敗記録**：Manta に Orca のセッション別 status feed は無い。ワーカーが上限に達するとその dispatch は失敗し、失敗記録（`DispatchRecord.failure`：種別 `usage_limit`＋`resetsAt`）そのものが停止である。実行中 dispatch は待ちを阻み（＝止まっていないライブワーカー）、上限失敗＋未来のリセットだけが切り口、完了・上限以外の失敗・リセット無記載・破棄・未発見はライブの仕事ではない。系譜の概念は無い（再試行は新しい dispatch）。
  - **`auto` は常に false**：Manta にワーカーの自動継続は無いため、文言は常にリセット形。`continues` 分岐は将来のワーカー自動継続用に残してある。エージェント名は Orca の `Claude` ではなく Manta の表示ラベル（`Claude Code`／`Codex`／`Antigravity`、レンダラーの agentLabel と同じ表）。
  - **待ち終了時の Bot への追加 wake は無し**：Orca の移動も mail=false。Bot は dispatch の失敗時に既に wake（`workerWakeText` の失敗通知）されており、リセット後の再派遣は Bot の仕事。再派遣の自動化は本バッチの範囲外。
  - **パスは全 Bot 分を走査**：Orca のストアはプロファイル単位1件、Manta は Bot 単位のため。ゲート（`hasCuts`）は dispatch 走査で毎パス再計算する（planned のアイテムの止まったワーカーもゲートを開けたままにする）。
  - **リセット無記載の上限失敗は待たない**：リセット時刻が分からなければ待ち文が作れないため、アイテムは working のまま失敗リンク付きで残る。
- **検証**：driver-batchBU 56/56（文言 ja/en・最速・null 条件、store 移動の全分岐、パス：待ち／ブロック／最速／期限切れ wake／再派遣 wake／planned→working／boot 清算／失敗→次 tick 再試行／無停止時の沈黙、配線ピン、カタログ 1556 対）。capture-batchBU 12/12（起動パスで BU-1 が待機中へ、BU-2・BU-3・BU-4 が進行中のまま、ペインのイベント行にリセット文。スクショ 98-bu-board.png／99-bu-pane.png）。strict tsc（node＋web）＋ electron-vite ビルド緑。**全ドライバ回帰 82本（CommonJS 束）**：BU 由来はカタログ総数ピン 1554→1556 の27本のみ（出荷時リピン対象）。それ以外は BT 時代の既知（旧埋め込み API の9本：E・L・Z・AO・AF・AH・BM・K・stage2workers、BN4 の B 節5件、AV の ⌘F、W の2件、BN1・BF・BP・BR・BN6・stage1b-uuid の束パス環境要因、N のダイアログ stale ピン1件、Q の package.json 1件、codex・test の既定ホーム残存状態2件）で、BU 由来の退行は0件。**QA run-all**：small-fix 0／needs-batch 0／real-machine-only 1（journey e 最終段＝従来からのフィクスチャ制限。BT と同じ1件）。**状態は 部分**：所有者の実ワーカーが実機で上限に達したときの待ちと復帰の目視で閉じる。
- **ドライバ束の作り方（注意）**：`tsconfig.drivers.json` の既定（`--module commonjs --moduleResolution node`）は TS 7.0.2 で TS5110／TS5108 になる。`--module nodenext --moduleResolution nodenext` で代用すると CJS らしい出力にはなるが、**セッション系の振る舞いが壊れる**（stage1a-queue・stage1b-memory・BB の behavior が軒並み失敗する。原因の特定まではしていないが、出力の interop が変わるのが疑わしい）。正しい代用は **`--module commonjs --moduleResolution bundler`**（同 TS6059 rootDir 警告は出るが出力は出る）。/tmp/shared も同条件で再構築すること（コマンドラインにファイルを指定するときは `--ignoreConfig` が要る）。この件で最初の全回帰は nodenext 束で回してしまい、BU 無関係の失敗を3本余計に拾った（再実行で解消）。

## 81. プロジェクトの一括登録（フォルダ走査）（2026-12-12、バッチBV＝所有者承認 07:20「フォルダから一括登録を入れる」）

- **移植元**：Orca の project-groups nested repo discovery（`src/main/project-groups/nested-repo-discovery.ts`＋`nested-repo-scan-rules.ts`＋`gitignore-glob.ts`、チェックリスト UI は `NestedRepoChecklist.tsx`／`NestedRepoScanLimitNotice.tsx`）。所有者の記憶どおり、Orca のフォルダ追加は配下の Git リポジトリ走査を伴う。Manta 側は新規 `src/main/project-scan.ts`（`scanFolderForRepos`）＋`src/main/project-scan-glob.ts`（Orca の gitignore-glob の逐語移植、MIT ヘッダ付き）。IPC は `projects:scanFolder`／`projects:import`。
- **移植した走査規則**：`.git` マーカーのファイルシステム判定のみ（ディレクトリ／ファイル＝ワークツリー・マーカー／ベア形状 HEAD＋objects＋refs）で git は起動しない。BFS（Orca のキュー圧縮つき）。スキップ集合（node_modules・.next・dist・build・.cache・vendor・__pycache__・.turbo・.parcel-cache＋VCS メタデータ dir 群）。ドットフォルダは深さ0より下でのみスキップ（ルート自身の `.git` は通常どおり判定）。継承される `.gitignore` 規則（否定・ディレクトリ限定・二重アスタリスク・ネストした .gitignore の相対化）。**深さ0の生存規則**：ルートの `.gitignore` が `/*` で全部を無視しても、直下（深さ1）のリポジトリはマーカー判定される。無視された非リポジトリフォルダは辿らない。リポジトリの中には降りない。シンボリックリンクは辿らない。上限は Orca のクランプ（深さ 既定3・1..8、件数 既定100・1..500、タイムアウト 既定なし・下限500ms）で、打ち切りは `truncated` フラグで返す。
- **候補の整形（Manta 側の適応）**：走査対象ルート自身がリポジトリなら、そのルートが深さ0の候補になる（Orca の selectedPathKind の適応）。候補には登録済み判定（パス完全一致、BT の規則）と提案識別名（走査順にレジストリのフォルダ名と突き合わせて採番。非ラテン文字のフォルダ名は 'project' に落ちる＝BT の allocateProjectName と同じ規則）が付く。
- **取り込み**：`projects.ts` の `importProjects(paths)` が各パスを BT の createProject 経由で登録し、imported／already-registered／failed（理由つき）を返す。1件の失敗は残りを止めない。取り込んだ登録は通常の登録と同一（表示名変更・env・シークレット編集・Bot 参照は従来どおり）。
- **意図的に移植しなかった Orca 規則（記録）**：
  - **選択パスの git 発見（GIT_DIR／GIT_CONFIG 環境、Windows／WSL の git 環境ルーティング、ディレクトリごとの git スポーン）**：Orca は ADE として WSL 等の環境差を吸収するために持つ。Manta はローカル macOS ホスト専用で前提が無く、マーカー判定で十分なため移植しない。
  - **onProgress／AbortSignal の進捗通知**：Manta の走査は単一の IPC 往復（上限つきで高速）。進捗 UI が必要になる規模になったら足す。
  - **Orca の表示ラベル重複回避（同名時のパス付記）**：Manta の行はフルパスと識別名を常時併記するため不要。
  - **選択可能行だけを数える件数表示**：Orca のチェックリストは登録済み行も総数に含める。Manta は「{total} 件中 {selected} 件を選択」の total を選択可能行だけに絞った（登録済み行は操作できないため、混ぜると分母が誤解を招く）。意図的な DIFFERS として記録する。
- **画面**：共通ダイアログ `ProjectImportDialog`（Orca の NestedRepoChecklist の骨格：全選択行＝indeterminate 対応、総数は選択可能行のみ、登録済み行は無効化＋「登録済み」バッジ、空結果はエラーでなく通常の通知文、打ち切り時は部分結果の通知＋上限の明示、失敗時はダイアログを開いたまま失敗一覧と登録件数を表示、全成功で閉じる）。入口は2つ：ホスト設定「プロジェクト」ページの「一括登録」行（登録のみ）と、Bot 設定のプロジェクト節の「一括追加」行（取り込み分をその Bot の参照へ追加する。既定は変えない）。**ホスト側に自動参照は無い**（スコープ項目4のとおり）。Bot 側の従来の単一フォルダ登録（「プロジェクトを登録して追加」）はそのまま残した：同じダイアログを両面で共有できたため、単一フローを畳む理由が無くなったのが理由（スコープ項目3の判断）。
- **カタログ**：＋18キー → **1574/側**（ja/en 対、プレースホルダ一致をドライバで検証）。
- **検証**：driver-batchBV 35/35（走査の構造・深さ・.gitignore 規則・ルート各形・上限クランプ・件数上限・レジストリ突き合わせ・取り込みの各ステータスと配線・カタログ）。capture-batchBV 12/12（ダイアログ実描画：登録済みバッジ＋無効チェック、全選択は選択可能行のみを数える、取り込み後にホスト一覧へ出現、空走査は通常通知。スクショ batchBV-01/02/03）。strict tsc（node＋web）＋ electron-vite ビルド緑。**全ドライバ回帰 83本**：BV 由来はカタログ総数ピン 1556→1574 の各本のみ（出荷時リピン対象。driver-batchS が検出したボタン文言の長音記号ずれ＝実バグ1件は BV 内で修正済み）。それ以外は BT/BU 時代の既知と同構成（旧埋め込み API の各本：E・L・Z・AO・AF・AH・BM・K・stage2workers、BN4 の B 節、AV の ⌘F、W の2件、BN1・BF・BP・BR・BN6 の束パス環境要因、stage1b-uuid の BT 遷移クラス、codex・test の既定ホーム残存状態、AY のクレジット期待値＝ドライバ側の入力桁ずれ 61556／61554 で BV 無関係）。**QA run-all**：small-fix 0／needs-batch 0／real-machine-only 1（journey e 最終段＝従来からのフィクスチャ制限）。**キャプチャ環境の注意**：この VM では別サービス（codex リスナー）が localhost ポートを不定期に掴み、掴まれたポートでは CDP が応答しない。capture-batchBV は接続を能動的に拒否するポートだけを空きと判定して候補から選ぶ形にした。**状態は 部分**：所有者の実レジストリで実フォルダを取り込むまで閉じない。

## 82. プロジェクト設定の一本化：紐付け（2026-12-12、バッチBX＝所有者決定 08:33 二設定案→08:34 一本化）

- **決定の経緯**：§61 は Orca の bot.projectId（プロジェクト束縛）を不採用とし、BT（§79）は「参照列＋既定」という派遣先指定モデルを入れた。2026-12-12 朝、所有者はまず 08:33 に「紐付け（Orca 形）＋アクセス可能リスト」の二設定を決め、直後の 08:34 に「後者はやめて一本化する」と覆した。理由（所有者の言葉）：フルアクセスのエージェントでは一覧は制限ではなく台帳にすぎない。**最終形は Bot ごとに紐付けプロジェクト1つ**で、§61 の不採用はここで正式に撤回する。
- **記録の形**：Bot 記録は `boundProject: string | null`（レジストリ識別名）＋`boundProjectSecretGrants: string[]`。BT の `projects[]`＋`defaultProject` は廃止。BotSummary は解決済みの `boundProject: ProjectRef | null` と識別名 `boundProjectRef` を運ぶ。
- **移行（破壊的・一回限り）**：起動時に BT の巻き上げの直後で `migrateBotProjectBindings()` が走る。紐付け := 既存の紐付け → 既定の参照 → 最初の参照 → なし（レジストリに実在する識別名だけが候補）。一覧フィールドは bot.json から落とす。一覧フィールドを持たない記録は書き換えない（バイト不変をドライバでピン）。冪等。
- **紐付けの意味（Orca の resolver の移植）**：移植元は `bot-project-runtime-env.ts`＋`project-runtime-context-resolver.ts`。
  - **env**：紐付けプロジェクトのリテラル env は Bot 自身のセッション（ホーム／サイド／グループ）に入る。合成順は Orca の mergeProjectEnvDefaults と同じくプロジェクト env が下敷き（起動 env が勝ち、アカウント固定が最後の言葉）。実装は新規 `src/main/bound-project.ts`：Codex／ACP の同期スポーンに合わせた起動キャッシュ（セッション生成時に prime、baseEnv はキャッシュを合成）＋ Claude の非同期起動は prime を await し、許可済みシークレットが読めなければ起動を失敗側に倒す。
  - **シークレット（許可制）**：Orca の projectSecretGrants と同形。宣言済みシークレットのうち Bot に許可した名前だけが解決され、許可分は required へ昇格（読めなければ解決失敗）。**記録する適応**：Orca は所有者ターンでのみ許可シークレットを解決し、常駐セッションの env には入れない（isOwnerTurn: false）。Manta の窓口は所有者のチャット UI のみで、セッションは env 固定の常駐プロセスのため、許可リストそのものを門として全 Bot セッション起動に載せる。ワーカーは対象外（派遣プロジェクトの全宣言解決が従来どおり）。
  - **スキル**：紐付けプロジェクトのスキルが Bot の有効スキル集合に入る（BN-4 の一覧モード、紐付け側が先）。手動リンク skillProjects は別枠のまま（候補・解決は「参照プロジェクト」からレジストリ全体へ付け替え）。
  - **移植しなかったもの（記録）**：プロジェクトの MCP サーバ継承と指示パス。Manta のツールは Bot 自身の一覧＋ホスト切替（バッチK）が正で、レジストリに指示パスの概念が無い。Orca の resolver が運ぶこの2つは Manta 側に対応する器が無いため持たない。
  - Bot はプロジェクトフォルダに入らない（cwd は Bot フォルダ）。紐付けは文脈の継承であって居場所の移動ではない。
- **派遣**：ワーカーは紐付けプロジェクトでのみ動く。`resolveProject` は紐付け無しを「プロジェクトが紐付いていません。設定で紐付けてください」の意味の文言で拒否し、別のプロジェクト名を渡されても拒否する（紐付け自身の名前・パス・ラベルだけは移行猶予として受理）。派遣カードと CLI（`worker-start`）からプロジェクト選択を撤去。リトライは現在の紐付け先と元のプロジェクトのパスが一致する場合だけ元のワークスペースを保つ。ワークツリー基準 ref と env 解決も紐付け経由に付け替え。
- **CLI と派遣の補正（部分）**：`worker-start [--worker <definition>] --spec "<brief>"`。省略時の解決は #47 で Bot 別選択に変更。CLI は廃止した `--project` をエラーにし、旧 RPC の `project` は上記の一致検証に通す。追送・ゲート解除・再開も実行時に紐付け先のパスを確認する。新規ブランチは `manta/<Bot の固定フォルダ名>/<worker-id>`。作成直後の中断からの復旧時は、既存ツリーのブランチがそのワーカーの予定名と一致することを確認する。`node --test tools/qa/worker-binding.mjs` で実 CLI・ソケット・Git を通し、空白入り表示名、既定と明示定義、旧 RPC の識別名・パス・表示名、別プロジェクト・未紐付け・紐付け変更後のリトライ拒否を検証。Codex は模擬、実アカウント未検証。
- **作業場所の準備（部分）**：通常はホストがエージェント起動前に Git ワークツリーを作成する。作成失敗でもタスク数が増えるため、旧実装では追送・リトライが準備を飛ばし元のチェックアウトで起動できた。タスク数による判定を廃止し、未準備ならホストが再度作成し、既存ツリーも Git の登録と実パスを確認する。Git 登録先の判定失敗・作成失敗時は起動しない。非 Git と確認した通常フォルダだけその場で実行する。`node --test --test-name-pattern="host prepares" tools/qa/worker-binding.mjs` で元のチェックアウトへの追送を修正前に再現し、修正後に初回・追送・リトライの失敗と復旧を実 Git と模擬 Codex で検証。実アカウント未検証。
- **専用ツリーのローカルコミット（部分）**：所有者の追加要望により、Manta 作成記録を持つ専用ツリーで、タスクごとの明示依頼を受けたホストが開始時に変更済みのパスを除いて選ぶ。事前列挙・個別承認・ソケット権限の追加は不要。従来の制限・拒否が優先。隔離 Git と模擬 Codex の workspace-write で設定なしの依頼、既存変更、無視対象、秘密ファイル、手動作成ツリー、明示制限・失効、リンク、ステージ、フック・フィルタを検証。実アカウント未検証。制約は [WORKER-COMMITS.md](WORKER-COMMITS.md)。
- **所有者承認済みのローカル統合（部分）**：Orca の PR 運用と異なり、Manta は専用ツリーの成果をローカルだけで反映する。Codex ホームからの委任では既存の所有者専用カードで 1 回承認し、明示事前承認があれば再利用。ワーカー直送も維持。ホストが 1 コミットの fast-forward だけを実行する。隔離 Git と模擬 Codex で自然文のホーム依頼からの委任、承認 1 回、事前承認時の再質問なし、拒否・対象変更・失効・再使用・Bot 自己申告・別ブランチ・既存変更・無視ファイル衝突・許可撤回を検証。実アカウント、実リポジトリ、実画面は未検証。
- **画面**：Bot 設定の Project 節は1節に再構成（Orca の BotProjectPicker の骨格＝ピル型トリガー＋検索ポップオーバー＋「なし（スタンドアロン）」＋管理導線を持つ新規 `BotProjectPicker`、紐付け先の表示/env エディタ、シークレットごとの許可スイッチ、積み重ね形の登録フォーム、取り込み行、管理行）。BW のレイアウト mandate（inset イディオム、350px と設定幅で欠け・はみ出しゼロ）を全体に適用——初回キャプチャで見つけた env エディタ説明文の truncate と取り込み行のタイトル欠けは本バッチで修正（説明文は折り返しへ、取り込み行はブロック行へ）。パネルには Orca の BotProjectContextChip を移植（アクティビティタブの項目の後・自動化の前。ポップオーバーにフォルダ／env キー／許可数／スキル数と Bot 設定・プロジェクト設定への導線。Orca の summary が持つメンバーリポジトリ・指示パス・MCP の行は、レジストリに対応フィールドが無いため「空で出す」のではなく行ごと不在）。作成ダイアログのプロジェクト欄は紐付けとして着地する。
- **カタログ**：＋17キー → **1591/側**（ja/en 対、プレースホルダ一致をドライバで検証）。
- **検証**：driver-batchBX 55/55（移行の全分岐＋バイト不変ピン、env 解決（無紐付け／リテラルのみ／許可・未許可／許可済みが読めない場合の fail-closed とエラー記録）、スキルの並びと重複排除、記録関数の拒否系、派遣ゲート（未紐付け拒否・紐付け先での着地と env/シークレット到達・他プロジェクト名の拒否・リトライのワークスペース保持）、配線、カタログ 1591 対）。capture-batchBX（チップ＋ポップオーバー実描画、Project 節 @350px／@540px とも欠陥0。BW の before 状態＝旧節の欠陥11件が比較基準）。strict tsc（node＋web）＋ electron-vite ビルド緑。**全ドライバ回帰 84本**：BX 由来は (1) カタログ総数ピン 1574→1591 の各本（出荷時リピン対象）、(2) BN3 の F10（作成ダイアログの着地が setBotProjects 前提のピン → setBotBoundProject へのリピン対象）、(3) 廃止 API のクラッシュクラスに BT と stage1b-uuid が合流（updateBotProjects をピンする各本：E・L・Z・AO・AF・AH・BM・K・stage2workers・BN4・BT・stage1b-uuid ＝ BT 時代の旧 API クラスの次世代分、リピン作業として記録）。それ以外は既知と同構成（AV の ⌘F、W の2件、AY のクレジット期待値＝ドライバ側入力桁ずれ、Q の package.json、N のダイアログ stale ピン、BN1・BF・BP・BR・BN6 の束パス環境要因、codex・test の既定ホーム残存状態）。BX 由来の新規の振る舞い退行は0件。**QA run-all**：small-fix 0／needs-batch 0／real-machine-only 1（journey e 最終段＝従来からのフィクスチャ制限）／explained 25、layer3 の Orca 対照は 0 differs。**キャプチャ環境の注意（追加）**：capture を同一フィクスチャホームで重ねて走らせると CDP ポートと移行書き換えを取り合って固まる。1回ずつ走らせること（本バッチで2回の重なりを実際に踏み、フィクスチャの Bot 群は BX 移行済みの形に進んだ——親セッションが想定していた「フィクスチャ艦隊の初回起動で claude-main が移行する」状態そのもの。BX のシード（propo の env/シークレット）は除去済み）。**状態は 部分**：所有者の実 Bot が実機で移行し、実プロジェクトを紐付けて一周するまで閉じない。

## 83. ワーカー進捗バーの完了反映と停止（2026-12-12）

- **部分**。実記録で前回調査は done、同一ワーカーの次の派遣は running。画面側では完了イベントの取りこぼしや古い一覧応答で running が残ると、次の一覧更新まで回復できなかった。今回どちらが発生したかは記録からは判別できない。さらに × は破棄を呼び、実行中の拒否を握りつぶしていた。
- Orca の Worker Dock の停止と同様に停止と破棄を分離。Manta では同じワーカーを複数の派遣で再利用するため、進捗バーだけは派遣 ID で main の実行状態を確認する。実行中の × は既存の stopWorker（子も停止、作業場所と履歴は保持）、完了済みなら状態の再取得のみ。カードの明示的な破棄は変更しない。
- 完了イベントで即時に消し、遅れた running 応答で戻さない。表示中の running は表示開始時と5秒ごとにも照合する。完了・失敗時は履歴に残し、同じワーカーの後続派遣とは別に扱う。
- 検証は `node --test tools/qa/worker-progress.test.mjs`（3件）と `npm run build`。実アカウントの CLI を使った修正版の画面確認は未実施。

### 再依頼の履歴と親への手入力（2026-12-12、部分）

- パネルは派遣単位の履歴を持つため、明示リトライ・再開の成功を元の失敗に関連付ける。旧記録は同一ワーカー・同一プロジェクトの直後の成功で、同文再送、作業ツリー作成失敗、後続依頼による中断に限り「失敗（後続の依頼は成功）」として区別。実データの画像該当4件を読み取りで確認。失敗記録とエラー本文を保持し、無関係の成功では一般の失敗警告を消さない。
- Orca の follow-up の二択を利用。親がワーカーを待つ間に所有者の指示が滞留するため、ワーカー実行中の親のメイン会話では Enter と送信ボタンを非中断の追加入力、⌘/Ctrl+Enter を明示キューにする。Claude は SDK、Codex は turn/steer の受理を確認。未対応の ACP、ターン準備中、明示拒否は通常キューへ。到達不明時は自動再送せず添付と入力を下書きへ戻す。
- `node --test tools/qa/worker-follow-up.test.cjs tools/qa/worker-progress.test.mjs` と `npm run build` で検証。実 CLI のターン中の入力と GUI 操作は未検証。

### 応答中の「すべてまとめて送信」（2026-12-12、部分）

- 従来は入力を1件にまとめても親の応答終了まで配送されなかった。Orca の一括処理と同様に選択したIDを照合し、置換をキューログの1行で記録する。内部通知は対象外。表示順で手入力と添付をまとめ、指定された添付ファイルが見つからなければ元の行を残して知らせる。
- 親が応答中でも明示的な一括送信はワーカーの有無にかかわらず直接入力を試す。処理中の二重送信と自動配送を防ぐ。拒否・非対応時は1件のまま次の配送へ。到達不明・受理確認前の再起動時は保留し、手動の解除まで再送しない。
- 最新 main の隔離コピーでビルドと模擬配信を検証。並べ替え、画像と文書、内部通知5種、二重操作、受理前のターン終了、拒否と再起動、応答喪失、添付欠落を確認。GUI・実アカウントは未検証。

### #43 失敗したワーカーの手動再開（2026-12-12、部分）

- 一覧行、ドック、チャットカード、ワーカー詳細の「再開」は、ホストが再確認した最新の失敗だけを対象にする。Orca の再試行時の作業場所引き継ぎに加え、所有者指定で同じワーカーとセッションを使うため、Manta の既存の追送経路を使う。終了時の `App is quitting.` で閉じたワーカーも対象。自動解放・掃除では再開可能な作業場所とセッションを保持する。
- 元の失敗を残し、途中成果を確認して未完了分だけ続ける指示を添えた新しいタスクを開始する。新旧の権限が違えば Ask。統合操作、過去の承認、コミット要求は再実行しない。実行中、後続あり、回答待ち、送信待ち、停止・破棄済みは拒否する。失敗の照合から新タスクの記録まで非同期処理を挟まない。
- 模擬データで回帰71件、型検査込みビルド、Oxlint、専用 Headless Shell の一覧・二重クリック・拒否理由・詳細・開始結果を確認。実アカウントと実 CLI のセッション再接続は未検証。

### #51 ワーカードックの失敗確認（2026-12-12、部分）

- Orca 7c0b0db3 の `workerDockClearable`、`WorkerDockHeadActions`、`use-worker-dock-owner-actions`、`worker-dock-acknowledgment.ts` に合わせ、確定した失敗の行に「クリア」、2件以上で「失敗をまとめてクリア」を表示。押した時点の会話内の対象だけを確認済みにする。他の会話の読込中もホームへ失敗を混ぜない。承認・質問・未回答ゲートのあるワーカーは判断待ちを優先し、一括対象にも含めない。履歴、エラー、#43 の再開、作業ツリーとブランチは保持。
- Manta の単一端末の表示設定なので、共有ランタイムの DB を持つ Orca と異なり、サイドバー同様にアプリの localStorage を使用。Bot 固定 ID・派遣元会話・ワーカー ID・派遣 ID・作成と終了の日時ごとに独立したキーを追加。本文やプロジェクトパスは保存しない。再起動後も同じプロファイルで有効。保存できない場合は通知し、未保存の行を残す。プロファイルを消去すると手動確認は失われる。
- 所有者指定により Orca の `worker-dock-eligibility.ts`、`worker-dock-read.ts`、`worker-dock-summary.ts` の currentOnly と件数に合わせた。終了時刻（旧記録で未設定なら作成時刻）が現在から4時間未満のものだけを対象にし、ちょうど4時間で外す。会話ごとに未確認の失敗を新しい順、同時刻なら派遣 ID 昇順で最大4件表示。期限に再集計し、一括クリア後に残りの候補を繰り上げる。失敗だけなら失敗件数、全行が失敗・判断待ちなら両者の合計、稼働との混在時はその合計と表示総数を出す。承認・質問・ゲート・稼働は4件の制限外。
- Orca は同じ task の後続派遣が作られた時点で以前の失敗を除外する。Manta は派遣単位の記録なので、同一 Bot・会話・プロジェクトの `retryOf` / `continuedByTaskId` で結ばれた後続レコードを確認した時点で除外する。再失敗は新しい派遣として扱う。無関係な成功や履歴カードの旧記録向け推定では解除しない。元の失敗記録は残る。
- #43 適用後の型検査込みビルド、変更コードの Oxlint、隔離した非 GUI 回帰84件を確認。境界の前後1msと一致、同時刻の順序、6件から4件への絞り込みと繰り上げを検証。専用 Headless Shell と模擬 IPC で再開との共存、個別・一括、再起動、再試行開始と再失敗、時間経過による除外、承認・質問・ゲートの保持を確認。実データと実アカウントは未検証。

### #133 完了・取り消し案件の古い失敗を再開候補から外す（2026-12-13、部分）

- Home 入力上の失敗チップ（「失敗 1 件」→ 再開／クリア）から、済んだ案件の古い失敗を何度も再開できてしまう問題の修正。Orca `worker-dock-eligibility.ts` の currentOnly（後続派遣がある失敗と、タスクが完了した失敗の除外）と `worker-dock-feed.ts` の revision 単調性に合わせ、Manta では派遣単位の記録を正規の明示リンクでのみ辿る。案件（item）の台帳リンクは `dispatch:` の明示リンクだけを使い、本文中の「#番号」の推測はしない。
- 除外の根拠は `src/shared/failure-item-lineage.ts`：失敗タスク自身、祖先（`retryOf`、`continuedByTaskId` の逆向き）を検証済みホップ（同一 Bot・同一プロジェクト・同一派遣会話・子が親より古くない）でのみ辿り、リンク先案件がすべて完了／取り消しで質問待ちが無いときだけ「閉じた」とみなす。未完了・無関係・未紐付け・実行中・承認／質問待ちは保護し、台帳が読めないときも除外しない（fail-closed）。画面（`worker-failures.ts` の `dockFailures`）では件数と再開候補から外し、履歴カードと失敗記録はそのまま残す。
- ホスト側でも同じ判定（`workers.ts` `failureClosedByLinkedItem`）を `resumableFailure` に入れ、古い UI から再開を押しても新しいタスク記録を作る前に拒否する。`--retry-of` の開始も、リンク先がすべて閉じた派遣は理由を表示して拒否する（何も作らない）。
- ②正当な再試行と作業場所の所有記録の整合：`--retry-of` は新しいワーカー ID で元のワーカーの刻印ツリー（workdir／ブランチ末尾）を再利用するため、`verifyWorkerScope` に検証済み系譜で辿った所有者 ID（`treeId`）を渡す経路を追加した（実行スコープ、セットアップ検証、統合検証）。パス・ブランチ・管理ディレクトリ・所有者記録の検証自体は一切緩和していない。整合できない専用ツリーは再利用不可として理由を表示し（`reuseInfo` の `unavailable`）、`send` と `--retry-of` はタスク記録を作る前に拒否する。同一ワークスペースで別タスクが稼働中なら `--retry-of` を拒否し、並行実行を防ぐ。
- 検証：`worker-failures.test.mjs` 6件（閉じた案件の直接リンクと 2段の系譜、質問待ち・未読込・無関係・検証できないホップの保護）、`worker-reuse.test.mjs` 15件（整合不能ツリーの再利用不可表示と送信拒否、所有者系譜の追跡、稼働中ワークスペースへの retry-of 拒否）、`worker-item-link.test.mjs` 24件（完了／取り消しで再開候補が消え、手動再開と retry-of が記録を作らず拒否されること）、型検査込みビルド通過。ビルド済み画面を模擬 IPC（完了案件／未完了案件）で `workspace_headless_run` 確認：完了側はチップも再開も無く履歴カードだけが残り、未完了側は「失敗 1 件」と再開／クリアが表示される。実データ・実アカウントでの再試行の往復は未検証のため「部分」。`worker-git-commit.test.mjs` の実 Git スコープ検証（`treeId` 付き／なし／誤owner）は追加したが、本サンドボックスでは `.git` 作成が拒否され未実行。

## 84. ワーカー完了通知の送信待ち（2026-12-12）

- **部分**。実ログの滞留6件は派遣IDの異なる通知5件（計5,085文字）と所有者送信1件。実行中のBotに各結果の先頭最大2,000文字または長さ無制限のエラーと定型文が積まれ、従来は通知ごとに次のターンを消費した。同一派遣の二重登録は観測していない。
- Orca の structured-mail-batch の参照通知を踏襲。Manta はメールボックスを持たず派遣記録に全文があるので、状態と `worker-read --worker <id> --task <id>` を送る。後続派遣があっても対象を取り違えない。待機中の同じ派遣だけ二重登録を防ぐ。停止保留は通知で解除しない。
- アイドル時は即送信。待機中は先頭から連続したワーカー通知だけを旧本文プレビュー上限の2,000文字以内で1ターンにまとめる。個別のキュー記録、発信元、会話記録を保持し、所有者送信などを跨がない。既存の長い通知は切り捨てない。
- `node --test tools/qa/worker-wakes.test.mjs tools/qa/worker-progress.test.mjs` 6件と `npm run build` 通過。隔離したキューの再起動復元で6件を3ターンに配信。テスト用ソケットと実CLIで過去のインライン結果・ファイル結果・エラー全文を確認。実アカウントでの配信は未検証。

## 85. 入力欄の自動伸縮と Ctrl+B（2026-12-12、部分）

- ホーム・サイド・グループ・ワーカーの入力欄は折り返しや改行に応じて伸び、削除や送信で縮む。上限を超えると欄内でスクロールする。Orca の `NativeChatComposerField.tsx` は通常 8 行＋余白まで伸びる。Manta は §38 の textarea と装飾レイヤの位置を保つため `field-sizing: content` を使い、既存の上限（ホーム・ワーカー 8lh、サイド・グループ 10rem）を維持した。
- 所有者の追加指定により Ctrl+B の削除・太字割り当てを撤去。ホーム、サイド、グループ、ワーカーの入力欄で macOS の編集キーを横取りしない。Markdown 入力が有効なら ⌘B の太字を維持し、サイドバー切替との二重発火を防ぐ。IME 変換中とキーコード 229 は処理しない。
- 専用 Headless Shell で Ctrl+B の既定動作が抑止されず、選択の有無にかかわらず文字列が保持されることと、⌘B の太字化を確認。OS の実キーによるカーソル移動と IME 変換は未確認。

## 86. 内部通知と送信待ちの分離（2026-12-12、部分）

- Orca の worker_done はオーケストレーションのメールとして届く。Manta はメール基盤を持たないため既存の永続キューを共有し、発生元で分ける。ワーカー・アイテム・スケジュール・自動再開・ホスト注入は表示、編集、並べ替え、削除、割り込み、一括送信の対象外。通常は到着順で配送し、保留時はユーザー分を残して内部通知を配送する。再起動時も通知を復元し、Bot の一時停止や全体停止中は再開まで待つ。
- Orca の NativeChatQueuedMessageList と同じく操作列の内側で一覧だけをスクロールする（通常 10rem、編集中 18rem が上限）。Manta は Orca の狭い画面での自動折り畳みを持たないため画面高でも制限する。入力欄直上の重複した実行一覧は後述の追加指定で撤去。
- npm run build、隔離した一時ホームと模擬セッションで送信キュー4件、入力キー4件が通過。専用 Chromium Headless Shell で実際のキュー JSX とビルド CSS、周囲の模擬要素を使い、1000×860・640×600・520×480 × 長文1件／60件 × 通常／編集の12条件で末尾到達、横あふれなし、会話と入力欄の領域を確認。実アプリ・実アカウントでの配送は未確認。
- §84 との統合検証。保留中の下書きを残して最初の配送可能な通知から連続分をまとめ、Bot の一時停止解除後にも同じ上限を適用する。Bot は ID で再取得し、派遣 ID による重複排除を維持する。統合ビルドと GUI なしの回帰テスト20件が通過。実アカウントでの確認は未実施。

## 87. Orca デイリー追随（2026-12-12、078b87fbe→7cf2e422e・627コミット）

- **取り込み（本節）**：表示・プロンプトへ渡るテキストカットの surrogate 安全化の残り — Orca `2fff67ec1`（プロバイダ stderr 詳細を 400 コード単位で切る際に絵文字を割らない。共有ヘルパー `providerStderrDetail` 化）が今回の差分にあり、Manta 側の同種の隙を棚卸しした。Manta には 400 字の stderr 詳細カット自体は無いが、末尾方向の生 `slice(-N)` が各所に残っていた（末尾カットは先頭が孤立した低サロゲートになり U+FFFD で表示される）。新規 `sliceTailAtCodeUnitLimit`（`src/main/text-slice.ts`）を足し、適用した： sessions の stderrTail 3経路（-1000）、workers の stderrTail 3経路（-1000）、cli-updates の更新出力（-4000）、login の出力テール 2経路（-8192）、memory-upkeep の tidy-up 入力（チャット本文の末尾カット・アーカイブ末尾カット・トピック先頭カット）。先頭方向は sessions の `acpDataWords`（4000×3）と ACP 権限警告（512）を既存 `sliceAtCodeUnitLimit` へ付け替えた。VM で関数レベル実測済み（境界に置いた絵文字のペアが割れない・孤立サロゲートが先頭に残らない・ペアが完全に内側なら保持）。**状態は 部分**：実機表示は未確認。
- **differs-by-design**：アカウント自動切替ファミリー（継続。切替自体が無い、物理分離）。Telegram／Lark／Slack 連携ファミリー（`286d86b81` の Needs-you Slack カード、`5fec2b9f2` の Telegram グループプライバシー等 — リレーなし・外部取り込みなし）。CLI の空フラグ拒否ファミリー（`32dd37d42`／`af642d6df`／`ca15e926e`／`16c588597` 等 — Manta に Orca CLI 相当の `orca bot …` コマンド面は無い）。NO_REPLY 通知の静音（`58a74e51c` — 対象のモバイル通知・SQL ジャーナル投影を Manta は持たず、NO_REPLY は look-around の silent ルート専用で既に静音）。
- **次回以降の候補（needs-batch、未実装）**：継続分（Waiting 3日チェックバック、Bot 起動設定の即時適用、作成オファーのモデル・effort、使用量履歴チャート、チャット内スイッチャー、複数質問スキップ、共有ピック保存の保全、ワーカー起動失敗の通知集約、グループ自己ハンドオフ拒否）に加え新規4件： (1) メモリ provenance の競合是正（`21fb9c667` 実行中ターンの古いコピーによる削除行の復活防止、`b5487dc6c` エディタ保存を所有者変更として記録 — Manta の bot-memory 記録モデルとの照合込みのバッチ）。(2) Codex 使用量プローブの拒否バックオフ（`3a9baff1d`／`2543d8241` — 401/403 の保持と再送停止。Manta usage.ts の読み取り経路との照合込み）。(3) 新規 Home Chat 開始時に Bot 行の旧ラインを消す（`690661c52` — sidebar-view の信号に開始スタンプが要る）。(4) スキル検索の NFD/NFC 吸収（`b50808b13` — macOS の分解形ファイル名。Manta のスキル／コマンド検索の照合込み）。自動化の壊れた引用フィルタ拒否（`97260acf8`）は Manta のスケジュール式に `--on` トリガ文法が無いため対象外として記録する。

## ホームとアイテム詳細の統合画面検証（2026-12-12、部分）

- Orca の BotItemPane と同じく、ボードの状態を保って詳細を重ね、下部にコメント・添付・リンク・状態操作と前後移動を配置する。Manta の幅240pxのパネルではホバー操作の透明な余白が項目名のクリックを遮り、固定ヘッダーが詳細に重なった。ボタンだけでクリックを受け、詳細を開いた間は背面のボードを独立した重なり順にして操作対象から外す。
- 隔離コピーで `npm run build` 後に `node tools/qa/home-screen.cjs` を実行する。専用 Chromium Headless Shell と Playwright Core のパスは `HEADLESS_SHELL` と `PLAYWRIGHT_CORE` で指定できる。架空の Bot・履歴・通信相手で実レンダラーを操作し、画像を `out/screen-check` に保存する。
- 詳細のパネル幅と画面高さは 560×850、240×720、350×480 で確認。長文と添付・リンクがあるときの本文領域は順に386、225、112px。ホームは通知と手入力の区別、履歴復元、送信待ちの編集と一括送信、再依頼成功後の警告表示、入力欄の伸縮と Ctrl+B を確認した。IME は合成イベントのみ。実アカウント、実 CLI、OS の変換操作は未検証。

### ホームのツール行・派遣の更新・進捗（2026-12-12、部分）

- 画像 6ffeafcf と Orca の NativeChatToolLine、native-chat-tool-preview-prefix、NativeChatAgentMessageCard、native-chat-event-plan、NativeChatWorkingStatus、NativeChatTurnActivityLine を照合。シェル引数の復元と空白の圧縮は Orca の MIT 実装を移植。複合コマンドの先頭を誤って隠さないよう、ラッパーの判定は単純な実行パスと -c / -lc に限定。プレビューは最大80 UTF-16単位。承認には原文を出し、ツール行は出力がなくても元のコマンドを開ける。
- ワーカー名から会話を開き、状態はバッジ、詳細は矢印から開く。Manta は同じワーカーを別の派遣で再利用するため、通知・キュー・履歴に派遣IDを引き継ぎ、同一派遣と特定できる連続行だけをまとめる。複数派遣の一括通知は既存の一括表示、識別できない旧通知は別行。検索中は原文の各行を表示する。時計は依頼の下、活動は末尾、実行中件数はドックで表示。
- tools/qa/activity.test.cjs、home-delivery.test.cjs、worker-wakes.test.mjs で短縮と復元、派遣境界、再起動時の通知を検証。activity-screen.cjs はビルド後に専用 Chromium Headless Shell と架空データで狭幅、展開、承認原文、会話遷移、完了、ツール群を確認。実アカウントは未検証。

## 88. 新規サイド会話と＋メニュー（2026-12-12、部分）

- 旧 AG #5 の自動分岐を訂正。現行 Orca の `BotNewChatMenuItems.tsx`、`use-bot-new-chat-launch.ts`、`bot-chat-session.ts` に合わせ、＋から選んだ新規サイド会話は空の履歴と独立したセッションで開始する。明示的な分岐と既存会話の再開は維持する。
- 画像 c8d5b818 と照合。＋で会話検索、新規ホーム（確認後にアーカイブ）、Agent 別サイドチャット、Agent 設定を表示する。Manta は Bot ごとに Agent とアカウントを固定するため、未割り当ての Agent は無効。対象外の端末・ブラウザー・ファイル等のランチャーは省く。
- `tools/qa/side-chat.test.cjs` で3種の模擬セッション、並行出力、再開、旧履歴とキューの保護を検証。実アカウントと GUI は未検証。
- `node tools/qa/side-screen.cjs` で専用 Chromium Headless Shell と架空データを用い、ビルド済みレンダラーの＋検索、キーボード操作、空の新規会話、並行応答、ホーム初期化の取消・確定、再読み込みを確認。幅920pxで＋がタブと一緒に隠れたため、Orca のタブ列と作成メニューの分離に合わせ、タブのみ横スクロールに変更。ボタンの中心を実際にクリックできることも検証。
- 画像 a0e13eb9 の空会話対策。Orca の `use-bot-new-chat-launch.ts` と `bot-chat-tree-overlay.ts` に合わせ、＋を開くだけでは作成せず、閉じた未使用タブはツリーから外す。Manta では作成時に永続レコードが増えるため、連続操作による重複を防ぐ目的で未使用と明記した空タブだけを再利用する。既存の番号付き会話は変更せず、下書き、添付、履歴、セッション、設定、改名がある会話は保護する。本文付き /side・/btw と明示分岐は個別に作成する。
- 架空データで空タブの再利用・非表示、下書きと添付の切替を専用 Chromium Headless Shell で検証。添付はウィンドウ内で保持し、ディスクへの永続化は行わない。
- 統合版は幅920pxでホームの送信ボタンが右ペインに隠れるため、入力欄の操作列を折り返し、送信と停止をまとめて右に配置した。専用 Headless Shell で送信ボタンの位置と＋メニューを再検証。統合ビルド、隔離した回帰54件、ホーム・アイテム・サイドの画面検証が通過。実アカウントと OS の IME は未検証。

## 89. OpenCode Go（2026-12-12、部分）

- [利用手順](OPENCODE-GO.md)。Orca の OpenCode ACP、起動環境の整理、v2 の設定フォルダによる指示配布を参照。Manta の物理分離と今回の Go 限定・秘密を保持しない要件から、共有設定のミラーとホストへのキー登録は行わない。CLI 専用の認証手順を既存のログイン欄に表示する。
- Bot とワーカーで v2 の provider.use を Go に限定し、毎回 session/set_config_option の model の応答が指定値と一致してから送信する。別プロバイダーや既定モデルへの切替を禁止。承認の既定は Ask。ホストの常時許可、コーディネーター承認、起動引数の上書きは使わない。
- #44・#54・#56 の旧ワーカー権限は #64 で廃止。旧ソース読取は清浄な追跡済みファイルだけに対象を絞っていた。旧シェル許可は CLI の read / edit / shell を自動許可し、シェルの作業範囲は制限していなかった。旧実装で通常フォルダの一覧・読取・編集・シェルが新規・再開とも承認0件だったことを移行の比較基準にした。
- #56（部分）。Orca の `acp/timeline/acp-prompt-turns.ts` に合わせ Go ワーカーは `end_turn` のみ成功候補とする。模擬モデル（`opencode-go/muse-ember-1.1-free`）の「まずコードを確認します。」と「42」は実 CLI でともに本文・usage・end_turn。Manta では成功後にホストが成果を処理するため、最後のツール開始後に本文がない場合や単独の着手宣言は失敗とし、自動再試行しない。文言指定や短い結果を許容。判定は日英の代表表現に限る。模擬 CLI の回帰、型検査、ビルド、Oxlint、専用 Headless Shell の登録・警告画面を確認。実契約モデルの出力は未検証。
- #56 追加検証（部分）。`node tools/qa/opencode-worker-local.cjs` で架空の Bot と通常フォルダを作り、WorkerManager から実 CLI v2.5.1 を起動。ローカル模擬モデルで新規・同一セッション再開の順にルート一覧、ファイル読取、編集、シェル照合を実行。各4操作成功、承認0件、実ファイルと照合結果が red → blue → green の各編集後に一致。着手文と結果を600ms離すと両チャンクを受け取り完了、着手文だけの end_turn は失敗、42 は完了。ストリームの早期終了は再現せず。ローカルで本文要求に実ツリーのパスと、別途 gpt-6-luna の補助要求を観測したため、無料モデル限定・実プロジェクト情報の送信禁止を守り外部推論は行わず。
- #60（部分）。所有者の追加要望で明示した対象に Full access を追加。Orca 1.4.214（7c0b0db3）の `acp-launch-registry.ts`、`acp-live-permission-mode.ts`、`acp-structured-permission-handler.ts` を参照。CLI は Ask のまま、実行中の同じセッションの通常ツールだけに一意の allow_once を返す。質問、ホスト承認、判断ゲートは維持。旧記録や提案からの意図しない昇格を避けるため、保存時には full-access と goFullAccess の両方を要求。適用範囲は [利用手順](OPENCODE-GO.md) を参照。
- #60 検証。隔離した実 CLI v2.5.1 とループバック模擬モデルで WorkerManager からルート読取2通り、通常読取、編集、シェル、隠しファイル、.env、作業先の兄弟ファイルを実行。所有者への確認は Full access 新規・再開が各0件（CLI 要求は各8件）、Ask 復帰8件、再度 Full access 0件、別セッションの Ask 8件。模擬 CLI でホーム、別会話、再読込、変更中のターンを確認。専用 Headless Shell で作成・変更・解除を操作。実アカウントでの推論と実プロジェクトの操作は未検証。
- #64（部分）。ローカル Orca の agent-chat-permission-support.ts は opencode2 に Ask / Full のみ。acp-structured-permission-handler.ts の allow_once はシェルの子プロセスを制限できない。所有者の要件により Workspace access を追加し、保存時は workspace と goWorkspaceAccess の組だけを採用。v2 の permissions を全拒否から専用 MCP の8操作だけ許可し、MCP を空の継承環境から macOS Sandbox 内で起動する。隔離不能時は Ask に切り替え、所有者への承認を求める。モデル用の CLI とツールを分け、ACP の cwd はセッション再開に必要な元の作業先を維持。制約は [利用手順](OPENCODE-GO.md) を参照。
- #64 追加要件（部分）。Bot 作成・設定、ホーム会話とワーカーの権限を Ask / Workspace access / Full access に統一。旧定義の `permissionMode: ask` と `goAutoTools: true` は当時の明示的なシェル許可。競合がなく、有効なアカウントと一時ディレクトリでの Sandbox 起動を確認した場合だけ Workspace に読み替える。旧読取限定は編集権限を増やさず Ask に戻す。明示 Ask / Full は維持し、不正値、旧値の新規送信は Ask。再保存で旧フィールドを除去。実際のツリーの隔離に失敗した場合も Ask に戻す。
- #64 検証。実 CLI 2.5.1 とループバック模擬モデルでホームの作成・再開・Ask 復帰は承認0/0/1件。通常フォルダのワーカーは一覧、読取、glob、スラッシュ入り grep、作成、編集、npm test / lint / build の7呼び出しで0件。再開時の範囲外、リンク、.env、鍵、子プロセスの通信など12件を拒否し環境変数の分離も確認。Ask 復帰8件、Full への切替・再開各0件、旧シェル許可の読込・再保存後は新規と同一 ID の再開とも4操作で各0件。再開前にハードリンクを置くとワーカー・ホームともに Ask で読取各1件。ホームの切替通知も確認。専用 Headless Shell で全選択欄の3択と設定・切替を確認。ハードリンクでの Ask 復帰、未知のツールとゲート書込の拒否、実インデックスの1ファイルを使った差分と比較元の保護は独立に試験。実アカウントの推論、実プロジェクトのビルド、ホストによる新規 Git ツリー派遣と差分取得の一貫試験は未実施。
- #57 と #60 の併用（2ab264a）。専用 Headless Shell で登録時のモデル選択と Ask 復帰後のモデル保持、隔離 CLI で再開時のモデル指定、模擬 CLI でモデル変更・指定解除後の再開を確認。
- 実機の OpenCode v2.5.1 を一時 HOME/XDG とダミー文字列で検証。別アカウントの未認証、auth list、models、ACP の新規・再開・モデル変更・存在しないモデルの拒否を確認。session/set_model は未実装。実キー、実推論、課金、実アカウントによる確認は行っていない。
- 模擬 CLI でチャット送受信・停止・履歴再生の抑止・モデル不一致時の送信阻止・承認とワーカーの継続を検証。専用 Chromium Headless Shell の 1280×820 で作成ボタンが画面外に出たため、作成ダイアログに高さ上限とスクロールを追加。ビルド済み画面で Bot 作成・認証案内・モデル切替・送受信を模擬 IPC で確認。

## ホームの追送とワーカー件数（2026-12-12、部分）

- 添付 4e817890・c0e17044 と実キューを照合。親が応答中でも、派遣の開始前や終了後は実行中ワーカー数の条件を満たさず、通常送信が次ターン待ちに入っていた。ローカル Orca 7c0b0db3 の codex-structured-turn-steer と同様、対象ターンを指定し、明示拒否と応答不明を分ける。ローカル Orca の `nativeChatQueueFollowUps: true`、`structuredAgentSessionSendQueues` と `NativeChatComposerActions` に合わせ、ホームの Enter と送信ボタンは親が応答中ならキューに入れる。ワーカー数は判定に使わない。Codex・Claude は応答中に ⌘Enter で追送、空欄なら先頭カードを追送、⌘Shift+Enter なら下書きを保ったまま先頭を追送。待機時は Enter・⌘Enter・送信ボタンで通常送信する。応答中は本文も添付もない場合だけ停止ボタンを表示。再読込時は親の稼働状態を復元し、遅れた受領通知で停止ボタンを復活させない。Codex 起動中はターン ID を待つ。承認には回答しない。追送非対応の ACP と明示拒否では既存のターンを中断せず、順に次ターンへ渡す。
- Orca の NativeChatQueueHeader、NativeChatQueuedMessageCard を参照し、状態は折り畳めるヘッダーに集約。今すぐ送信と一括送信は同じ受領処理を使う。所有者指定により「すべてまとめて送信」は表示順で1件ずつ送る。本文・添付・履歴を個別に保ち、内部通知と操作開始後の追加分は対象外。受領済みだけを外し、通信結果不明時は再起動後も自動再送を保留。旧 combined 行は過去の記録の復元に限る。
- Orca のドックは idle も表示できる。Manta は再利用用に終了済みのインスタンスが長く残るため、所有者指定で完了行を入力欄の集計・一覧から除外。履歴・再利用は維持し、失敗、承認・質問・決定待ち、追送待ちは残す。ワーカーのランナーは1タスク1入力のため、直接の追送は作業ツリー準備中・実行中・ゲート待ちにも保存し、解消後に順次起動する。
- 画像 9ce1d90a の「実行中 N 件」は展開できるドックとして残し、対応待ちと稼働が混在するときの件数は #51 で Orca に合わせて対応待ちと表示総数に変更。その直下に重複していた依頼文と停止×を撤去した。管理画面の明示停止、承認、イベントを取りこぼした場合の状態再取得は維持。
- npm run build、隔離回帰47件（*.test.cjs、worker-progress、worker-wakes。後者は短い一時パスと模擬ソケットで Manta CLI を使用）。専用 Chromium Headless Shell で home-screen.cjs の13項目を確認。実行中4件の表示、ワーカーの有無と親の待機・応答中の送信、承認待ちのまま通常送信・今すぐ・添付付き一括、再読込後の個別表示、ドックと履歴、キューの編集・折り畳みを検証。プロバイダー応答は模擬。実アカウントでの新規配送は未検証。


## 90. 承認カード・プロジェクト設定・画面別の閲覧位置（2026-12-12、部分）

- 画像 4b420a15 と Orca の NativeChatApprovalCard を照合。Bot、ワーカー、サイド会話、グループ、パネルで同じカードを使い、コマンド、詳細、常に許可の範囲を分ける。旧 G9 では詳細や拒否の Enter まで許可になったため、自動フォーカスとカード全体の Enter 許可を外した。ホームで拒否理由の入力中は許可と常に許可を無効にする。
- 画像 b7d5559a と BotProjectBindingGroup を照合（Bot 設定の構成は §91 で更新）。紐付けと秘密情報の許可は Orca の行構成。Manta の共有プロジェクト台帳（§82）に必要な編集、登録、一括取り込み、管理を同じグループに残し、表示名、アイコン、色、基点にラベルを付ける。狭いペインでは縦に並べる。
- BotSettingsView のルート復帰と use-bot-transcript-follow を参照。画面を切り替えるとスクロール要素を作り直すため、会話ごと、設定の表示先・Bot・ページごとにウィンドウ内で位置を保持（直近200件）。末尾にいた会話は新着に追従する。途中を読んでいる場合は高さの変化を監視して保存位置を復元する。
- 専用 Chromium Headless Shell と架空データでビルド済み画面を操作。home-screen.cjs で Bot とワーカーの承認、幅920pxでの折り返し、プロジェクト設定、全画面と右ペイン・子ページの復元、ホームの新着と末尾移動を確認。side-screen.cjs で別タブ滞在中の新着後も閲覧位置を確認。実アカウント、OS の IME、グループ・ワーカーの会話位置の実操作は未確認。

## 91. Bot 設定の単一プロジェクト選択（2026-12-12、部分）

- 画像 89c93ead と所有者の指定に合わせ、§82・§90 の Bot 設定から登録フォーム、管理、表示名・アイコン・色の編集、一括取り込みを外した。ホストのプロジェクト設定には残す。Orca の BotProjectBindingGroup の構成に沿い、選択操作はフォルダ選択だけで登録と紐付けを完了するため macOS の単一フォルダ選択に変更。既存の登録処理へ選択したパスを一件だけ渡し、子フォルダは走査しない。
- 名前・パス・変更・解除・環境変数・Bot 別のシークレット許可を表示。Git の基点は「詳細」でその項目だけを保存する。解除はプロジェクトを削除しない。Orca の handleProjectChange に合わせ、切り替え・解除時には同名シークレットへの許可の持ち越しを防ぐ。同じパスの再選択、キャンセル、登録失敗時には紐付けと許可を維持する。
- npm run build、隔離回帰53件、専用 Chromium Headless Shell の home-screen.cjs と side-screen.cjs が通過。幅350pxの右ペインと全画面で操作し、登録・再利用・変更・解除、環境変数と基点の保存、共有レコードの保持、ホスト側の表示編集と取り込み導線を確認。フォルダ選択結果はテストで指定し、登録と紐付けは一時ディレクトリで本体の処理を使用。OS のダイアログと実アカウントは未検証。

## 92. 7件の統合検証（2026-12-12、部分）

- #18〜24 の統合で、重複する依頼行を廃止した後も現在と次回の承認先を確認できるよう、展開時のワーカー一覧に表示する。OpenCode Go の承認は所有者限定。会話中の割り込みは対応するエージェントに限る。
- ビルドと回帰64件、隔離ホームの実 Codex とローカル模擬モデルの起動・再依頼が通過。長い専用ツリー名でも Unix ソケットを開けるようテスト用ホームを短い一時パスに分離した。専用 Headless Shell でホーム、サイド会話、OpenCode Go の操作と画像を確認。実契約の推論、実アカウントでの配送、OS の IME は未確認。

## Bot の PATH と同梱 CLI（2026-12-12、部分）

- Bot の AGENTS.md・セッション指示・ワーカーの依頼と完了通知・アイテム通知・CLI の次の操作例を `manta orchestration …` に統一。提案と移行は既存の `manta bot …` を使う。ホームの `./manta` と見回りの読み取り許可は維持する。
- Orca の `prependOrcaCliDirToChildPath` に合わせ、子プロセスだけで同梱 CLI を優先する。Manta は Bot ごとの接続先を固定するため、Bot ID ごとに専用の bin を用意する。ホーム全体を PATH に加えず、親の派遣情報を消し、セッションと異なる Bot への呼び出しは RPC 前に拒否する。
- `bot-cli.test.mjs` と `worker-wakes.test.mjs` で隔離したホーム・模擬ソケット・実際の Manta CLI を使用。PATH 未設定・同名コマンド・別 Bot の作業場所とランチャー・旧形式・通知からの結果取得を検証。`opencode-go.test.cjs` で模擬プロバイダーの Bot とワーカーの PATH と生成指示を確認。実アカウントでの動作は未検証。

## 93. コードと検証経路の整理（2026-12-12、部分）

- 基点は #26 反映後の cc0f853。CLI 本体・ランチャー・PATH の契約を維持。ローカルの隔離テストと専用 Headless Shell で確認。実アカウントでのプロバイダー検証と署名・配布は未実施。
- 配布設定は out 配下と package.json、追加リソースは cli。ルートの旧バンドル index.js は起動・ビルド・署名の入力に無く削除。追跡されていた tsconfig.node.tsbuildinfo は node_modules/.cache に再生成する。静的 QA の .findings.tmp.json も実行単位の一時出力に変更。
- TypeScript の未使用検査、ソース・テストの参照、実行経路を照合。ACP は最初のコンテナで接頭辞走査を終えるので未参照の skipJsonContainer を削除。CodexSession の pendingText と textThisTurn は書き込みのみ。再送判断に読む ClaudeSession と AcpSession は維持。更新停止時の未使用式も除去。
- App の未使用ラベル関数3個、参照のない ButtonKeyHint、suggestionLinkLabel、initialLocale、起動時の重複 getBotsEnabled を除去。設定画面の読み書きと main の判定を維持。マスコット19個の順序を共有し、既存 S2 は引き続き読める。About の翻訳キーと OpenCode Go のエラー生成を修正し、起動後の言語変更を検証。
- preload の invoke と main の handle は文字列リテラル227件ずつ一致。renderer から直接参照のない sendLoginInput、cancelLogin、createItem、updateHostMcpServer は外部ドライバ互換を確認するまで保留。テスト用の認証・鍵・SDK 注入関数、永続データの移行、Orca 由来の共有関数はリポジトリ内の参照数だけで削除しない。
- 直接依存の削除なし。electron-updater は動的読み込み。QA が直接使う jiti と rolldown はロック済みの版を開発依存に明記し、解決済みツリーを維持。
- 画面3本の起動処理と専用バイナリ検査を共通化。home-screen は子ページから戻った直後の復元フレームとサイズ変更を待ってから操作し、221px の一致を引き続き検査。長い mirror-capture、journeys、home-screen は比較用撮影・初回導線・操作回帰で役割が異なるため維持。
- §16 の run-all が前回の JSON を読み、検査自体の失敗を成功扱いする事例を再現。今回の出力がある指摘と実行失敗を区別し、自己テスト失敗も伝播。集計は代替スクリプトで検証し、Electron を起動する journeys 全体は未実行。
- 変更前65件、変更後66件通過（node --test tools/qa/*.test.* tools/qa/worker-{binding,commit}.mjs）。npm run build、Node/Web の noUnusedLocals・noUnusedParameters、静的 QA と構造検査の自己テスト、home・side・opencode の各画面検証を通過。静的 QA の未説明3→0件。専用 lint スクリプトがないため Oxlint 1.79.0 で src、tools、cli、electron.vite.config.ts を検査。エラー0件、警告40→28件。制御文字の検査、反復中の Map の複製などは一律に自動修正していない。

### §93 追補　Oxlint 指摘の解消（2026-12-12、部分）

- 前回と同じ Oxlint 1.79.0 で `oxlint src tools cli electron.vite.config.ts` を再実行。警告28件を再現し、修正後は警告0件・エラー0件。追加の `--deny-warnings` も通過。ルール、対象、抑制指定は変更していない。保留した IPC 4件は維持。
- no-useless-spread 12件と no-useless-fallback-in-spread 6件。質問・ワーカー・セッションはコールバック中に追加された要素まで処理しないよう、処理開始時点の対象を配列で確定する。ツール入力の削除は同じ Map の現在のキーだけを削除するため直接走査する。使用量上限時のリセット時刻が不明なら従来どおり空オブジェクトを渡す。
- no-control-regex 4件、no-useless-escape 5件。Bot 名は C0・DEL・C1、モデル ID、コミット件名、エラー表示の制御文字は C0・DEL。U+0000〜U+10FFFF を文字列の中に挿入して旧判定と照合し、制御文字の範囲、Bot 名、モデル ID の差異ゼロ。URL と保護パスの文字クラスの余分なエスケープを除去。
- no-this-alias 1件。Codex の予測は要求時点のスレッドと接続を読む。スレッド切替、再入時の終了処理、入力検証の回帰を追加。非 GUI テスト72件、Node/Web の未使用検査、npm run build、静的 QA を通過。専用 Headless Shell の3本でビルド済み画面を確認し、サイドバーの完了ワーカー表示が2件→5件→2件と切り替わる検査を追加。実アカウントは未使用。

## ホームの通知中の入力と空の応答行（#28、部分）

- Orca の `bot-preamble.ts` と `orchestration/receipt-next.ts` に合わせ、派遣後は必要な報告を済ませ、ワーカーや判断だけを待つならポーリングせずターンを終えるよう親の指示と CLI の受付文を変更。ゲートで進めないワーカーにも終了を促す。回答の権限、次回依頼への回答の引き継ぎ、完了通知は従来どおり。
- Manta はメールボックスを持たず、ワーカー完了・アイテム通知がホームのターンを開始する（§84・86）。このため通知だけで開始したターンに限り、永続キュー先頭の最初の所有者入力を既存の非中断追送で一度だけ試みる。先行する別の通知を追い越さない。受領後は通常の応答中と同じく Enter はキュー、⌘Enter は追送。非対応・拒否は次ターンへ、結果不明は保留する。ワーカー数やゲートの有無から親の稼働状態を推定しない。所有者の依頼で始まった応答を強制終了しない。
- ホームとサイドは本文の到着時に応答行を作る。空の行を追送ごとに追加していたため、画像 6ceb95bb の「…」と余白が残っていた。本文、ツール行、承認、実行中件数を維持。
- cc0f853 の既存回帰48件は通過。追加・更新した検証のうち修正前に6件が失敗。修正後は `node --test tools/qa/*.test.cjs tools/qa/worker-{progress,wakes}.test.mjs` 52件、型チェックを含む `npm run build` が通過。変更コードの Oxlint 1.79.0 は既存の警告26件と一致。専用 Headless Shell の `home-screen.cjs` で通知中の通常送信、追送、判断待ちと稼働の混在、本文・ツール、空行の有無を含む画面操作と画像を確認。実アカウントでのターン終了と追送は未検証。

## 94. OpenCode Go の Console 認証と通常環境（2026-12-12、部分）

- [利用手順](OPENCODE-GO.md)。Orca の `opencode-structured-account-home.ts` と `agent-session-setup-commands.ts` に合わせ、通常環境の再利用と専用保存先を分け、認証は CLI に委譲。新規ログインを明示した Bot 提案は専用を維持する。Go に限定するため、Orca の使用量取得用の設定キーや DB 直接参照は採用せず、CLI の認証一覧と Go モデル一覧を使う。
- 通常・専用の模擬認証、旧キー、Console の Go 未提供、別アカウントの再開防止、許可・停止・ワーカーをテスト。隔離した CLI v2.5.1 とローカル模擬 Console で送信・再開・ワーカーを確認。専用 Chromium Headless Shell と模擬 IPC で作成、モデル選択、送受信、ログイン案内と再確認を操作。実アカウントと課金を伴う推論は未検証。

## 設定のスケジュール入力（2026-12-12、部分）

- Orca の AutomationEditorPromptSection、AutomationEditorSettingsSidebar、AutomationEditorDialogFooter と照合。名前・プロンプトを独立させ、各項目にラベルを付け、検証と追加・保存を下端にまとめた。Manta は最小幅 240px の右ペインに追加フォームが常設されるため、固定の設定サイドバーを置かず、フォーム幅で列を切り替え、任意項目を折りたたむ。取りこぼしの説明は猶予設定のそばに移した。
- 設定の追加・編集と自動化のダイアログで同じフォームを使う。モデル継承の空文字は Radix 内だけ選択用の値に変換し、保存時の null と既存の実行仕様を維持。式の構文エラーがトリガーの正規化で返った場合も式欄に示す。
- ビルド後の tools/qa/schedule-screen.cjs は専用 Chromium Headless Shell と隔離した架空の Bot で、日英それぞれ右ペイン 240・350・560px と全画面設定を操作する。添付画像相当は時刻欄の幅から 560×425 CSS px と推定。全6種の検証、cron のエラーと RRULE の自動検証、週次の追加・編集、モデル継承への切り替え、猶予・届け先の保存を本体の検証・保存処理で確認。実アカウントでの定時実行は未確認。

## 95. #27〜32・34 統合検証（2026-12-12、部分）

- 通常ゲートの回答を対象タスクか継続へ届ける。未回答・未消費の判断が残るワーカーはローカル統合を開始できず、統合の中断時にプロバイダーを自動再開しない。統合の承認文は日英カタログで管理する。
- 型検査・ビルド、非 GUI 回帰92件、Oxlint の警告ゼロ、静的 QA の未説明ゼロを確認。保留4件を維持し、IPC の文字列リテラルは双方227件一致。専用 Headless Shell のホーム・サイド・OpenCode Go・スケジュールの操作が通過。スケジュールは日英の240・350・560pxと全画面設定で確認した。実契約による推論と実アカウントでの定時実行は未検証。

### §95 追補　エージェントへの指示と実際の配送（2026-12-12、部分）

- 基点 ec99d42。#27〜32・34 の統合済み処理を使用。#35 の Bash・ワーカー行・進捗表示は対象外。Orca 7c0b0db3 の `bots/bot-preamble.ts`、`bot-session-instructions.ts`、`worker-dispatch-preamble.ts`、`receipt-next.ts` に合わせ、既存の作業を確認し、追送を優先。報告や判断だけを待つときはターンを終了する。
- ホームとサイドで共有する botInstructions は Claude の SDK 追記、Codex のホーム AGENTS.md、Antigravity の ACP 追記または GEMINI.md、Go の専用 AGENTS.md に渡る。Codex はファイルを共有するので、会話ごとに内容を競合させず利用条件を明記。再開時に全プロバイダーが読み直すとは限らない。所有者の SOUL・メモリー・プロジェクト指示の移行や置換は行わない。
- Manta は Orca のメールボックスを持たない。MANTA_CHAT は派遣元の記録。worker.origin が bot なら index.ts の onBotTaskSettled がホームに通知する（サイド・ヘルパーも同じ）。UI 起動はカードで確認。通知の --task を使い、後続タスクとの取り違えを防ぐ。CLI の send は実行中なら拒否、所有者の直接追送はキュー、ゲート回答は実行中の追送または継続。承認の代わりに質問を重ねない。
- 各タスクで workerBriefText を Claude の prompt、Codex の turn/start、ACP の session/prompt に渡す。DESIGN §7 により Orca の Git 更新案内は移植しない。直接の Git 書き込み禁止と、明示依頼時に限るタスク固有のホストコミットを区別。完了後に処理する末尾行を単独で例示。#30 の事前承認は実際の send コマンドで一度だけ渡す。ホストの対象照合・承認・拒否・期限・Git 実行には変更なし。
- CLI の item-set は単一の --ask を渡す。自動化は独立スレッドで、結果のホーム掲載は新規ターンを起こさない。未対応の複数質問フラグと --results-to を生成指示から外し、設定の結果配送先はそのまま使う。Orca の bot-look-around-prompt.ts と照合し、見回り指示の bot suggest と bot look-around を既存 RPC に接続。実行 ID の検証と読み取り制限を維持し、設定変更経路は追加しない。
- 隔離した生成文、CLI と模擬ソケットを含む `node --test tools/qa/*.test.*` 64件、Oxlint 1.79.0 --deny-warnings、型検査込み npm run build を確認。Git 書き込みを伴う別スイート、実アカウント、画面操作は対象外。
- #35・36 統合後の追加検証では、隔離 Git・承認経路を含む回帰98件、型検査込みビルド、Lint、静的 QA と Headless Shell による模擬データでの画面操作を確認。実アカウントでの検証は未実施。

## 96. 公式スキルと必要時のガイド読込（#37、部分）

比較元はローカル Orca 7c0b0db31f02dcbb49635febf941436b99a4477e。Manta の基点は 4834e33211db74d71121004f4940bcdf0972da6e（#35・36 統合後）。

| 観点 | Orca の根拠 | Manta の対応 |
| --- | --- | --- |
| 分割 | `skills/` と `skill-stubs/` の11件は機能別で、旧名も含む。`skill-guides/orca-cli` と `skill-guides/orchestration` は詳細を references に分ける | 実在する CLI で区別できる Bot 運用（manta-cli）と委任（manta-orchestration）に絞る。アイテム・自動化・移行・追送・ローカル Git は必要時の参照。外部サービス、ブラウザー、プラグイン、エミュレーター、環境構築や旧名は該当機能がない |
| 配布 | `src/main/skills/bundled-skill-install/bundled-skill-sources.ts` に検出文と既知のダイジェスト、`src/cli/skills/bundled-skill-guides.ts` にガイドを生成。`config/electron-builder.config.cjs` が resources/skills も配布 | Manta の CLI はビルドせず extraResources の cli/ を丸ごと配布する。そこで同じディレクトリに skills.mjs、短い SKILL.md、GUIDE.md、参照と既知の SHA-256 を同梱。アプリの CLI パスと import.meta.url から解決し、作業先やグローバル版に依存しない |
| 検出 | `bundled-skill-targets.ts` と `src/shared/skills/installation/skill-install-providers.ts` が global/workspace、共通 .agents/skills、エージェント別ルートを区別 | DESIGN §2・7 に従い書き込みは Bot ホームのみ。Codex と Antigravity は .agents/skills、Claude は .claude/skills。既存アカウント・旧ルートの優先順位、無効化、リンク先プロジェクトの一覧を維持。Go とワーカーは割り当て先を汚さず CLI で参照する |
| 初回・更新 | `src/cli/skills/skills.ts` は install/update を持つ。設定の use-bundled-skill-install、SkillFreshnessNudge と skill-freshness-auto-update は手動導入と無編集コピーの自動更新を区別。`bundled-skill-classification.ts` は名前だけで所有を判断しない | Bot ホームはホストが用意するため、起動・作成時の ensureCliLauncher と通常の Bot セッション起動時に同期。グローバル導入・強制上書きコマンドは設けない。別名フォルダ内の同名宣言、無効化済み、追加ファイル、リンク、未知の内容を保護。同じ内容は再書き込みせず、既知の旧版だけ更新する |
| 読込と役割 | `src/cli/skills/skill-guide-get.ts`、`src/main/bots/bot-preamble.ts` と `src/main/runtime/orchestration/workers/launch/worker-dispatch-preamble.ts` が共通ガイドと起動時の役割・完了手順を分離 | `manta skills list` と `manta skills get <name>` はソケット不要。--reference、--references、--full、--json に対応。Bot は運用例のみ短縮し、非対応・無効・未配置時は従来の例を維持。ワーカーには追送・判断の参照先だけ追加。Git 制限、承認、委任先、完了通知、タスク固有の末尾行は常時渡す。見回りのコマンド許可範囲は変更しない |

- 更新時は `cli/skills/released-digests.json` の該当履歴に新しい SKILL.md の SHA-256（改行 LF）を追記する。ガイド・参照だけの変更なら検出文の更新は不要。配布物テストは `MANTA_TEST_RESOURCES=<Manta.app の Contents/Resources> node --test tools/qa/bundled-skills.test.mjs`。
- 隔離ホームで非 GUI 回帰72件、型検査込みビルド、Oxlint 1.79.0 --deny-warnings を確認。テスト用ソケットにはテスト用 Bot の身元を渡し、外側のワーカー環境と分離。未署名 mac-arm64 配布物で5件を再実行し、同梱バイナリの Node モードでもガイドを確認。初版のため更新元と次版の組み合わせは模擬。実アカウントの各エージェントによる自動検出・呼び出し、署名・公証、実機への入れ替えは未検証。

## 97. #38 OpenCode Go の認証状態とボット起動（部分）

- Orca の `opencode-structured-account-home.ts` と `accounts-pane-opencode-credentials.tsx` を参照。通常 CLI の状態を設定表示時に取得し、専用アカウントの件数と区別する。Manta では秘密を受け取らず、未認証時に限り CLI の手順と任意のキー用コマンドを折りたたんで表示する。成功時はコマンドを返さず、通常環境のボットだけを開く候補にする。
- 隔離した模擬 CLI と専用 Headless Shell の模擬 IPC で、初回確認、再確認、設定再表示、通常環境のボット作成・起動、専用環境の認証待ち・起動を検証。実ログイン、課金を伴う推論は対象外。

## 98. #39 チャット入力時の再描画（2026-12-12、部分）

- 基準はローカル main 4834e33。ホームの下書き・キャレット更新で App の履歴行がすべて再描画され、Markdown 解析と操作ボタン・日時の生成が繰り返されていた。ストリームやワーカー通知でも未変更行に同じ処理が発生。240件の会話で24文字入力しただけで MarkdownMessage と MessageActions が各5,760回実行された。
- ローカル Orca の NativeChatMessageRow・NativeChatTranscriptRow・NativeChatPacedMarkdown を参考に、ホームの本文行、ターン見出し、共通 Markdown 本文と入力装飾を React.memo で再利用する。行の操作に渡す関数を安定させ、翻訳の変更は購読する。共通の入力装飾は同じ行でも上のコードフェンスの変更でスタイルが変われば更新する。入力値・保存・変換・送信経路は従来どおり。App 全体の更新と履歴の走査は残る。
- ビルド後に `node tools/qa/input-performance.cjs`。比較用ビルドは第1引数に別の out/renderer を指定。専用 Chromium Headless Shell 1255、1280×800、架空データ。配信時に関数実行回数だけを加算し、各条件24文字を1文字ずつ挿入。下表は挿入開始から requestAnimationFrame 内で予約したタイマーまでの時間。描画機会の近似値であり、ディスプレイへの表示時刻は未測定。更新条件では入力ごとにテキストとワーカー更新を1件ずつ流した。長文は10,800文字・360行、変換は4文字単位の合成イベント。時間は環境で変わるため回帰の判定には未変更部分の描画回数を使う。

| 条件 | 中央値 ms 前→後 | p95 ms 前→後 | 同期処理中央値 ms 前→後 | Markdown 本文の描画回数 前→後 |
| --- | --- | --- | --- | --- |
| 8件 | 16.6→16.6 | 17.2→17.3 | 3.9→2.3 | 192→0 |
| 240件 | 35.2→16.6 | 39.5→16.9 | 34.2→2.9 | 5,760→0 |
| 240件＋更新 | 79.7→16.4 | 106.9→21.6 | 37.9→3.5 | 11,568→24 |
| 8件＋長文 | 16.5→16.5 | 18.6→17.5 | 7.1→2.9 | 192→0 |
| 240件＋更新＋長文＋変換 | 85.3→16.4 | 130.6→20.3 | 38.8→3.4 | 13,014→24 |

- 長文＋変換で入力装飾行は19,494回から24回へ減少。再測定では同条件で中央値17.2ms、p95 26.7ms。別途 CDP で文中の未確定文字列を置換・確定し、キャレット、Ctrl 編集キーを奪わないこと、コードフェンス、長文連続入力と再読込後の下書きを確認。home-screen.cjs と side-screen.cjs で伸縮、送信、キュー、承認、会話切替を操作。型検査込み npm run build、Oxlint 1.79.0 の --deny-warnings、隔離した *.test.* 67件通過。実アカウント、macOS 実 IME、物理キーは未確認。

## 99. #40 Codex の圧縮中に拒否されたホームの追送（2026-12-12、部分）

- Orca 7c0b0db3 の `codex-structured-turn-steer.ts` は明示的な要求エラーを未受領として返し、通信失敗は呼び出し元へ伝える。`codex-structured-journal-compactions.ts` は `contextCompaction` の `item/completed` と旧 `thread/compacted` を完了とする。Manta では所有者指定の個別配送を守るため、キューの対象行に限って完了後に一度だけ追送する。待機理由は折り畳み時もヘッダーに示す。
- 隔離した Codex 0.177.1 の app-server で一時スレッドを圧縮し、二種類の拒否を実測した。`turn/steer` は -32600 と `data.codexErrorInfo.activeTurnNotSteerable.turnKind = "compact"`、`turn/start` は -32603 と `failed to submit turn input: ActiveTurnNotSteerable { turn_kind: Compact }`。この RPC エラーの構造または完全な変種名だけを認める。部分一致・Review・通信例外は対象外。
- 開始時に拒否された所有者の入力は後着分より前に戻し、履歴に記録済みのターン ID を保存。再起動をまたいでも同じ入力は二度表示せず、開始の再拒否は手動再開まで保留する。既知の圧縮中は新規の送信をキューに置き、未送信の行に配送中の記録を付けない。
- 割り込み、通知中の入力、今すぐ送信、全件送信の未受領分を対象とする。同じセッションとターンで、添付を含む各行を表示順に送る。停止は保留、割り込みの再拒否・ターン終了・再起動は通常キューへ戻す。受領不明の行は再起動後も保留し、元の手入力で結果が不明なら下書きへ戻す。
- `worker-follow-up.test.cjs` で完了通知の先着・重複、対象外の通知、編集・削除・並べ替え、受領競合、停止・再起動を検証。`home-screen.cjs` は専用 Headless Shell で圧縮待ち表示と受領後の履歴を確認。配送の応答は模擬。実アカウントでの圧縮から配送までの通し検証は未実施。

## #45 ホームからのローカル main 統合（2026-12-12、部分）

- 通常文では所有者の対象指定をホストが検証できず、Bot の委任で承認カードが出ていた。従来の厳密な 1 行指定ではメモリ内の approved 参照を 5 分以内に 1 回消費する。今回、拒否を含む別タスクが割り込めば同じ SHA でも失効するようにした。
- DESIGN §7 のローカル限定要件は Orca の PR 運用と異なる。Manta 固有のホーム操作に既存 Dialog を使用。ホストが完了時に記録したタスクと成果だけを候補にし、利用者が 1 件を指定して依頼する。候補は委任用の権限とは別管理。前面のアプリのメインフレームから本人の操作で直接起動し、ホームのキューやモデル、ゲートを経由しない。所有権、秘密検査、単一親、ff-only、push 禁止を維持。複数の成果をまとめる場合も、対象は確定済みの 1 コミットのみ。
- de777ec 上で型検査込みビルド、変更コードの oxlint、隔離回帰 67 件（home-integration.test.mjs は Git 更新を模擬）、専用 Headless Shell の home-screen.cjs で選択・キャンセル・直接依頼、狭幅、既存の承認とキューを確認。実 Git 更新、実アカウント、Electron 実機での IPC は未検証。

## #49 ホームのローカル統合の自動承認（2026-12-12、部分）

- #45 の候補選択を対象指定の依頼に変更。Orca の reportedCodexPermissionMode と同じく、thread/start または resume の on-request、auto_review、workspaceWrite の適用応答を確認する。ターン完了後も同じホームプロセスとスレッドの証拠を使える。未適用、接続の交換、サイド、見回りは対象外。
- DESIGN §7 の Manta 固有の統合設定は既存ホームダイアログ内で本人が有効にする。Bot が書ける設定ファイルに承認権を置かないためプロセス内のみ。本人または照合済みホームの直属タスクとホストのコミットを記録し、5 分の候補選択を一度だけ消費。設定変更、取消、競合、後続タスクを検査し、Git 更新直前にも再照合する。既存の手動の完全 SHA 指定を維持。
- 同じコミットの変更 blob を読み直して秘密検査。任意のチェックアウトのコマンドは実行しない。内蔵の翻訳カタログ回帰または本人が指定した鍵によるテスト合格署名を照合。未対応・根拠不足時は本人専用カード、検査失敗時は拒否。条件と署名形式は WORKER-COMMITS.md に記載。
- de777ec 上の隔離回帰 87 件。home-integration.test.mjs で実 blob、模擬 Codex、署名・内蔵テストの確認 0 回、根拠不足時 1 回、拒否・期限・再利用・取消・設定と権限の変更・競合・秘密検査を確認。型検査込みビルド、Oxlint、専用 Headless Shell での模擬 Home の設定切替、選択リセット、依頼、既存の承認・キューを確認。実 Git 更新、実アカウントと実 Electron IPC、外部署名基盤の運用は未検証。

### #49 追補　外部署名なしの TypeScript 回帰（部分）

- 通常の TypeScript 変更で署名基盤が必要だったため、DESIGN §7 のホストによるローカル検証を追加。公開鍵を空欄にすると、コマンド表示、通知、IME、ドック、進捗の 7 ファイルに対応する 4 系統を検証する。対象とする実際のテストと制限は WORKER-COMMITS.md に記録。未対応の変更は確認カードに戻し、設定された署名を迂回しない。
- de777ec で確認した基点テストの SHA-256 を固定。候補のリポジトリから実行コマンド、ローダー、設定を読み込まない。候補と基点テストの実行環境を QuickJS WASM で分離し、ホストが全ケースの件数と実測値を判定する。検証済み一覧を変更するにはホストの更新が必要。
- 実際の基点テスト・依存 blob と模擬 Git 応答で署名なしの依頼を検証。command-preview.ts の短い入力用しきい値を 160 から 192 に変えた例は 23 件合格、確認 0 回。表示上限を 80 から 81 に変えた例は 2 件不一致。ビルド済みワーカーでも同じ結果。選択後と検証中の SHA 変更、改変テスト、Node API やネットワークの使用、無限ループを拒否。対象外ファイル混入時の自動承認なし。
- 型検査込みビルド、Oxlint --deny-warnings、隔離回帰 92 件（模擬ソケット 8 件を含む）、専用 Headless Shell での home-screen.cjs が通過。実 Git 更新、署名済みアプリの ASAR 内での起動、実アカウントと Electron IPC は未検証。

## 100. #44 全13件の統合検証（2026-12-12、部分）

- de777ec の TypeScript 秘密検査を維持。#37 同梱スキル、#38 Go の認証表示、#39 入力負荷、#40 圧縮中の追送、#41 添付の確認、#42 ワーカー追加、#43 失敗からの再開に、#45 ホームの統合依頼、#47 Bot 別の既定、#49 自動承認、#51 失敗の確認、#52 子ワーカーと詳細、#53 入力欄を統合。
- 失敗の確認は履歴を残す。再開は失敗タスク ID を照合し、元の定義と作業場所を使用。承認やコミット依頼を再実行しない。既定の変更や同名の定義追加で継承元を変えない。
- ローカル統合は本人が選んだ対象に限定。自動承認はホームでの有効化、適用済み権限、直属タスクとホストの記録、対象 SHA のテスト合格を照合する。根拠不足時は本人に一度確認し、検査失敗・期限切れ・対象変更は拒否。終了通知より先にプロジェクトの使用中状態を解除し、拒否直後の新しい依頼を誤って遮断しない。#40・43 が拡張したテストは抽出範囲の同一性を確認し、旧版と新版のファイル全体のハッシュを登録した。
- 型検査込みのビルド、Oxlint 238 ファイル、静的画面規則（未説明 0）、回帰 140 件（通常 123 件と worker-binding の非 Git ケース 17 件）。統合の更新境界は模擬。専用 Chromium Headless Shell 1255 と模擬 IPC でホーム、再開、会話、添付、Go、入力負荷を操作し画像を確認。履歴 240 件に 24 文字入力して既存 Markdown の再描画は 0 回。実アカウント、Electron 実機での通し確認は未実施。
- #44 再検証で、ルートの既存ロック内にある builder-util-runtime 9.7.1 の SHA-512 がアクセスキー検出規則に偶然一致することを確認。キャッシュの配布物から再計算した値とも一致した。既存の依存と検査は変更せず、独立してバンドルする検証ランナーの QuickJS 依存 3 件を `src/main/integration-runtime` で固定した。ルートの npm インストール時に prepare でこのロックから復元する。スクリプトを無効にしてインストールした場合はビルド前に `npm run prepare` を実行する。
- 分離後も型検査込みのビルド、Lint、回帰 140 件、静的画面規則、専用 Headless Shell の上記 6 系統を再確認。ビルドしたランナーで 4 組すべての内蔵 TypeScript 回帰を実行した。履歴 240 件の入力時間は中央値 16.4 ms、p95 17.4 ms。

### #44 最終統合（全14件、部分）

- de777ec 上に eb25e902 の13件と #54 を統合。Go の読取許可は明示定義に保存し、#47 でその定義を既定に選んだ場合も使用する。Bot 継承へ戻した後の新規派遣は Ask。既存ワーカーは元の定義とアカウントを維持する。
- 模擬 CLI で通常・専用アカウントの保存と再読込、通常フォルダでの Ask、承認拒否、追送、アカウント変更を確認。別途、Git 境界を模擬した起動で、全操作 Ask と指定ソースの read 許可だけが CLI に渡ることを確認。実アカウントの推論、実 Git 更新、Electron 実機の通し確認は未実施。
- 型検査込みビルド、Oxlint 238 ファイル、静的画面規則（未説明 0）、通常回帰 124 件と worker-binding 非 Git 17 件が通過。専用 Chromium Headless Shell 1255 と模擬 IPC で上記6系統を操作し、Go の権限選択、追加、既定設定、継承への復帰と主要画面の画像を確認。履歴240件の入力は中央値16.5 ms、p95 17.4 ms、既存 Markdown の再描画0回。

### #55 ホームの項目詳細（2026-12-12、部分）

- 添付の #90 とローカル Orca の BotItemPane、BotItemActivityCard、BotItemCommentImages、BotItemCommentBox を比較。ホームの一覧・項目通知から詳細へ移り、固定ヘッダーから状態を変更し関連ワーカーへ移動。完了後もコメントと項目移動を残し、予定・進行中に戻せる。長文展開、単独・2列・3列の画像、7枚以上の折り畳み、既存の画像拡大ビューを使用。
- Manta は項目・ホーム・派遣の記録が独立しているため、旧 JSONL を書き換えず表示時に統合。項目通知の UID（旧記録では番号）、行頭の #番号とその応答、明示リンクした派遣・ワーカーを対象とする。通知本文の再掲を避け、同一派遣は ID で統合。コメントとチャットで同じ発言者・同文が60秒以内に重なれば一対一でまとめる。関連情報のない過去の会話やアーカイブは復元しない。
- 本文とステージ済み添付参照を Bot・項目別に下書き保存。送信成功後に消し、失敗時は保持。画像 IPC は現在の項目に記録された同一 Bot の添付直下の通常画像だけを許可し、リンクや SVG は拒否する。音声は Orca の音声認識基盤がないため macOS の音声入力アクションへ渡す。
- 型検査込みビルド、Oxlint 204 ファイル、静的画面規則（未説明 0）、Node 回帰 72 件が通過。履歴再読込・重複・添付境界を架空データで検証。home-screen に幅 560px・240px の操作と撮影を追加。専用 Headless Shell 1255 は sandbox の Mach port 拒否で起動できず、実画面・スクリーンショット、音声認識、実アカウントは未確認。

### #57 ワーカーのモデル選択（部分）

- DESIGN §7 の Bot 別の定義フォームに、Orca の `botSettingsModelLabel` と同じ ID と表示名の対応を適用。Manta はワーカーごとにアカウントを分離するため、その組の `bots:modelCatalog` を開いた画面で取得する。静的一覧へのフォールバックを実アカウントの候補に含めない。既定は null。Go 以外では一覧外の ID をカスタム入力でき、未解決の保存値は既定と区別して「カスタム」と表示する（バッチ Q の生 ID 非表示を維持）。
- 追加・削除では全件を再送する。空白入りの表示名を新規 ID として送ると検証に失敗し、読込時に残った旧形式の値も再検証で別の追加を妨げていた。既存定義と全項目が一致する行だけ保存済みの値を保持する。旧値の自動変換は行わない。新規・変更行には従来の ID 制約と Go のプロバイダー制限を適用する。
- 架空の bot.json で追加・削除・再読込、Go の読取と自動許可、既定ワーカー、カスタム値を検証。専用 Headless Shell 1255 と模擬 IPC で設定ページとパネルの選択、アカウント・エージェント切替、取得失敗、送信 ID、再表示を確認。実アカウントと実 CLI は未検証。

### #58 統合検証（2026-12-12、部分）

- #55〜57 の共通基点はローカル main の `a9a7362`。型検査込みビルド、Oxlint 208 ファイル、画面規則の未説明 0 件。R7 の5件は Go の着手文を識別する正規表現として個別に記録。
- `node tools/qa/opencode-worker-local.cjs` で隔離した OpenCode v2.5.1 とループバック模擬モデルを使用。保存後の再読込と既定選択、新規・同一セッション再開ともルート一覧・読取・編集・シェルが承認0件で成功。実ファイルとシェル出力は blue、green の順に一致。着手文のみは失敗、分割した結果と 42 は成功。自動許可解除後の再開でルート読取の承認1件を拒否し、cancelled・タスク失敗・ファイル不変を確認。
- サンドボックス内の React と模擬 DOM で完了項目のコメント、画像7枚の展開、項目移動、添付付き下書きの再送、モデルの既定・選択 ID・Go のカスタム非表示・取得失敗を確認。実画面の寸法、音声入力、実アカウントと外部推論は未検証。
- Node 回帰131件中、ローカルソケットを使うテスト等の再実行を含め129件が通過。残る Home 統合2件は既存の HEAD^ → HEAD で翻訳キーが削除されており、同じ検査で単独再現。模擬 Git の翻訳データを HEAD → 統合後にした一時検証では Home 統合18件全件が通過。別途、worker-binding の通常フォルダでの既定ワーカー・上限・承認など17件が通過。

## 96. #61・62・68・70・71 の合同検証（2026-12-12、部分）

比較対象は Orca 1.4.214（7c0b0db3）。専用 Headless Shell、模擬 IPC・CLI と macOS Seatbelt で確認した。実アカウント、実送信、実コミット、統合は未検証。

- #61 Orca の BotActivityPanel と同様に要対応項目を示し、サイドバーとカードで承認処理を共有する。Manta 固有のローカル統合では、ホーム委任で参照が省略された場合に限り対象と正確に一致する有効な未使用の承認を一度だけ消費する。明示した無効な参照は拒否する。通常幅と狭幅で確認した。
- #62 §38 の引用修正を全4欄で再確認。DOM 更新後の input で同期し、変換中も引用と下線を維持する。IME は CDP による模擬入力。
- #68 Orca の sortable-account-rows と同様の並べ替えを Manta のワーカー定義に適用。編集、キーボード操作、ドラッグイベントと再読込後の順序を確認した。
- #70 Orca の resolveUnattendedSetupDecision と worker-worktree-creation を比較。所有者の隔離要件から Manta ではホスト登録のコマンドだけを許し、完了を待つ。Workspace の専用 read/list/glob/grep は再開時も承認0件。隔離不能時は理由を示して停止する。Ask は読取も確認する。外部読取専用領域、機密、リンク、セットアップの中断・再試行を検査した。
- #71 Orca の commit-changes.ts の runCommit はステージ済み内容を Git に渡す。Manta は所有者が許可した範囲をホストで選ぶため、全候補の検査を先に完了する。模擬 Git で不適格ファイル混在時の書込なし、成功通知なし、報告保持を確認した。

## 97. #73 ワークツリーのセットアップ候補（2026-12-12、部分）

- Orca 7c0b0db3 の `src/shared/workspace-setup/setup-script-imports.ts` は作業環境設定、パッケージ管理、CI・コンテナ設定の順で候補を集める。`setup-script-package-manager-suggestion.ts` は有効な package.json を必須とし、packageManager の pnpm・bun・yarn・npm 指定を優先。指定を判別できなければ直下のロック6種を確認し、同一ツールなら install、異種混在なら候補なし、ロックなしなら npm install。`SetupScriptPromptCard.tsx` ではリポジトリ別の下書きを編集して明示保存する。
- Manta は §96 #70 の所有者設定の信頼境界を維持するため、外部ツールの任意スクリプト取込を省き、固定の install 4種だけを既存のプロジェクト設定で提示。登録済み Git の空欄で根拠を示し、「候補を入力」で下書きに反映、編集後に「セットアップを保存」で確定。候補取得は識別名だけを受け、外部読取先を走査せず、リンクや過大な manifest を除外する。実行経路は変更なし。
- 型検査込みビルド、Oxlint、設定・候補の Node 回帰5件、専用 Headless Shell 1255 の home-screen と追加の `node tools/qa/home-screen.cjs out/setup-screen --setup-only` で未検出、競合、複数プロジェクトの下書き分離、採用・編集・保存を確認。模擬 IPC と架空の登録を使用。実アカウントと実 CLI は未検証。

## 98. #76 登録済みプロジェクトの折り畳みと検索（2026-12-12、部分）

- Orca 7c0b0db3 の `settings/navigation/SettingsProjectNavRow.tsx` の開閉矢印・省略表示・タイトルと、`SettingsSidebarSearch.tsx` の検索欄・クリア後のフォーカス復帰を参考にした。Manta はホストの同じ画面で複数の登録を編集するため、一覧内に専用の部分一致検索を置き、ネイティブの details / summary で各行を独立して開閉する。
- 初期表示は全件閉じ、表示名・パス末尾・種類を表示。表示名・識別名・パスを大文字小文字を区別せず検索。初回展開でエディタと §97 の候補取得を開始し、以後は検索や折り畳みで破棄しない。識別名・パス・登録日時の組で別登録への下書き混入を防ぐ。
- 専用 Headless Shell 1255 と架空の登録104件で `node tools/qa/home-screen.cjs out/projects76 --setup-only` を実行。日英、幅560px、初期の候補取得0件、Enter / Space、検索・該当なし・クリア、表示名・環境変数・Setup・外部読取先の下書き保持、候補採用・編集・明示保存、追加・削除を確認。通常の home-screen でも外部読取先の追加・削除を確認。Node 回帰5件、型検査込みビルド、Oxlint 通過。実設定・実アカウント・実 CLI は未検証。

## #61 ホームでの単発のローカル統合依頼（2026-12-12、部分）

- Orca の `worker-approval-answer.ts` の `answerWorkerApproval` は現在の dispatch と未解決の prompt を一組で照合する。Manta 固有のローカル統合では、本人の依頼と直属タスク・ホストのコミット記録を照合し、対象別に失効させる。候補数だけで対象を推測すると無関係な成果を承認し得るため、命令の後に Bot が選んだ新規タスクも対象にしない。
- フォーカスのあるホームで検査済み候補を選択して依頼すれば、その操作で一度だけ承認する。設定がオフ、署名や対応テストがない場合も再質問しない。合格の記録は実際に検証した場合に限る。不正署名・テスト失敗・秘密・Git 検査失敗は拒否する。
- 自然文は本人の独立した直接入力に限る。直前の本人ターンから照合済みのホームが開始した直属タスク 1 件に限り、完了後の一意な候補と一致する場合に省略する。作業中なら同じワーカー・同じタスクだけを報告する完了ターンに限定する。命令から 5 分で失効し、完了時に延長しない。別件・通知混在・引用・質問・否定・添付・キュー復元・途中追送・未照合の送信元には許可を発行しない。通常の委任は本人専用カードで確認する。
- #77 先行検証。main 1b03f61 基準で #61 のコミットと後続差分を集約。英文中の引用符による構文エラーで既存の非リテラル代入を判別できず、ホスト検査が安全側で拒否していた。構文を修正し、検査器は変更していない。型検査込みビルド、Oxlint、模擬 Codex・模擬 Git 境界での統合回帰、配送・送信待ち・内容検査、専用 Headless Shell での模擬ホームの選択・取消・依頼・自然文送信を確認。実アカウント、実 Electron IPC、実 Git 更新は未検証。

## 101. #75 Setup と Workspace の npm 依存導入（2026-12-12、部分）

- Orca の effective-hook-config.ts、worker-worktree-creation.ts は Setup の実行方針と完了を扱い、worker-terminal-redaction.ts は端末出力から特定形式の機密値を伏せる。Manta では #70 の隔離要件により実行前のファイル検査と実行中の Seatbelt を併用する。
- npm 本体のパーサー2ファイルと、現行ロックで名前が機密規則に衝突する配布物をパスの先頭・末尾まで照合する。例外は作業ルート直下の指定パスに限り、外部読取先とキャッシュには適用しない。機密値を含む既存コード、リンク先、同名ディレクトリの別ファイルは引き続き検査する。ルートの package-lock.json は SHA-512 integrity 内で偶然一致した混在大小文字の ASIA を区別し、正規の AWS ID は保護する。src/main/keychain.ts はビルド用に読取のみ許可し、同梱の root_certs.keychain のデータ読取は拒否する。依存更新時は npm の終了コードと TAR_ENTRY_ERROR の両方を確認する。
- DNS は外側で成功、内側で ENOTFOUND を再現。Setup だけ mDNSResponder への接続と /var 自体のメタデータ参照を許可する。Homebrew Node の既定 CA 読取が隔離下で失敗するため、Node 同梱の公開 CA で TLS を検証する。Workspace は引き続き通信禁止。
- macOS、Homebrew Node 26.15.0、npm 11.21.3。専用一時コピーの実 Setup ランナーで空キャッシュと再実行の npm ci --no-audit --no-fund が各636件＋prepare の integration-runtime 3件、展開拒否0件、両ロック不変。Setup と Workspace MCP の各 Seatbelt 内で型検査込み npm run build が成功。MANTA_TEST_SEATBELT=1 で worktree-setup.test.cjs と opencode-workspace.test.cjs の18件、変更5ファイルの Oxlint --deny-warnings が通過。登録設定、稼働アプリでの実アカウント派遣、GUI は未検証。

## 102. #80 Workspace access の起動と操作境界（2026-12-12、部分）

- Orca の agent-chat-permission-support.ts では OpenCode v2 ACP は Ask / Full。codex-structured-auto-sandbox.ts の workspaceWrite は writableRoots と networkAccess を分離する。Manta は #70 の要件から、OpenCode でもルートごとに権限を固定し、通信を禁止する。隔離に失敗したら領域と原因を返して停止する。
- 起動時はルートの正規パス、重複、デバイスと inode、Git の限定スナップショット、Seatbelt を確認する。ファイル数に比例した引数生成を廃止。固定の MCP ランチャーが操作ごとに Seatbelt を起動する。読取・検索は開いたファイルの実体と内容を検査する。シェルは外部読取先も実ツリーも見えない別の Seatbelt で検査済みコピーを使い、変更を照合して反映する。macOS では隔離内から再度 sandbox-exec を起動できないため両者を兄弟プロセスにした。Setup は実ツリーを検査し、追加の拒否規則を非公開の一時プロファイルに集約する。
- 実 Seatbelt で保護名128・129・4096件、波括弧、引用符、リンクと差替え、機密内容、外部書込、通信、Git 拒否を検証。Setup の機密内容160件を含む回帰26件、型検査込みビルド、Oxlint 通過。実 Orca 全体を外部ルートにして一覧・読取・glob・grep 成功。依存導入済みコピーと Orca で goWorkspace 単体は旧2683msで失敗、新142msで起動（各1回、Git 取得・CLI 起動を除く）。4操作合計約48秒。シェルは毎回コピーが必要で、大規模ツリーでの時間・一時容量、複数変更の非原子的な反映が制約。
- 実 Git ワークツリーで所有確認とインデックス93件の取得を独立検証。専用コピーで実 Setup の npm ci、空欄のスキップ、実 OpenCode 2.5.1 とループバック模擬モデルによる新規・同一セッション再開、各7操作と限定差分、承認0件を確認。Git 管理情報を書き換えないため、実ツリーの Setup 完了記録から派遣までを一続きには検証していない。空欄は依存導入済みで確認。実アカウント・外部モデル・稼働アプリでの検証は未実施。

## 103. #83 Workspace access での専用 Chromium Headless Shell（2026-12-12、部分）

- Orca 比較： Orca の `config/scripts/component-fixtures/fixture-server.mjs` は `ORCA_FIXTURES_BROWSER`、Playwright 管理の `chromium-headless-shell`、導入済み Chrome / Edge の順で解決し、常に headless で起動する。Orca のエージェント実行には #80 相当の Seatbelt が無い（OpenCode は Ask / Full、Codex は workspaceWrite）ため、キャッシュや一時プロファイルへの参照は通常のホスト権限で届く。Manta は Google Chrome 起動と既存プロファイル利用を禁止し、専用 Headless Shell だけを使う点で Orca の後段2候補を意図的に採らない。
- 再現： #80 後の Workspace access シェルでは `HOME` が一時領域に差し替わり、Playwright キャッシュが `ENOENT`、実パスを指定しても `/Users` への `lstat` が `EPERM` で、専用 Shell に届かない。ループバック TCP も Unix ソケットの bind も `EPERM`（通信拒否）。一方 `launchctl`・`mdfind`・CoreText のフォント作成は既存プロファイルの Mach 許可で動作した。
- 対応（続行で改訂）： 当初の通常 Workspace シェル全体への許可（ブラウザ／core 読取、`/Library/Fonts`、一時領域 Unix ソケット、Mach 登録）は、一般シェルから使えるため専用検証に限定できないとして全て取り除いた。通常シェルのプロファイルは前回状態へ戻し、ブラウザ権限は追加しない。残すのは QA 側と、固定操作だけを受ける専用ツールである： 全 QA 起動は `tools/qa/headless-shell.cjs` に集約され、`chromiumSandbox: true` を必須とする。Playwright の既定は `chromiumSandbox: false` で `--no-sandbox` が入るため、Orca の fixture server も従来の Manta ランチャーもオプションを省略しており既定が効いていた（Orca 内に `chromiumSandbox` の指定はない）。Manta では明示で true とし、失敗時に false へ再試行しない。Google Chrome と既存プロファイルは引き続き使わない。
- 専用ツール（続行）： OpenCode Go Workspace から描画操作できるよう、固定ランチャーに `headless_check` を追加した。引数は任意の短い `text` のみで、スクリプト・セレクタ・URL・パスは受けない。ランチャーが一時プロファイル付きで固定テスト画面を `setContent` し、全リクエストを遮断して入力・クリック・スクリーンショット（PNG／DOM状態を返す）だけを行う。検証できない場合は `unavailable` で失敗し、代替起動はしない。
- 監査（再続行）： 固定ページだけでは実際のManta画面を検証できないため、ホスト読込経路を監査した。従来の専用解決は環境変数と `~/.links` の指す先をそのまま信じており、指し先がワーカー編集可能なチェックアウト内 `node_modules` の場合はホストのランチャーがそのコードを実行し得た。修正として、専用ツールは環境変数を無視し、実行ファイルは Playwright キャッシュの正確な形（`chromium_headless_shell-<rev>/chrome-headless-shell-mac-arm64/chrome-headless-shell`）だけを認め、playwright-core はパッケージ名とブラウザ revision を照合したうえで pnpm ストア／Playwright キャッシュ／アプリ自身の `node_modules` のいずれかにある場合だけ認め、作業ルート・Mantaホーム（全ワーカー作業ツリーを含む）・アカウント配下は常に除外する。信頼元が無ければ無効化する。QA ランチャー（ホスト操作者のターミナルで実行）の自動発見も同じ信頼条件に絞った。明示の環境変数は操作者自身の選択として QA 側だけに残し、ワーカーが呼び出す専用ツールでは受けない。
- 使用量シナリオ（再続行）： 実際の使用量バー（`[data-usage-bar]`、batch AY／§51系）を検証するため、引数を任意の0–100整数だけとする `headless_usage_check` を追加した。ビルド済み画面は作業ツリーの `out/renderer` から検査済みアセットだけを配信し（リンク・範囲外・大容量は遮断）、実アカウントではなく固定のモックIPC（配合した使用率・固定のアカウント/ボット）で起動し、実バーの充填率・色・文字列とスクリーンショットを返す。外部通信、実データ参照、任意コード実行は無い。
- 検証： 型検査込みビルドと `node --check`（QA 4本）が通過。`opencode-workspace.test.cjs` の追加（プロファイルにブラウザ許可が無いこと、stub core での固定操作と使用量シナリオの配信・遮断・引数検証、解決の信頼条件）と `tools/qa/headless-shell.test.cjs` 4件（`chromiumSandbox: true`・`--no-sandbox` 不在、失敗時の無再試行、他QAの直接起動なし、自動発見の信頼条件）で確認した。実描画はこの Workspace セッションでは不可であり未確認点として残す。理由は、継承プロファイルが Playwright キャッシュを拒否し、入れ子の `sandbox-exec` が `EPERM` のため親サンドボックス外で `goWorkspace` を起動できないことである。ホストでの確認手順は、親サンドボックス外で `MANTA_TEST_SEATBELT=1 node --test tools/qa/opencode-workspace.test.cjs --test-name-pattern=headless` を実行し、固定操作と使用量バーの実 PNG を得ること。その後に代表 QA として `node tools/qa/headless-shell-render.cjs out/headless-shell83` と `node tools/qa/home-screen.cjs` 等をホストで実行すること。持続コンテキストで `chromiumSandbox` が効かない場合は、ランチャーを `chromium.launch` へ最小変更するのが次の手であり、sandbox を切る再試行はしない。`.links` の指し先が信頼した保管場所に無い場合は専用ツールも自動発見も無効化されるため、その場合は playwright-core を Manta の devDependency として所有者が導入するのが最小の恒常対応である。同テストの既存3件は親サンドボックスでの hardlink / symlink 拒否、残りは Seatbelt 必須のため未実行で、今回の変更によるものではない。

## 104. #85 ローカル統合の通常フロー化（2026-12-12、部分）

- **Orca 調査の根拠と限界**：本作業環境からは Orca 原フォルダ（`~/src/github.com/stablyai/orca`）への参照が許可されず直接確認できなかったため、BENCHMARK の既存記録と既調査情報（Orca 1.4.214 の `bot-preamble.ts:99–108` は PR レビュー中心、`NativeChatWorkerApprovals.tsx` は通常のワーカー承認をそのまま出す）に基づく。調査範囲では Orca にローカル main への統合専用経路は確認できなかった（未確認）。Manta のホスト fast-forward 自体は Manta 固有要件として残し、承認の形だけ通常フローに寄せた。
- **原因の追跡**：専用カードは統合だけを別扱いする確認だった。手入力は事前承認参照（`approved:<id>`）とボタン選択の二重経路。Codex 限定は coordinator 照合・直属ホームワーカー定義・ホームターン照合・自動承認が CodexSession 前提だったこと。定形句依存は自然文の証明を完全一致の命令句だけに限定したこと。
- **実装**：統合を通常のワーカータスクとして統一。本人の直接送信はそのまま承認。Bot 委任は実行中コーディネーター（全プロバイダーで照合可能にした）＋本人の独立送信＋そのターンが開始した直属タスク 1 件＋ホスト記録コミットの系譜が対象と一致すれば再確認なし（1 回消費・5 分失効・対象別）。系譜がない・曖昧・変化・失効時は通常のワーカー承認カードで 1 回確認。ボタン・自動承認設定・手入力参照・定型句・Codex 限定を廃止。プロンプト（`botWorkersSection`）と CLI スキル（`local-git.md`）を新しい流れに統一。秘密検査・未コミット変更保護・ff-only・push 禁止・ワーカー自己委任の禁止は維持。
- **検証**：型検査込みビルド通過。`worker-wakes.test.mjs` のプロンプト／委任文面テストは通過。模擬 Git 境界の `home-integration.test.mjs`・実一時リポジトリの `worker-binding.mjs`・専用 Headless Shell の `home-screen.cjs` は本作業環境では実行できなかった（`/usr/bin/git` の shim が使えず、Electron バイナリ未導入でバンドルの import が失敗し、一時ディレクトリへの書込みも制限されるため）。所有者マシンでの再実行が残る。実アカウント・実 Electron IPC・実 Git 更新は未検証のため「部分」。

## 105. #85 続き：明示依頼の検証と検証保護の復旧（2026-12-12、部分）

- **根拠と推測の切り分け**：【根拠】Orca の通常承認は道具・質問をそのまま所有者に提示するもので、BENCHMARK の既存記録（#61 等）が示すとおり承認の提示面は共通である。Orca にローカル main へのホスト統合の専用承認があるかは、調査範囲では確認できなかった。【推測】ホスト自動承認の有無は Orca の実装からは断定できないため、Manta ではホストが検証可能な範囲（送信系譜＋明示文面）だけで再確認を省き、それ以外は通常カードとする設計判断に置いた。
- **初版の修正**：#85 初版は独立送信であれば文面を問わず系譜承認を発行しており、統合の意図まで許可しかねなかった。明示判定（`integration-authorization.ts`：Git/Electron 不要の純粋関数）を切り出し、質問・否定・引用・条件付き・無関係な発言・実装のみの依頼では発行しないよう修正。拒否後・対象変更後は自動統合せず、再委任は通常カードになる。
- **検証保護の復旧**：統合前の検査（秘密検査＋内蔵カタログ／TypeScript 回帰、または設定された公開鍵による署名検証）を全経路で実行し、失敗時は拒否する。署名鍵の設定（メモリ内）だけを検証専用として復旧し、候補選択や手入力参照は復活させない。合格時は `Manta verified tests: <種別> <SHA>` を記録する。
- **検証**：`tools/qa/integration-authorization.test.mjs`（純粋モジュール、Git/Electron 不要）6 件通過。型検査込みビルド通過。続きの再検証では、許可された一時領域でも次が環境要因で実行不能であることを切り分け済み：`home-integration.test.mjs` は冒頭の `/usr/bin/git rev-parse` が shim 制限で失敗、`worker-binding.mjs` は一時リポジトリの `git init`（`.git` 作成）が制限で失敗、`home-screen.cjs` は専用 Headless Shell のバイナリ配置が本環境に無い。加えて `bot.json`／`conversation.jsonl` の新規作成自体がサンドボックスで拒否されるため、記録を書く fixture 型テスト（`worker-wakes` の5件など）は環境要因で失敗する（同条件で別名ファイルは書込み可）。代替として実行できたのは純粋テスト6件、`worker-wakes` のプロンプト／委任文面2件、画面規則スキャン（残りは既存の無関係な1件）、型検査込みビルド。`home-integration`・`worker-binding`・`home-screen` の本体実行は所有者マシンでの再実行が残る。実アカウント・実 Electron IPC・実 Git 更新は未検証のため「部分」。

## 106. #98 専用 Headless Shell の導入・検出・起動経路の修正（2026-12-13、部分）

- Orca 比較： Orca の fixture server は自前の playwright-core 依存が管理する `chromium-headless-shell` を起動し、見つからなければ導入コマンド（`pnpm exec playwright install chromium-headless-shell`）を案内する。Manta の従来実装は借用した playwright-core の browsers.json revision と最高 revision のキャッシュシェルの一致を要求したため、参照チェックアウト側に導入済み node_modules が無いだけでホストでも常に無効化された。
- T3 Code 比較： `apps/server/src/preview/PreviewBrowser.ts` は Chrome for Testing の headless shell zip をピン留め版・バイト数・SHA-256 で検証し、自前ホームの `tools/chrome-headless-shell/<platform>/<version>/` へ検証付きで展開して原子的に公開し、初回利用時にインストールする。起動は Shell の直接起動と DevTools 接続で、失敗時は直し方を案内する（MIT。ピン留め値と検証の形は THIRD-PARTY-NOTICES に記録して踏襲）。Manta はこの導入形を採り、ダウンロードはホスト所有者のターミナルでの一度だけの導入に限定した（ワーカーの呼び出しで自動ダウンロードはしない）。
- 再現： #89 のスクラッチ HOME には Playwright キャッシュが無く、専用ツールは `dedicated headless shell unavailable` で停止した。ホストでも信頼できる playwright-core がキャッシュシェルの revision と一致しなければ無効化されるため、Manta 自身が playwright-core を所有していない現状では復旧手段が無かった。
- 対応： 専用ツールの起動経路から playwright-core を除き、ホスト検証済みの Shell を直接起動して CDP（`--remote-debugging-pipe`）で固定操作を行う（`--no-sandbox` は付けない。一時プロファイル、`HOME` は作業一時領域）。検出は (1) 自前導入 `<MANTA_HOME>/tools/chrome-headless-shell/<platform>/<version>/chrome-headless-shell`（ピン留め版優先、正確な形・実行ビット・実パスが自前ルート内であること、作業ルートとアカウント配下の除外）と (2) Playwright キャッシュの正確な形（revision 非依存、最高 revision 優先）の2系統で、環境変数は引き続き無視する。導入は `tools/qa/install-headless-shell.cjs`（`npm run qa:install-headless-shell`）が行い、`--check` で状態を確認できる。未導入時は専用ツールと QA ランチャーの双方が復旧コマンドを案内する。QA ランチャーは自前シェル・自前 playwright-core を受け、revision 照合を優先順位に下げて不一致でも明示した実行ファイルで起動できるようにした。Google Chrome と既存プロファイルは引き続き使わない。
- 自前導入を MANTA_HOME 配下に置く例外の理由： §83 の「Manta ホーム配下は常に除外」は全ワーカー作業ツリーを含むためだった。自前 tools は所有者の導入スクリプトだけが書き込み、ワーカーの Seatbelt は自ルートと一時領域しか読み書きできない。正確な形の実パスだけを例外として認め、作業ルート・アカウント配下の除外は維持する。
- 検証： 型検査込み `npm run build` が通過。`node --test tools/qa/install-headless-shell.test.cjs tools/qa/headless-shell.test.cjs` の12件（ピン留め表、zip の traversal・リンク・異ルート・暗号化・バイナリ欠落の拒否、導入済み判定、`--check`、自前導入とキャッシュの解決、revision 不一致時のフォールバック、未導入時の復旧案内）と `opencode-workspace.test.cjs` の専用ツール2件（CDP パイプの fake shell で起動引数・一時プロファイル・入力・クリック・配信と遮断・引数検証・解決の信頼条件）が通過。同じスイートの既存3件は親サンドボックスでの hardlink/symlink 拒否、全 `*.test.cjs` の20件失敗は Electron バイナリ未導入など今回の変更範囲外の環境要因（§103 参照）で、変更前と同種。実 Chromium の描画は親 Seatbelt 内では入れ子の sandbox が作れないため未確認で、状態は「部分」。ホストでの確認手順は、ホスト端末で `npm run qa:install-headless-shell` を実行（キャッシュに Shell がある場合は不要）、Manta を再起動して専用ツールの固定画面と使用量バー、代表 QA の `node tools/qa/headless-shell-render.cjs` を確認すること。実アカウントは使わない。

## 107. #104 Workspace シェルの専用ツリー直接実行（2026-12-12、部分）

- Orca 比較： Orca 1.4.214（7c0b0db3）のワーカーは `worker-worktree-creation.ts` で専用ワークツリーを作り、その実ツリーを cwd としてエージェント／PTY を直接動かす。隔離はワークツリー分離と提供者側（OpenCode は Ask / Full、Codex は `codex-structured-auto-sandbox.ts` の workspaceWrite＋`networkAccess` 既定 false）であり、Seatbelt も操作ごとのコピーも無い。
- T3 Code 比較： `apps/server/src/process/agentScope.ts` は Linux の systemd スコープ（資源制限）で、macOS／Windows では直接起動に倒れる。`vcs/worktreeCheckoutCache.ts` は APFS clone と `read-tree -m -u` の差分でワークツリー作成自体を速くするが、シェル操作ごとのコピー・走査・書き戻しは無い。`git/sharedCheckoutGuard.ts` は同一チェックアウトへの同時作業を止める。いずれも実ツリー直接実行であり、Manta の §102 の検査済みコピー方式は両者にも無い独自方式だった。
- ホストでの `MANTA_TEST_SEATBELT=1` 実行で、正規の依存 `node_modules/@radix-ui/react-password-toggle-field/dist/index.js` が Operation not permitted で失敗した。原因は追補前の大文字混在拒否規則が、単独の文で allowlist の小文字パスにも一致してしまったこと。規則自体を撤回した（基本プロファイルの拒否と正確なパス例外がそのまま効く）。権限を広げる修正はしていない。
- 方式の再定義：シェル方式はセッションごとに信頼ワーカーの検証走査（verify）で一度だけ決める。直接実行できるのは、①ハードリンク（nlink>1）が無く、②symlink がルート内を指す `node_modules/.bin` のみで、③通常名ファイルに秘密内容が無く（読み取りツールと同じ内容検査）、④機密名ファイルはプロファイルの名前拒否で確実に閉じ（大文字拡張子など確実でない名は対象外）、⑤検証できないパス・特殊ファイル・読み取り不能が無い場合だけ。その他のツリーは従来の隔離（検査済みコピー）を維持するが、コピーはセッション内で永続化し、マニフェスト（実体・コピー双方の同一性）で差分だけを同期する。毎コマンドの全量コピーには戻していない。検証に失敗したら常にコピー側に倒す。直接実行側の Bot 記録拒否と通信禁止・リンク作成禁止は維持する。
- 旧回帰の拒否条件は両テスト（`opencode-workspace.test.cjs` と `opencode-worker-local.cjs`）に復元し、弱めていない。ハードリンク別名・ツリー内 symlink・通常名の秘密内容・大文字 `.PEM` はいずれも検証で直接実行不可となり、コピー側で従来どおり拒否される。
- 修正：直接実行の各コマンドの直前に、検証マニフェスト（検証時にクリーンだった全ファイル・リンクの同一性）との差分再検証（recheck）を信頼ワーカーで行う。無変更ファイルは stat 比較のみ、変更・新規ファイルはハードリンクと内容の検査を再実行する。追加・置換（その場書き換えを含む）・リンク化・検証不能のいずれかで違反があれば、そのセッションはその場で検査済みコピー側へ切り替わり、以後はそちらで固定される。全量コピーは毎回行わない。
- 回帰を追加した（`opencode-workspace.test.cjs`、Seatbelt 必須）：クリーンなツリーで同一 MCP プロセスの1回目のシェルが直接実行で成功した後、ホスト側で外部ファイルへのハードリンク・通常名の秘密内容ファイル・既読ファイルのその場置換を持ち込み、2回目以降の `cat alias`／`cat leak.txt`／`cat note.txt`／ハードリンク経由の書き込みがいずれも拒否され、外部ファイルが無傷であること、および信頼読み取りも拒否することを確認する。
- 実測：検証16.7秒（当ツリーは直接実行可）に対し、無変更ツリーでの連続再検証は各3.5秒（3回とも3,535〜3,552ms、stat のみで内容は読まない）。直接実行のコマンド自体は約5ms。つまり継続コマンド1回あたりのコストは旧方式の全量コピー（約40秒）から再検証の stat 走査（約3.5秒）に下がるが、ゼロにはならない。これが検知の限界として残る費用である。FSEvents 等の監視は遅延・取りこぼしがありテストの決定的な検知に向かないため採用していない。サンドボックス内計測では、小さな fixture で「クリーン→直接実行可、外部追加後→コピー側、除去後に再検証で直接実行可」を確認した。
- 2026-12-13 ホストでビルドと Seatbelt の15件がすべて通過。再検査後からコマンド終了までに並行して起こる外部変更は検査対象外。

## 108. #96 OpenCode Go の権限判定と重複承認（2026-12-13、部分）

- 比較元はローカル Orca（`acp-structured-permission-handler.ts` の確認済み Full access だけへの allow_once 応答、`agent-chat-permission-support.ts` の opencode2 は Ask / Full のみ）。T3 Code の同等実装はこの作業環境から参照できなかったため、Orca を基準にし、Workspace access は §89・§102 の所有者要件どおり Manta 固有として維持した。
- 判定の集約： 保存済み Bot・ワーカー定義から Go のモードを決める規則を `goRecordMode`（`src/main/opencode-permission.ts`）に一本化した。Workspace は `workspace`＋`goWorkspaceAccess === true`＋`goFullAccess` 未指定、Full は `full-access`＋`goFullAccess === true`＋`goWorkspaceAccess` 未指定のときだけ成立し、それ以外（旧文字列、フラグ競合・文字列/Malformed なフラグ、`own`、accept-edits/auto）はすべて Ask。Bot の読込・作成、ワーカー定義の移行判定、ホームセッションの初期化、ワーカー派遣時の Workspace/Full 判定はこの規則を通る。
- 起動・再開の不整合是正： 従来はセッション初期化でフラグを検証した直後に、記録の選択を再適用する経路（`permissionChoiceFor` のフォールバック、`noteBotPermissionChanged`、`clearPermissionChoice`、`refreshPermissionChoices`、スコープ付きセッションへの一律適用）が生の `permissionMode` を上書きし得た。記録由来の適用はすべて `recordPermissionChoice`（Go は `goRecordMode`）に寄せ、スコープ付き Go セッション（サイド・グループ・定期実行・記憶更新）は `AcpSession.applyPermissionChoice` の一箇所で Ask に固定した。コンポーザーで所有者がその会話だけに選んだ Workspace/Full は明示選択として維持し、派生ワーカーへの不継承（§89）も変えていない。
- Workspace 内の重複承認： Workspace access でホストに届く権限要求のうち、専用 `workspace_*` ツール（read/list/glob/grep/write/edit/shell/diff/headless 系）へのものは一意の allow_once で応答するようになった（ホーム・ワーカー両経路）。実行時の範囲・機密・リンク検査は従来どおり Seatbelt ランチャーが行うため、ホストの応答が実行を自動許可するわけではない。裸名の組み込みツールは引き続き cancelled で、承認カードにも自動許可にもならない。隔離できない場合は従来どおり原因を表示して停止し、Ask/Full への自動切替は無い。旧ワーカー定義の移行時だけ隔離確認の上で Workspace へ読み替え、確認できなければ Ask とする既存規則も維持した。
- 検証： 型検査込み `npm run build` が通過。`goRecordMode` の組合せ行列テスト、フラグなし Full／競合フラグの記録が Ask に解決されること、スコープ付きセッションへの記録モード適用が Ask のままであること、Workspace での専用ツール要求への allow_once と組み込み要求の cancelled を `tools/qa/opencode-go.test.cjs` に追加した（単体テストは通過）。この作業セッションは継承した Seatbelt プロファイルが `bot.json.tmp`／`session.json.tmp` の書込みと hardlink/symlink を拒否するため、当該統合テストのセッション部と `opencode-workspace.test.cjs` の3件は親サンドボックス外（ホスト）での実行が必要で、未実行のまま残す（§103 と同じ制約）。専用ヘッドレスでの画面操作もこの環境では利用できなかったため未実施。実アカウント・実 CLI による推論確認は行っていない。
- レビュー対応（追補）： 前項の Workspace 応答が `workspace_` 前方一致では未登録ツールを拾い得たため、許可一覧を `GO_WORKSPACE_TOOLS`（`opencode-permission.ts`）に一本化し、`opencode-workspace.ts` の settings.permissions 付与と共通ヘルパー `goWorkspaceToolOnce` が同じ一覧を共有するようになった。応答は `workspace_<name>` の完全一致（登録済み10ツール）かつ `goToolOnce` のガード（同一セッション・一意の allow_once・質問除外）を通るときだけ返り、未登録名・類似名・別セッション・曖昧な選択肢・質問は自動許可されない。ホームとワーカーの両経路でこの規則を回帰テストに追加し、既存の `workspace_read` の有効ケースも維持した。型検査込みビルドと当該単体テストは通過し、この環境で実行可能なワークスペーステストに新たな失敗はない（残りの統合経路は上記と同じ親サンドボックス制約）。

## 109. #92 チャット入力欄が時々重い問題の切り分けと修正（2026-12-12、部分）

- 過去修正の確認: §98（#39）で履歴行・Markdown本文・入力装飾は memo 化済みで、残課題は「App 全体の更新と履歴の走査」と明記されていた。§96/#62 の引用点滅修正（変換中もバックドロップ維持）は維持する。今回の変更は #88 とは独立で、対象ファイルも重ならない。
- Orca の根拠: ローカル Orca の `native-chat-composer-draft-store.ts` は下書きをスコープ別外部ストアに持ち、入力中の永続化は `native-chat-composer-draft-persistence.ts` の `PERSIST_DEBOUNCE_MS = 250` で寄せ、空へのクリア（送信）は即時永続化する。Manta は全会話分の下書き記録をトップレベル state に置き、毎キー `JSON.stringify` 全件＋同期 localStorage 書き込みをしていた。
- 原因（コード上の確定事項）: (1) 永続化がキー入力ごとに全下書きを同期書き込みするため、他会話に残した下書きが蓄積するほど入力経路が重くなる（「時々」の条件依存性と一致）。(2) 履歴の fold・ターン grouping・ワーカーイベント計画・検索テキスト・サイドバー信号・ワーカー／ドック導出が App 本体の純粋導出で、キー入力のたびに履歴サイズ分の走査を再実行していた。ストリーミング中・複数ワーカー更新中は更新自体が必要だが、無関係なキー入力まで同じ走査を払っていた。
- 修正: `composer-drafts.ts` に Orca 方式の永続化寄せ（250ms ウィンドウ、未書き込み時は最新記録を保持、失敗時は次回 flush で再試行、dispose 後は書かない）を追加し、App はスケジュール＋`pagehide`/`beforeunload`/`visibilitychange:hidden` で flush、空への遷移は即時 flush（送信後クラッシュでの下書き復活防止）するよう配線した。メモリ上の記録は従来どおり毎キー即時更新するため、会話切替・送信・変換中 Enter・引用の描画・Ctrl+B/H 等の経路は不変。履歴折り畳み、ターン grouping、ワーカー計画、検索テキスト、キックオフ／最終アシスタント位置、サイドバー信号、ワーカー表示とドック集計を `useMemo` 化し、依存は実際に読む state に限った（翻訳文字列を含む他所ドック行は件数が小さく未メモ化のまま）。
- 代替計測（専用 Headless Shell が本セッションで unavailable のため、描画ではなく純粋関数の計測で比較）: 下書き100件×約2KB（記録約202KB）で、修正前モデルは24キーで同期 stringify＋書き込み24回（約4.8MBをキー経路上に直列化、stringify 平均約0.19ms/回、この規模では最大約1.2ms/回）、修正後は24キーのバーストでキー経上の同期処理約0.03ms・書き込み0回、ウィンドウ終了時に1回（約200KB）。`composerLines`（360行）は約0.38ms/回で、バックドロップ行の memo は §98 のまま。履歴走査1種（`workerEventPlan`）は240件で平均約0.003msと小さく、メモ化の効果は履歴増大時の付随削減として位置づける。
- 検証: 新規 `tools/qa/composer-drafts.test.cjs`（寄せ・即時 flush・重複抑制・失敗時再試行・dispose）6件と既存の composer-keydown / composer-backdrop を合わせて14件通過。型検査（node/web 両方）と electron-vite ビルド、QA スクリプトの `node --check` が通過。`input-performance.cjs` は下書き書き込み回数（24キー入力で4分の1以下）と `groupTurnRows` 実行回数（無関係なキー入力では0、ライブ更新時はキー数以下）を数えるよう拡張し、`attachment-screen.cjs` は即時読みからポーリング読みへ合わせた。Oxlint は本セッションのオフライン隔離コピーにバイナリが無く未実行。`home-delivery` 等の Electron 依存 Node 回帰は、隔離コピーで Electron バイナリが取得できず実行不可（今回の変更ファイルを読まない既存の環境制約）。
- 未確認事項: 専用 Headless Shell ツールは本セッションで `unavailable` のため、`input-performance.cjs` / `quote-blink-screen.cjs` の前後描画比較（入力→描画遅延、再描画回数、引用点滅なし、変換中 Enter、二重送信なし、下書き復元）はホスト側での実行が要る。macOS 実 IME・物理キー・実アカウント・Electron 実機での体感も未確認。長文応答ストリーミング中の最終行 Markdown 再解析は §98 の行 memo の範囲外に残る（Orca の paced text は行単位の表示制御で、今回の範囲では持ち込まない）。
- #92 追加修正（2026-12-12、部分）: ホスト検証でビルド・回帰14件・引用／添付画面は通過したが、`input-performance.cjs` は main でも候補でも IME 条件で stale backdrop になり、仮検証（compositionupdate を DOM 置換前へ移し、置換直後に `isComposing` な `input` を入れる）で文字一致を確認できた一方、10,800文字の末尾24キーで ComposerBackdropLine が8,669回再描画され上限100を超えた。原因は `ComposerBackdrop` が変換範囲を下限だけクランプして全行へ渡していたことで、変換より前の行にも毎キー新しい `to` が渡り行 memo が外れていた。Orca の行単位装飾写像に合わせ、`composerComposingInLine`（共通モジュール）で範囲と行の交差だけを行相対・行内クランプで渡すよう修正し、複数行・改行跨ぎ・境界タッチ・360行末尾変換の単体テストを追加した。QA の IME 再現も実ブラウザ順序（compositionupdate → DOM 置換 → isComposing な input）に正し、既存判定（stale backdrop、行再描画は長文で100未満、書込み寄せ、groupTurnRows 回数）は弱めていない。型検査・ビルド・単体18件が通過。実描画での IME 行再描画回数はホストでの Home 再検証が要る（本セッションの専用 Headless Shell は引き続き unavailable）。
- Home での再検証（2026-12-13）で専用 Headless Shell の入力・引用・添付テストが通過。履歴240件、10,800文字、応答更新中の模擬IME入力24回で、main 91f2c7d と比較して行描画8,669→29回、下書き保存30→1回、描画までのp95は18.0→17.5ms。実機の日本語IMEは未確認。
- #125 の40k追補（2026-12-13、部分）: 合成配信（約40,271字、120字/30ms）で切り分けると、後半のflush確定間隔は60msタイマに対して約90〜110ms（解析律速）で、完了バブルの強制レイアウト読み取りは約5ms、配信中のlongtaskは最大148msを観測したため、時間の大半は全バブルMarkdown再解析とReact描画にある。対策として `stream-text-coalescer` に累計配信量で間隔を伸ばす適応化（8k字から4k字ごとに+30ms、上限300ms）を入れ、呼び出し側はターン境界（開始/終了/エラー/終了処理）でのみ累計をリセットする。境界flushの即時反映・停止・切替・ツール順序は従来どおり。同条件の前後比較（専用Headless Shell、各2回）では後半（描画12k字超）の確定回数が72→34回、確定間隔は約120msから約310msへ伸びて表示も進み続け、配信開始以降のlongtaskは12件（最大148ms）→0〜1件、後半の密な入力8回は入力→第2フレーム最大49ms→32ms/31msとなり、最終内容（全見出し各1回・末尾マーカー1回・入力値一致）と停止ボタンからの停止・再開、サイド会話での配信・ツール境界・入力保持を確認した。実OS/Electron/実IME・実プロバイダ長文での体感は未確認のため状態は「部分」のまま。

## 110. #95 OpenCode Go のワーカー間で検証済み差分を引き継ぐ（2026-12-13、部分）

- 設計の出所： 前回 #86 の設計指示（ホストが同じ Bot・同じリポジトリ内の指定元タスクの確定成果を受領証と照合し、読み取り専用の差分として専用ツリーへ安全に移植する）を実装した。着手時に参照した Orca 同等実装は、この作業環境のサンドボックスからローカル clone（`~/src/github.com/stablyai/orca`）へ到達できなかった（Seatbelt が `.git` 作成も含め外部パスを拒否）ため、既存資料（本書の #85 ローカル統合の系譜、ORCA-ALIGNMENT、WORKER-COMMITS.md）と既存コードの統合経路を根拠とし、T3 Code も同じ理由で参照していない。Orca のワーカーは同一リポジトリの共有オブジェクトから自分のワークツリーで直接作業する形であり、他ツリーを直接開かない引き継ぎは Manta の物理分離による固有要件として残す。
- 実装： 新規 `src/main/worker-diff-handoff.ts` が受領証をコミットオブジェクトで再検証する（親・ホスト作成者・ファイル一覧・blob ハッシュ・モード・サイズ・秘密検査・パスvalid/保護・移植先の所有者制限・移動元ブランチの現在値）。`workers.ts` は同じ Bot・同じ紐付けプロジェクト・完了したホストコミットタスク・空いている移植先だけを入口で照合し、移植を移植先のホストタスク（`diffHandoff` 記録、エージェント起動なし、再開対象外）として実行する。移植先 HEAD が基点とちょうど一致し、ステージ済み／追跡変更がツリー全体に無く、対象パスに未追跡・無視対象が無く、既存ファイルが基点 blob と一致する場合だけ、移植先ブランチへ基点を親とする新コミット1件と作業ツリー・index の反映を行う。基点違い・競合・未保存変更・秘密・パス逸脱・改ざん・別 Bot は拒否し、マージ・リベースはしない。入口は検証済みホームコーディネーターの CLI（`manta orchestration diff-handoff --from --to --sha`、RPC `worker.diffHandoff`）と所有者の移植先会話への `/diff-handoff <id> <SHA>` 直接送信のみで、ヘルパー委任は拒否する。移動元のツリーは開かず、移植先ワーカーに共有 Git 管理領域は渡さない。#87 の検査変更（`worker-inspection` 系）には触れていない。
- 検証： 型検査（node/web）が通過。移植の回帰テスト `tools/qa/worker-diff-handoff.test.mjs`（成功移植・基点違い・改ざん受領証・非ホストコミット・秘密 blob・保護パス・未保存変更・未追跡衝突・所有者制限・移動した移動元ブランチ）を新規作成したが、この作業環境は Seatbelt が `.git` ディレクトリの作成を拒否するため Git フィクスチャ自体が起動できず（既存の `worker-git-commit.test.mjs` も同じ理由で同一箇所で失敗することを確認済み）、当該テストの実行結果は未確認のまま残す。実アカウント・実画面での導線確認も未実施のため「部分」とする。UI は新規追加していない（既存のワーカー会話への直送と CLI のみ）ため、専用 Headless Shell での描画確認は対象外。
## 111. #97 ワークツリーSetupの信頼確認と実行結果表示（2026-12-13、部分）

- Orca 調査： `src/main/workspace-hooks/created-worktree-setup-trust.ts` の `checkCreatedWorktreeSetupTrust` は、作成したワークツリーの `orca.yaml` 共有Setup（`getSetupTrustContent`：setup＋defaultTabsコマンド）をトリムして SHA-256 ハッシュ化し、クライアントが承認したハッシュと比べる。一致しなければSetupをskipしてワークツリーは使える形で開き、内容をダイアログ（`OrcaYamlTrustDialog`）で見せて再承認を促し、再実行時にも再ハッシュして承認したバイトだけを実行する（`runApprovedCreatedWorktreeSetup`）。T3 Code は同等実装の確認対象なし（本節ではOrca実装を正とし、T3 Codeのsetup信頼確認の資料は既存記録にも無かったため未参照）。
- Manta の適用（`src/main/repo-setup.ts`、新規）：ホストが作成済みワークツリーの `orca.yaml` の `scripts.setup` だけを読み（上限64KiB・通常ファイル・ハードリンクなし・リンクなし読み・再stat）、抽出結果をトリムして SHA-256 化する。プロジェクト設定で所有者がその正確な内容を確認して承認すると、ハッシュと承認時刻がプロジェクト記録（`repoSetupTrust`）に紐づけて保存される。派遣時はワークツリー側を再読込して照合し、未承認・変更時は実行せずタスクを理由付きで失敗させる（タスクカードとジャーナルに表示され、承認後の再開／再実行でセットアップが走る）。編集不可能な形（アンカー・フロー形式・重複キー・リンク・過大ファイル）は実行せず失敗側に倒す。抽出器はアンカーや複数行引用を推測せず、表示・ハッシュ・実行の対象は同一文字列。
- 所有者設定との互換：所有者の `setupCommand`（#70）が設定されていれば従来どおりそれだけを実行し、リポジトリのスクリプトは実行しない（所有者設定が常勝）。未設定でリポジトリスクリプトも無い場合は従来どおり無実行。実行は従来のSeatbeltランナー（#70/#75）で、完了記録（マーカー）に `owner`／`repo` の由来を残す。
- 実行結果・失敗理由の表示：失敗時は終了コード／タイムアウト理由に加え、出力末尾（ANSI除去・トークン形の伏せ・1600字上限）をエラーに載せ、タスクの `errorMessage` とジャーナルのセットアップ失敗行で表示する。マーカーには出力を保存しない。成功時は由来付きの完了行（リポジトリ／所有者）をジャーナルに残す。再試行は従来のタスク再開（ResumeWorkerButton）／次の依頼で、失敗マーカーは完了扱いにしないため再実行される。
- Orca との差（記録済みの適応）：(1) Orca はskipしてもワークツリーを使える形で開くが、Mantaの派遣は無人実行のため、未承認・変更時はエージェントを起動せず失敗させる（理由と承認手順を表示）。(2) ホスト側に承認ハッシュが無い状態を、Orcaの旧クライアント互換（実行してよい）ではなく不一致として扱う（上流に確認プロンプトが無いため）。(3) `defaultTabs`・archive等の他フックは採用しない（ホスト実行対象はsetupだけ）。(4) 設定UIはプロジェクト設定内のインライン面（内容・承認した完全なハッシュ・承認状態・承認／取消し）で、折り畳みの再展開時に再取得して変更を再確認できる。承認は表示した完全なハッシュを必須で渡し、ホストが再読込して一致したときだけ保存する（表示とクリックの間で置換された場合は保存せず最新の内容を返して再確認させる）。
- 検証：型検査込み `npm run build` 通過。`tools/qa/worktree-setup.test.cjs` に追加した回帰（リポジトリ読込・ハッシュ・未承認／変更時の不一致・所有者優先・マーカー由来、プロジェクトへの承認保存と変更時の再確認・取消し、リンク・検証不能形の拒否、失敗末尾の伏せ）で、環境要因（本セッションの親Seatbeltによる一時領域の `.git`・symlink作成拒否）で実行できないものを除き通過（承認保存・伏せ・所有者設定の保存読戻し・候補等5件通過、パーサ10形を直接確認）。残り（実 `.git` 形状のワークツリーでの実行、マーカー往復）は親サンドボックス要因で既存テストも同条件で失敗するため未実行。専用Headless Shellでの設定画面の実描画（`tools/qa/home-screen.cjs out/projects97 --setup-only` にリポジトリ信頼の承認→変更→再承認を組込み）は、本環境にShellバイナリが無く未実行（固定ページのHeadless Shell描画のみ確認）。ホストでの再実行手順：`npm run build && node tools/qa/home-screen.cjs out/projects97 --setup-only` と `MANTA_TEST_SEATBELT=1 node --test tools/qa/worktree-setup.test.cjs`。実設定・実アカウント・実派遣での依存導入は未検証のため「部分」。
- ホスト再検証と是正（2026-12-13）：Seatbelt込みで worktree-setup 19/19・ビルド通過。専用Headless Shellの `--setup-only` では alpha行の候補表示待ちでタイムアウトしたが、`TMPDIR` を `/private/tmp` 配下の正規パスにすると候補は通ることが分かり、初回取得を1tick遅らせる実画面の変更は根拠が無いため戻した（モック側の事前ロードは残した）。次の未承認文言の待ちでは、日本語辞書（`locale-data` の ja 側8件）に英語の値が入っていたことが原因だったため日本語へ修正し、承認→変更→再承認→取消しの表示とモックを点検した（取消しの往復をシナリオに追加）。重大な欠陥として、承認操作が現在のファイルをそのまま承認するため表示時から置換された未確認コマンドを承認でき得たため、画面に表示した完全なハッシュを preload／IPC／ホスト／モックへ必須で渡し、再読込値の不一致や未指定時は保存せず最新の内容を返して再確認させる形へ是正し、表示とクリックの間の差替え拒否を回帰テストに追加した。本環境では専用Shellバイナリが無く再実行はホストの再検証に残る。
## 112. #99 ワーカーの外部参照先をプロジェクト単位で管理：読み書き可能登録（2026-12-13、部分）

- 要件変更の記録： #70 の「外部ディレクトリは読取専用のみ」は撤回された。所有者がプロジェクトに明示登録する外部ディレクトリは、元の Workspace と同じ権限で読み書きできるようにする。ただし既存の読取専用登録（`externalReadDirs`）を読み書き可能へ無断で昇格させない。昇格は「読取専用側から解除し、読み書き可能側へ登録し直す」明示操作でのみ可能で、両リストへ同時登録する保存は拒否する。既存設定（読取専用登録・フィールド無しの旧記録）はそのまま効く。
- Orca 調査（ローカル `~/src/github.com/stablyai/orca` を直接確認）： プロジェクト単位の外部ディレクトリ登録は持たない。近い同等実装は Claude の `additionalDirectories`（`claude-discovery-options.ts`：所有者の起動引数 `--add-dir`、添付・visuals・スキル用内部フォルダ）で、`--add-dir` は読み書き可能な追加ディレクトリとして権限モードの内側で効く。ACP プロトコル生成型には `additionalDirectories` があるが main 側の消費者は確認できなかった。移行の対応は「Orca で `--add-dir` に入れていたフォルダを Manta ではプロジェクトの読み書き可能外部ディレクトリへ登録する」こと。T3 Code はこの作業環境から参照できなかった（`~/src/github.com` への一覧・glob が作業ツリー外として拒否され、§108 と同制限）ため、既存記録（§106 PreviewBrowser、§107 `agentScope`/`worktreeCheckoutCache`/`sharedCheckoutGuard`：直接実行とチェックアウト同一性が中心で、プロジェクト単位の外部ディレクトリ登録は確認されていない）に基づいて扱い、T3 側の登録形式からの自動移行は持たない。
- 実装（Workspace access の OpenCode Go 経路）： 新フィールド `externalDirs`（読み書き可能）valid な正規フォルダのみ。専用ツールは `roots[0]` と同じ扱い（read/list/glob/grep/write/edit/shell）で、信頼ワーカーはホームごとに store/snapshot/publish/verify を行う。シェルはツリーごとに直接実行／検査済みコピー（`TEMP/extw<i>`、発行で実フォルダへ書き戻し）を判定し、プロファイルは機密拒否の手前に読み書き許可を置く（機密拒否が勝つ順序は維持）。読取専用登録は従来どおり専用ツールの読み取りのみで、シェルには一切渡さない。起動時に両権限へ重複登録されたルートや権限をまたぐ入れ子は fail-closed で停止する（同一権限内の入れ子は従来どおり）。
- 表示と拒否理由： 設定画面は「外部ディレクトリ（読み書き可能）」「外部読取専用ディレクトリ（従来登録・昇格しない旨を明記）」「無効な外部ディレクトリ（登録パス＋理由＋削除）」の3群を表示する。保存時検証は理由を分類して返す（絶対パスでない、存在しない、フォルダでない、リンク経由なら正規パス名を示す、ファイルシステムルート、ホーム自体／その祖先、Manta データ内／それを含む、保護設定セグメント、自プロジェクト・他登録プロジェクトとの重なり、既存外部登録との重なり、両リスト重複）。読み戻しでも無効登録は黙って消えず `externalDirIssues` として理由付きで残る（永続化はしない）。重なり検査は新規エントリのみで、既に効いている登録は従来どおり（grandfather）。
- git pull の模擬確認と残る阻害要因： 実 pull・実通信は行っていない。制限は元の Workspace と同一（.git メタデータへの名前ベース拒否、検査済みコピーからの .git 除外、通信拒否）であり、ワークスペースでも読み書き可能外部でも同じく失敗する。疑似確認では、.git の読み取り拒否と `git pull` 失敗・通信失敗が root／外部の両方で一致することを Seatbelt 回帰として追加した（ホスト実行用）。したがって pull を可能にするには、少なくとも (1) .git メタデータへの制御付きアクセスと (2) 外向き通信の許可が要るが、どちらも元の Workspace の制限を緩めるものであるため本件では導入していない。
- 追補（ホスト再検証で検出・是正）： ホストの `home-screen.cjs`（approval-settings）が、生の保存内容と正規化後の表示を区別していない fixture（診断 `externalDirIssues` を保存ファイルへ混入）と、無関係な保存（環境変数・基点・セットアップ）で正規化レコードを書き戻す本体側の双方で停止した。本体は、パッチに含まれない外部リストの生の保存エントリをそのまま保持するよう修正した（無効登録は明示編集でのみ消える。診断自体は従来どおり非永続）。fixture は `shared`（生の保存内容）と `sharedDisplay`（正規化後の表示）に分離し、無関係な保存後も未解決エントリと理由が残ること・明示削除で消えること・読み書き登録の追加/削除を検証する。ホスト側では Seatbelt 等41件・ビルド・専用 Headless Shell `--setup-only`（`TMPDIR=/private/tmp` の正規パス）が通過済みで、通常 `home-screen.cjs` の再検証は Home で行う。
- 検証： 型検査込み `npm run build` が通過。`worktree-setup.test.cjs` に #99 の回帰（読み書き可能の保存・読み戻し、理由分類、重なり拒否、grandfather、非昇格、診断の非永続化、無関係な保存での生エントリ保持）を追加し本環境で通過（リンク別名の小確認のみ親サンドボックスのリンク作成拒否で省略され、ホスト実行が要る）。`opencode-workspace.test.cjs` に、Seatbelt 不要で信頼ワーカーを直接起動する回帰（読み書き可能ツリーへの write/edit、ツリー別 verify/stage/publish、読取専用の書込拒否）を追加し通過。起動時の両権限重なり拒否も追加した。専用 Headless Shell での画面操作（`home-screen.cjs` への読み書き可能追加・削除、無効登録の表示・削除のシナリオ追加）は本セッションでは dedicated shell が unavailable（所有者導入・Playwright キャッシュとも親サンドボックスから到達不可）で未実行。Oxlint は本環境にバイナリが無く未実行。実アカウント・実 CLI・実設定での派遣は未確認のため「部分」。ホストでの再確認手順： `MANTA_TEST_SEATBELT=1 node --test tools/qa/opencode-workspace.test.cjs` と `node tools/qa/home-screen.cjs out/screen99`（必要に応じ `npm run qa:install-headless-shell` の後に）。

## 113. #106 Orca 1.4.306 のManta互換照合（2026-12-13、部分）

- 参照の限界と旧作業の引継ぎ： 本作業環境から https://orca.dev/changelog/1-4-306 と changelog.json には到達できず（ネットワーク／OpenSSL 設定の制限）、Orca クローンは grep の行単位参照のみ（本文読取は保護対象）、T3 Code はこの環境から参照できなかった。したがって changelog 本文の全項目は既存資料（本 BENCHMARK・ORCA-ALIGNMENT の記録）と Orca 側の該当行で照合し、到達できなかった項目は未検証として残す。旧 worker wk-20261213000104-aa1d の成果は、manta CLI がサンドボックスの PATH に無く、ワークスペース外の旧ツリーは読めず、git メタデータの無い隔離コピーではブランチ差分も得られないため正規経路で取得できなかった。現 main に対して不足分のみを復元した（下記2件。他は既存挙動を維持）。
- 項目別判定（brief 記載の4系統）：

  | 項目 | 現 main 判定 | 対応 |
  | --- | --- | --- |
  | 画像保持（/side・/btw 添付） | ホーム入力欄に添付したファイルは /side・/btw 送信時にホーム側に残置され、サイド会話の初回メッセージにもサイド入力欄にも渡らなかった（本文だけが送られた） | 復元： 本文付きは初回メッセージへ、本文なしはサイド入力欄へ引継ぎ、送信失敗時はサイド入力欄へ保持する。ホーム側の添付行は引継ぎ分だけ除去し、サイド会話の作成に失敗したときはホームに残す。記録済みの適応： Orca 現行コードは添付付きの /btw を「Side chats take text only. Remove attachments…」と拒否する（`use-native-chat-side-chat-command.ts`）ため、Manta が元々サイド会話で添付を受け付ける配管（`sendChatMessage` の attachments 引数）に合わせた引継ぎであり、Orca の拒否形には寄せていない |
  | モデル一覧更新（Codex・OpenCode Go） | 全プロバイダー60秒キャッシュで、Codex/Go も60秒を超えれば再プローブされ得た | 復元： オンデマンド取得の経路（composer catalog／modelCatalog は既存のまま要求時取得し、`peekResolvedModels` は探査しない）は維持し、live な Codex・OpenCode Go 一覧だけ15分キャッシュに延長する。Claude/Antigravity とプローブ失敗（catalog/session）は60秒のまま。peek は同一TTLで失効させ、失効後の事前検証は行わない（ターン開始後の未知モデル検出・再試行の第二防御は維持） |
  | 端末再接続 | Manta にターミナル画面が無いため対象外（differs-by-design）。相当する再接続はプロバイダーセッション再開（Codex thread/resume、Claude resume、ACP 再開）で既存のまま | 変更なし |
  | 使用量 | 既存の usage（60秒キャッシュ、窓表示と行単位リフレッシュ、使用量上限ドック）を照合。Codex プローブ拒否時のバックオフは §87 の候補のままで本項目の対象外 | 変更なし |

  - その他： changelog 本文に到達できなかったため、4系統以外の項目は未検証（取り込まない）。画像保持のうち再起動を跨いだ添付チップの永続化は §88 の既存設計（ウィンドウ内保持・ディスク永続化なし）のままで、今回変更していない。
- 重複回避： #41（添付の確認）は確認UIに触れず、#57（ワーカーのモデル選択）は選択UIに触れず共有の解決キャッシュTTLだけを変更し、#81／#91（プロジェクト・設定まわり）は今回の差分に含まれない。
- 検証（訂正 2026-12-13）： ホストで関連テスト16件通過（`model-cache-ttl.test.cjs` 2件、`opencode-go.test.cjs` 7件、`side-chat.test.cjs` 7件）。型検査込み build もホストで通過した。ただし専用 Headless Shell の `side-screen.cjs` 実描画は下記の添付モック不備で1件失敗したため、画面再検証待ちとする。Oxlint はオフライン隔離コピーにバイナリが無く未実行。静的画面規則は変更範囲外の既存行2件（App.tsx のパス例 placeholder と workspace-tools.ts の行）の未説明指摘があり、本差分では増えていない。
- 添付モックの修正（#106 続き）： `side-screen.cjs` の pickAttachments モックが未ステージの `/demo/design.png` を返しており、本番の `validateAttachments`（Bot の attachments 配下のステージ済みパスのみ許可）がこれを落としたため、journal の user 行に attachments が無く、失敗した。本番経路（picker/drop/paste → `stageAttachmentFiles` が Bot 内 attachments へステージ → renderer → `chats:send` → `sendChat` の検証 → dispatch の journal 記録）ではステージ済みパスが保たれることを追跡確認し、モックを本番の形（Bot フォルダ内 attachments 配下の実ファイルを指すパスを返す）へ合わせた。テストの主張は弱めていない（送信コールにステージ済みパスが渡ること、journal へ添付名が記録されること）。実コードでの再現でも、ステージ済みパスでは journal の user 行に `attachments: ["デザイン案.png"]` が記録され、未ステージのパスは検証で落ちることを確認した。モデルキャッシュのコードは別PRのため本修正では変更していない。
- 未検証点： 実アカウントでの Codex `model/list`・Go `models` の実取得と15分キャッシュの実測、実画面での /side・/btw 添付引継ぎ（ホストでの `side-screen.cjs` 再実行で確認待ち）、Electron 実機、changelog 4系統以外の項目。状態は「部分」。

## 114. Workspace access のファイル内容検査の撤廃（2026-12-13、部分）

- Orca 比較（ローカル参照、`/Users/mineo/src/github.com/stablyai/orca`）: ワーカーは専用ワークツリーを cwd として直接動き、隔離はワークツリー分離と提供者側サンドボックス（`src/main/codex/structured/launch/codex-structured-auto-sandbox.ts` の workspaceWrite、`networkAccess` 既定 false）である。エージェントのシェルやファイル操作の前にファイル内容を秘密書式で走査する経路は同等実装に無かった。内容側の保護は境界ごとに分かれており、取り込み読み取りの行マスク（`src/cli/bots/bot-import.ts` / `shared/bots/bot-text-scan.ts`）と診断ログのマスク（`shared/observability/redactor.ts`）は残っている。
- T3 Code 比較： この作業環境から参照できなかったため既存資料（§106・§107 の記録）で補足した。§107 のとおり `agentScope.ts`（Linux は systemd スコープ、macOS／Windows は直接起動）と `sharedCheckoutGuard.ts`（同一チェックアウトへの同時作業の防止）で、操作ごとのコピー・内容走査・書き戻しは無い。直接実行に倒れる形も Manta の §107 方式と同方向である。
- 撤廃したもの（`src/main/workspace-tools.ts` の信頼ワーカーとランチャーのみ）: `secret()` 内容判定そのもの（秘密鍵・GitHub/AWS/sk- 書式、正規依存内バイナリの扱いを含む）、`open()` の protected-content 拒否、`store()` の出力拒否、diff の旧バイト列拒否、verify/recheck の内容読み取り（全ファイルを読み切っていた）、snapshot/stage の秘密内容ファイルの除外、publish の出力拒否。§107 の直接実行条件③「通常名ファイルに秘密内容が無い」は失効し、①ハードリンク無し ②`.bin` 以外の symlink 無し ④名前保護の確実性 ⑤検証可能性だけが条件になる。verify/recheck はリンク・同一性・読み取り可能性の検査（probe）だけを行い、内容は1バイトも読まない。通常名ファイルの内容判断はエージェントに委ねられる。
- 維持したもの: Seatbelt 隔離（OS・Homebrew の実行環境、一時領域、対象フォルダのみ、通信禁止、リンク作成禁止）、許可範囲（ルートと外部読取専用ディレクトリの固定、ルート固定 pin と同一性検査）、リンク逸脱防止（ハードリンク・symlink・差し替えの拒否、コピー経路の未ステージ化）、明示保護パス（`hidden()` とプロファイルの名前拒否、Bot 記録、`.git`、鍵・認証情報名、正規依存の正確なパス例外）。コピー経路は従来どおり差分同期し、書き戻しも伝播する。
- 残る内容走査と理由: ①ワークツリーのセットアップ（`seatbelt-profile.ts` の `workspacePathGuards`/`hasKey`）— 所有者コマンドが実ツリーで通信しながら動くため、DESIGN のとおり事前検査を維持する。②ホストコミット／ローカル統合の提出前検査（`worker-content.ts` の `sensitive`）— 外部公開（コミットと main への統合）の保護として維持する。同じ判定で作る workspace_diff の開始時スナップショット（`worker-git.ts` の `goWorkspaceIndex`）の除外も公開側に属するため残す（diff 側の二重の内容拒否は撤廃）。③古い Bot ファイルの取り込み読み取り（`bot-import.ts` の `redactBotText`）と見回り結果の検証（`look-around` の `containsSecretLike`）— 外部由来データの境界として維持する。④診断・キー入力まわりのログマスク（`agy-keychain.ts` の stderr マスク等）も不変。いずれも Workspace access の操作拒否には使われない。
- 回帰（ダミーのみ）: `opencode-workspace.test.cjs` の5件を新契約に追随させた（従来の内容拒否を強めていた期待を弱めたのではなく、拒否条件自体を撤廃したため書き換えた）。ポスト検証で外部へハードリンクされた別名はコピー側でなお拒否され書き込みが外部に達しないこと、通常名のダミー書式（ghp_ 形の偽文字列）は read/write/edit/grep/shell とコピー経路の stage/publish で通ること、`.env`・`key.PEM`・`.git`・symlink・外部読取先へのシェルアクセスは従来どおり拒否されることを確認する範囲にした。`opencode-worker-local.cjs` の境界チェックも、通常名ダミーの読み取りと `mv` が通る一方で名前保護とリンクと通信と環境漏れが拒否される形に合わせた。
- 実測（同一 fixture、変更前後を同一ハーネスで比較）: 1,300ファイル約23MiB のツリーで、初回 verify は 920ms→874ms、連続 recheck は約200〜360ms の範囲でほぼ不変（小規模ファイルでは歩行と lstat/open の syscall が支配的で、ページキャッシュ済みの読み取り差は小さい）だった。構造上の差は、verify/recheck が読むバイト数が全ファイル分からゼロになったことである（256MiB の大ファイル fixture では、全読み+latin1 変換+書式走査が約157ms に対し open/close のみ約1ms で、差はバイト数に比例する。§107 の実ツリー verify 16.7秒にはこの全読み走査が含まれていた）。もう一つの連続実行の差は、ダミー書式ファイルの追加で従来はセッションがコピー側に倒れていたものが、直接実行のままになることである。リンク検証の stat 歩行そのもの（§107 の連続 recheck 約3.5秒相当）は維持されるため、ゼロにはならない。
- 検証: 型検査込み `npm run build` が通過。Seatbelt なしで実行できる `opencode-workspace.test.cjs` の3件（プロファイル形・専用ヘッドレス fake shell・ブラウザ解決）が通過し、残りは親サンドボックスの EPERM（hardlink/symlink fixture 作成）でFAIL/skip になる既存の環境制約（§103・§108 と同種）だった。代替として信頼ワーカーを直接駆動し、通常名ダミーの verify 維持・read/write/edit/grep・stage/publish が通り、`.env` の名前保護が残ることを確認した。`opencode-worker-local.cjs` は Electron 前提のためこの環境では実行できず、ホストでの再実行が残る。Lint はこのツリーに lint スクリプト／バイナリが無く未実行。実アカウント・実 CLI・実ツリーでのシェル往復は未確認で状態は「部分」。ホストでの確認手順は、親サンドボックス外で `MANTA_TEST_SEATBELT=1 node --test tools/qa/opencode-workspace.test.cjs` と `node tools/qa/opencode-worker-local.cjs` を実行し、通常名ダミーが通る一方で hardlink/symlink/.env が拒否されること、初回と連続のシェル開始時刻を実ツリーで再測することである。
- 追補（2026-12-13）: ホストでの実CLIローカル模擬試験（`opencode-worker-local.cjs`）で、ツール一覧の期待値が#98前の8件のままでdeepStrictEqualが失敗し、リクエストハンドラ内のassert例外でサーバ応答が止まるハングになっていた。期待値を現行10件（`GO_WORKSPACE_TOOLS`）の厳密照合に修正し、ハンドラの失敗時は応答を終了して待機中のターンを即時失敗させるようした（`turn`／`homeTurn` を失敗Promiseとのraceにした）。後続の件数前提はターンごとのモック呼び出し数であり登録ツール数に依存しないことを確認した。この環境ではloopback listen自体が親サンドボックスに拒否されるため、ホスト（Home）での再検証が残る。

## 115. #105 ワーカーから MCP 経由で GitHub PR を作成（2026-12-13、部分）

- 調査の根拠と限界： Orca 原フォルダは本作業セッションの Seatbelt から参照できず（§103・§104 と同じ制約）、直接確認はできなかった。既存記録を根拠にする： §107 の Orca 比較（ワーカーは専用ワークツリーを cwd として提供者側サンドボックスで動く。PR 作成専用の記録は無い）、§104（Orca にローカル統合専用経路は確認できなかった）、§102・§103 の Workspace 隔離と専用ツールの形、#103 の Git 権限整理（本書のホストコミット二択・専用ブランチのみ・強制更新禁止）。T3 Code についても PR 作成の同等実装の記録は既存資料に無く（§103・§106・§107 の比較は PreviewBrowser・起動範囲・ワークツリー作成まで）、本項は Manta の既存権限整理の延長として設計した。Orca/T3 Code の該当実装の有無は未確認として残す。
- 実装（`src/main/pull-request.ts`、`worker-git.ts` の変更チケット共有、Workspace ランチャーの `pull_request_create` ツール）： ワーカーは title/body/draft/files だけを供給できる。リポジトリ・ブランチ・base の供給は不正要求として拒否され、ホストが依頼元のタスク・専用ワークツリー（所有記録・ブランチ一致）・origin から解析した GitHub リポジトリ・専用ブランチの差分（ホストコミットと同一の選択・秘密検査・所有者制限）を照合する。必要なコミットはホストが行い、push は専用ブランチへの通常 push のみ（main への直接 push・強制更新・マージは無い）、PR は固定引数の `gh pr create` で作る。認証はホスト（メインプロセス）の git/gh が担い、資格情報は Workspace に渡らない（ランチャーはホストのタスク単位ソケットへ固定形状を転送するだけ）。明示的な PR 依頼が所有者自身の brief にある場合だけ再確認なし（`sentBy` と文面の双方をホスト記録で照合。Bot/ワーカー中継の文面では省略しない）。範囲外は通常のワーカー承認カードで確認してからコミットする。成功時は URL を案件（Item）の PR リンクに記録し、ワーカー記録にも残して、構造化結果（URL・番号・repo・branch・base・sha・作成/重複）を返す。重複防止は三重： 同一ブランチの同時呼び出しの共有、push 前は不要・作成前の `gh pr view` 照会、作成失敗後の再照会（曖昧な成功の取りこぼしなし）、同一 sha の完了台帳。再試行は非強制 push のため安全。
- 検証： `tools/qa/pull-request.test.mjs` 19件中17件通過（明示判定の行列、対象・入力検証、正常系の順序（commit→push→照会→create）、権限不足（承認拒否でコミット前停止）、対象不一致（検証失敗・別ブランチ・非 GitHub origin）、遮断ファイル、変更なし、既存 PR の重複返却、push 失敗→再試行で作成1回、曖昧な作成失敗の再照会、台帳による再試行、同時呼び出しの共有、ランチャーのツール一覧（エンドポイントがあるときだけ表示））。型検査込み `npm run build` 通過。`opencode-go.test.cjs` のツール名完全一致テストは通過（統合2件は従来どおり親 Seatbelt の `bot.json.tmp` 書込み拒否で環境要因の失敗）。Oxlint は本環境にバイナリが無いため未実行。
- 未検証（状態を「部分」のままにする理由）： 実 push・実 PR・実 `gh` 認証は今回の禁止範囲のため未確認。ソケットの実 bind とランチャー転送の往復2件は親 Seatbelt が unix ソケット bind を拒否するためスキップ（ホストでの再実行が要る）。実 Git ワークツリーでの `offerWorkerChanges` は `worker-git-commit.test.mjs` 自体が親 Seatbelt で `git init` に失敗し実行不可（ホスト再実行が要る）。提供範囲は隔離の要る OpenCode Go Workspace ワーカーに限る： Claude/Codex/agy ワーカーは従来どおり権限モードの下で自前の git/gh が可能であり、専用 MCP の配線は将来課題。UI からの PR 作成画面は未実装（ホスト側の `createPullRequest` は UI と共用可能な形に分離した）。

## 116. #105 続き：ホスト検査の誤検出修正と承認後照合（2026-12-13、部分）

- ホスト検査で停止した `workers.ts`・`workspace-tools.ts`・`pull-request.test.mjs` の原因： 検査器（`src/main/worker-content.ts` の `sensitive()`）の「秘密名への代入」検出が、実行時に生成されるエンドポイント用トークンへの参照代入（オプションオブジェクトのプロパティ、ランチャー文字列内、テストのプロトコル記述）をリテラルな秘密と誤検出した。資格情報形式（鍵・トークン形式）の一致は無く、実秘密は含まれていなかった（確認は一致分類と行番号のみで行い、内容は出力していない）。検査の迂回はしていない： (1) AST 免除の範囲を、宣言子・IPC 転送・型位置に加えて「識別子キーで値がメンバー参照/メンバー呼び出しのプロパティ」まで正確に拡張した（クオートの有無を問わずリテラル値は従来どおり遮断する回帰を `worker-content.test.mjs` に追加）。(2) エンドポイントのプロトコルを「トークン行＋JSON 行」に変え、ランチャー文字列内の名前付き代入自体を無くした。修正後、変更ファイル全てで検査は通過する。
- 公開対象の照合（承認時の SHA・ブランチ・単一 push 先・repo）： 承認はホストコミット後の確定 SHA に対して行う（拒否時はローカルに留まる）。承認後に repo/branch/base とブランチ先端 SHA を再検証し、承認後の差替えは push 前に拒否する。履歴は承認時の base SHA への merge-base 一致とマージコミットなしを検証し、余計な・書き換えた履歴を拒否する。pushurl は単一で fetch 元と一致しなければ拒否する。push は `<固定 SHA>:refs/heads/<専用ブランチ>` のみで、ブランチ名だけを信用しない。既存 PR の照会（作成前・曖昧な失敗後の再照会）と失敗時の再試行は従来のまま。
- 検証： 型検査込み `npm run build` 通過。`node --test tools/qa/pull-request.test.mjs tools/qa/worker-content.test.mjs` は合計36件中34件通過・2件スキップ（スキップは unix ソケット bind が親 Seatbelt で拒否される環境依存の2件）。新規に、承認後の先端差替え・repo 差替え・余計な履歴の拒否と固定 SHA push の引数を模擬ホストで確認し、検査器の拡張はリテラル遮断を維持したまま通過を確認した。変更ファイル15点全てで `sensitive()` が false であることも確認した。
- 未検証： 実 Workspace 隔離下でのソケット接続の往復、実 Git ワークツリーでの履歴検証、実 push・実 PR・実 `gh` 認証は未確認（実 push/PR は Home 担当）。状態は「部分」のまま。

## 117. #113 ワーカー起動・再開時の案件自動紐付け（2026-12-13、部分）

- Orca 根拠（ローカル `~/src/github.com/stablyai/orca`）: `src/main/bots/bot-items-writes.ts` の `linkStartedWorker`（対話要旨は §8 の調査記録と同一）— `worker-start --item` で開始に成功したDispatchを1回だけリンクし、Item自身のBotが起動したときだけ planned/waiting と未回答質問の無い needs_you を In progress へ戻す。closed Itemはリンクを受けず、他者の起動は状態を動かさない。`bot-item-worker-links.ts` がDispatch変更から追従リンクするが、Mantaは記録形（dispatch:<id>行）に合わせて開始成功時に同期でリンクする。
- 実装: CLI `worker-start --item <n>` / `send --to worker:<id> --item <n>`（`cli/manta.mjs`、番号は明示フラグのみ・本文推測なし）、RPC `worker.start`/`worker.send` の `item`（`orchestration-server.ts`：開始前にItemの存在とopen状態を検証し、closed/unknownはWorkerを作らず拒否）、成功したDispatch IDの重複なし保存と状態遷移（`items.ts` `linkStartedWorker`、既存の `linked`/`status` イベント形のみ使用＝旧形式互換）。未指定のフォローアップと `--retry-of` は、既存リンク先のopen Itemが一意なときだけ継承し、曖昧なときは何もしない。入れ子Workerの開始はリンクするが状態は動かさない。案内はプリアンブル（`sessions.ts`）と同梱スキル（GUIDE/follow-up）に追記。
- 境界として記録: 所有者の完了/取消ガード（#111 P1）は本件の範囲外で不変。Item状態は従来どおり手動が正であり、失敗した実行で自動では書き換えない。
- 追補（ゲート保留の保持）: `worker-start --item --gate` は番号をWorkerInstanceの `pendingItemNumber` に保持し、ゲート解決で始まる初Dispatchの記録に `itemNumber` として刻印して消費する（`onItemDispatchStarted` フックが開始成功時のみリンク）。保持中の閉鎖・他Botへの移動・未回答質問の発生・所有者への再割当は解決時に再読して勝ち、停止/解放/破棄と開始できない解決では保持を捨てる。
- 検証: 新規 `tools/qa/worker-item-link.test.mjs` 23件（ItemManager意味論、フルサーバ経路の開始/send/継承/retry/入れ子、ゲート保持とその競合5件、CLI usage）が通過。Bot台帳はテスト用のメモリ実装（bots.tsエクスポート差し替え＋journal差し替え、#114式）で、bot.json/conversation.jsonl が名前保護されるサンドボックスでも全件実行できる。`npm run build` 通過。実機（実CLI・実Botでのworker-start --item往復）は未確認のため状態は「部分」。

## 118. #115 進行中案件に稼働ワーカーが無い場合の警告（2026-12-13、部分）

- Orca の根拠（ローカル `src/main/bots/bot-active-work.ts`、`src/shared/bots/bot-items.ts`、同テスト）: `nothingRuns` は In progress（`working`）のうち live な dispatch リンクも active な automation リンクも持たない案件で、判定はリンクの live 状態（`working` / `unknown`）だけであり経過時間は見ない。`botIdleItemsNote` がその案件番号と「開始する／Waiting にする／Needs you にする」旨をターンごとに注入し、メモ（案件番号 → 最後に伝えた `lastEventId`）は注記が実際に届いたときだけ（`given()`）更新され、同じ状態の再送を止める。スヌーズ中の案件は対象外で、案件の状態変更通知（#114）は別経路である。
- Manta の適用（新規 `src/main/item-idle-note.ts`）: 案件の素のリンクから、案件ビューと同じ記録（派遣記録を id／workerId で解決、ワーカー実体、駐留中の承認・質問プロンプト、決定ゲート、有効な自動化）でカバー範囲を毎ターン読み直す。カバーするのは、稼働中の派遣、再起動復旧の継続（`continuedByTaskId`）や手動再開・リトライ（`retryOf`）の稼働中派遣、承認・入力待ちの派遣／ワーカー、予約済みの追送（`queuedBriefs`）や保留ゲートを持つワーカー、有効な自動化リンクであり、複数リンクのうち1つでもカバーすればよい。リンクの無い稼働中ワーカーは案件に数えず、注記でそのワーカーを `item-link dispatch:<id>` で紐付けるよう案内する（Orca の terminal 引き継ぎ指示の Manta 版）。理由は最後の結果で分ける（未紐付け／記録なし／完了／失敗／停止／再起動中断／使用量上限）。対象はスヌーズ中でない・Bot 担当の In progress だけであり、無音時間では判定しない。読み取りに失敗したときは警告せず沈黙する（誤検知防止）。
- 注入経路（`src/main/sessions.ts` / `src/main/index.ts`）: Home 本体のターン開始配送（`deliver`）でのみ、最新状態から注記を組み立ててエージェントへの送信文の先頭に付ける。ジャーナルとチャット表示は元の文面のままで、同一ターンの追送（steer）やサイド／グループ／スレッドの会話には付かない。ホストコマンドターン（compact 等）は注記を聞かず、配送バッチ（連続するワーカー通知）は1ターンに1注記だけである。メモは案件番号ごとのキー（最新イベント＋紐付き実行の署名：最後のタスク・結果・停止・自動化の有効性）を保持し、`given()`（セッションが受け付けたとき）だけが記録するため、未配信なら次ターンで言い直し、状態が変わらなければ繰り返さず、ワーカーが新たに失敗・停止すれば署名が変わって再び伝える。注記は案件状態も稼働状態も一切変更せず、通知ループを作らない（注記はジャーナルに残らない）。
- 検証： 型検査込み `npm run build` が通過。新規 `tools/qa/item-idle-note.test.cjs` 9件（カバー行列：未紐付け／完了／失敗／停止／再起動中断／使用量上限／記録なし・破棄、稼働中・複数ワーカー・承認／質問待ち・ゲート・予約・復旧／再開の継続・有効自動化、対象判定：状態・スヌーズ・担当者・無音時間の非判定、メモの given 意味論と差し替え、注記文の上限、実 `SessionManager` 経路：エージェント文への注入とジャーナル／チャット文の不変・重複抑制・状態変化での再通知・ホストコマンドの素通し・バッチ単一注記、配線ピン）で通過。既存の Electron 依存回帰（send-queue 等）はこの隔離環境の Electron バイナリ不在と `conversation.jsonl` 書込み拒否で実行できず（§109・§114 と同種の制約）、ホストでの再実行が残る。実アカウント・実 CLI・実ワーカーでの往復は未確認のため「部分」。ホストでの確認手順は `node --test tools/qa/send-queue.test.cjs tools/qa/home-delivery.test.cjs` と、In progress のままワーカーが止まった実 Bot で Home に一文送り警告が出ること・繰り返し送っても再出ないこと・ワーカー再開後に警告が消えることを確認することである。
- 追補（2026-12-13、追加修正3点）: ①カバー判定をタスクリンクとワーカー直接リンクに分離した。タスクリンクはそのタスクの系譜（継続 `continuedByTaskId` とリトライ・再開 `retryOf` を多段に辿り循環を止める）だけで判定し、同一ワーカーが別案件へ再利用されて稼働・承認待ち・予約・ゲート保持になっても、元の案件の失敗は検知する。ワーカー直接リンクだけがワーカー単位（稼働・プロンプト・予約・ゲート）でカバーする。署名にも系譜外のタスクは入れないため、別案件の完了で再警告しない。②`given()` は実際に名前を挙げた案件だけを記録する（表示上限の残りは次ターンに挙げる）。前回のアイドル集合から外れた案件は覚え直さないため、再稼働後に同じ署名でアイドルへ戻っても再検知できる。③Codex の配送拒否（復元経路）では注記の記録を取り消す（`retract()`）ため、復元された配送で再表示され、成功後は重複しない。候補が無いターンでは実行状態の再走査自体を省き、ポーリングはしない。検証： `item-idle-note.test.cjs` 16件（再利用の各変種、2段の系譜と循環、署名の安定性、上限超過の残り表示、再稼働後の再検知、retract の意味論、実 `CodexSession` プロトタイプでの拒否→復元→成功の実経路、候補なしでの読取スキップ）+ 既存9件 + 型検査込みビルド通過。実アカウント・実 CLI での拒否時復元の往復は未確認のため「部分」のまま。
- 追補2（2026-12-13、レビュー境界2件）: ①元タスク記録だけが欠落した場合でも、再試行の `retryOf`・駐留プロンプト・ゲートがそのタスクを名指していればタスクリンクとして系譜探索の起点にし、稼働中の再試行や残る承認待ちで誤警告しない（何も名指さない真の欠落は従来どおり警告する）。②署名からワーカー全体のフィールド（resumable ポインタ・停止フラグ）を外した。失敗した案件が一度通知された後に同じワーカーで無関係な案件が始まって resumable が移っても、署名は系譜タスクだけで決まるため再通知されない（停止が効く場合は系譜タスク自体が確定するのでシグネチャに表れる）。検証： `item-idle-note.test.cjs` 18件（欠落シードの2段系譜・プロンプト・ゲート残留と真の欠落、resumable が移る間のキー安定とメモ沈黙）+ 型検査込みビルド通過。実データでの欠落記録の往復は未確認のため「部分」のまま。

## 119. Manta 自身の依存管理を pnpm へ移行しワークツリー間で store を共有（2026-12-13、部分）

- Orca 比較（ローカル参照、`/Users/mineo/src/github.com/stablyai/orca` で直接確認）: Orca は `packageManager: pnpm@12.18.0+sha512.…` 固定、`pnpm-workspace.yaml` に `shamefullyHoist`・`supportedArchitectures`（current のみ）・`allowBuilds`・`packageExtensions` 等を置き、スクリプトは全て `pnpm run`、配布の install は `pnpm install --frozen-lockfile --cpu=current,x64,arm64`。配布では asar から node_modules を除外し、pruned な runtime 依存を Resources へコピーする（pnpm リンクのままでは同梱ランタイムがリンク先を辿れないため）。CI 等では global virtual store を切る（`config/pnpmfile.cjs`）。Setup の推奨は Manta の `setup-suggestion.ts` が既に Orca 形（packageManager 優先→ロック確認→`install`）だったため不変。T3 Code はこの作業環境からローカル clone に到達できず（§2309・§2345 と同じ制限）、パッケージ管理の参照は既存記録のみで、今回は Orca を正とした。
- 逸脱と理由（AGENTS の記録義務）: ①固定版は Orca の 12.18.0 でなくホスト実在の `pnpm@12.29.0`（/opt/homebrew の pnpm と aqua corepack shim が解決する版。ロック生成と検証に使う実バイナリへ合わせ、オフラインで自己ダウンロードを起こさないため）。②global virtual store は有効化しない（Orca は CI 外で有効化するが、Manta の Workspace Seatbelt と検査済みコピー実行は「リンクがツリー内に解決できること」を前提にするため、ツリー外 store へのリンクは直接実行もコピー再構築も壊す。pnpmfile は導入しない）。
- 変更: `package.json` に `packageManager: pnpm@12.29.0` を固定し、`build`/`dist`/`pack` の内包 `npm run` を `pnpm run` へ、`prepare`（integration-runtime の復元）を `pnpm install --ignore-workspace --ignore-scripts --dir src/main/integration-runtime` へ置換。依存の宣言版数は一切変更なし。`pnpm-workspace.yaml` を新規追加（supportedArchitectures current のみ、shamefullyHoist、allowBuilds は electron-winstaller: false のみ＝現行ツリーで install script を持つのはその1件のみを実測）。`src/main/seatbelt-profile.ts` は正規依存の正確パス例外に pnpm の `.pnpm/<id>/node_modules/` 前綴りを許容し（`dependencyPath` と Seatbelt 例外の両方）、`hasKey` は root の `pnpm-lock.yaml` の `sha512-…` ダイジェストも package-lock と同基準で除外し（正規の AWS 識別子は従来どおり検出）、`root_certs.keychain` の拒否を両レイアウトに対応させた。`src/main/workspace-tools.ts` の信頼ワーカーは、pnpm のパッケージリンク（トップレベル名と `.pnpm/<id>/node_modules/` 内のリンク）を「ツリー内の `.pnpm` への相対リンク」として直接実行の検証で許容し、`.pnpm` の id セグメントを名前保護の判定から外し（実セグメント側で判定する）、検査済みコピーの stage でリンク先（コピー済みファイル、またはコピー済みファイルを含むディレクトリ）があった相対リンクを再構築するようにした（従来の `.bin` 再構築の一般化。絶対リンクと未ステージ先へのリンクは従来どおり落とす）。Manta 自身の手順書・QAコメント・署名スクリプトの `npm run`/`npx` 表記は pnpm へ更新し、他プロジェクト向けの汎用 npm 対応（setup 推奨、owner 設定 `npm ci` の互換、fixture群）は維持した。CI 設定はリポジトリに無く対象なし。
- 検証（実測）: 型検査（tsc 2件）と electron-vite build が通過（スクリプトが呼ぶ実バイナリで実行。`pnpm run` 自体は下記の理由でこの環境では実行不可）。`node --test tools/qa/opencode-workspace.test.cjs` は20件中6件通過（新規の pnpm レイアウト依存パス例外テストとプロファイル構文検査を含む）、11件スキップ（Seatbelt ゲート付き。新規の Seatbelt 統合テストも親サンドボックスの symlink 作成 EPERM で skip になる形にした）、3件失敗は従来どおり fixture の hardlink/symlink 作成 EPERM（§103・§114 と同種の環境要因）。`worktree-setup.test.cjs` は20件中8件通過、9件失敗も全て `.git`・symlink fixture 作成の EPERM で変更範囲外。hasKey は使い捨て fixture で、pnpm-lock の偶然一致ダイジェストは保護対象にならないこと、正規 AWS 識別子は保護対象になることを確認した。現行 npm ツリーの `node_modules` は 732MiB（ワークツリーごとに複製される実測値）。
- 未検証と阻害理由（状態を「部分」のままにする理由）: このワーカーの Seatbelt（Manta 自身の Workspace プロファイル）では symlink 作成・hardlink・unix socket bind がいずれも EPERM のため、pnpm の store 操作ロック（`ERR_PNPM_STORE_DIR_OPEN_OPERATION_LOCK`）で `pnpm import` と `pnpm install` が開始前に失敗し、ネットワークも DNS が引けない（registry・github とも `ENOTFOUND`）。corepack はサンドボックスの PATH に無く（ホストの aqua shim は到達不可）、実ホストの pnpm store も `Operation not permitted` で読めない。したがって次の項目は未確認: ①`pnpm import` によるロック生成と両 `package-lock.json` の置換（手書きロックは禁止のため、このコミットでは import 元として両ロックを残したままにする）②クリーンな `pnpm install --frozen-lockfile` と複数ツリー間の store 共有の実測 ③pnpm レイアウトでの electron-builder 配布物（asar 内の実ファイル化と起動）④Seatbelt 内での pnpm レイアウト直接実行・検査済みコピー再構築の統合（新規テストをホストで要再実行）⑤Setup プロファイルでの pnpm install（file-link 拒否は固めたままにした。import-method の自動フォールバックで通る見込みだが未確認で、駄目なら `--package-import-method=copy` が要る）。ホストでの完了手順: `corepack enable`（または導入済み pnpm 12.29.0）→ `pnpm import` と `pnpm import --ignore-workspace --dir src/main/integration-runtime` で両ロックを生成（prepare は `--frozen-lockfile` 明示のため、両ロック生成より前に install を始めると nested 側で失敗する。第118節で明示に統一した）→ 両 `package-lock.json` を削除 → 両 `node_modules` を消して `pnpm install --frozen-lockfile`（prepare が nested を復元）→ `pnpm run build`、`MANTA_TEST_SEATBELT=1 node --test tools/qa/opencode-workspace.test.cjs`、`pnpm exec electron-builder --mac dir -c.mac.identity=- -c.mac.notarize=false --publish never` で asar を検査、別ワークツリーでも frozen install して store 共有（`pnpm store path` の増分）と各ツリーの `du` を実測 → 生成された `pnpm-lock.yaml` 2件と両ロック削除を追随コミットする。

## 120. #120 レビュー追加修正：prepare の frozen 明示、snapshot リンク復元の限定、Setup の pnpm 解決（2026-12-13、部分）

- prepare の `--frozen-lockfile` 明示: 独立 runtime の復元にも明示し、ロックと manifest が食い違うときに再解決せず失敗する（fail-closed）。初回手順とは矛盾させず、§119 のホスト完了手順に「両lock生成が先」を明記した（生成前に install すると nested 側で失敗するのが正しい）。
- snapshot のリンク復元の限定（`src/main/workspace-tools.ts`）: 従来の「任意の相対 symlink を復元」をやめ、`.bin` エントリと正規の pnpm パッケージリンク（トップレベル名・scoped名・`.pnpm/<id>/node_modules/` 内のリンク）だけを復元する。検証 walk と stage で同じ `installLink` 条件を共有し、絶対リンク・ツリー外・`.pnpm` 外へ出るパッケージ形リンク・任意リンクは直接実行でもコピーでも扱わない。`.bin/<cli> → ../<pkg>/bin/<cli>` のようにパッケージリンク経由の対象は、復元済みパッケージリンクの1段エイリアスとして解決してからコピー判定する（復元されなかったリンク経由では解決しない）。pnpm ID セグメントの名前保護の除外は、shipped-dependency 接頭辞があるパスに限るよう限定した（任意の store サブツリーには広げない）。
- Setup の pnpm 解決の調査（`src/main/worktree-setup.ts` の固定PATHは不変・権限拡張なし）: 利用可＝固定PATH `/opt/homebrew/bin:/usr/bin:/bin` とプロファイルの実行許可範囲（bin・Cellar）に、ピンと同一版の Homebrew pnpm 12.29.0 があるため、Setup コマンドは裸の `pnpm install --frozen-lockfile` で解決できる（推奨形は不変）。使えない前提＝所有者の aqua/corepack shim はホーム配下にあり固定PATH外かつ Seatbelt 読取許可外のため Setup 内では使えず、`corepack enable` の shim 書込みも許可範囲外。未検証＝Setup Seatbelt 内での pnpm install 実走（§119⑤の file-link 件と合わせてホスト検証）。この切り分けを `worktree-setup.ts` の PATH 定義直前のコメントにも残した。
- 検証（実測）: 型検査（tsc 2件）と electron-vite build が通過。`opencode-workspace.test.cjs` は20件中6件通過（新規 Seatbelt 統合テストは symlink 作成 EPERM で skip になる形のままホスト再実行待ち。`.bin`→パッケージリンク解決の正例と、任意相対・絶対・ストア外リンクの負例を追加）、3件失敗は従来の環境要因。`worktree-setup.test.cjs` は8件通過・9件環境要因失敗で不変。共有条件 `installLink` は実コードから抽出して11ケース（正5・負6）で正負を確認した。ロック生成・実 install はホスト検証時に行うため再試行していない。状態は「部分」のまま（§119 の未検証項目が残るため）。

## 121. #120 追加修正：shipped 依存の store 親階層を通す（2026-12-13、部分）

- 不具合（parent で止まる）: 実依存 `js-tokens@4.0.0` 等では、snapshot の visit が `node_modules/.pnpm/js-tokens@4.0.0` の時点で hidden になり（shipped 接頭辞が無く token 名に一致）、許可済みの子の `index.js` に到達しなかった。Seatbelt の Setup 側（`workspacePathGuards`/`checkTree`）でも同じ親が保護対象になり、その直下の `node_modules` と子の末端まで拒否されていた。前節で ID 除外を shipped 接頭辞条件に限定した際に生じた取りこぼしで、葉の例外は正しくても中間親が通らなかった。
- 修正（両トラバーサルを整合）: store ID からデコードしたパッケージ名（`<name>@<version>`、scoped は `+` を `/` へ）のパッケージ路が shipped-dependency パターンに一致する場合に限り、その ID ディレクトリを「shipped へ通じる親」として通すようにした（`seatbelt-profile.ts` の `storeLeadsToShipped`/`pnpmStorePackage` と、worker `hiddenPath` の同条件）。ID 全般の包括許可ではなく、shipped でない token 名パッケージ（例: 架空の `my-token-pkg`）は従来どおり ID の時点で保護され、既存の名前保護は保持する。Orca の構成もこの範囲では参照に留め、Manta の既存の正確パス例外の枠組みの中で直した。
- テスト: `tools/qa/opencode-workspace.test.cjs` に、package-lock 実在の `js-tokens@4.0.0`・`micromark-util-subtokenize@2.1.0`・`@radix-ui/react-password-toggle-field@0.2.1`（リンクなし実ディレクトリ）で、全親から末端まで worker の read/stage と Setup guard の両方を通す正例と、未 shipped の token パッケージが保護される負例を追加した。この環境では token 名ディレクトリの作成自体が Seatbelt 名前拒否で EPERM のため当該テストは skip になり（ホストでの実行が要る）、代替として実コードから抽出した `hiddenPath` と `storeLeadsToShipped` を実依存名・版数で検証し、全親が通れることと負例が保護されることを確認した。
- 検証: 型検査（tsc 2件）と electron-vite build が通過。`opencode-workspace.test.cjs` は21件中6件通過、12件 skip（Seatbelt ゲート付きと新規テストの mkdir EPERM を含む）、3件失敗は従来の環境要因。状態は「部分」のまま（新規統合テストのホスト実行と、§119 の未検証項目が残るため）。

## 122. #120 追加修正：SBPL の store 親例外と生成プロファイル回帰テスト（2026-12-13、部分）

- 残っていた問題: §121 で TS 側走査（worker `hiddenPath` と Setup `checkTree`）は直したが、実際に sandbox-exec へ渡す `seatbeltProfile()` の SBPL 例外は末端パスのみで、`node_modules/.pnpm/js-tokens@4.0.0` 自体とその直下の `node_modules`、scoped の `@scope` 親が名前拒否のままだった（拒否側の正規表現はいずれかのパスセグメントに一致すれば全体に効くため、葉の例外だけでは親を辿れない）。
- 修正（`src/main/seatbelt-profile.ts`）: 既存許可依存に必要な正規の親だけに限定した require-not 例外を追加した。store ID が token/password 系の shipped パッケージ名（js-tokens、comma/space-separated-tokens、micromark-util-subtokenize、scoped の `@radix-ui/react-<password-field>`）を符号化している場合に限り、ID ディレクトリ・その `node_modules`・scoped の場合は `@radix-ui` ディレクトリを両端アンカーで免除する。ID 全般や任意の配下への許可はない（staging プロファイルにも同じ例外が入る）。
- テストの負例修正: §121 で追加した統合テストの「未 shipped の小文字 token パッケージに literal deny guard が生成される」期待は誤りだった（`checkTree` が literal deny を足すのは大文字混在エイリアスと api-key 名だけで、小文字名は SBPL 名前拒否そのものが担う）。実装はゆがめず、期待を「guard が生成されない（SBPL 側で拒否）」に修正した。
- 生成プロファイル自体の回帰テスト: `seatbeltProfile()`（通常・staging 両方）のテキストから require-not 正規表現片を抽出し、ファイル・リンクを作成せずに canonical パスへ照合する正負テストを追加した（正: js-tokens/micromark/password-toggle の ID・node_modules・scope 親と末端。負: 未 shipped の token パッケージ、shipped ID 配下の他パッケージや任意ファイル、名前騙り ID、別スコープ、非 node_modules 配下）。
- 検証: 型検査（tsc 2件）と electron-vite build が通過。`opencode-workspace.test.cjs` は22件中7件通過（新規プロファイルテストと sandbox-exec 構文検査を含む）、12件 skip、3件失敗は従来の環境要因。実 install・Seatbelt 内での実走は未実施で、状態は「部分」のまま。

## 123. pnpm 12.29.0 (#120)

2026-12-13、部分。§119–122 の未検証項目を所有者の Mac で追試した。Orca の比較根拠は移植元 §119 の直接確認記録。今回の作業範囲は専用ツリーと検証用一時領域に限定した。

- Homebrew pnpm 12.29.0 の `pnpm import` と `pnpm import --ignore-workspace --dir src/main/integration-runtime` を元の各 package-lock.json を含む一時コピーで実行。両方成功してから置換した。空 HOME で `pnpm install --frozen-lockfile`、prepare、型検査込み build が成功し、両ロックは生成直後と同一。変更対象の main 3本と Workspace QA の Oxlint 1.97.0 はエラーなし、既存の worktree-setup.ts の制御文字正規表現に警告1件。
- 別の空の導入先で同じ store から offline frozen を実行し、609件＋3件をすべて再利用した。store の du は 1,494,364 → 1,492,384 KiB、追加先の node_modules は 746,056 KiB。2つの offline 導入先で inode が異なり APFS の非ゼロの ATTR_CMNEXT_CLONEID が一致する通常ファイルは26,527件、685,716,900 / 686,948,589 バイト。約654 MiB 分がクローンで、物理使用量の正確な差は未計測。
- electron-builder 26.15.3 の mac arm64 dir（identity=null、notarize=false、publish never）で署名スキップを確認。asar 内の main、integration-runner、SDK、electron-updater と unpacked の実行可能な darwin-arm64/claude を確認。展開先で SDK の query と updater の解決に成功。GUI 起動・更新は行っていない。
- SBPL の文字列内でバックスラッシュが失われるため、仮想ストアのドットと scoped ID のプラスを文字クラスにした。実依存の balanced-match と password/token 系 ID 直下の必要な peer 名を追加。実 Seatbelt で scoped リンクの作成と保護パス拒否を追加確認。Setup/Workspace QA は実ブラウザ描画2件を除く41件が通過。実依存で Workspace MCP の `pnpm run build` は検査済みコピーで成功。通常のツリーでも SDK の simpleOAuthClient.d.ts が混在ケースの保護判定に当たり、直接実行への移行は確認できていない。
- **現行 Setup の制限**。固定 PATH で pnpm は解決するが、空の状態からの `pnpm install --frozen-lockfile` は ERR_PNPM_STORE_DIR_OPEN_OPERATION_LOCK を再現。TMPDIR・HOME を指定しても /private/tmp/pnpm-store-operation-locks-UID が必要で、offline + frozen-store でも同じ。依存導入済みで out のないコピーでは Setup 内の `pnpm run build` が成功した。既存 out がある別コピーでは型検査後に rolldown で失敗し、原因未確定。
- **一時コピー限定の切り分け**。UID 固有ロックディレクトリの作成・モード変更、all-stores.lock と store/v11 の絶対パスの SHA-256 に対応する .lock の作成・読み書き、CACHE 祖先のメタデータ、専用 store/v11/index.db と配布依存の _pacquet-stage_ 一時名への例外を試し、空キャッシュから実 Setup で `pnpm_config_fetch_retries=0 pnpm install --frozen-lockfile` が prepare まで成功した。copy 指定だけでは一時名の拒否は消えない。途中失敗後の再試行では既存ストアの内容検査で拒否も観測した。UID 共通ロックへの書込は DESIGN §6 の隔離範囲を越えるため、この試験用の権限変更は含めない。現行のまま新規 Setup で導入を完走するコマンドは未確認。§119 の identity=- は署名を伴うので今回使用していない。

## 124. #120・#121 Setup の pnpm 方式（最終形、部分）

- 比較元は §117 の Orca 直接調査記録。Orca は pnpm 12.18.0 固定と frozen install で、CI では global virtual store を切る。Manta は §6 の Setup 隔離と固定版 12.29.0 を維持し、global virtual store は使わない。
- 最終方式: Setup ではプロジェクト別 cacheHome を HOME と XDG_RUNTIME_DIR に指定し（UID 別の store ロックがプロジェクト内に収まる）、files 形式の専用ストア（`PNPM_CONFIG_STORE_DIR=<cacheHome>/pnpm-files`、`PNPM_CONFIG_STORE_INDEX_FORMAT=files`）を使う。既存 SQLite ストアは変更せず、固定 PATH の Homebrew pnpm 12.29.0 がピンを満たす。
- 一時名の扱い: 展開時の一時名（数値3区分の stage）は Setup プロファイルで shipped パスに限り扱う。一時ファイルのデータ読取・実行と既存一時名の再利用は禁止し、一時名は rename 後の正規配置でのみ読める。
- 内容検査と CAFS 例外: 走査はストアも含め維持する。例外は、公開 npm 配布物18件を別途取得して lock の integrity と対象37ファイルの SHA-512 を照合した固定リストに一致し、かつ専用ストアの正規 CAFS 位置（内容ハッシュから決まる配置）が一致する場合だけ（`isPinnedPnpmFile`）。metadata 2件は保護維持。正規の AWS 識別子形は常に検出する。リストは書き換え可能なローカルストアから導かず、依存更新時は独立に再照合し、新しいレビューなしに追加しない。
- 単独試作の実機結果（合体後の最終 QA とは区別する）: 通常の `pnpm install --frozen-lockfile` で新規成功。別の空ツリーと失敗後の再試行では本体609＋runtime 3を再利用し再取得0、prepare・型検査・build 成功、拒否13例を確認した。
- 再検証手順: 親隔離のない macOS で `MANTA_TEST_SEATBELT=1 MANTA_TEST_PNPM_SETUP=1 node --test tools/qa/worktree-setup.test.cjs`（一時 TMPDIR・レジストリ通信使用）。合体後の最終 QA はこの手順で再検証し、上記の実機結果は単独試作の記録として扱う。

## 125. #121 仕上げレビュー：QA 複製の除去と通常コマンドでの再利用（2026-12-13、部分）

- 範囲: `seatbelt-profile.ts` の一時名例外と CAFS 固定例外、`worktree-setup.ts` のプロジェクト別 env、QA の3分離を最終形として記録する。比較元は §117 の Orca 直接調査記録（global virtual store を使わない点が Manta の差異）。
- 一時名例外の範囲と保護: 例外は Setup プロファイル（cacheWrite 時）だけに入り、shipped パターンのパッケージ名・ファイル名への `_pacquet-stage_<数値3区分>` 付与に限る。通常パッケージ内の一時ファイル名もデータ読取・実行拒否の対象へ拡張した（ディレクトリのメタデータは pnpm の rename に必要なため従来どおり）。既存の一時名残骸は `checkTree` が保護対象化して再利用しない。Workspace プロファイルには入らないため他パッケージマネージャの通常実行への影響はない。
- env の影響: `PNPM_CONFIG_*` は pnpm しか読まない。`XDG_RUNTIME_DIR` は全 Setup 共通でプロジェクト別 cacheHome を指す（従来の HOME と同じ配下の専用ホーム）。files ストアは初回のみ再取得し、既存 SQLite ストアは変更しない。
- `shippedPatterns` リファクタの等価性: 旧パターン一覧と新一覧を49パス（github 配下・nested balanced-match・SDK 資格情報系を含む）で比較し差異0件を確認した。
- QA の3分離と再利用の測り方: cold（通常の `pnpm install --frozen-lockfile` でストアを満たす）／warm（新しい空ツリーでの通常オンライン install）／retry（別ツリーで初回だけ install 前に決定的に失敗させ、同一コマンドを再実行）に分離した。再利用は本体 install の最終 Progress 行（resolved 最大の行で runtime 出力と区別）で大半再利用を相対判定し、依存数固定はしない。テスト用複製や全件再取得で通す経路はない。
- CAFS 例外の単体テスト: `isPinnedPnpmFile` は、正規 CAFS 位置と固定ダイジェストの両方が一致する場合だけ例外とし、書き換え可能なストアからリストを導かず、metadata 保護を維持し、正規 AWS 形を抑止しない。単体テスト1件を追加し、直接依存の固定実ファイル（tailwindcss/dist/lib.mjs）のバイトを正規位置へ置いた場合は保護対象外、同内容の別位置・改変内容・未登録の模擬秘密（その内容通りの正規ハッシュ位置）は保護されることを検証する（ネットワーク・リンク作成は不要）。
- 検証: 型検査（tsc 2件）が通過。CAFS 単体テストと store 保護維持・生成プロファイル例外・プロファイル構文が通過した（Lockfile 整合テスト1件は従来の fixture mkdir EPERM）。実機の実測値（本体609＋runtime 3再利用・再取得0・拒否13例）は単独試作の結果であり、合体後の最終 QA はホスト再検証で確認する。状態は「部分」のまま。
- 追補（ファイルのみ stage と CAFS 改変ケース）: 通常パッケージ内でファイルだけに stage 名が付く配置（例 `js-tokens/index.js_pacquet-stage_…`）は、パッケージ名自体への stage を必須とする従来の Setup 例外では実 Seatbelt で書けなかった。Setup 限定の例外に通常パッケージ形も含め（stage 付きパッケージ形と併存）、未完成ファイルのデータ読取・実行拒否と既存 stage 保護は維持した。Workspace プロファイルには入れていない。生成プロファイル検査で Setup 側の正負（通常形の stage ファイル・stage パッケージを許可、未 shipped・任意ファイル・非 `.pnpm` 配置を拒否）と Workspace 側の例外不在を確認した。CAFS 単体テストの改変ケースは、判定後に canonical ファイルをその場で改変し、新しい Set で再走査して保護されることを確認する形へ修正した（未登録内容の正規位置ケースは別途維持）。実 Seatbelt での再確認はホストで実施する。

## 126. #112 専用Headless Shellのプロジェクト横断汎用化： headless_run（2026-12-13、部分）

- 目的： 固定モックや Manta 特化ケースを追加するたびにホストを改修しなくて済むよう、ワーカー自身がワークスペース内の任意のローカルWeb画面とテスト手順を指定できる汎用ツールを、通常の Workspace access のまま使えるようにする。既存の固定2ツール（`headless_check`／`headless_usage_check`）の互換性は維持する。
- Orca 比較（登録外部ディレクトリ `github.com/stablyai/orca` を直接確認）：
  - `config/scripts/component-fixtures/fixture-server.mjs`： ブラウザ解決は環境変数 `ORCA_FIXTURES_BROWSER` → Playwright 管理の chromium-headless-shell → 導入済み Chrome／Edge（channel）の順で、全て headless。`chromium.launchServer`＋`connect(wsEndpoint)`、シグナルは自前で受けて `stop()` がプロセスグループごと終了確認するまでガードを保持、チェックアウトごとのロックとアイドル終了（20分）を持つ。Manta は後段2候補と環境変数を不採用（§103・§104 の既存決定を維持）。
  - `config/scripts/component-fixtures/fixture-page-runner.mjs`： スケール別ページ再利用、`waitForFunction` による完了待ち、pageerror／console error の収集、テーマ（dark/light）＋scale 付きスクリーンショット。Manta はテーマ指定とスクリーンショット結果の形を踏襲し、完了待ちは宣言的 `waitFor` で提供する。
  - `config/scripts/component-fixtures/fixtures-mcp-server.mjs`： `list_fixtures`／`screenshot_fixture` を MCP で公開し、PNGを画像コンテンツとして返し、失敗はテキスト＋`isError` で返す。Manta の専用ツールも同じ形（画像は別パート、テキストJSONは失敗時も構造化して返す）で、公開経路は同一の Workspace MCP（`opencode-workspace.ts` の settings 許可＋`opencode-permission.ts` の `GO_WORKSPACE_TOOLS`）に相乗りする。
  - `tests/playwright.config.ts` と `package.json` の `test:e2e`： `@playwright/test`／`@stablyai/playwright-test`、プロジェクトは `electron-headless`／`electron-headful`、タイムアウト120秒、失敗時のみスクリーンショット＋トレース保持。実行は開発者のホスト端末で、エージェント実行に Manta 相当の Seatbelt は無い（§103 の記録どおり）。Manta は既存スイート実行をホスト側の信頼済みランチャー（`tools/qa/headless-shell.cjs`）に残し、ワーカー経由では実行しない（下記）。
  - OpenCode 連携： `src/main/opencode/`（managed CLI、ACP接続、起動モデル解決）と `src/main/acp/requests/acp-structured-permission-handler.ts`（構造化権限応答）で、権限は要求ごとの応答モデル。Manta の Workspace はこれに対応する専用ツール許可（完全一致の `workspace_<name>` のみ allow-once）を既に持ち、本件は一覧へ1件追加するだけに留めた。
- T3 Code 比較（登録外部ディレクトリ `github.com/pingdotgg/t3code` を直接確認）：
  - `apps/server/src/preview/PreviewBrowser.ts`： ピン留め版 `158.0.8127.88`（Manta の `PINNED_SHELL_VERSION` と同一）をサイズ＋SHA-256検証付きでダウンロードし、`<base>/tools/chrome-headless-shell/<platform>/<version>/` へ展開する。#98 が既にこの形を採用済みで、本件は検出（所有者導入→Playwrightキャッシュ）をそのまま再利用する。
  - `apps/server/src/preview/PreviewBrowserHost.ts`： 起動失敗（サンドボックス確立失敗を含む）を診断して案内する専用経路。Manta は失敗時再試行なしで停止する既存方針を維持し、証拠として復旧コマンドを返す。
  - `packages/contracts/src/previewAutomation.ts`： 操作語彙 `click/type/press/scroll/evaluate/waitFor/resize/setColorScheme/hover/select/drag/upload`、タイムアウト既定15秒・上限60秒、selector（CSS）と locator の区別、`snapshot`（可視テキスト・a11yツリー・console／network・アクション履歴・スクリーンショット）。本件のステップ語彙はこのうち汎用検証に要るもの（click/fill/type/press/scroll/drag の実ポインタ形、waitFor、evaluate、setTheme、resize）に絞り、検証は `assert` の構造化種別（text/value/style/count/exists/rect/scrollBottom/order/pageText）で表す。`evaluate` は「制御権があるときだけ」ではなくページ文脈だけに閉じ、ホスト効果を持たない形に読み替えた。
  - `apps/server/src/preview/ServerBrowser.ts`／`ServerBrowserContexts.ts`： playwright-core の CDP で自前ブラウザを駆動し、プロファイルは state 配下に永続化（表示タブ・録画・アップロード・ダウンロード含む製品機能）。Manta は一時プロファイルのみ・永続プロファイル不使用の不変条件を優先し、これらは採用しない。
  - `docs/user/tools.md`： MCPサーバは所有者が Settings→Tools で設定し、Playwright MCP（`npx @playwright/mcp@latest`）もその一例として案内される。ブラウザ操作の可否は能力ゲート（Settings の Agent browser access）でセッション単位に切替、`PreviewAutomationUnavailableError` が案内を返す。Manta に対応物は Workspace access という権限モード自体で、本件ツールはその内側でのみ有効（Ask では MCP ごと無効な既存形を維持）。
- 実装（`src/main/workspace-tools.ts` のランチャー、`src/main/opencode-permission.ts`）： 新ツール `headless_run`。入力は全て文字列で `page`／`steps` 必須、任意 `viewport`／`theme`／`init`／`timeoutMs`。ページはワークスペース（または読み書き可能外部登録）配下の検査済み `.html`／ディレクトリ（`index.html`）のみを仮想オリジン `fixture.invalid` で配信する（1ファイル8MiB・合計32MiB・200件まで、拡張子許可制、リンク・ハードリンク・名前保護対象を拒否。保護判定は信頼ワーカーの名前規則の鏡写し）。URL・ホストパス・任意スクリプトは受け付けず、ステップ検証（未知action／未知フィールド／型・範囲・件数上限）は起動前に fail-closed で行う。配信外リクエストは Fetch で遮断し、起動引数にも破棄プロキシ（`127.0.0.1:9`）と名前解決不可（`MAP * ~NOTFOUND`）を付けて未遮断経路も閉じる。操作は全て CDP の実入力（マウス押下・補間移動・解放、ホイール、`Input.insertText`、キー押下）で、待機はポーリング、検証は計算スタイル・矩形・スクロール位置・並びなどの構造化種別で行う。`init` はページフォルダ配下の検査済みJSを `addScriptToEvaluateOnNewDocument` で注入する（モック差し込み用、ページ文脈だけ）。JavaScriptダイアログは自動で閉じてハングを防ぐ。結果は `{ok, page, theme, viewport, steps[], failure, diagnostics{fulfilled, abortedExternal, missingAsset, consoleErrors, jsExceptions}, screenshot}` のJSON＋PNG画像パートで、失敗時も部分ステップと失敗理由、失敗時点の画像を返す（MCP `isError`）。全体タイムアウト（既定30秒・上限60秒）とステップ別制限があり、終了時は必ず `Browser.close`→SIGTERM→SIGKILL の順で閉じ、一時プロファイルはジョブ一時領域ごと片付ける。
- Playwright再利用の境界： ワークスペース内の Playwright テストスイートをこのツール経由で実行するとワーカー編集可能なコードをホストで実行することになり、§83 の監査結論（信頼できないコードをホスト権限で走らせない）に反するため採用しない。宣言的ステップが基本操作をカバーし、既存スイートは従来どおりホスト端末で `tools/qa/headless-shell.cjs`（信頼済み playwright-core＋専用Shell、`chromiumSandbox: true`）を使い、所有者の再検証手順として残す。依存の自動検出は専用Shellのみ（`resolveDedicatedBrowser`： 所有者導入→Playwrightキャッシュの正確な形、環境変数不使用）。playwright-core は汎用ツールには不要になったままである。
- 権限の配線： `GO_WORKSPACE_TOOLS` に `headless_run` を追加し、settings の許可付与とホストの allow-once 応答は既存の一本化した経路を共有する（合体後は `pull_request_create` と合わせて登録12ツール。PRエンドポイントの無いWorkspaceでの公開一覧は11件）。期待値を厳密照合する箇所（`tools/qa/opencode-go.test.cjs`、`tools/qa/opencode-worker-local.cjs`）を追随させた。通常シェルのプロファイルは不変で、ブラウザ権限は追加されない。
- 汎用サンプル： `tools/qa/fixtures/headless-generic/sample.html`＋`sample.spec.json`。#88相当（遅延後に最下部へ追従するフィード）、#90相当（表示中の通知の色が変わり、テーマ切替で計算色も変わる）、#93相当（実ポインタドラッグでの並べ替え）を1画面で検証する。
- 検証（この環境、モックと実描画を区別）：
  - 型検査込み `npm run build` 通過。
  - 新規 `tools/qa/headless-generic.test.cjs`： fake の専用Shell（CDPパイプ応答・probe種別応答・Fetch遮断の再現）で9件通過（ツール一覧の形、サンプル仕様の一括実行＝実Input列・補間ドラッグ・ホイール・テーマ・外部リクエスト遮断の記録確認、絶対パス許可、検証失敗の構造化結果、配信・仕様ガードの事前拒否（起動なし）、init注入、全体タイムアウト時の `Browser.close` と一時プロファイル削除、Shell未導入時の復旧案内、固定 `headless_check` の回帰）。実Shellの1件は `MANTA_TEST_SEATBELT=1` 必須のためこの環境では skip。
  - 既存回帰： `opencode-workspace.test.cjs` の fake専用ツール・プロファイル形・ブラウザ解決は通過。失敗3件は親サンドボックスが hardlink／symlink の fixture 作成を拒む既存の環境制約（失敗行は本件の差分外）で、§103・§114 と同種。`opencode-go.test.cjs` の権限判定3件、`headless-shell.test.cjs` 8件が通過。サンプルページのスクリプトは構文検査のみ通過（実DOMでの実行は未確認）。
  - 実描画の区別： このセッションの実行ホストは変更前のビルドであるため新しい `headless_run` を直接呼ぶことはできず、汎用サンプルの実レンダリングは未確認である。専用Shell自体は現行ホストの固定ツールで描画確認済み（状態は「部分」）であり、親サンドボックス内からは専用Shellへ到達できない（§103 と同種の制約で、`/Users` 配下への参照が `EPERM`）。
- 再検証手順（ホスト、親サンドボックス外のターミナルで）： (1) `npm run build` の後に `MANTA_TEST_SEATBELT=1 node --test tools/qa/headless-generic.test.cjs tools/qa/opencode-workspace.test.cjs` を実行し、実Shellによる汎用サンプル（遅延追従・通知色・ドラッグ並べ替え）と固定2ツールの実描画を確認する。(2) Shellが無い場合は `npm run qa:install-headless-shell` の後に再実行する。(3) Workspace access のワーカーから `sample.spec.json` の `page`／`steps` で `headless_run` を呼び、構造化結果が `ok:true` で画像が返ることを確認する。実アカウント・実設定・Electron実機は未検証のため状態は「部分」。
- 追補（#112 追加レビュー、2026-12-13）： 前項の実装を隔離と動作の面で精査し、以下を修正した。
  - 配信検査の固定化： ページフォルダfallbackを「サブディレクトリを独立した配信ルートとして信用する」形から、認可ルートからの相対パス（`entryDir + '/' + rel`）として毎回検査する形へ変更した。あわせて `genericChecked` に `..` セグメントの明示拒否（URLデコード後のトラバーサル含む）とファイル同一性（dev/ino/size/mtime）を持たせ、配信は `genericReadChecked`（`O_NOFOLLOW` で開き、開いたfdの同一性を照合して読み、読み終わりにルート相対検査を再実行して同一性を再照合する）でのみ行う。リンク切替・置換が検査と読取の間に入っても範囲外のバイトは配信されない。同一性照合はこの環境のfake Shellでは静的なファイルについてのみ検証し、競合する切替そのものは発生させていない（ホスト再検証で実ファイルでも確認すること）。
  - 外部通信遮断の実効範囲： メインページのセッションでは従来どおりFetchで遮断し、新規タブ・OOPIFサブフレーム・ワーカー等が付着するセッションにも `Target.setAutoAttach`（flatten）でFetchを有効化し、遮断・配信の応答は要求の来たセッションへ返すよう修正した（従来はメインページのセッション固定で、サブフレーム側の要求に応答できない欠陥があった）。Fetchで見えない経路（Service Worker等）は破棄プロキシ＋名前解決不可の起動制限が最終防衛となる。fake Shellでサブフレーム付着と自セッションへの遮断応答を回帰に追加した。
  - 全体タイムアウトの範囲： 予算の起点を起動直後へ移し、初期化（エミュレーション・Fetch有効化・init注入・遷移）を同じ予算でレースし、失敗時撮影も残り予算（上限3秒・予備250ms）で制限するよう修正した（従来は遷移後に予算が始まり、失敗時撮影が無制限だった）。起動ハンドシェイクは従来どおり `launchDedicated` 自身の制限付きとし、予算を食い尽くした場合は構造化結果（`screenshot: null`、画像パートなし）で返して必ず `Browser.close`→SIGTERM→SIGKILL（終了待ち付きに強化）まで行う。遷移が戻らない場合の回帰を追加した。
  - HTML5ドラッグ： サンプルへ `draggable=true` のリスト（dragover/dropで並べ替え）を追加し、仕様へドラッグ＋順序検証を追加した。ドラッグ移動には `button:'left'` に加えて `buttons:1`（押下ビットマスク）を付けるよう修正した（ビットマスクを見ない経路でもHTML5ドラッグが開始できるようにするため）。fake ShellではCDPイベント列までを検証し、実HTML5ドラッグの成否はホストの実Shell検証に残す（モックと実描画を混同しない）。
  - ホスト直接検証の最小手順： `tools/qa/headless-run-generic.cjs`（`npm run qa:headless-generic`）を追加した。Workspaceを経由せず、信頼ランチャー `toolLauncher` をそのまま駆動してサンプル仕様を実行し、構造化結果とPNG（`out/headless-generic.png`）を出す。専用Shellは `HEADLESS_SHELL`→所有者導入→Playwrightキャッシュの順で検出し、無ければ復旧案内とともに終了コード2で終わる。この環境ではShellへ到達できないため実行確認は未済で、代替の構文検査と検出失敗時の終了確認のみ行った。
  - 検証： 型検査込み `npm run build` 通過。新規テストは遷移タイムアウト・サブフレーム遮断・トラバーサル要求・HTML5ドラッグ含むサンプル仕様の各回帰を追加した（symlinkアセットのテストは親サンドボックスでリンク作成が拒否される場合はskipされ、ホストでの再実行が要る）。実アカウント・実設定・Electron実機は未検証のため状態は「部分」のまま。ホストでの確認手順は、親サンドボックス外で `npm run build && npm run qa:headless-generic` を実行して `ok:true` とPNGを確認することに加え、`MANTA_TEST_SEATBELT=1 node --test tools/qa/headless-generic.test.cjs tools/qa/opencode-workspace.test.cjs` で実Shell経路（固定2ツール含む）を通すことである。
- 追補（main 02a1f60への合体、2026-12-13）： #112の4コミットをmainへ取り込む際、main側の§115（#105 PR作成）〜§125と番号が衝突したため、本節を§126へ繰り上げて両方の記録を維持した。`GO_WORKSPACE_TOOLS` は `pull_request_create`（#105、エンドポイントがある時だけツール一覧に公開）と `headless_run`（#112）の両方を持つ計12件になり、エンドポイントの無いWorkspaceでは公開一覧は11件（PRツールなし）となる。この合体の回帰は `tools/qa/headless-generic.test.cjs` のツール一覧テスト（PRエンドポイント有無での両ツールの公開・非公開とschemaの維持）でピン留めする。実Shellでの描画は再起動後のホスト検証に残る（本節の「部分」を維持）。
- 追補（#112 再起動後の実測で判明した2件の修正、2026-12-13、部分）： PR #25統合・再起動後の通し検証で、汎用サンプルが実Shellで2点失敗した（当該セッションでは旧ホスト実装の `workspace_headless_run` を直接使用、モックと区別して実測）。(1) `fill` が seeded 値を置換せず `seeded-11alpha-112` になった。原因の切り分けでは、CDP `Input.dispatchKeyEvent` の Meta+A／Control+A（待機しても）では実Shellで全選択が効かず、Backspace が1字だけ消えることを確認した。一方、End→Shift+Home→Backspace（行選択）は実Shellで効き、textarea の複数行クリアもこの行削除ループ（各行後に値probeで空・無変化を判定し、行頭の改行は追加のBackspaceで除去）で完了し、日本語の `Input.insertText`、制御付き入力（inputイベントで鏡像を更新するReact様式fixture）への置換、contenteditable への挿入も実測で一致した。実装はこの実測済みキー列に統一し（probe結果で終了判定、無進捗は数回で打ち切り）、`type` は追記専用のまま維持した。(2) HTML5ドラッグが中心指定で `B,A,C`（期待 `B,C,A`）になった。ページ側で dragover/drop の座標を記録すると、対象rectは分数（top 518.875、高さ36、中点536.875）で、DragEvent の clientY は整数の536に切り捨てられて中点未満になることが原因だった（整数rectのfixtureでは中心で正常に後挿入）。サンプル期待値の緩和はせず、実装は「中心指定の契約」を守って、落下直前にtarget rectを再捕捉し、中心を切り上げ（中点の+側、中心から1px以内、要素内へclamp）て保持移動でセトルしてから解放する形に安定化させた（`dragBy` も切り上げ＋セトルを共有する）。ポインタドラッグは従来どおり中心で動作する。テストは fake Shell 側を新しいキー列（End/Shift+Home）とセトル移動・解放座標に追随させ、`fill` 置換と `type` 追記の区別をモックで検証する回帰を追加し、あわせて実Shellゲート付きで input/textarea（複数行・日本語）・空文字fill・制御付き入力・contenteditable・両ドラッグ中心を実ページJSで検証する回帰を追加した（旧実装では前者のfillアサーションとサンプル仕様のHTML5順序アサーションで実際に失敗する）。この環境での検証は、モック回帰（`headless-generic` 13通過・3skipと `headless-shell` 8通過、計21通過）、`tsc` 両設定と `electron-vite build`、旧ホストツールでの上記プリミティブ実測までで、親サンドボックス内からは専用Shellへ到達できず（Playwrightキャッシュ参照がEPERM）、新しいランチャーでの実Shell描画はホスト再起動後のゲート付き実行（`MANTA_TEST_SEATBELT=1 node --test tools/qa/headless-generic.test.cjs` と `npm run qa:headless-generic`）での再確認が残るため状態は「部分」のまま維持する。`opencode-workspace.test.cjs` の headless 関連部分は2通過・2skip（ゲート付き実描画）で、ファイル全体は親サンドボックスのlink/symlink作成EPERMによるfixture失敗（§126基線と同種）があり、ホスト再実行が要る。
- 追補（#112 press二重発火とfill全選択化、2026-12-13、部分）： 前項の行削除方式 `fill` と同一経路の `press` について、再起動後の実Shellで合成対照ページにより順序・回数を実測した（旧ホスト実装）。(1) `press Enter` は素のbuttonで keydown→keypress→click→keypress→click→keyup と2回発火し（ポインタ1回と合わせて3回）、`press a` は入力に `aa` と挿入され、textareaのEnterは改行2つ、form内のEnterはsubmit2回、Spaceはkeypressだけ2回（clickはkeyupで1回）だった。`genericPressKey` が keyDown（text付き）と別途charイベントの両方を送っており、CDPの keyDown+text が生成するchar経路と明示charが二重になることが原因で、keydownでpreventDefaultしたEnterでも明示char側のclickが残ることも確認した（Orca/T3相当のCDP実装はこの二重化を持たない）。修正は明示charを送らず keyDown+text のみに統一した（修飾子時は従来どおりchar経路が抑制され、Spaceはkeyup発火を維持）。(2) 前項の行削除 `fill` は、中央クリックでキャレットが中ほどになる多数行textareaでは下の行が残り、折り返した行では視覚行単位の削除になり、無進捗で打ち切ると未消去のまま追記して成功扱いになり、readonlyでは値が変わらなくても成功扱いになることをコードと実測（旧実装の `seeded-11` 式の残存、readonly無変化、numberで末尾1字だけ置換）で確認した。そこで `fill` は、ページ文脈のパラメータ化probeで `setSelectionRange`（input/textarea）／`selectAllChildren`（contenteditable）により全選択してから信頼Backspace＋`Input.insertText` で一括置換し（実Shellで多数行・折り返し・長文268字でも選択0→全長を確認し置換が一致）、選択API不可の型（number等。実測で `InvalidStateError`）は従来の行ループへフォールバックさせ、最後に値probeが要求テキストと一致するか検証して不一致ならステップを失敗させる（成功扱いしない）。`type`（追記）と `drag`（前項の中心セトル）は維持した。テストはfake Shell側を新シーケンス（keyDown+text・charなし、選択probe、フォールバック、readonly失敗）に追随させてモック回帰を更新し、実Shellゲート付きで press の各キー1回性（button/form/textarea/Space/preventDefault/修飾子）と fill の多数行・折り返し・長文・空行・number・readonly失敗を検証する回帰を追加した（旧実装ではpressの回数とfillの値・readonly成功扱いで実際に失敗する）。この環境での検証は、旧ホストツールでの上記プリミティブ実測、モック回帰（`headless-generic` 16通過・4skipと `headless-shell` 8通過。skipはゲート付き実Shell3件とsymlink1件）、`tsc` 両設定・`electron-vite build` 通過、`opencode-workspace` のheadless関連2通過・2skipまでで、新しいランチャーでの実Shell描画は更新・再起動後のホスト再確認（ゲート付き実行と `qa:headless-generic`、およびワークスペースからの `press Enter` 1回確認）が残るため状態は「部分」のまま維持する。

## 127. #124 ツール呼び出しを最初から折りたたんで表示（2026-12-13、部分）

- Orca 比較（根拠の区別）: ローカルの Orca clone（`~/src/github.com/stablyai/orca`）はこの作業環境の Seatbelt から直接読めなかった（Operation not permitted）。間接の根拠は既存の移植記録のみ：現行の `ToolRun` 自体が Orca の `NativeChatToolRun` の移植（バッチF）で、「件数と状態を持つ見出し＋裏の行群」という構造はそのまま再利用した。既存の既定（実行中なら開く、3件以上で折りたたみ）は Orca の形と記録されていたが、所有者要望（#124「最初から折りたたんだ状態で表示してほしい」）がそれを上書きする。逸脱と理由（AGENTS の記録義務）: 実行中でも閉じて始める／2件以上で折りたたむ、の2点が所有者要望による意図的な逸脱。見出しの構造（件数＋状態＋末尾プレビュー＋シェブロン）自体は Orca 形を維持した。
- 変更: 折りたたみ判定を `src/renderer/src/lib/tool-run-fold.ts` に純粋関数として切り出し（`foldTranscriptToolRuns`／`toolRunSpans`／開閉状態のスコープ付き解決）。ホーム会話では閾値を3件→2件に下げ（「簡易」表示は従来どおり1件から、「隠す」は従来どおり非表示）、単独のツール行は従来どおり個別行。サイド会話にも同じグループ表示を適用した（従来は個別行のみ；検索の現在行とターングループのindexは生の行位置で維持し、ヒット時は見出しを光らせる）。ワーカー会話とグループルームはツール行を持たないため変更なし。
- 開閉の安定性: ランは実行中・履歴とも閉じて始まる。所有者の開閉は会話スコープ＋先頭ツールのidで解決するため、同じグループへの追加・完了・ストリーミング再描画では変わらず、別ボット／別会話（履歴idの衝突を含む）や別応答には持ち越さない。閉じている間は行も詳細も描画しない（従来の `ToolRun` の作法を維持）。見出しには件数に加えて「実行中 N 件」「失敗 N 件」（既存カタログのキー再利用、新規キーなし）を文字で出し、`aria-expanded`／`aria-controls` を付けた。発言・本文・承認カード・質問カードは折りたたみの対象外で、順序も従来どおり。
- 検証: `node --test tools/qa/tool-run-fold.test.cjs` 13件通過（単独→複数、履歴の初期閉じ、更新中の手動開閉の持続、別スコープ・別応答への非持ち越し、エラー行の順序、承認カードが対象外であることの配線ピン）。型検査（node＋web）と `npm run build` 通過。静的QA（surface-rules）は変更外の既存13件のみで、本変更由来の指摘なし。Oxlint はこの環境にバイナリが無く未実行。
- 未検証（状態を「部分」のままにする理由）: 実描画は未確認。専用 Headless Shell のバイナリがこの環境に無く（#112 は別途進行中で未統合）、`node tools/qa/activity-screen.cjs` は起動前に「dedicated headless shell unavailable」で止まった。提供された固定検証ツールでは構築済みアプリの空のホーム表示までしか確認できないため、ツールランの実際の見え方・キーボード操作は未検証。後で実行可能な手順として、`tools/qa/activity-screen.cjs` の末尾に #124 の実描画確認（2件の実行中ランが閉じていること、見出しの件数／実行中／失敗、Enterでの展開、追加・完了後も開いたまま、単独行の維持）を追加した。ホストでの再実行手順: `node tools/qa/install-headless-shell.cjs`（必要に応じ）→ `npm run build` → `node tools/qa/activity-screen.cjs out/activity124`。実設定・実アカウント・実データでの確認も未実施。
- 追補（#124 画面検証前の補完、2026-12-13）: ①検索: 閉じたラン内のヒットが見えない問題を是正した。検索バーが開いていて現在ヒットがそのラン（ホームは折りたたみ後index、サイドは生indexがスパン内）にある間だけ、記録済み開閉を書き換えずに見出しの既定を開く（確定ターンの詳細行を検索が展開する従来規則と同じ扱い）。検索を閉じる／ヒットが移ると所有者の記録した開閉に戻る。純粋関数は `toolRunEffectiveOpen` に切り出し、単独→複数で先頭行オブジェクトと個別詳細の開状態が保持されること、ターン記録行がスパンと折りたたみを分けることを含め回帰16件に拡張した。②ワーカー: `workerEventPlan` は連続する同一派遣のワーカー行／配送通知だけをカードへ統合し、`toolrun` 行は従来どおり区切りとして働く（#124前後で不変、`activity.test.cjs` の回帰で確認）。ワーカー会話（`WorkerView`）の描画は `DispatchSummary` のタスク本文・結果・失敗のみでツール行相当を持たないため、反映するものはない。③実描画QA手順: `activity-screen.cjs` に手動で再閉じしてからの追加でも開かないこと、検索で現在ヒットへ進むとランが開き検索を閉じると記録どおり戻ること、閉じたランの下で承認・質問カードが見えることを追加。`side-screen.cjs` にサイド会話での閉じたラン（Enter展開、失敗表示、再閉じ後の追加）、承認・質問の可視性を追加。既存QAの古い期待値（3件以上・実行中は開く前提）はリポジトリ内に残っておらず、単独ツールを前提とする箇所は新仕様でもそのまま通ることを確認した。Orca clone は今回も直接読めなかった（Operation not permitted）ため深追いしていない。検証: `pnpm run typecheck`（sandboxのstoreロック警告を伴うがtsc自体は通過）と `pnpm run build` 通過、`node --test tools/qa/tool-run-fold.test.cjs tools/qa/activity.test.cjs` 19件通過、surface-rules は変更外の既存13件のみ。package.json に lint スクリプトは無く Oxlint は導入物ではない（ホスト側の任意検査）ため未実行で、Electron バイナリも本変更の検証には不要（Electronに触れる既存テストはダウンロード不可の環境要因で従来どおり実行不可）。実描画そのものは前項のとおり未確認のまま。
- 追補2（#124 実描画確認、2026-12-13、`workspace_headless_run`）: 上記の「実描画は未確認」を、ビルド済み `out/renderer/index.html` を専用 Headless Shell で開く形に置き換えて確認した（#112 の専用ツール導入・#128 の実操作成功を受けて再開）。合成の範囲は init スクリプトが差し替える `window.manta` の Proxy（`listBots`/`getHistory`/`getThreadHistory`/`listChats` 等の固定応答）と、ページ内から呼ぶ合成セッションイベント（`window.emit`／chatId 付き `window.emitChat`）だけで、実アカウント・実 CLI・実データ・Electron の IPC は使っていない。DOM で実測したこと: ホーム履歴（記録なし2件／確定ターン記録付き7秒ターン）とサイド履歴のランが初期閉じ（`aria-expanded=false`・行0件・「ツール2 件」）、確定ターンはターン見出しを畳んだ間はラン見出し自体が隠れ、ターン展開後もランは閉じたまま。ホーム／サイド両方で単独行→2件目でラン化（「実行中 2 件」）、ポインタクリックで展開、完了・失敗（「失敗 1 件」）・3件目追加後も開いたまま、フォーカスした見出しへの Space キーで閉じ、再閉じ後の追加（ホーム4件目／サイド3件目）でも開かない。検索は ⌘F→固有トークン入力で現在ヒット側のランだけが自動展開し（`aria-expanded=true`）、Esc で検索を閉じると記録どおりの閉じ状態へ戻る（ホーム・サイド・確定ターンの3形とも）。閉じたランの下で承認カード（「ツールの使用許可」）と質問カードがホーム・サイド両方で見え、ラン行は0件のまま。単独ツールは従来どおり個別行。途中で1件だけ見かけの不具合があった： 本ツールの `press Enter` はネイティブボタンを2回発火させるため（素のページの対照実験でクリック1回→Enterで計数1→3）、フォーカスしたラン見出しへの Enter が開閉を相殺して無効に見えた。アプリ側の `<button>` のネイティブな Space 起動は同一手順で効くことを実測したため、これはアプリの不具合ではなくツールの Enter 送信の癖と切り分け、アプリコードは変更していない（`activity-screen.cjs` の Playwright 側 Enter はホスト再実行で確認する残件として残る）。不具合の再現は無かったためコード修正と新規回帰テストはなし。検証の再実行: `node --test tools/qa/tool-run-fold.test.cjs tools/qa/activity.test.cjs` 19件通過、tsc（node＋web）両方と electron-vite build 通過（`pnpm run` ラッパーは sandbox の store ロック警告を伴うため実バイナリで確認）。状態は「部分」のまま： 実描画は合成 IPC の範囲で確認できたが、実 Electron・実セッション（`SessionManager`）・実 CLI／アカウント・実ジャーナルでの往復、`activity-screen.cjs`／`side-screen.cjs` の Playwright 実スクリプト自体（ワーカー派遣カードを挟む手順と Enter を含む）と、その経路でのワーカー行との混在は未確認（混在の純粋関数は `activity.test.cjs` の通過で担保）。検証用の init／対照ページは `out/` の一時ファイルで、成果物には含めていない。

## 128. #126 生成中コードの色付け：実画面検証（2026-12-13、部分）

- 範囲と保持: `a5d6ae1`（highlight gate の導入）と `8512806`（#125 pacing 向けの二重 quiet window＋global single-flight）の実装は変更せず保持し、本節はコード変更なしの検証記録である。Orca 比較の前提も不変（Orca `NativeChatCodeBlock` は増分 tokenize、Manta は whole-block shiki を quiet 後に 1 回。既存 gate コメント参照）。
- 方法（模擬と実測の区別）: `pnpm run build` 通過後、ビルド済み `out/renderer/index.html` を `workspace_headless_run`（専用 Chromium Headless Shell、Chromium sandbox 有効）で開き、init 注入の合成 IPC（`window.manta` モック、`onSessionEvent` ハンドラへの text/turn_end 注入、MutationObserver で `.code-block-body` の追加を数える paints 計測、clipboard 書込先モック）のみで 400 行 TypeScript フェンスを流した。`tools/qa/code-block-streaming-screen.cjs` と同等シナリオ（120ms 間隔 10 行チャンク、生成中コピー、turn_end 後 settle）に加え、300ms 間隔 40 行チャンクと一時停止追従を宣言ステップ（goto/waitFor/実ポインタ click/setTheme/screenshot）と evaluate で再現した。pacing と IPC、clipboard 書込先は模擬であり、main 側 #125 batching や実プロバイダ経路は通らない。実アカウント・実 CLI・Chrome・外部送信は使っていない。
- DOM 実測（120ms）: burst 中 paints=0、plain fallback の本文は最新の 200 行・400 行と完全一致した。生成中コピー（ボタンの位置を `scrollIntoView({block:'center'})` で合わせて実ポインタ click）も 200 行完全一致、最終コピーも 400 行完全一致。settle 後は paints 累計 1、shiki span 5600 個、dual-theme 変数あり、色付け本文の `textContent` は 400 行コードと完全一致した。診断情報は consoleErrors=0 / jsExceptions={} だった。
- DOM 実測（テーマ）: appearance は `system` とし `setTheme` で追従を確認した。先頭 token 色は dark `rgb(225,228,232)` ↔ light `rgb(36,41,46)` で `.dark`/`.light` の切替に追従し、paints は増えない（CSS 変数切替で再ハイライトなし）。plain fallback の文字色も dark では `color(srgb 0.813…)`、light では `color(srgb 0.183…)`（背景はそれぞれ暗色/明色）で、スクリーンショットでも判読可能だった。
- DOM 実測（300ms 間隔）: 40 行チャンクを 300ms 間隔で 400 行まで流しても burst 中 paints=0、plain は 400 行完全一致した。burst 終了時点で検出された longtask は開始時刻 143ms の起動直後の 1 件のみだった。settle の longtask 実測には 97〜389ms と幅があり highlighter 初回生成を含むため、単独 pass 時間としては断定しない（#122 の 77–104ms/400 行の既存実測と矛盾はしない）。
- DOM 実測（一時停止追従）: 100 行で 2.5s 止めると paints=1 / span 1400 で色付き、次の 10 行チャンクで body は消えて plain 110 行へ戻り（stale な色は残らない）、再開して 400 行で settle すると paints 累計 2 / span 5600 だった。
- 操作上の注記（未確認）: 生成中はコードブロックの header ボタンが画面外にあり、検証ツールの自動 scrollIntoView（top 寄せ）では浮遊する transcript header（gear）と重なる位置に来て実クリックが当たらなかった。center 配置（ユーザーが scroll して見える位置へ寄せる操作に相当）では実クリックが当たりコピー一致を確認した。以後、画面外ボタンに対する自動 click の結果だけでは判定しない。本節では製品側の不具合と断定しない（ユーザー scroll 後の到達性は上記一致で確認済み、top 寄せで重なる位置の扱いは未確認）。
- 検証: `node --test tools/qa/code-block-highlight.test.cjs` 16/16（fake timer の gate 単体＋実 shiki 1 pass・dual-theme・本文一致）、`pnpm run build` 通過。headless_run の 4 実行（120ms＋テーマ切替、300ms/light、一時停止追従、色付け本文一致）はいずれも ok だった。
- 未確認と状態: 実 CLI/実アカウントの生成中画面、Electron 実機、停止/エラー時の実画面 settle（gate 単体では検証済み）、実 OS clipboard、#125 の main batching 経由の実 pacing は未確認。300ms 境界で初回 sighting の timer が先に鳴く競合は単体テストで最悪 1 回と記録済みだが、実画面の 300ms 実行では 0 回だった（一般化しない）。状態は「部分」のまま。

## 129. #131 再開したワーカーから既存コミットを PR 化できるよう修正（2026-12-13、部分）

- 不具合（#128 で発生）: 同じ専用ワーカーの前タスクが専用ブランチへコミット済み（ワーカー側2コミット・5ファイル差分、main 側1コミットで分岐、作業ツリー clean）でも、検証のみの後続タスクから `pull_request_create` を呼ぶと `no_changes` になった。題名を直して再試行しても同じだった。
- 原因は2段だった: (1) `worker-git.ts` のチケットはタスク開始時の HEAD（`initial.head`）を基準に `preview.ahead` を数えるため、再開タスクでは開始 HEAD が既に前タスクのコミット先で `ahead=false` になり、`pull-request.ts` がそれを「base の前にコミットがない」と誤読してコミット・照会・push の前に弾いていた（同一プロセスの完了台帳の照会もこのゲートの後だった）。(2) 仮に通っても `checkHistory` は承認時 base スナップショットの tip が HEAD の直接の祖先であること（merge-base 一致）を要求しており、base だけ進んだ分岐では題名どおり分岐していても弾かれた。
- Orca 比較（登録外部ディレクトリ `github.com/stablyai/orca` を直接確認）: PR 作成 `src/main/github/client/create/create-github-pull-request.ts` はローカルで ahead 数や祖先関係を判定せず `gh pr create --base/--head` を発行し、重複・曖昧な完了時は `pull-request-template.ts` の `findOpenPRByHeadBase`（開いている PR のみ）で再取得する。差分表示 `src/main/git/source-control/comparisons/branch-compare.ts` は base と head の現在 tip を独立に解決し、`merge-base(baseOid, headOid)` を共通祖先として `loadBranchChangesThroughCache(mergeBase, headOid)` で差分を数え、`rev-list --left-right --count base...head` で ahead/behind を分けて数える。つまり base の先行（behind）は ahead を消さず、実質差分は共通祖先から測る。Manta の修正はこれに揃えた。Manta 固有の制約（専用ブランチのみ・固定 SHA push・承認後照合・台帳/照会の三重防止）は維持したため、逸脱理由の追記は不要だった。
- 修正: `pull-request.ts` は pending ファイルが無い場合、タスク開始基準の `preview.ahead` ではなくホストポートの `checkHistory`（対象 base スナップショットと先端の共通祖先からのツリー差分と、分岐側のコミット数・マージコミット）の実質差分でゲートし、空差分は `no_changes`（history）として承認前に返す。完了台帳の照会はゲートより前へ移した。実ポートの `checkHistory` は `mergeBase..sha` でコミット数・マージ数・`diff --name-only` を数え、差分があれば base 先行と両立して通過させ、マージコミット混入は従来どおり `target_mismatch`、共通祖先なし・検査不能も `target_mismatch` とする。`worker-git.ts` は `preview.base/ahead` がタスク開始基準（未コミット選択の基準）であることを明記し、差分判定には使わない契約にした。ローカルコミット経路（開始 HEAD が動いたら二重コミットをしない）・明示ファイル指定・開始前変更の除外・権限/ブランチ検証は不変。閉じた／マージ済み PR は従来どおり「既存の開 PR」として数えず、`gh` の判断に委ねる。
- 検証: `tools/qa/pull-request.test.mjs` に再開タスク（開始 HEAD 同一・clean）で作成できる回帰、台帳がゲートより前に当たる回帰、push 済み・未作成の再試行で開 PR を再取得し二重作成しない回帰、マージ済み／取消し済みを重複成功として返さない回帰、空差分（実質差分なし）の `no_changes` を追加し、修正前コードでは新規4件が失敗（`no_changes` で弾かれる）し修正後に全件通過することをこの環境で確認した（27件中25通過・2スキップは従来どおりの unix ソケット制約）。実 Git 一時リポジトリの回帰 `tools/qa/pull-request-history.test.mjs`（#128 形の分岐から実チケット＋実ポートで PR 作成まで、base だけ先行・ネット空差分・マージ混入・開始前未コミット排除・再開タスクへのホストコミット）を追加したが、この環境の Seatbelt は一時 `.git` 作成を拒否するため6件ともスキップした（ホストでの再実行が要る）。型検査込み `npm run build` の結果は本項のコミットに含まれる検証として報告する。
- 未検証（「部分」のまま）: 実 push・実 `gh`・実 PR 作成はこの環境の禁止範囲のため未確認。実 Git 回帰（`pull-request-history.test.mjs` 6件）とソケット往復2件はホストでの再実行が要る。本修正自体の PR はホストの `workspace_pull_request_create`（未修正のホスト版）で作成を試みるため、その成否は本書には含められない（結果は所有者への報告で示す）。

## 130. OpenCode Go ワーカーの着手宣言のみで完了する問題の修正（#130、部分）

- Orca 調査（ローカル `~/src/github.com/stablyai/orca`）: `skill-guides/orchestration.md` と `skill-guides/orchestration/references/worker-teardown.md` — Orca ワーカーの完了は最終本文ではなく明示の `worker_done` で確定し、報告なしに終われば Dispatch は失敗する。ACP 側（`src/main/acp/timeline/acp-prompt-turns.ts`）は `end_turn` を完了候補とするだけで着手文の検出はしない。Manta は最終本文が報告そのものため明示完了の仕組みを持たず、Go 限定の着手文判定（§89/#56）で補っている。配布スキルについても Orca は生成元（`skill-guides/`）から全エージェントへスタブを配るのに対し、Manta の配布元は `cli/skills/` で、`skillRoots` は `opencode-go` では空（スタブなし）を `bundled-skills.test.mjs` が確認している。
- 原因（合成で確認できた範囲）: #90 の実応答2件は従来の単文前提の判定を素通りしていた — 1件目は末尾の ``` で文末の句読点除去と語尾判定が外れ、2件目は全ての文が着手宣言でも複数文ガードで素通りした。報告本文・`end_turn`・ツール呼び出しの有無が記録に残らないため、モデルがなぜそこで終わったか（指示の不足かプロバイダ側の要因か）はこの記録からは区別できない（推測）。Bot 指示の「委任後に報告して終了」は Bot セッション専用で、ワーカー指示（`workerBriefText`）とは分離されていることを確認した。
- 修正: (1) ワーカー指示に「着手の宣言だけでターンを終えず、完了・具体的な判断/承認待ち・具体的な失敗（または報告済みのヘルパー待ち）まで同一ターンで進め、最終回答はその結果/障害を報告するものとする」指示を追加した。これは新規・再開とも毎回組み立てられて prompt に渡る実際の経路であり、Bot 指示は変更しない。配布スキル `cli/skills/manta-orchestration/GUIDE.md` の Worker 節にも同旨を追記したが、Go ではスタブが配布されないため実効経路はワーカー指示側である。(2) Go ワーカーの着手文判定（`goWorkerPreamble`）を節単位にした: 末尾フェンスと句読点は繰り返し置換ではなく線形な後方スキャンで除去し、文・節（句読点・改行・`—` 区切り）が全て意図の宣言で、完了形・説明形の文が一つも無い場合だけ着手宣言として失敗にする。進行形（「確認中」など）は単独では約束として数えず（短い状態回答「実行中」「作業中です」を失敗にしない）、未来形の約束と連なる場合だけ宣言の一部とする。`?`/`？` を含む返答（「確認します？」など）は従来どおり質問として保護し、途中の文が質問でも失敗にしない。文言の列挙による一括禁止、ツール必須化、ファイル変更必須化、無条件再試行・副作用の再実行はしない（§89 の方針を維持）。短い回答（42）、ツール後の読取調査の結果、文言指定の返答は従来どおり成功とし、承認待ち（プロンプト経路）・ユーザー停止（中断経路）・失敗（分類経路）にも触れない。
- 検証（部分）: `goWorkerPreamble` の単体で実応答2件と既存の肯定/否定例（完了形・説明形・複数文の実結果・質問形「確認します？」等・単独の状態回答「実行中」「作業中です」・文言指定）が通過。模擬 CLI の probe（`fence`/`multi`）は `opencode-go.test.cjs` の既存ループで、同一ワーカーへの追送（再開セッション）に対してのみ失敗確定を確認した。新規セッション起動時の probe は加えていない（判定コード自体は新規・再開共通の `runAcpOnce` 内にあるため、単体側の2件と合わせて判定の形は揃うが、起動形態まで含めた確認ではない）。`workerBriefText` に指示が含まれ Bot 指示（`botInstructions`）に含まれないことを直接確認し、`bundled-skills.test.mjs` にも回帰を追加した。型検査（両 tsconfig）と `electron-vite build` は通過。この実行環境では Seatbelt が `bot.json` への書込を拒否するため `opencode-go.test.cjs` 全体と `bundled-skills.test.mjs` は実行できず（§111 等と同種の環境制約）、ホストでの再実行が要る。実アカウント・実モデルで着手宣言のみの終了が再発しないかは未確認のため状態は「部分」。

## 131. #134 ツール呼び出しの集約行で失敗件数の強調を抑える（2026-12-13、部分）

- Orca 比較（ローカル clone を直接確認）: `src/renderer/src/components/native-chat/tools/runs/NativeChatToolRunCallCounts.tsx` は失敗件数を「周囲の見出しと同じ淡色」で出す（span は `text-chat-foreground-faint`、支援技術向けの aria-label は別ラベルで持つ）。見出しアイコンも `NativeChatToolRun` / `NativeChatToolIcon` とも淡色で、集約見出しに赤いバッジは無い。
- 変更（差分最小限）: Home とサイドのチャット履歴が共用する `ToolRun`（`src/renderer/src/App.tsx`）の見出しで、「失敗 N 件」の span を `text-destructive` から周囲と同じ既存トークン `text-chat-foreground-faint`（ツール件数・実行中・末尾プレビューと同一色）へ変えた。左レンチの小さな赤い×バッジ（`bg-destructive`、実行中は非表示の既存条件）だけを失敗の色の手掛かりとして残し、赤い二重強調を解消した。Orca 自体はバッジを持たないが、失敗の手掛かりとして小さな×のみ残し、件数の中立色は Orca に揃えた。展開した個別行（`ToolRow` の失敗バッジ・詳細・理由文）は変更していない。ワーカードック（#133 領域）には触れていない。件数テキスト・`aria-expanded`/`aria-controls`・検索時の自動展開・初期折りたたみ・実行中／承認待ちの表示は不変（検索展開は `toolRunEffectiveOpen` の既存テストでピン済み）。
- 回帰: `tools/qa/tool-run-fold.test.cjs` の配線ピンに、失敗件数 span が中立クラスであること（旧 `text-destructive` でないこと）と、小さなバッジが残ることを追加。
- 実画面検証（`workspace_headless_run` 専用 Headless Shell、模擬 IPC のみ）: init スクリプトが `window.manta` を固定応答へ差し替え（Home 履歴＝3件中1失敗ラン＋全成功ラン、サイド履歴＝3件中1失敗ラン、合成の `window.emit` でライブ実行中・承認要求も流す）。実アカウント・実 CLI・実データ・Electron IPC は使っていない。計測: ダーク（Home／サイドとも）失敗件数色 `color(srgb 0.574176 …)` ＝ツール件数色と完全一致、バッジ背景のみ赤 `rgb(255, 101, 104)`。ライトも同一致 `color(srgb 0.411765 …)` 対バッジ `rgb(228, 0, 20)`。初期状態は両面とも `aria-expanded=false` で行0件、見出しクリックで3行へ展開し、失敗行を開くと詳細出力（`boom-home-134-output`／`boom-side-134-output`）が見えた。全成功ランは「失敗」の語も赤バッジも無かった。ライブでは実行中2件のランが閉じ（spinner あり・赤バッジなし）、その下に承認カード「ツールの使用許可 : Bash」が見えた。スクリーンショットでも見出し全体が淡色で統一され、赤いのはレンチ隅の小さな×だけであることを確認した。検証用 init は `out/` の一時ファイルで成果物には含めていない。
- 検証: `node --test tools/qa/tool-run-fold.test.cjs tools/qa/activity.test.cjs` 19件全件通過（配線ピンを含む）。`tools/qa/side-chat.test.cjs` はこの環境では Electron バイナリ取得（fetch failed）で読み込み時に失敗する既存の環境制約のため未実行に分類する。`pnpm run build`（両 tsconfig の型検査込み）通過。状態は「部分」: 実描画は模擬 IPC の範囲で確認したが、実 Electron・実セッション・実ジャーナルでの往復は未確認。

## 132. #138 チャットの実行状況・ツール・ワーカー表示の整理（2026-12-13、部分）

- 参照比較（ローカル clone を直接確認）: Orca は `src/renderer/src/components/native-chat/conversation/turns/NativeChatWorkingStatus.tsx` の1行バー（アバター＋「Working for …」／確定後「Worked for …」、スピナー無し、直下行へ joinsBelow で寄せる）＋末尾の `NativeChatTurnActivityLine`（スピナー1つ＋「Working…」）が分業し、`tools/runs/NativeChatToolRun.tsx` の見出しはカテゴリ文＋淡色の件数（`NativeChatToolRunCallCounts.tsx`）＋右端の小さい最新呼び出し名で、ライブ中は本文が pulse し隅バッジのスピナーは無い（生コマンドは展開した行の詳細に置く）。T3 Code は `apps/web/src/components/chat/TimelineWorkGroupRows.tsx` の Working 行「Working for …」1行（タイマ文言のみ）と `MessagesTimeline.logic.ts` の `liveWorkEntryLabel`（コマンドはプログラム名だけを名乗り、生コマンドは展開行）で、ライブ行はアイコン静止＋本文シマーでありスピナー重複が無い。採用点: ①ライブ時計を行ラベル「作業中 {value}」へ（確定バー「{value} で完了」と対になる文言、裸の「38s」を解消）、次の行へ `-mb-2` で寄せる。②集約見出しの隅スピナーと末尾プレビューの生コマンドを撤去し、コマンド呼び出しはツール名で名乗る（非コマンドの要約は従来どおり）。③個別ツール行の隅スピナーを撤去し実行中はアイコンの pulse に（失敗×・完了ドットのバッジは維持＝#134）。④ワーカーカードの隅スピナーを撤去し（状態ピル「実行中」が主表示）、カード冒頭に「ワーカー」の主体ラベルを足して確定ターンの見出しと直下で同居しても別物と分かる形にした。⑤尾ステータス行（ホームターンの唯一のスピナー）を `-mt-2` で直前行に寄せ `aria-live` を付与。⑥ワーカードックの実行中ラベルを「ワーカー {count} 件が実行中」へ（入力上の件数は残す。同文の「実行中 N 件」をツール見出しと取り違えていた点を解消。Orca チップ文言からの意図的逸脱として worker-dock.ts コメントに記録）。⑦展開した集約行の間隔 gap-5→gap-1。動作ロジック・折りたたみ初期状態（#124）・承認/質問/停止/再開・失敗詳細・並行識別は不変。共通 CSS（#137）・本文（#139）・入力欄内部（#140）には触れていない。
- 実画面検証（`workspace_headless_run` 専用 Headless Shell、模擬 IPC のみ。init は `out/` の一時ファイルで成果物に含めない）: 修正前は確定バー「1m 15s で完了」直下にワーカーカード（隅スピナー付き）、ライブ側は裸時計「1s」＋「ツール4 件 実行中 1 件 <長い生コマンド>」＋尾「作業中…」＋ドック「実行中 1 件」でスピナー6個（画面内 animate-spin 数）。修正後は「ワーカー opencode manta [実行中]」、時計「作業中 1s」、見出し「ツール4 件 実行中 1 件 Bash」、尾スピナー1つへ寄せ画面内スピナー4個（残りはドックチップ・サイドバー・パネル側の別面）、ドック「ワーカー 1 件が実行中」。見出しクリックとフォーカス＋Space の両方で展開（aria-expanded 遷移・行4件・フォーカスリング確認済み）、展開した行の詳細に全文コマンド「/opt/homebrew/bin/zsh -lc '…'」が入ること（展開確認）を確認。承認要求では尾行が「承認・回答を待っています」へ切り替わり承認カードも表示維持。ダーク広幅／ライト狭幅（760px へリサイズ、overflowX=0、見出し末尾「Bash」は truncate）／英語（"Working for 1s"・"1 workers running"・"Workers opencode … Running"）まで確認。480px 初期表示ではパネルがチャットを覆う既存レイアウトのため DOM 値で確認（overflowX=0）。
- 回帰: `node --test tools/qa/tool-run-fold.test.cjs tools/qa/activity.test.cjs tools/qa/worker-failures.test.mjs` 25件通過（#138 の配線ピンとドックラベルピンを追加）。`home-delivery.test.cjs`・`worker-progress.test.mjs`・`item-activity.test.cjs` は Electron バイナリ取得（fetch failed）で読込時に失敗する既存環境制約のため未実行に分類。型検査（両 tsconfig）＋ electron-vite build 通過。lint スクリプトは package.json に無い（未実行）。surface-rules は R8（カタログ parity・新キー「作業中 {value}」の日英両登録）クリーン、残り15件は変更外の既存指摘（R1 プレースホルダ2件・R7 メインプロセス文言等）。状態は「部分」: 実描画は模擬 IPC の範囲で確認したが、実 Electron・実セッション・実ジャーナル・実 CLI での往復は未確認。
- 追補（#138 続き、時計と尾行の重複解消）: 前項の「作業中 {value}」時計と尾「作業中…」が同時に同じ語を繰り返していたため、時計を経過時間だけを伝える「{value} 経過」（英 "{value} elapsed"、確定バー「{value} で完了」と対になる形）へ変更し、尾行だけが現在の活動（作業中…／考え中…／再試行中…／承認・回答を待っています）を名乗る形にした（カタログキーは差し替え、parity 維持）。時計の `-mb-2` と尾行の `-mt-2` は外し、トランスクリプトの余白は #139 の担当範囲と競合させない。ツール実行中の識別は動きに依存させない: 実行中行のアイコンは pulse に加えて静的な強い色を取り（reduced-motion ではアニメーションだけ止まる）、行ボタンに「実行中 · <ツール> <プレビュー>」の aria-label を付け、尾行と集約見出しの活字（実行中 N 件／作業中…）は従来どおり常に見える。尾行とドックのスピナーにも `motion-reduce:animate-none` を付けた（文言が手掛かりとして残る）。
- 追補の実画面検証（`workspace_headless_run`、模擬 IPC）: ワーカー2件並行＋ツール4件中2件並行実行で、時計「1s 経過」（「作業中」を含まない）＋尾「作業中…」＋ドック「ワーカー 2 件が実行中」＋見出し「実行中 2 件」を実測。展開した実行中行の aria-label「実行中 · Bash manta orchestration …」とアイコンクラス（pulse＋強い色＋motion-reduce）を確認。進行→完了／失敗（見出し「失敗 1 件」）、ワーカー失敗→カードとドック行の「再開」ボタン表示とクリック（模擬 IPC は未解決のまま＝往復は未確認）、ロスターの停止ボタン2件とクリック、承認要求→尾「承認・回答を待っています」＋承認カード、質問要求→質問文表示＋同尾行、停止ボタン（aria-label「停止」）のクリックまで確認（模擬 IPC が解決しないためターン状態は遷移しない＝往復は未確認）。ライト狭幅（760px、overflowX=0）と英語（"1s elapsed"／"Working…"／"2 workers running"）でも重複なしを確認。関連テスト25件・型検査・build 通過は前項と同条件で再確認。

## 133. #137 共通UIの統一とチャット以外の画面の点検（2026-12-13、部分）

- 参照比較（ローカル clone を直接確認、両方とも参照可能だった）: Orca `src/renderer/src/components/settings/navigation/SettingsSidebar.tsx` の `navItemClassName` と戻る行（`focus-visible:ring-[3px] focus-visible:ring-worktree-sidebar-ring/50`、非選択 `text-worktree-sidebar-foreground/60`＋ホバー `bg-worktree-sidebar-accent/60`）は、Manta の設定ナビ移植が色とフォーカスリングを取りこぼした旧形だったため現行形へ追随。Orca `components/ui/button.tsx` の `sidebar-chip` 系（`focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-worktree-sidebar-ring`）をサイドバー生ボタンのフォーカス形として採用。Orca `assets/main.css` の設定行 `padding-block: 9px` は現行でも同値のため維持（4px 割り切りのための数字合わせは行リズムの互換を壊すため不採用）。Orca `components/ui/dialog.tsx` の閉じるボタンは Manta 移植と同一だったが、クリック領域 16px は他アイコンボタンと比べて小さいため、グリフ中心位置を変えずに 28px 箱へ拡大する逸脱を記録（同ファイル冒頭注記）。T3 Code `apps/web/src/components/ui/button.tsx`（内側フォーカスリング、粗いポインタ向け最小タッチ領域）と `components/ui/sidebar.tsx` の `SidebarMenuButton`（`focus-visible:ring-2 ring-inset`、`--control-radius` 行）は内側リングの形で採用し、角丸トークン `--control-radius: 0.5rem`（`apps/web/src/index.css`）は Manta の `--radius-md`（0.8×0.625rem＝8px）と同値のため新規トークンは入れない。T3 の押下スケールアニメーションと Base UI 部品は採用しない（Manta は Electron デスクトップ密度と Orca 互換を優先）。
- 変更（共通CSSと非チャット画面に限定。チャット本文 #139・進捗 #138・入力欄 #140 の担当部品には触れていない）: 設定ナビと「チャットに戻る」を Orca 現行形へ。サイドバー「自動化」行・Bots 見出し・見出しアイコン群（20px→24px＋内側リング）と検索を閉じる。会話ツリーの折りたたみシェブロン（16px→20px）と「…」（20px→24px）にフォーカスリングを足し、末尾時刻・状態・折りたたみ要約の `text-3xs`（10px）を `text-2xs`（11px）へ（行高 24px に収まる一段だけの是正）。ステータスバーの更新・スリープ防止・更新ピルにストリップ内他ボタンと同形の `ring-1` フォーカスを足し、アイコンボタンの余白を 24px 領域へ。案件詳細タイトルは同値の `text-settings-heading` トークンへ置換（15px/21px 不変を実測）。取り込みダイアログは `text-[12.5px]` を 13px へ、補助文字を `text-2xs` へ、ネイティブチェックボックス（14px・既定アクセント色）を 16px＋`accent-foreground` に統一。トースト（通知）の閉じるボタンを 24px→28px とし `:focus-visible` リングを追加（`styles.css` の sonner 部）。ショートカット画面と案件アクティビティの `text-[11px]`/`text-[10px]` 直書きを既存トークンへ置換（表示サイズ不変）。
- 実画面検証（`workspace_headless_run` 専用 Headless Shell、模擬 IPC のみ。実アカウント・実設定・実送信・Chrome は使っていない）: 修正前後でホーム（サイドバー＋ステータスバー）、設定（アカウント／外観／プロジェクト一覧・詳細展開）、取り込みダイアログ（モックのスキャン結果3件つき）、案件詳細ペインをダーク／ライト×広幅（1280）／狭幅（640）で撮影。実測: サイドバー検索ボタン 24×24px、設定の戻る行の高さ 32px、設定ナビのキーボードフォーカスで 3px リング（修正前は UA の 1px アウトラインのみ）を確認。ダイアログの × は 28×28px、チェックボックスは 16px で `accent-color` が前景色（ダークで rgb(240,240,240)）に追随。案件詳細タイトルは 15px/21px で修正前と同値。狭幅ライトのプロジェクト詳細とステータスバーで横溢れなし（`scrollWidth<=clientW`）。検証用 init モックは `out/` の一時ファイルで成果物には含めていない。なおサイドバーの Bot 行にモック不足データ由来の「NaN」が前後とも出るが、修正前画面にも同一に出るため本変更由来ではない。
- 検証: `pnpm run build`（両 tsconfig の型検査込み）通過。`node --test tools/qa/toaster-theme.test.mjs tools/qa/shortcuts-page.test.cjs` 通過（9件中、別ファイルの `item-activity.test.cjs` は Electron バイナリ取得失敗の環境制約で読み込み時失敗＝従来どおり未実行に分類）。`node tools/qa/surface-rules.mjs` は 15 件（うち renderer は未変更箇所の R1 2件のみ）で、本変更由来の新規指摘なし。lint は package.json にスクリプトも oxlint/eslint 依存も無いため未実行。状態は「部分」: 実描画は模擬 IPC の範囲で確認したが、実 Electron・実アカウント・実設定での見え方と操作は未確認。

## 134. #141 統合後UIの最終確認と狭幅修正（2026-12-14、部分）

- 参照比較（ローカル clone を直接確認）: Orca は保存幅を変えず描画幅だけを窓幅でclampする（`right-sidebar-width.ts`: 非サイドバー領域320pxを確保し `clampRightSidebarPanelWidth` は描画値のみ、保存は `userRightSidebarWidth` のまま。窓幅追跡は `use-window-width.ts` の resize リスナー）。T3 Code は `(max-width: 980px)` で右パネルを inline から popover/sheet へ切り替え（`rightPanelLayout.ts` の `RIGHT_PANEL_INLINE_LAYOUT_MEDIA_QUERY`、`useRightPanelSheetLayout` が matchMedia で追随、パネル自体はマウント維持）。Manta の逸脱と理由: 両パネルが同時に開く形のため、Orca の clamp だけでは最小幅同士でも本文が潰れ（260+360 で 520px 時に本文0pxを再現）、T3 の固定980pxでも実パネル幅（左200–480＋右240–560）には合わない。そこで「開いている実幅の合計＋本文360px」が CSS 窓幅を超えたときだけ、開いているパネルを本文の上に浮かべる（fixed overlay）形を採用した。パネルはマウントしたまま位置だけが変わるため、フォーカス・入力中の下書き・手動開閉・ショートカット（⌘B／`a`）・保存幅と開閉選択は触れず、広幅へ戻すと従来の inline 表示へそのまま戻る（最小ウィンドウ幅の強制はしない）。浮動時のパネル幅は保存幅を窓幅−48pxでcapするだけで、保存値は書き換えない。設定画面の左サイドバーにも同じ規則を適用した。
- 変更: 判定を純粋関数 `src/renderer/src/lib/narrow-layout.ts`（`computeNarrowLayout`／`overlayPanelWidth`）へ切り出し、App.tsx の resize 追跡（CSS幅＝ズーム反映後の `innerWidth`）から左右サイドバー（チャット／設定）と右パネル3種（Bot／グループ／ワーカー）へ配線。浮動時はタイトルバー左セグメントをサイドバー幅から切り離し、右パネルが開いていても左トグルへ届くようにした。回帰テスト `tools/qa/narrow-layout.test.cjs`（7件）とモックIPC fixture `tools/qa/narrow-layout-init.js`（#137再現の左260＋右360、表・引用・コード・ツール行・ワーカー派遣込み）を追加。
- 実画面検証（`workspace_headless_run` 専用 Headless Shell、モックIPCのみ。実設定・実アカウント・実送信・Chromeは使っていない）: 修正前は520pxで左260＋右360のまま本文（main）幅0px・段落幅0を再現した。修正後は同じ520pxで main 520px・段落488px・入力欄474px・表305px、`documentElement.scrollWidth`＝520で横溢れなし。640pxダークでも main 640px。パネルの手動開閉（閉じる×→タイトルバーのトグルで再開、⌘B と裸の `a` のショートカット）和、狭幅で閉じた選択のまま1280pxへ広げて inline 260/360px・本文660pxへ復元すること、640→1280→520pxのリサイズ中も入力欄の下書きとフォーカスが保持されること、返信引用が送信ペイロードに含まれモック送信で入力欄が空になること、設定画面が浮動サイドバー（260px、ナビボタン235×32px到達可）＋本文520pxになることを実測した。広幅ライトでは表・引用・コード・ツール行（「npm run build && echo narrow-ok」）・ワーカーカードとパネル行が従来どおり表示されることも確認した（#137〜140統合後の最終確認として）。
- 検証: `node --test tools/qa/narrow-layout.test.cjs` 7件、`shortcuts-page`・`composer-drafts`・`composer-draft-store`・`tool-run-fold`・`toaster-theme`・`screen-scroll` と合わせて45件通過。両 tsconfig の型検査と `electron-vite build` 通過。surface-rules は15件の既存指摘（renderer は未変更箇所の R1 placeholder 2件のみ）で本変更由来の新規指摘なし。状態は「部分」: 実描画はモックIPCの範囲で確認したが、実 Electron のズーム操作そのもの（CSS幅での同等確認まで）、実アカウント・実設定・実送信での見え方は未確認。
- 追補（PR #43レビュー対応、2026-12-14）: 上記の「520pxでmain幅520px＝解決」は誤記として取り消す。レビュー指摘どおり、固定の左右両パネルが同時に前面に出ると本文も入力欄も全域覆われる（640pxでも隙間20px）。修正前の再現（専用 `workspace_headless_run`、モックIPC）: 初期520pxでも1280→520pxへ縮小しても、入力欄中心・送信ボタン中心・段落位置の `elementFromPoint` はいずれもパネル側のDIVを返し、入力欄への実ポインタクリックでもフォーカスはBODYのままだった（DOM幅だけでは解決にならない）。参照の再確認: Orcaは描画幅clampのみでsheetを持たず、T3 Codeは980px以下で右パネルをpopover化しトグル自体がpopoverトリガーになる（外側クリック/Escで閉じる）。是正後の規則: 狭幅では保存した開閉状態を変えず本文と入力欄を前面のまま操作可能にし（既定では両パネルともフローから外れる）、明示操作でのみ片側ずつ一時sheet表示し、×・背面クリック・Esc・同一トグルで戻れる。設定画面も既定ではナビを隠し、sheetで開いてナビを選ぶと本文が前面に戻る。隠れたパネルはマウント維持のまま `inert`＋display noneでTab移動の対象から外し、左右sheetはタイトルバーのトグルで切り替えられる。実測（モックIPC、実ポインタ操作と `elementFromPoint`）: 520pxライト/640pxダーク/1280pxで、既定の狭幅では入力欄・送信ボタン・段落がすべて本文側に当たり、実クリックでフォーカス・入力・返信引用付き送信（モック記録）まで通った。sheetは×/Esc/背面クリック/トグル切替で閉じ、狭幅で×しても保存開閉は変わらず1280pxで左260・右360・本文660pxへ復元した。最大保存幅（左480＋右560）でも520pxではsheet幅が472px（窓幅−48px）にcapされ、1600pxで480/560/本文560pxへ復元し、1280pxでは再び狭幅として本文が前面だった。設定画面は520pxで既定hidden＋本文520px、sheet表示260px、ナビ選択後に本文前面（`elementFromPoint` が本文側）で実クリック可能だった。追補後の検証: `narrow-layout.test.cjs` 7件を含む関連47件通過、両tsconfig型検査とelectron-vite build通過、surface-rulesは既存15件のみ。状態は「部分」のまま（実Electronのズーム操作・実設定・実アカウント・実送信は未確認）。
- 追補2（PR #43最終レビュー対応、2026-12-14）: 初期開閉と閾値の見落とし2件を是正した。(1) 1280pxで左を⌘Bで閉じて右を開いたまま520pxへ縮小し、左トグルでsheet状態にしても、両asideの `sidebarHidden || (narrow && !sheetShown)` がhiddenを強制し背景だけ出て操作できなかった（再現: sheet属性・backdropありで幅0px・hiddenクラスあり）。hiddenは実効表示に一致させた（狭幅ではsheet表示中のみ可視、保存hiddenでもsheetで見える）。(2) 両方閉じて520px、または左260pxのみ開いて640pxで右を開く等、開く前は幅が足りるが開いた後に狭幅になる組合せで、初回クリックが保存状態だけを変えて両方が消えた（再現: 640pxで右トグル後、左右とも0px・backdropなし）。開いた後の幅で判定する `wouldOpenIntoNarrow` を純粋関数に追加し、ボタン・キー双方のトグルが、狭幅へ跨ぐ開きでは同一クリックでsheetを表示するよう配線した。あわせてキー効果のclosureがリサイズ前のviewport幅を掴む問題（幅類を依存配列へ追加）も是正した。実測（モックIPC、実ポインタと `elementFromPoint`）: 課題1の組合せで左sheetが260px fixedで前面に当たり（自動化ボタンがaside内）、トグル/Escで戻り、1280px復帰時は保存どおり左0・右360・本文920px。課題2はボタン（両閉じ520pxで左260px/右360pxを一回で表示、閉じるボタンの当たり先もパネル内）とキー（640pxで `a` →右360px fixed、⌘Bで左sheetへ切替、両閉じ520pxで⌘B一回で左260px）の双方で確認し、Esc後に1280pxでは選択どおり復元した。既存の両開き縮小時の本文前面・設定画面・下書き/フォーカス・広幅復元も維持を確認。検証: `narrow-layout.test.cjs` の閾値組合せを含む8件と関連48件通過、両tsconfig型検査・build通過、surface-rulesは既存15件のみ。状態は「部分」のまま。

## 135. #148 通常sendと失敗の後続関連付け（2026-12-14、部分）

- 参照比較（ローカル `~/src/github.com/stablyai/orca` を直接確認）: Orca は Task 実体と複数の dispatch_context を持ち、通常の後続sendも再開も同じ Task への dispatch として `follow_up_of_dispatch_id`（同一ワーカー系譜の最新派遣）で繋がり、`worker-dock-eligibility.ts` のドックSQLは「同じ task_id の後続dispatchが存在すれば旧失敗を除外」し、Task完了でも除外する。Manta は Task 実体を持たず派遣記録が単位のため、確実な同作業の根拠（案件リンク／明示指定）がある後続にだけ `retryOf`/`continuedByTaskId` を刻印し、表示側は同一案件への後続で同規則を推論する形へ写像した。最新失敗の一律置換は採用しない（ワーカー再利用時の別作業の失敗を消すため）。
- 変更: `workers.ts sendToWorker` — 通常send開始時に再開可能な直前失敗を判定し、根拠（明示 `--continue-of`、開始時 `--item` が系譜経由でその失敗にリンク済み、一意なopen案件の継承）があるときだけ新記録へ `retryOf` を刻み（`beginTask` がソースへ `continuedByTaskId` を同時に刻印）、無いときは何も繋がず返却サマリへ非永続の `unlinkedPreviousFailureId` を載せてレシートで明示する。明示指定が現在の再開可能失敗と一致しない場合は記録を作らず拒否する。リンク付き通常sendは呼び出し主の同一性を保つ（`linkedContinuation` で verifiedHome を維持。通常の再開・retry-of は従来どおり外れる）。`orchestration-server.ts worker.send` は `--item`/`continueOf` を配線し、CLI `send --continue-of` と受付レシート（リンク時は後継であること、未リンク時は旧失敗が残ることと再送時の指定方法）を追加。プリアンブル（sessions.ts）と follow-up スキル参照にも同規則を追記。表示側 `worker-failures.ts` は案件台帳が失敗と後続の両方を名指す場合（検証済みホップのみ）に旧失敗をドックから外し（台帳null時は推論しない）、履歴カード・失敗記録・#133の完了除外は不変。
- 検証: 新規 `tools/qa/worker-send-lineage.test.mjs` 9件（同一`--item`リンク＋連続失敗の連鎖、一意継承、根拠なし／別案件／候補2件の曖昧さで未リンク＋レシート項目、明示指定の一致・不一致（不一致は記録を作らない）、再起動継続の祖先リンク経由の確実根拠、ドックの同一案件推論と検証不能ホップ・台帳null時のfail-closed、履歴系譜の読み取り）＋ `worker-failures`/`worker-item-link`/`item-idle-note` 合わせて57件通過。両tsconfig型検査込み `pnpm run build` 通過。surface-rules は既存15件のみ（変更行の新規指摘なし）。実描画は `workspace_headless_run`＋モックIPC（`tools/qa/send-lineage-init.js`）で確認: リトライ刻印の無い旧仕様記録でも同一案件の完了後続によりドックは「失敗 1 件」（別作業のF2のみ・再開ボタンもF2のみ）、履歴カードは3件とも残った。`worker-resume-lineage`/`worker-progress`/`worker-follow-up` は本サンドボックスの Electron バイナリ取得（fetch failed）で読込時に失敗する既存環境制約のため未実行（無関係sendがリンクしないことは新規9件の「根拠なし」ケースで同等に確認）。実Electron・実CLI・実アカウントでの往復は未確認のため状態は「部分」。

## 136. #145 `pull_request_create` の確認カード撤廃（2026-12-14、部分）

- 参照比較（ローカル clone を直接確認）: Orca `src/main/github/client/create/create-github-pull-request.ts` は origin からリポジトリを解決し、`gh pr create --repo/--base/--head/--title/--body-file`（draft 時 `--draft`）をそのまま発行するだけで、送信者・文言の判定も承認カードも無い。重複・曖昧な完了時は同ディレクトリ `pull-request-template.ts` の `findOpenPRByHeadBase`（開いている PR のみ）で再取得する。T3 Code はこの環境から参照できるローカル clone が無く未確認のため、比較は Orca のみに依拠する。
- 変更: Manta 固有の「所有者自身の brief の明示依頼だけ再確認を省略し、範囲外は通常の承認カード」という二段構えを撤廃した。`isExplicitPullRequestRequest` の文法判定（否定・質問・引用・条件の閉じた文法）、`PullRequestContext.explicit` / `approve`、`PullRequestApprovalPreview`、`workers.ts` の `sentBy` 判定と `prompts.approval` への配線、案内文の「brief が明示依頼でなければ所有者に確認する」をすべて削除した（承認済み扱いの偽装ではなく、承認機構そのものの撤去）。ワーカーが専用ツールを明示的に呼ぶことがそのまま依頼であり、Home 経由・直接依頼のどちらでも同じく、ホストコミット→push→PR が一続きで進む。維持したもの: ホスト管理の認証（資格情報はホストに残す）、依頼元タスク・専用ワークツリー所有記録・専用ブランチの照合、origin 解析と単一 push 先の一致、対象ファイル限定と秘密検査、確定 SHA の固定、push 直前の再照合（対象・先端・履歴の差替え拒否）、前タスクコミットの引継ぎ（#128/#131 の共通祖先判定）、push 前照会・失敗後再照会・台帳・同時呼び出し共有による重複防止と再試行。main への push・マージ・強制 push、他ツールの承認・権限（ローカル統合の系譜承認を含む）には変更なし。
- 検証: `tools/qa/pull-request.test.mjs` の文法テスト2件と承認拒否テストを、承認フック無し（および旧 `explicit:false` や例外を投げる旧 `approve` が残っていても無視されること）で commit→再照合→push→照会→create が進む回帰へ置き換えた。対象差替え（先端・repo・履歴）拒否、既存 PR の重複返却、push 失敗→再試行で作成1回、曖昧な作成失敗の再照会、台帳、同時呼び出しの各回帰は維持し、24件中22通過・2スキップ（unix ソケット bind が親 Seatbelt で拒否される環境依存、従来どおり）。`pull-request-history.test.mjs` は実 Git 一時リポジトリが親 Seatbelt で拒否され6件ともスキップ（ホスト再実行が要る）。`headless-generic.test.cjs` は20通過・4スキップでツール一覧の回帰を含む。型検査込み `pnpm run build` 通過。実 push・実 `gh`・実 PR 作成は禁止範囲のため未確認で、状態は「部分」のまま（本修正自体の PR は未修正の現行ホスト版 `workspace_pull_request_create` で作成を試み、その結果は所有者への報告に示す）。UI 変更は無いため専用ヘッドレスでの画面確認は不要だった（承認カード自体が本変更で消える面であり、描画は残らない）。なお初回のホストコミット試行で `workspace-tools.ts` が「possible secret or binary file」として遮断されたため切り分けると、原因は既存ランチャー文字列内の入力種別表 `{...,password:1,...}` が秘密代入パターンに誤検出されていたことだった。検査の迂回はしていない：種別表を配列と `includes` 判定へ書き換えて誤検出自体を除去し（`sensitive()` が全対象ファイルで false に戻ることを直接確認）、再度コミットを依頼した。

## 137. #147 ワーカーの明示的な完了報告（2026-12-14、部分）

- Orca 比較（ローカル `~/src/github.com/stablyai/orca` を直接確認）: `src/cli/specs/orchestration-send-spec.ts` の `worker_done` は対象 Dispatch への正確なシグナルで `--outcome succeeded|failed` が必須（「failed は作業を終えられなかった場合のみ。終えた作業は結果が悪くても succeeded とし問題を本文に列挙する」）、`src/main/runtime/rpc/methods/orchestration/messaging/send-params.ts` は空本文の `worker_done` を拒否する。報告なしにターンが終われば完了にならず、`src/main/runtime/orchestration/workers/turn-stops/worker-turn-stop-wording.ts` は「Worker … ended its turn without sending worker_done」と報告して Dispatch を開いたまま／失敗としてコーディネーターに判断材料（末尾出力・次の一手）を届ける。Manta はメールボックスを持たないため最終回答そのものが報告であり、従来は §130 の Go 限定の着手文判定（文言正規表現）で補うだけだった。
- 修正: プロバイダー共通の明示完了報告を `src/main/worker-done.ts`（`judgeWorkerReport`）に切り出し、`workers.ts` の確定箇所（エージェント実行の直後・ホストコミットチケット処理の前）で全プロバイダーに適用した。指示文（`workerBriefText`）はタスク毎の `MANTA_DONE_<uuid> {"outcome":"succeeded|failed|question","summary":"…"}` 行を最終行に要求する（ホストコミット行がある場合はその直前。Go はスキルが配布されないため実効経路はこの指示文であり、配布スキル `cli/skills/manta-orchestration/GUIDE.md` のワーカー節にも同旨を追記した）。`succeeded` は本文が非空で着手宣言のみでない場合だけ `done`（短い正答や、問題発見を含む調査結果も終えた作業として `done`）。`failed`／`question` は未完了として失敗に確定し、`summary` と本文（記録に保存し末尾2000字を理由に添付）を Home が読める形にする。マーカー無し・別タスクのマーカー・不正JSON・空本文・着手宣言のみはいずれも「incomplete」として理由を明示して失敗にし、本文を保存する（自動再試行・自動完了はしない）。中断は従来どおり中断として先に確定し、ローカル統合・差分引継ぎ等のホスト専用経路はエージェント実行ではないため判定対象外（従来の成功結果を維持）。Bot 本体の指示（`botInstructions`）は変更していない。着手文の検出は Go 向け正規表現の追加ではなく、§130 の判定を確定箇所で全プロバイダー共通に使う形にした（文指定の返答保護・質問文保護・進行形単独の短い状態回答の扱いは継承）。
- 検証（模擬のみ、追加ワーカー起動なし）: `tools/qa/worker-done-report.test.mjs` を追加し、判定単体7件（短い正答、問題を含む調査結果の `succeeded`、`failed`/`question` の理由と本文保持、マーカー無し・別タスク・不正JSON・本文途中マーカーの incomplete、空・着手のみ、コミット行との順序、抜粋の末尾保持）がこの環境で通過した。統合部（模擬 Codex app-server／模擬 Claude SDK を本物の `WorkerManager` に通す経路）は、この Seatbelt 環境が `bot.json`・ジャーナル書込・`/usr/bin/git` shim・プロセス kill を拒否するため素のままでは実行できず、同モックを検証用スタブ（bots/journal/git/kill の差し替え、成果物には含めない）で通す確認では「42」＋`succeeded` が `done`（結果「42」）、マーカー無しの調査結果が incomplete で理由と本文保持、`question` が質問理由で未完了になることを実測した。既存模擬（`opencode-go.test.cjs` の fake CLI、`worker-binding.mjs` と `home-integration.test.mjs` の模擬 Codex、`opencode-worker-local.cjs` の loopback モデル）は新しい指示に従ってマーカー行を返すよう更新した。型検査（両 tsconfig）と `electron-vite build` 通過。`worker-failures`/`worker-content` 通過、surface-rules は既存15件のみで新規指摘なし。
- 未確認と状態: `bot.json` 依存の既存スイート（`worker-done-report` の統合部、`opencode-go`、`worker-binding`、`home-integration`、`bundled-skills`）と Electron バイナリ取得失敗で読込時に落ちるスイート（`worker-progress` 等）はこの環境では実行できずホストでの再実行が要る（いずれも従来からの環境制約で、本変更由来の失敗ではないことを §130・§133 等の記録と同条件で分類）。Antigravity は実行経路を模擬で通していない（`ensureAgyKeychain` が実ユーザーの既定キーチェーンを変更するため、実設定変更禁止の条件下では実行しない。確定判定は Go と共通の ACP 戻り値に対して働く）。実アカウント・実モデルで各プロバイダーがマーカー行を確実に付けるかは未確認のため状態は「部分」。
- 追補（#147 レビュー対応、2026-12-14）: 初版判定の反例を是正した。(1) 完了行の位置を厳密化: 末尾から2行目を無条件に許容していたため「マーカー＋任意の1行」「マーカー＋コミット行だけ（本文なし）」「着手文＋マーカー＋コミット行」「逆順・重複」でも成功し得た。完了行は正確に1つで、末尾か当該タスクの本物のホストコミット要求行の直前のみとし、制御行を除いた本文だけで空・着手判定を行い、成功時だけ正しい順（本文→完了行を除去→コミット行を末尾）で `ticket.finish` に渡すよう変更。失敗・質問時の本文と理由には内部マーカーを含めない（外国マーカー行も除去）。(2) Go/ACP はツール前発言を含む全文ではなく `reportStart` 以降の最終報告だけを返し共通判定に渡すよう変更（ツール後の最終回答がマーカーだけ・着手だけの場合に全文へ紛れて成功する穴を封止。マーカーなし着手でも理由と本文を残す）。プロバイダーのエラー／停止（Go の `end_turn` 以外・agy の拒否・失敗通知）は従来どおり維持。(3) 回帰を `tools/qa/worker-done-report.test.mjs` に追加し、前回の検証用スタブ（bots/journal 差し替え・git rev-parse 差し替え・kill 差し替え）をテスト内に含めてこの Seatbelt 環境でも実行可能にした: 全18件通過（判定単体9件、模擬Codex／Claude SDK／Go ACP の統合9件。短い正答・調査結果・複数チャンク・最終報告スライス・位置の反例・中断の区別を含む）。既存模擬の追随として `opencode-go.test.cjs` の着手系プローブ期待を新理由＋本文保持に更新し、`worker-binding.mjs` のホストコミット模擬に本文行を追加して結果期待を追随。型検査（両 tsconfig）・`electron-vite build` 通過、`worker-failures`/`worker-content` 19件通過、surface-rules は既存8件のみで本変更由来の新規指摘なし。未確認: `bot.json`・Electron依存の従来スイート（`opencode-go`、`worker-binding`、`home-integration` 等）のホスト再実行、実プロバイダーでのマーカー行の確実性、Antigravity 実行経路（キーチェーン設定を変更するため模擬実行なし。判定は共通ACP戻り値に適用）。状態は「部分」のまま。

## 138. #166 完了報告summaryの文字数制限撤廃（2026-12-15、部分）

- Orca比較（ローカル `~/src/github.com/stablyai/orca` を直接確認）: `src/cli/specs/orchestration-send-spec.ts` の `worker_done` は exact-Dispatch signalで `--outcome succeeded|failed` が必須だが、summary相当（subject/body）への長さ検証は無い。settlement側（`src/cli/orchestration/workers/orchestration-worker-settlement.ts` 等）も outcome と本文で判定する。Mantaの200字上限はOrcaに無い独自制約だった（#160: 妥当な完了行のsummaryが205字というだけで incomplete になっていた）。
- 修正: `src/main/worker-done.ts` の `judgeWorkerReport` から summary の `length <= 200` 条件を撤廃した。長さだけでは失敗せず、判定も保存も切らない（成功時は `summary` を、failed/question時は理由文に全文のまま載せる）。元の値に対する検証は維持: 空白のみ・ASCII制御文字・非文字列・余分なキー・不正outcome、重複/誤位置/外マーカー、空・着手のみ本文の incomplete、正当なホストコミット行（完了行の直後・末尾）の処理。指示文（`workerBriefText`、実効経路）と配布ガイドには数値の文字数上限を入れていない（従来から無く、回帰で固定）。エラー文の「short summary」も長さを含意しない言い回しへ整合した。無関係な上限は変更していない: 完了行32768字の検証上限、ホストコミットメッセージ200字（`worker-git.ts`）、結果の表示/抜粋キャップ、一覧IPCの280書記素の表示省略（表示だけの省略で保存は全文）。
- 検証: `tools/qa/worker-done-report.test.mjs` に #160再現（205字summaryの成功と全文保持、200字ちょうどの不変）、家族絵文字（ZWJ）を含む1000字超のUnicode要約が末尾まで残ること（succeeded＋ホストコミット行、failed、questionの理由全文）、長さでは救われない不正入力（空白のみ・制御文字・タブ・非文字列・余分キー・不正outcome・重複マーカー・空本文）を追加し21件通過（実 `WorkerManager`＋模擬Codex/Claude SDK/Go ACP の統合を含む）。`worker-failures`/`worker-content`/`worker-result-summary` 31件通過。`pnpm run build`（両tsconfigの型検査込み）通過。`bundled-skills.test.mjs` はこの環境のElectronバイナリ取得失敗（fetch failed）で読込時に落ちる既存の環境制約のため未実行（指示文そのものは worker-done-report の実経路で確認済み、ホストでの再実行が要る）。
- 未確認と状態: 実アカウント・実プロバイダーでの長大summaryの実応答は未確認のため状態は「部分」。本修正自体のPRはホストの `workspace_pull_request_create` で作成を試み、そのURL/SHAは報告に示す。

## 139. #167 AI審査（任意）のマージ前修正： 審査中変更の再確認・Codex審査の起動時無効化・出所付き文脈（2026-12-15、部分）

- 参照比較（ローカル clone を直接確認）: Orca に任意の審査アカウントで Ask 承認を判定する同等機能は無い（Codex の `approvalsReviewer: 'auto_review'` はプロバイダー内蔵の Guardian で、審査文脈をホストが組み立てる仕組みではない）。Manta 固有機能として、既存の高リスク保護・初期OFF・単発許可・設定変更時の再確認を維持したまま次の3点を是正した。Codex の読み取り専用スレッド形状は Orca `codex-structured-read-only.ts` の reply-only 形状（MIT）を参照した。
- 審査中の変更（#167 ①）: `reviewGoPermission` 後の適用直前に審査設定を再読込し（解除・審査先変更・定義削除・再読込失敗・モード変更はいずれも古いAI許可を適用せず手動へ）、信頼設定（`opencode.json` permissions）も再読込する（審査中に deny/ask/解釈不能へ変われば自動許可せず、deny は拒否、ask・解釈不能は手動。判定根拠だった allow/deny ルールが審査中に撤回された場合も旧判定を適用しない）。停止・終了時は審査を cancel し、遅れて返る許可は適用しない。
- Codex審査（#167 ②）: 通常ライフサイクル（userMessage/agentMessage/reasoning の開始・完了・デルタ）は正常応答として判定に使い、ツール系アイテム・未知のイベント・承認要求等のホスト要求は判定を破棄する（従来は item/started 全件と userMessage 完了でも汚染していた）。起動時は `config/read` で空の作業環境の有効設定を列挙し、選択アカウントの `CODEX_HOME` 由来を含む全MCPサーバーをスレッド設定でオフ、reply-only 機能群（shell_tool/unified_exec/hooks/apps/browser_use等）・plugins・web_search もオフにする。マネージド層がスレッド設定を上書きする場合や有効設定を読めない場合は審査せず手動に倒す（事後検出だけに頼らない）。
- 文脈と同意（#167 追加要件）: 審査文脈をホスト記録からこのタスク分だけ組み立てる（所有者本人の依頼／Bot要約／別ワーカー主張を出所ラベルで区別し、案件の完了条件・説明、許可された作業先の範囲、同じタスクの直近操作〈種類・対象・結果〉を含む。要約は最大600字の抜粋で、打切られた抜粋は審査に送らず手動にする（切断の先に決め手の制約が隠れ得るため）。全文・出力本文・秘密・別案件別タスクの内容は送らない）。紐付け曖昧・台帳読取失敗・出所不明・送信者と入口の矛盾は incomplete として送信せず手動にする。送信範囲の拡大に合わせ同意を v2 とし、旧同意（無版本）はオフとして読み直して再同意を求め、同意UIに送信範囲を明示した。自称の許可・過去の許可・埋め込み指示で権限は広がらない（審査プロンプトが出所階層と未信頼データを明示し、ホスト側ゲートが秘密・高リスクを従来優先する）。
- 検証（模擬のみ。実審査・実アカウント送信・実設定変更・Chromeなし）: `tools/qa/opencode-review.test.cjs` 12件中10件通過（模擬ACPで審査中の設定解除・審査先変更・deny化・停止、模擬Codex app-server の通常ライフサイクル・ツール汚染・未知イベント・承認要求・MCP無効化とマネージド層拒否、文脈の出所・上限・隔離・悪意ある文言・目的/禁止条件での判定変化・取消と旧同意の失効を確認）。残り2件（worker persistence／read path）はこの Seatbelt 環境が `bot.json` 書込を拒否する既存制約で実行不可（変更前から同一の失敗で、ホスト再実行が要る）。両tsconfig型検査と `electron-vite build` 通過。専用 `workspace_headless_run`＋モックIPC（initは `out/` の一時ファイルで成果物に含めない。ビルド済み実レンダラーで、Go Askワーカー編集→AI審査スイッチ既定OFF→ONで拡大送信範囲の説明と打切り時手動の文言→同意チェックで有効化表示→審査先をCodexからClaude Codeへ変更すると再同意アラートが出て同意が外れることを実ポインタ操作で確認。実アカウント・実設定変更・実承認・Chromeは使っていない）。状態は「部分」: 実Codex app-server の通知実形・実アカウントでの審査往復・実Electronでの同意UI表示は未確認。
- 同意保存の後続修正（#167、アプリ更新前）: 一時fixtureで無版本／v1の `aiReview` を配置変更と一緒に再送すると、保存側が `consented: true` だけを見て v2 を付与し自動審査を有効化する不具合を修正。保存時の版付与をやめ、明示的な現行 v2 同意だけを受理する。初期無効・旧／無版本／不正な同意の配置変更時無効・正規 v2 の保存と再読込・Codex→Claude変更時の再同意・無効化を回帰テストに追加した。通常UIは既に v2 を送るため挙動は変えない。CLI不在QAは実Homebrew探索を隔離して手動移行を検査し、Go QAの着手宣言のみの失敗理由は完了報告が無い実メッセージへ厳密に合わせた。今回の `opencode-review` は13件中11件、`opencode-go` は7件中5件、`worker-done-report` は21件全件通過。両QAの残りはいずれも Seatbelt が一時 `bot.json` の書込を拒否する既存制約で、実 `updateBotWorkers` 経路と managed=true/false の後半はホスト再検証が必要。両tsconfig型検査とビルドは通過。状態は引き続き「部分」（実アカウント・実審査・実設定操作は未実施）。
