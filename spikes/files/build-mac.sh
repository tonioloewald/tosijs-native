#!/bin/bash
# Builds the macOS app with swiftc and signs it ad hoc.
#   ./build-mac.sh                 no entitlements (a direct build, not sandboxed)
#   ENTITLEMENTS=sandbox ./build-mac.sh   App Sandbox (not a restricted entitlement)
#   ENTITLEMENTS=icloud ./build-mac.sh    the iCloud entitlements, with no provisioning profile
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
NAME="${ENTITLEMENTS:-plain}"
APP="$HERE/build/mac-$NAME/Spike.app"
rm -rf "$APP"; mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
xcrun swiftc -target arm64-apple-macos14.0 -swift-version 5 -Onone -module-name FilesSpike \
  "$HERE/Core.swift" "$HERE/mac/main.swift" -o "$APP/Contents/MacOS/Spike"
cp -R "$HERE/web" "$APP/Contents/Resources/web"
cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleExecutable</key><string>Spike</string>
  <key>CFBundleIdentifier</key><string>net.tosijs.spike.files</string>
  <key>CFBundleName</key><string>Files Spike</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>0.0.0</string>
  <key>CFBundleVersion</key><string>0.0.0</string>
  <key>LSMinimumSystemVersion</key><string>14.0</string>
  <key>LSUIElement</key><true/>
  <key>NSUbiquitousContainers</key>
  <dict>
    <key>iCloud.net.tosijs.spike.files</key>
    <dict>
      <key>NSUbiquitousContainerIsDocumentScopePublic</key><true/>
      <key>NSUbiquitousContainerName</key><string>Files Spike</string>
      <key>NSUbiquitousContainerSupportedFolderLevels</key><string>Any</string>
    </dict>
  </dict>
</dict>
</plist>
PLIST
if [ "$NAME" = plain ]; then
  codesign --force --sign - "$APP" 2>&1
else
  codesign --force --sign - --entitlements "$HERE/$NAME.entitlements" "$APP" 2>&1
fi
echo "built $APP"
