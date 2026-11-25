#!/bin/sh
# Builds the macOS spike app with swiftc and wraps it in a .app (ad hoc signed).
set -e
cd "$(dirname "$0")/.."
APP=build/mac/Background.app
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
swiftc -O -swift-version 5 -module-name BackgroundMac Core.swift mac/main.swift -o "$APP/Contents/MacOS/BackgroundMac"
cp -R web "$APP/Contents/Resources/web"
cat > "$APP/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleExecutable</key><string>BackgroundMac</string>
  <key>CFBundleIdentifier</key><string>net.tosijs.spike.background</string>
  <key>CFBundleName</key><string>Background spike</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>0.0.0</string>
  <key>CFBundleVersion</key><string>0.0.0</string>
  <key>LSMinimumSystemVersion</key><string>14.0</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict>
</plist>
PLIST
codesign --force --sign - "$APP" 2>/dev/null
echo "built $APP"
