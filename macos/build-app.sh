#!/usr/bin/env bash
# Build OpenStudio.app (release, arm64), ad-hoc sign it, optionally install to /Applications.
# Usage: ./build-app.sh [--install]
set -euo pipefail

cd "$(dirname "$0")"
ROOT="$PWD"
APP_NAME="OpenStudio"
BUNDLE_ID="com.rig.openstudio"
VERSION="0.1.0"
BUILD_NUMBER="1"
DIST="$ROOT/dist"
APP="$DIST/$APP_NAME.app"
INSTALL=0

for arg in "$@"; do
  case "$arg" in
    --install) INSTALL=1 ;;
    -h|--help) sed -n '2,3p' "$0"; exit 0 ;;
    *) echo "unknown argument: $arg" >&2; exit 2 ;;
  esac
done

echo "==> swift build -c release (arm64)"
swift build -c release --arch arm64 --disable-sandbox 2>&1 | tail -5
BIN="$(swift build -c release --arch arm64 --disable-sandbox --show-bin-path)/$APP_NAME"
[ -x "$BIN" ] || { echo "binary not found at $BIN" >&2; exit 1; }

echo "==> assembling $APP"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp "$BIN" "$APP/Contents/MacOS/$APP_NAME"

cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key><string>en</string>
  <key>CFBundleExecutable</key><string>$APP_NAME</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>CFBundleIdentifier</key><string>$BUNDLE_ID</string>
  <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
  <key>CFBundleName</key><string>$APP_NAME</string>
  <key>CFBundleDisplayName</key><string>$APP_NAME</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>$VERSION</string>
  <key>CFBundleVersion</key><string>$BUILD_NUMBER</string>
  <key>LSMinimumSystemVersion</key><string>14.0</string>
  <key>LSApplicationCategoryType</key><string>public.app-category.video</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSPrincipalClass</key><string>NSApplication</string>
  <key>NSSupportsAutomaticTermination</key><false/>
  <key>NSSupportsSuddenTermination</key><false/>
  <key>NSHumanReadableCopyright</key><string>OpenStudio, MIT licensed</string>
  <key>NSMicrophoneUsageDescription</key><string>OpenStudio web pages may record audio when you ask them to.</string>
  <key>NSCameraUsageDescription</key><string>OpenStudio web pages may use the camera when you ask them to.</string>
  <key>NSAppTransportSecurity</key>
  <dict>
    <key>NSAllowsArbitraryLoads</key><true/>
    <key>NSAllowsArbitraryLoadsInWebContent</key><true/>
    <key>NSAllowsLocalNetworking</key><true/>
  </dict>
</dict>
</plist>
PLIST
printf 'APPL????' > "$APP/Contents/PkgInfo"

echo "==> generating AppIcon.icns"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
swiftc -O -o "$TMP/make-icon" scripts/make-icon.swift
# Writes the .icns container directly (iconutil is unreliable in sandboxed shells).
"$TMP/make-icon" "$APP/Contents/Resources/AppIcon.icns"

echo "==> ad-hoc signing"
plutil -lint "$APP/Contents/Info.plist" >/dev/null
codesign --force --deep --sign - "$APP"
codesign --verify --deep --strict "$APP"

FINAL="$APP"
if [ "$INSTALL" -eq 1 ]; then
  DEST="/Applications/$APP_NAME.app"
  echo "==> installing to $DEST"
  osascript -e "tell application \"$APP_NAME\" to quit" >/dev/null 2>&1 || true
  pkill -x "$APP_NAME" >/dev/null 2>&1 || true
  rm -rf "$DEST"
  ditto "$APP" "$DEST"
  codesign --verify --deep --strict "$DEST"
  FINAL="$DEST"
fi

echo "APP_PATH=$FINAL"
