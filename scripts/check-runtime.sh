#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
root=$(mktemp -d /tmp/manta.XXXXXXXX)
export MANTA_TEST_ROOT="$root" PATH="$root:$PATH"
cleanup() {
  pkill -f "^$root/home/MantaRuntime --manta-runtime $root/client$" || true
  rm -rf "$root"
}
trap cleanup EXIT
sources=()
for file in Sources/Manta/*.swift Sources/Manta/*/*.swift; do
  [[ "$file" == */MantaApp.swift ]] || sources+=("$file")
done
swiftc -D MANTA_PREVIEW -j 5 -parse-as-library -swift-version 5 -target "$(uname -m)-apple-macosx15.0" \
  "${sources[@]}" scripts/RuntimeProbe.swift -o "$root/client"
if command -v codex >/dev/null; then "$root/client" initialize "$(command -v codex)"; fi
cat > "$root/codex" <<'CLI'
#!/bin/bash
set -eu
read -r init
echo '{"id":1,"result":{}}'
read -r ready
read -r session
echo '{"id":2,"result":{"thread":{"id":"test"},"model":"gpt-5.4"}}'
read -r prompt
case "$prompt" in *'"effort":"high"'*) ;; *) exit 5 ;; esac
echo '{"id":3,"result":{"turn":{"id":"turn"}}}'
if [[ "$PWD" != */work ]]; then
echo '{"id":4,"method":"item/permissions/requestApproval","params":{"threadId":"test","permissions":{}}}'
read -r answer
fi
echo '{"method":"thread/tokenUsage/updated","params":{"threadId":"test","turnId":"turn","tokenUsage":{"last":{"inputTokens":100,"cachedInputTokens":40,"outputTokens":8},"total":{"totalTokens":108}}}}'
echo '{"method":"item/agentMessage/delta","params":{"threadId":"test","itemId":"a","delta":"done"}}'
echo '{"method":"turn/completed","params":{"threadId":"test","turn":{"status":"completed"}}}'
CLI
chmod 700 "$root/codex"
status=0
"$root/client" start || status=$?
[[ $status == 137 ]] || exit 1
cp "$root/client" "$root/new"
codesign --force --sign - --identifier manta.test.updated "$root/new"
mv "$root/new" "$root/client"
"$root/client" pending
sleep 2
! cmp -s "$root/client" "$root/home/MantaRuntime" || exit 1
"$root/client" approve
sleep 3
cmp "$root/client" "$root/home/MantaRuntime"
"$root/client" result
echo "Runtime survived client crash, resolved approval and updated while detached."
"$root/client" schedule
sleep 17
"$root/client" worker
echo "Scheduled worker finished once without a client."
