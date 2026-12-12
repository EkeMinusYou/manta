# Manta で OpenCode Go を使う

対象は OpenCode CLI **v2**。macOS の v2.5.1 で確認した。Manta は CLI の ACP を使い、OpenCode の推論 API を直接呼ばない。

1. [Go の公式案内](https://opencode.ai/docs/console/go/)で、契約中のワークスペース、キーの利用対象、モデルごとの地域・プライバシー制限を確認する。追加の従量課金を避けたい場合は、上限超過時の **Use balance** をオフにする。Manta は Console の設定を変更しない。初回の Bot 起動でも利用枠を消費し得る。
2. ターミナルで `opencode --version` を確認する。未導入なら `brew install opencode-v2`。必要なら Manta のエージェント設定でコマンドの絶対パスを指定する。動作確認に使ったパスは `/opt/homebrew/bin/opencode`。
3. Bots の ＋ → 新規ボット → エージェントで **OpenCode Go** を選ぶ。モデルを選び、新規ログインか既存の Go アカウントを指定して作成する。未指定時は `opencode-go/kimi-k3`。新規ログイン時は代表的なモデルを表示し、認証後は CLI が列挙する Go モデルを使う。
4. 新規の場合はログイン欄の「コマンドをコピー」を押し、ターミナルで実行する。これはそのアカウント専用の HOME と XDG パスを設定して `opencode auth login opencode-go --standalone` を実行するコマンド。**キーは CLI が対話式に求めたときだけ入力する**。コマンドへの追記、チャットへの貼り付け、環境変数への登録は不要。通常のシェルで単にログインすると別の保存先になる。
5. Manta のアカウントで再度ログインを押し、状態を確認する。ログイン済みは CLI が認証情報を保持しているという意味で、残量やキーの有効性は推論で検証していない。再認証も同じコマンドを使う。
6. 会話欄のモデルを選んで送信する。操作は Ask 固定で、必要な許可は都度確認する。停止後も同じ会話から続けられる。プロジェクト作業には Bot にプロジェクトを紐付け、既定ワーカーか OpenCode Go のアカウント・モデルを指定したワーカーを使う。

## 保管場所と制約

- アカウントは `~/.manta/accounts/opencode-go/<名前>/`。CLI が専用のデータ領域に認証情報とセッションを保管する。Manta はキーを受け取らず、別のコピーを作らない。同じアカウントを選んだ Bot はログインを共有する。
- [v2 の設定](https://opencode.ai/docs/config/)でプロバイダーを Go に限定する。選択を確認できない場合は送信を止める。利用できないモデルは会話のモデル欄から変更する。Manta では Go の残量を表示しない。
- [v2 の権限](https://opencode.ai/docs/permissions/)を使い、追加の起動引数・プロジェクト内の OpenCode 設定・暗黙のプロジェクト指示読み込みを無効にする。必要なプロジェクト指示は依頼文で明示する。アカウント分離は OS のファイルアクセス制限ではない。許可するコマンドと読み取り先を確認する。

## 開発用の検証

`npm run build` → `node --test tools/qa/opencode-go.test.cjs` → `node tools/qa/opencode-screen.cjs`。前者のテストは一時 HOME の模擬 CLI、後者は専用 Chromium Headless Shell と模擬 IPC を使う。後者の画像は `out/opencode-go.png` と `out/opencode-login.png`。
