#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
for tool in lazypencil magick; do
  command -v "$tool" >/dev/null || { echo "$tool is required" >&2; exit 1; }
done

previews=.build/previews
out=$previews/comparison
mkdir -p "$out"
./scripts/preview.sh
cat > "$out/index.html" <<'HTML'
<!doctype html>
<html lang="ja">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Manta · LazyPencil と SwiftUI の比較</title>
<style>
body {margin:0 auto;max-width:1700px;font:14px/1.55 -apple-system,sans-serif;background:#f2f7f7;color:#1b2d32}
main {padding:2vw}
h1 {font-size:24px;margin:0}
h2 {font-size:18px;margin:0 0 14px}
section {border-top:1px solid #cadadb;padding:24px 0}
p,figcaption,small {color:#536b71;font-weight:500}
nav {display:flex;gap:6px 18px;flex-wrap:wrap;margin:16px 0 24px}
a,summary {color:#08796f;text-underline-offset:3px;cursor:pointer}
figure {margin:0;min-width:0}
figcaption {margin-bottom:8px}
.pair {display:grid;grid-template-columns:1fr 1fr;gap:20px}
details {margin:16px 0 0}
img {display:block;max-width:100%;height:auto}
figure img {border-radius:10px;box-shadow:0 0 0 1px #d8e3e4}
.mix {position:relative;margin-top:12px;max-width:100%;background:white}
.mix img+img {position:absolute;inset:0;opacity:var(--opacity,.5)}
input {width:min(70vw,360px);vertical-align:middle;margin:16px;accent-color:#08796f}
@media (max-width:720px) {.pair{grid-template-columns:1fr}main{padding:18px}}
</style>
<main>
<h1>Manta · 画面の比較</h1>
<p>左が LazyPencil、右が SwiftUI の静止画です。画像を開くと原寸で確認できます。重ねて見るときはスライダーを動かしてください。</p>
<p>会話と設定は架空のデータです。macOS の書体やアイコン、日時、入力中の枠、ボタンの有効状態などに差があります。記憶と自動化はウィンドウ右端のパネルを切り出しています。</p>
<nav>
HTML
printf 'screen\tsize\tchanged_pixels\ttotal_pixels\n' > "$out/metrics.tsv"
: > "$out/sections.html"
while IFS='|' read -r name node title; do
  reference="$out/$name-design.png"
  native="$out/$name-swift.png"
  lazypencil render design.pen --node "$node" -o "$reference" >/dev/null
  if [[ $name == memory || $name == schedules ]]; then
    magick "$previews/$name.png" -gravity northeast -crop 340x820+0+0 +repage "$native"
  elif [[ $name == usage-large ]]; then
    magick "$previews/$name.png" -gravity south -crop 860x36+0+0 +repage "$native"
  else
    cp "$previews/$name.png" "$native"
  fi

  geometry=$(magick identify -format '%wx%h' "$reference")
  for file in "$reference" "$native"; do
    [[ $(magick identify -format '%wx%h' "$file") == "$geometry" ]] ||
      { echo "$file dimensions differ from $geometry" >&2; exit 1; }
    [[ $(magick "$file" -format '%k' info:) -gt 1 ]] ||
      { echo "Empty image $file" >&2; exit 1; }
  done
  changed=$(magick "$reference" "$native" -background white -alpha remove -alpha off \
    -compose difference -composite -separate -evaluate-sequence max -threshold 0 \
    -write "$out/$name-diff.png" -precision 12 -format '%[fx:round(mean*w*h)]' info:)
  width=$(magick identify -format '%w' "$reference")
  height=$(magick identify -format '%h' "$reference")
  printf '%s\t%s\t%s\t%s\n' "$name" "$geometry" "$changed" "$((width*height))" >> "$out/metrics.tsv"
  printf '<a href="#%s">%s</a>\n' "$name" "$title" >> "$out/index.html"
  cat >> "$out/sections.html" <<HTML
<section id="$name">
<h2>${title}　<small>$geometry</small></h2>
<div class="pair">
<figure><figcaption>LazyPencil</figcaption><a href="$name-design.png"><img src="$name-design.png" alt="$title の設計"></a></figure>
<figure><figcaption>SwiftUI</figcaption><a href="$name-swift.png"><img src="$name-swift.png" alt="$title の実装"></a></figure>
</div>
<details><summary>重ねて見る</summary>
<label>LazyPencil<input type="range" min="0" max="100" value="50" aria-label="$title の実装の不透明度"
  oninput="this.closest('details').querySelector('.mix').style.setProperty('--opacity',this.value/100)">SwiftUI</label>
<a href="$name-diff.png">差分を見る（白が異なる画素）</a>
<div class="mix" style="width:${width}px">
<img src="$name-design.png" alt=""><img src="$name-swift.png" alt="$title の比較">
</div></details></section>
HTML
done <<'FRAMES'
profile-switcher|nc60a7922427746ceae28599cd8baf660|プロフィールを切り替える
profile-create|n0ee6aff4d67546d0a5bbd5e1000b858c|仕事用のプロフィールを追加
profile-recovery|nbacba5bd58874870984e34523a98142f|保存先を復旧する・別のプロフィールを開く
profile-settings|nd231a3f502734c41a72c3323abc75b71|メイン担当と共有ノート
profile-assign|nd836a05af7864f6d900614d5847c2b20|担当 Bot を選択
profile-approval|n55c14a6eef3646c4a465d49b1c26cafe|専門 Bot への依頼文を確認
profile-progress|nbb7c1f9a277d4e38b259b560a079ea09|並行する Bot とワーカー
profile-standalone|n058d1bdd643c42e4bffe01a8cb4de7ed|ワーカー専用フォルダ
desk-today|n2579a1f254a24f0bbfeab5ea4675c1f7|今日
desk-chat|n9049c3d06cf7446ab5763cd7e1357108|チャット
desk-handoff|nffa34a95c0f843a7a25f9525974e4dab|チャットから依頼
desk-requests|nce701bc612d9495a96ef0ed77ade0586|依頼と結果
desk-result|n5f99b7cfebdb44ef8fbaa86292387611|実行時の担当と結果
desk-schedules|nf2fa7e1bba054604a3cf7678a4ee3e0c|スケジュール
desk-confirmed|n56c1c8c2241848c580831e447e10e329|会話から予約を開く
desk-schedule|n09c9a3f3ab884e9280bbfae753440889|予約の詳細
desk-profile|nda9b495073c34c2cb35ec4504566bb59|Bot の担当と記憶
desk-services|nffc31c0cd586429cae1d779f5aac31bb|サービス連携
desk-github|n55edeca52c3b48cea23958a1f908b807|GitHub のアカウント全体
desk-github-selected|n12942288766b447c92fabb141e152384|GitHub のリポジトリ指定
desk-github-setup|n9db5fe5ba0ec43f6b1ad97f2c427bb68|GitHub App の初回設定
desk-github-shared|n1ecfe280fe6041eb818a5c82743b9cac|GitHub App を登録済みの配布版
desk-github-code|n21e916cbe22441a6b03a3d43da25834d|GitHub のデバイス認証
desk-github-linked|n838968a7135f47bf8e7c5b41c950f94a|GitHub の OAuth 認証済み
desk-github-token|n713161ac24084bb5a580e1c28c99dbde|GitHub のトークン入力
desk-review|n96827324b17b4f458f11cef09a9355d9|レビューと関連する仕事
desk-gitea|nea72a6f5253d46d5a69dd1b000ea1e79|Gitea のレビュー
desk-meeting|nefe08f3536114a93afd2e8ee25f65f66|予定の詳細
desk-mention|naa75794caa2d446d94231e4ac04e4235|返信の候補
desk-waiting|na38dd4ab9d434fe7b55e4730e0b224c1|相手待ち
conversation|n06e22714dbad45e888c8b3a1c3342ff7|会話と並行作業
syntax-light|nf1cc8d531bf641b6a5562287bdb71ecd|会話のコード · ライト
syntax-dark|na32c5fe6c2c948c29c21fcd52114480c|会話のコード · 狭幅ダーク
reading-width|n4a2a956ac7db4e8ba43e69834ce9ce19|読み幅の微調整
wide-usage|n80d86f2944fe430ba03f92fe42e6b8bf|広い画面と使用量
usage-detail|n0fa48e6bd56f4f01b9380f510361d699|使用量の内訳
usage-report|nfef9ce4ff10d4112b6703d2b36dad38d|使用量の推移
usage-groups|n99cbd41d8adb4198bf2551b2d9b973e4|モデル別の内訳
usage-large|nb469c5fb52eb4d60acecd139e31968c8|最小幅での使用量
folded-log|nb5a781a0f2804542a442924f9242f121|長い貼り付け
quote|ne3a372311aaa4bbbbb57b57d35d6afde|引用して返信
settings|n2971ba6caf2d49238493b8e15164c2a5|Bot の設定
settings-agents|n43d60486963449b6b9840e7ae55c016a|会話とワーカー
settings-projects|n2436a27d818c410eb266669d41ca2fb2|担当するフォルダ
settings-memory|n5867dd4205d44288b2a571687b47dea3|記憶の設定
cleanup|n3b2fd8842e554ad391a1c0078c43846a|作業領域の整理
accounts|n3c64c34c0215406f9ed8938e568b5283|アカウント
projects|n21e538f18dd34ec48236c4ff77a94a15|プロジェクト
appearance|ne1039b7ef46d45928c9bdc6e96f18bd9|外観・テーマ
appearance-chat|n2f56320d2de94ed29641756186584908|外観・会話
appearance-sidebar|ne53b437193da4c228613a647cc081a45|外観・サイドバー
new-bot-filled|n243b90e2043c45a49b37acad3046f602|新しい Bot
memory|neda9bb3ab0814ac3a39bc909229d2195|人格と記憶
edit-note|n0456f7246ca44959a8789a163edc6e14|記憶を編集
schedules|nd1f706a45d874531b022811510fbe0c8|自動化
edit-schedule|n08b0fd2dbec149c983a9945c4adc957a|予約を編集
menu-accounts|naa8e12be6cc04c8d89d65f0ec6a7203c|アカウントの選択
menu-permissions|nac3608fd69db4856a86365cd4ce40d2f|実行権限の選択
menu-projects|nc66ebef444ac44c486a3d507e93892e8|予約の作業先
menu-memory|nc0537b8a1a654d6ba6931d0a6bcf6e90|記憶の操作
menu-calendar|n64bd26054cb04d0889768710ba6aad18|開始日時の選択
approval-prompt|n371b746695fe4d1fb02050d438025b8f|承認と入力欄
approval-short|n05914cd31fe244209ef931adb20496e4|最小幅の承認と入力欄
search|n9df0429529fe4c788b52e10405dc0a22|履歴を検索
outline|nb6c440bf274646abb0b126e60a8acf5f|依頼の目次
picker|na229379c34ee4e9cb78c91d9a2c4dcf7|ワーカーへの依頼
FRAMES
{
  echo '</nav>'
  cat "$out/sections.html"
  echo '</main></html>'
} >> "$out/index.html"
echo "$PWD/$out/index.html"
