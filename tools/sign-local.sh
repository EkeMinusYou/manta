#!/bin/zsh
# Sign Manta.app with the owner's Developer ID — WITHOUT notarization.
#
# The everyday ship path (owner decision 2026-12-07): the app runs only
# on the owner's own Mac, built and copied locally, so the quarantine /
# Gatekeeper path that notarization serves never applies. What must NOT
# be given up is the stable Developer ID identity: the Keychain ACL for
# the Claude credential read is bound to the designated requirement, and
# ad-hoc signing would change the app's identity per build and risk
# re-prompts or silent denials. Signing with --timestamp=none keeps each
# codesign call local (no TSA round trips), so the whole pass takes
# seconds instead of minutes.
#
# tools/sign-and-notarize.sh remains the milestone path (distribution,
# or if automatic updates are adopted).
#
# Prerequisites: same as sign-and-notarize.sh minus the notary key —
# run inside the owner's GUI login session (herdr `hc run`), with the
# bundle packaged identity-free first:
#   pnpm exec electron-builder --mac dir -c.mac.identity=- -c.mac.notarize=false
set -u
cd "$(dirname "$0")/.."
APP=${1:-dist/mac-arm64/Manta.app}
IDENTITY="Developer ID Application: Yusuke Mineo (8KMDCBT7AD)"
ENT=build/entitlements.mac.plist

sign_one() {
  local target=$1; shift
  local attempt
  for attempt in 1 2 3; do
    if codesign --force --timestamp=none --options runtime --sign "$IDENTITY" "$@" "$target" 2>/tmp/manta-sign-err.txt; then
      return 0
    fi
    echo "retry $attempt for $target: $(tail -1 /tmp/manta-sign-err.txt)"
    sleep 1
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
echo "SIGNED (local, no notarization) OK"
