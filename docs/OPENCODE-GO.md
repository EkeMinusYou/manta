# Manta で OpenCode Go を使う

対象は OpenCode CLI **v2**。macOS の v2.5.1 で確認した。Manta は CLI の ACP を使い、OpenCode の推論 API を直接呼ばない。

1. [Go の公式案内](https://opencode.ai/docs/console/go/)で、契約中のワークスペース、キーの利用対象、モデルごとの地域・プライバシー制限を確認する。追加の従量課金を避けたい場合は、上限超過時の **Use balance** をオフにする。Manta は Console の設定を変更しない。初回の Bot 起動でも利用枠を消費し得る。
2. ターミナルで `opencode --version` を確認する。未導入なら `brew install opencode-v2`。必要なら Manta のエージェント設定でコマンドの絶対パスを指定する。動作確認に使ったパスは `/opt/homebrew/bin/opencode`。
3. Bots の ＋ → 新規ボット → エージェントで **OpenCode Go** を選ぶ。既定の「通常の OpenCode」は、この Mac で CLI が使用中のログインとセッション保存先を共有する。既存のログインが使えれば再入力は不要。別のログインを使う場合は「新しい専用アカウント」または登録済みの専用アカウントを選ぶ。以前の専用アカウントはそのまま使える。
4. モデルを選んで作成する。既定は `opencode-go/kimi-k3`。新しい専用アカウントではログイン前の候補、既存の保存先では CLI が列挙した Go モデルを表示する。
5. 未ログインなら Bot のログイン欄、または「設定」→「アカウント」で対象を確認。「コマンドをコピー」を押してターミナルで実行する。保存先を指定した `opencode auth login --standalone` が起動する。**OpenCode → OpenCode account** を選択して CLI の案内どおりブラウザで Go 契約先にログインし、Manta で「認証を再確認」を押す。Console に接続済みでも Go モデルが見つからないときはワークスペース、契約、通信を確認する。
6. **API キー入力は任意**。既存の Go キーを登録する場合だけ「キー用コマンドをコピー（任意）」で `opencode auth login opencode-go --standalone` を実行し、キーは CLI の対話欄だけに入力する。コマンドやチャットに貼り付けない。ログイン状態は認証方式とモデルの確認であり、有効期限や残量の保証はない。
7. 会話欄のモデルを選んで送信する。操作は Ask 固定で、必要な許可は都度確認する。停止後も同じ会話から続けられる。プロジェクト作業には Bot にプロジェクトを紐付け、既定ワーカーか OpenCode Go のアカウント・モデルを指定したワーカーを使う。

## 保管場所と制約

- 通常環境は Manta 起動時の HOME、絶対パスの XDG 各変数と OPENCODE_DB を使う。ターミナル独自の環境設定はアプリから見えない場合がある。Bot の指示は Bot フォルダに置く。通常環境の CLI 側でログイン先を変更すると共有中の Bot にも影響する。
- 専用アカウントは `~/.manta/accounts/opencode-go/<名前>/`。CLI が専用のデータ領域に認証情報とセッションを保管する。Manta はキーを受け取らず、別のコピーを作らない。同じアカウントを選んだ Bot はログインを共有する。
- [v2 の設定](https://opencode.ai/docs/config/)でプロバイダーを Go に限定する。選択を確認できない場合は送信を止める。利用できないモデルは会話のモデル欄から変更する。Manta では Go の残量を表示しない。CLI が初回に Go 内の別モデルを補助処理に使うことがある。保存先を切り替えたら会話のプロバイダーセッションを新しくし、ワーカーも新規に開始する。
- [v2 の権限](https://opencode.ai/docs/permissions/)を使い、追加の起動引数・プロジェクト内の OpenCode 設定・暗黙のプロジェクト指示読み込みを無効にする。必要なプロジェクト指示は依頼文で明示する。アカウント分離は OS のファイルアクセス制限ではない。許可するコマンドと読み取り先を確認する。

## 開発用の検証

`npm run build` → `node --test tools/qa/opencode-go.test.cjs` → `node tools/qa/opencode-screen.cjs`。前者のテストは一時 HOME の模擬 CLI、後者は専用 Chromium Headless Shell と模擬 IPC を使う。後者の画像は `out/opencode-go.png` と `out/opencode-login.png`。
