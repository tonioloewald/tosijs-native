#!/bin/sh
# Builds the macOS spike app with SwiftPM and wraps it in a .app (ad hoc signed).
set -e
cd "$(dirname "$0")/.."
swift build -c release 2>&1 | tail -3
APP=build/mac/Lifecycle.app
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp .build/release/LifecycleMac "$APP/Contents/MacOS/LifecycleMac"
cp -R web "$APP/Contents/Resources/web"
cat > "$APP/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleExecutable</key><string>LifecycleMac</string>
  <key>CFBundleIdentifier</key><string>net.tosijs.spike.lifecycle</string>
  <key>CFBundleName</key><string>Lifecycle</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>0.0.0</string>
  <key>CFBundleVersion</key><string>0.0.0</string>
  <key>LSMinimumSystemVersion</key><string>14.0</string>
  <key>NSHighResolutionCapable</key><true/>
</dict>
</plist>
PLIST
codesign --force --sign - "$APP"
echo "built $APP"
