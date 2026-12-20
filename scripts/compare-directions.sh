#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
out=dist/ConversationDirections
mkdir -p "$out"
frames=()
while IFS='|' read -r view id; do
  frames+=("$view")
  lazypencil render design.pen --node "$id" -o "$out/$view.png" >/dev/null
done <<'FRAMES'
A|n0c24d2fcba5d4552bee38b98885c9189
B|n673ff2edac9046868836ca4fbfcfc492
C|nfdb815f3c6a94598a1758168534dba21
D|n9dc3b4bf268045a6964e2ba2895dc6e4
reason|n75b782c819b9449b9f5c970e545fc7a9
chat|n8e383296aa284f3d97e8f0cc04037ef1
choose|n757359d50b1647a2abffb731cf5cf908
side|n65060e85a64a4f9786e27d3fc597ce33
answer|naa534ad5c1e74410976252dd3e0e0e37
updates|n03957013369e4902974643fad74e86c8
note|na79ff3313e344a63a814af5f7a5984c1
original|n75e6d9120df6451d8c21e4f75a83c98c
work|ndb6f0d62acdf4495847430a6ea4c88d3
answered-updates|nd0ecd6860e4e449494ab5cede13124c8
answered-note|nb4ef6fc9d8fe419fab49a935db5ad514
answered-original|ne18838fba9724fb2a8b6ab2ee18791ee
today|n2579a1f254a24f0bbfeab5ea4675c1f7
dispatch|n1259fd5747ee4ee8af49e8a8119b1df8
gitea|nea72a6f5253d46d5a69dd1b000ea1e79
meeting|nefe08f3536114a93afd2e8ee25f65f66
review|n96827324b17b4f458f11cef09a9355d9
history|nb7ede06938894e3d85becb93e45e5a2a
main|n31d129b23e8c421f88f2769b6eb6d5bf
requests|nce701bc612d9495a96ef0ed77ade0586
dismiss|n13a85c97722d41f7a5a26ec794ffc13c
draft|n3acae9077d3b4747b7679bb3197419c7
limited|n6e20fe9920ab46ce8c6d192d6931b635
stale|n5629f12786594f1b894fc8f0fa728eb3
share|n15324cfd13dc416bb8a8eb46e1aebec5
slack|naa75794caa2d446d94231e4ac04e4235
time|nc0de5abeb74c4833add0660ee99e476c
waiting|na38dd4ab9d434fe7b55e4730e0b224c1
approval|nb025856e211342a1be61a367d4f8681b
connect|nffc31c0cd586429cae1d779f5aac31bb
excluded|nc40ab39fc9bf45b8ae835379cc2a50f2
start|n9049c3d06cf7446ab5763cd7e1357108
quick|nb7687d60d64144c39c73694dfedbac9e
general|na4bde888a84444bb9e3b6a24f41094fb
quickmemo|nb9ab8b4634e74137a6f6d973774f76e9
memo|n56d9544f17354cfcbcd215642e2b1e48
recorded|nf29d584ae65847d5a4d1196934b3cc1f
resume|n81228c113527485fbf1e15192fee3ca7
saved|n04c803963bbb414ea65ec794029e5e9c
permit|nffa34a95c0f843a7a25f9525974e4dab
quickpermit|n3d1d02bfae934f0281d271eb34b71235
added|n7a3e0963273643ac9cd9148536e0361a
quickadded|n0da8804ead534b16a1b62d85bc1c385d
delivered|nf4226fe9fc2340dab264a28817bea46d
finished|nacb2c719d1184bc19ef0d4a369acac3b
schedule|nf2fa7e1bba054604a3cf7678a4ee3e0c
weekly|n09c9a3f3ab884e9280bbfae753440889
report|n5f99b7cfebdb44ef8fbaa86292387611
materials|n3436c0d3ad614ee38a1732415d8c986d
paused|nc37f567fcad041b1a6b40d9ee0bcf7f1
yacho|n4a939164ba9340c688366fe7f1cc61ac
mina|nda9b495073c34c2cb35ec4504566bb59
sora|n5ecd239731924b5fbeb2a09de4753447
runs|nfe0883612fa343f1bd4fb7a057f9fdce
minaChat|n56c1c8c2241848c580831e447e10e329
soraChat|nc84915b351914e8d9caf5625790058f5
FRAMES
cat > "$out/index.html" <<'HTML'
<!doctype html>
<html lang="ja">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Manta · 仕事を再開する画面の比較</title>
<style>
*{box-sizing:border-box}
body{background:#ecf3f3;color:#1b2d32;font:15px/1.6 -apple-system,sans-serif;margin:0}
main{max-width:1300px;margin:auto;padding:20px 28px 30px}
header,nav,.links{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
header{justify-content:space-between}
h1{font-size:19px;margin:0}
p{margin:10px 0 18px}
a{color:#146861;text-underline-offset:4px;font-weight:600}
nav a,.links a{display:block;text-decoration:none;padding:6px 14px;border-radius:8px}
a:hover,.links a:hover{background:white}
nav a[aria-current=true]{background:#106c65;color:#fff}
figure{margin:0}
.screen{position:relative}
img{display:block;width:100%;border-radius:13px;box-shadow:0 7px 30px #16373114}
.screen a{position:absolute;inset:var(--area);border-radius:6px}
.screen a:hover,.screen a:focus-visible{outline:2px solid #08796f;background:#00998813}
figcaption{padding-top:14px}
.links{margin:8px 0 12px;gap:14px}
.links a{background:#dfebeb}
small{color:#496167}
@media(max-width:660px){main{padding:15px}nav a,.links a{padding:5px 7px}body{font-size:14px}}
</style>
<main>
<header>
<h1>仕事に戻ったとき、何から見るか</h1>
<nav aria-label="設計案">
<a href="#A">A　会話</a><a href="#B">B　依頼</a><a href="#C">C　仕事のノート</a><a href="#D">D　前回からの更新</a>
</nav>
</header>
<p>ログイン画面の修正とエラー調査の途中で、週次報告をいつ、なぜ金曜に変えたか確かめる。</p>
<figure data-view="A" hidden>
<div class="screen">
<img src="A.png" alt="二つの発言を読み比べて、依頼した日と言い回しをたどる">
<a href="#B" aria-label="依頼の目次" style="--area:40% 82% 54% 1%"></a>
</div>
<figcaption>依頼したときの言葉がそのまま残る。変更が続くと、現在も有効な内容を判断するのに時間がかかる。</figcaption>
<div class="links"><a href="#reason">変更の理由に戻る</a><a href="#B">依頼の目次</a></div>
</figure>
<figure data-view="B" hidden>
<div class="screen">
<img src="B.png" alt="日付ごとに依頼と結果をまとめ、進行中と確認待ちを見分ける">
<a href="#A" aria-label="やり取りを読む" style="--area:60% 50% 33% 24%"></a>
</div>
<figcaption>何を頼んだか覚えていれば、やり取りをすぐ開ける。何度も変更した仕事は、どの依頼が有効かを確認する必要がある。</figcaption>
<div class="links"><a href="#A">やり取りを読む</a><a href="#C">週次報告の今の予定を見る</a></div>
</figure>
<figure data-view="C" hidden>
<div class="screen">
<img src="C.png" alt="週次報告の予定と、変更した理由と出典を一緒に読む">
<a href="#A" aria-label="経緯を原文で読む" style="--area:52% 29% 20% 22%"></a>
</div>
<figcaption>仕事が決まっていれば、現在の予定と根拠を一緒に読める。予定は実際の予約とつなぎ、過去の発言には日付と出典を付ける。</figcaption>
<div class="links"><a href="#A">経緯を原文で読む</a><a href="#D">前回からの更新を確認</a></div>
</figure>
<figure data-view="D">
<div class="screen">
<img src="D.png" alt="確認待ちのテストと週次報告の変更、進行中の調査を一画面で確認">
<a href="#A" aria-label="会話" style="--area:1% 49% 91% 45%"></a>
<a href="#B" aria-label="依頼" style="--area:1% 42% 91% 52%"></a>
<a href="#C" aria-label="週次報告のノートを開く" style="--area:48% 29% 42% 21%"></a>
<a href="#reason" aria-label="変更の理由" style="--area:48% 13% 45% 75%"></a>
<a href="#B" aria-label="依頼を見る" style="--area:62% 13% 31% 75%"></a>
</div>
<figcaption>席を離れた間の変更と、判断待ちの仕事を先に読む。未解決の確認事項は開封後も残す。</figcaption>
<div class="links"><a href="#reason">変更の理由</a><a href="#C">週次報告のノート</a><a href="#B">依頼を見る</a></div>
</figure>
<figure data-view="reason" hidden>
<div class="screen">
<img src="reason.png" alt="確認待ちのテストと週次報告の変更、進行中の調査を一画面で確認。変更の理由は元の発言から引用">
<a href="#A" aria-label="会話" style="--area:1% 49% 91% 45%"></a>
<a href="#B" aria-label="依頼" style="--area:1% 42% 91% 52%"></a>
<a href="#C" aria-label="週次報告のノートを開く" style="--area:48% 29% 42% 21%"></a>
<a href="#D" aria-label="理由を閉じる" style="--area:48% 13% 45% 75%"></a>
<a href="#A" aria-label="会話で読む" style="--area:59% 13% 35% 75%"></a>
<a href="#B" aria-label="依頼を見る" style="--area:71% 13% 22% 75%"></a>
</div>
<figcaption>理由だけならこの場で確認できる。経緯を確かめるときは原文へ、今の設定を確かめるときは仕事のノートへ移動する。</figcaption>
<div class="links"><a href="#D">理由を閉じる</a><a href="#A">会話で読む</a><a href="#C">週次報告のノート</a><a href="#B">依頼を見る</a></div>
</figure>
<p><a href="workday.html">今日の仕事・チャット・依頼と結果・スケジュールを試す →</a>　<a href="system.html">Bot ごとの統合案を見る</a></p>
<small>LazyPencil の比較用デモです。左右キーで案を切り替え、画像の下のリンクで移動できます。承認や送信は動作しません。</small>
</main>
<script>
const views = ['A', 'B', 'C', 'D']
function active() {
  const name = location.hash.slice(1)
  return views.includes(name) || name === 'reason' ? name : 'D'
}
function update() {
  const name = active()
  for (const fig of document.querySelectorAll('figure')) fig.hidden = fig.dataset.view !== name
  for (const link of document.querySelectorAll('nav a')) {
    link.setAttribute('aria-current', String(link.hash === '#' + (name === 'reason' ? 'D' : name)))
  }
}
document.addEventListener('keydown', event => {
  if (event.metaKey || event.altKey || event.ctrlKey || !['ArrowLeft','ArrowRight'].includes(event.key)) return
  const start = active() === 'reason' ? 'D' : active()
  const next = views.indexOf(start) + (event.key === 'ArrowLeft' ? -1 : 1)
  location.hash = views[(next + views.length) % views.length]
})
window.addEventListener('hashchange', update)
update()
</script>
</html>
HTML
python3 - "$out" "${frames[@]}" <<'PY'
import base64
import json
from pathlib import Path
import re
import sys
from zipfile import ZipFile, ZIP_DEFLATED

out = Path(sys.argv[1])
names = sys.argv[2:]

def image(name):
    data = (out / (name + ".png")).read_bytes()
    if not data.startswith(b"\x89PNG\r\n\x1a\n"):
        raise ValueError(f"Failed to render {name}.png")
    return "data:image/png;base64," + base64.b64encode(data).decode("ascii")

def bundle(page, template, group):
    html = template.read_text()
    html = re.sub(r'src="(?:\.\./dist/ConversationDirections/)?([\w-]+)\.png"',
                  lambda match: 'src="' + image(match[1]) + '"', html)
    if group:
        assets = {name: image(name) for name in group}
        assert "const frames = {}" in html
        html = html.replace("const frames = {}", "const frames = " + json.dumps(assets))
    if re.search(r'<img\b[^>]*\bsrc="(?!data:image/png;base64,)', html):
        raise ValueError(f"{page} still depends on an external image")
    (out / page).write_text(html)
    return html

bundle("index.html", out / "index.html", [])
bundle("system.html", Path("scripts/interaction.html"), names[names.index("chat"):names.index("today")])
workday = bundle("workday.html", Path("scripts/workday.html"), names[names.index("today"):])
standalone = re.sub(r'<a href="(?:system|index)\.html">[^<]+</a>', '', workday)
(out.parent / "Manta-workday.html").write_text(standalone)
with ZipFile(out.with_suffix(".zip"), "w", ZIP_DEFLATED) as archive:
    for page in ["workday.html", "system.html", "index.html"]:
        archive.write(out / page, out.name + "/" + page)
PY
echo "$PWD/$out/index.html"
echo "$PWD/dist/Manta-workday.html"
