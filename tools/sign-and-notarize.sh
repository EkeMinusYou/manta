#!/bin/zsh
# Sign Manta.app with the owner's Developer ID, notarize, and staple.
#
# Why not electron-builder's built-in signing: it issues one codesign
# call per bundle item with a secure timestamp each, and a single
# dropped timestamp request ("A timestamp was expected but was not
# found") fails the whole build — observed twice on 2026-12-07 at
# different files, while isolated codesign+timestamp calls succeed
# 10/10. This script signs the same items with per-item retries.
#
# Prerequisites:
# - Run inside the owner's GUI login session (e.g. via herdr `hc run`),
#   NOT a plain SSH shell: the login keychain is locked over SSH and
#   codesign fails with errSecInternalComponent.
# - The app bundle was packaged unsigned-for-this-purpose first:
#     pnpm exec electron-builder --mac dir -c.mac.identity=- -c.mac.notarize=false
# - Notarization key at ~/.config/manta-signing/AuthKey_<id>.p8 (600).
set -u
cd "$(dirname "$0")/.."
APP=${1:-dist/mac-arm64/Manta.app}
IDENTITY="Developer ID Application: Yusuke Mineo (8KMDCBT7AD)"
ENT=build/entitlements.mac.plist
KEY="$HOME/.config/manta-signing/AuthKey_GHN96RFDWP.p8"
KEY_ID=GHN96RFDWP
ISSUER=7eff720a-694b-44c0-9efc-7286a671a03d

sign_one() {
  local target=$1; shift
  local attempt
  for attempt in 1 2 3 4 5; do
    if codesign --force --timestamp --options runtime --sign "$IDENTITY" "$@" "$target" 2>/tmp/manta-sign-err.txt; then
      return 0
    fi
    echo "retry $attempt for $target: $(tail -1 /tmp/manta-sign-err.txt)"
    sleep 2
  done
  echo "SIGN FAILED: $target"
  cat /tmp/manta-sign-err.txt
  return 1
}

echo "== signing files inside Frameworks (deepest first)"
find "$APP/Contents/Frameworks" -type f | sort -r | while read -r f; do
  sign_one "$f" || exit 1
done

echo "== signing Mach-O files inside app.asar.unpacked (e.g. the Claude Agent SDK's bundled claude binary)"
if [ -d "$APP/Contents/Resources/app.asar.unpacked" ]; then
  find "$APP/Contents/Resources/app.asar.unpacked" -type f | sort -r | while read -r f; do
    if file "$f" | grep -q "Mach-O"; then
      sign_one "$f" || exit 1
    fi
  done
fi

echo "== signing nested bundles"
find "$APP" -type d \( -name "*.app" -o -name "*.framework" -o -name "*.xpc" \) | sort -r | while read -r b; do
  [ "$b" = "$APP" ] && continue
  case "$b" in
    *.app) sign_one "$b" --entitlements "$ENT" || exit 1 ;;
    *) sign_one "$b" || exit 1 ;;
  esac
done

echo "== signing the app"
sign_one "$APP" --entitlements "$ENT" || exit 1
codesign --verify --deep --strict "$APP" || exit 1

echo "== notarizing"
ZIP=/tmp/Manta-notarize.zip
rm -f "$ZIP"
ditto -c -k --keepParent "$APP" "$ZIP"
xcrun notarytool submit "$ZIP" --key "$KEY" --key-id "$KEY_ID" --issuer "$ISSUER" --wait || exit 1
xcrun stapler staple "$APP" || exit 1
xcrun stapler validate "$APP" || exit 1
spctl --assess --type exec -vv "$APP"
echo "SIGNED+NOTARIZED OK"
