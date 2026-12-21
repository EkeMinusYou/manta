#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
swift build -c release
bin=$(swift build -c release --show-bin-path)
app=dist/Manta.app
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
install -m 755 "$bin/Manta" "$app/Contents/MacOS/Manta"
install -m 644 Assets/Manta.icns "$app/Contents/Resources/Manta.icns"
cat > "$app/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>Manta</string>
  <key>CFBundleIconFile</key><string>Manta.icns</string>
  <key>CFBundleIdentifier</key><string>com.ekeminusyou.manta</string>
  <key>CFBundleExecutable</key><string>Manta</string>
  <key>CFBundleVersion</key><string>10</string>
  <key>CFBundleShortVersionString</key><string>0.7.1</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleDevelopmentRegion</key><string>ja</string>
  <key>LSMinimumSystemVersion</key><string>15.0</string>
  <key>LSMultipleInstancesProhibited</key><true/>
  <key>NSPrincipalClass</key><string>NSApplication</string>
</dict>
</plist>
PLIST
plutil -lint "$app/Contents/Info.plist"
codesign --force --sign - "$app"
codesign --verify --strict "$app"
ditto -c -k --keepParent "$app" dist/Manta.zip
