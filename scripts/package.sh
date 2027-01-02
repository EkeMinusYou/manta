#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
client_id=${MANTA_GITHUB_CLIENT_ID:-}
app_slug=${MANTA_GITHUB_APP_SLUG:-}
if [[ -n "$client_id" && ! "$client_id" =~ ^Iv[A-Za-z0-9.]{14,30}$ ]]; then
  echo "Expected the public Client ID of a GitHub App." >&2
  exit 1
fi
if [[ -n "$app_slug" && ( -z "$client_id" || ! "$app_slug" =~ ^[a-z0-9][a-z0-9-]{0,33}$ ) ]]; then
  echo "Supply a GitHub App slug and its public Client ID." >&2
  exit 1
fi
swift build -c release
bin=$(swift build -c release --show-bin-path)
app=dist/Manta.app
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources/Prism"
install -m 755 "$bin/Manta" "$app/Contents/MacOS/Manta"
ditto Sources/Manta/Conversation/AgentIcons "$app/Contents/Resources/AgentIcons"
install -m 644 Assets/Manta.icns "$app/Contents/Resources/Manta.icns"
install -m 644 Sources/Manta/Syntax/Prism/{prism.min.js,LICENSE} "$app/Contents/Resources/Prism/"
cat > "$app/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>Manta</string>
  <key>CFBundleIconFile</key><string>Manta.icns</string>
  <key>CFBundleIdentifier</key><string>com.ekeminusyou.manta</string>
  <key>CFBundleExecutable</key><string>Manta</string>
  <key>CFBundleVersion</key><string>54</string>
  <key>CFBundleShortVersionString</key><string>0.8.41</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleDevelopmentRegion</key><string>ja</string>
  <key>LSMinimumSystemVersion</key><string>15.0</string>
  <key>LSMultipleInstancesProhibited</key><true/>
  <key>NSPrincipalClass</key><string>NSApplication</string>
</dict>
</plist>
PLIST
if [[ -n "$client_id" ]]; then
  plutil -insert MantaGitHubClientID -string "$client_id" "$app/Contents/Info.plist"
fi
if [[ -n "$app_slug" ]]; then
  plutil -insert MantaGitHubAppSlug -string "$app_slug" "$app/Contents/Info.plist"
fi
plutil -lint "$app/Contents/Info.plist"
codesign --force --sign - "$app"
codesign --verify --strict "$app"
ditto -c -k --keepParent "$app" dist/Manta.zip
