# 使用量の推移

画面下の「推移」で、今日を含む直近7日、30日、90日の履歴を表示します。日付は Mac の現地時間で集計します。グラフにポインタを重ねるとその日の CLI 別の値を読めます。表では日別とモデル別を切り替えられます。

## どの利用が含まれるか

- この機能の導入後、選択中の Bot とワーカーが Manta 経由で実行し、CLI が入力と出力を通知した分です。予約実行も含みます。現在の Bot で利用を許可しているアカウントだけを表示します。
- 同じアカウントの同じセッションを再開しても期間内のセッション数は1件です。複数のモデルを利用したセッションでは、各モデルの利用分を分けて表示します。
- Codex は現在のターンの各通知の直近値を使い、スレッドの累計が同じ通知を重ねて数えません。Claude Code は結果のモデル別の値を優先します。Antigravity と OpenCode Go は ACP の応答に消費量が含まれる場合に集計します。
- コンテキストの占有量、利用枠の使用率、子エージェントの進捗通知からトークン数を推測しません。途中で中断したり CLI が値を返さなかったりすると、実際の使用量より少なくなる場合があります。外部の CLI 履歴は読み込みません。
- Bot ごとの履歴データベースに、日時、アカウントとセッションのハッシュ、モデル、トークン内訳、推定額を記録します。集計用のテーブルに会話本文や認証情報は保存しません。

## 数字の読み方

処理トークンは通常入力、キャッシュの読み取りと書き込み、思考を含めた出力の合計です。K は千、M は百万、B は十億です。キャッシュ節約額は読み取り分を通常入力とした場合の差額で、書き込みや保管の料金は差し引いていません。

金額は米ドルでの API 換算です。CLI が報告する金額を優先し、単価から内訳を特定できない報告額は「内訳なし」にまとめます。金額の通知がなければ、モデル ID に対応する標準テキスト単価で計算します。単価不明の分はトークンのみ集計し、金額欄には「—」、一部だけ計算できた合計には「*」を表示します。

推定額には、定額プラン、優先処理、ツール利用料、割引、特別なキャッシュ保持時間などの契約条件は反映されません。標準のキャッシュ書き込み単価を使用し、長文料金の判定は CLI がまとめて報告する単位に依存します。記録後に料金表を変更しても以前の推定額は再計算しません。

### 単価の参照先

- [OpenAI の標準料金](https://developers.openai.com/api/docs/pricing) と [GPT-5.5](https://developers.openai.com/api/docs/models/gpt-5.5)、[GPT-5.4](https://developers.openai.com/api/docs/models/gpt-5.4)、[GPT-5.4 mini](https://developers.openai.com/api/docs/models/gpt-5.4-mini)、[GPT-5.3 Codex](https://developers.openai.com/api/docs/models/gpt-5.3-codex)、[GPT-5.2 Codex](https://developers.openai.com/api/docs/models/gpt-5.2-codex) のモデル別料金
- [Anthropic のモデル別料金とキャッシュ料金](https://platform.claude.com/docs/en/about-claude/pricing)
- [Gemini Developer API の標準料金](https://ai.google.dev/gemini-api/docs/pricing)
