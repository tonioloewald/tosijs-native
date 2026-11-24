#!/bin/sh
# Builds the spike for macOS with SwiftPM (as shells/swift does) and wraps it in a .app.
#   ./build-mac.sh debug [sandbox]   StoreKitTest linked, Products.storekit in the bundle
#   ./build-mac.sh release [sandbox] neither
# `sandbox` signs with the App Sandbox entitlement, as a Mac App Store build must be.
set -e
cd "$(dirname "$0")"
CONFIG=${1:-debug}
SANDBOX=${2:-}
NAME=StoreKitSpike
APP="$PWD/build/mac-$CONFIG${SANDBOX:+-sandbox}/$NAME.app"
swift build -c "$CONFIG" 2>&1 | grep -E "error|warning: unre|Compiling|Build complete" | tail -5
# A StoreKit test run can leave Contents/_MASReceipt/receipt in the bundle, written by the
# system as root: rm then fails without sudo, so the old bundle is moved aside instead.
if ! rm -rf "$APP" 2>/dev/null; then
  mkdir -p "$PWD/build/stale"
  mv "$APP" "$PWD/build/stale/$(date +%s).app"
fi
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp ".build/$CONFIG/TosijsNativeShell" "$APP/Contents/MacOS/$NAME"
cp -R web "$APP/Contents/Resources/web"
[ "$CONFIG" = debug ] && cp Products.storekit "$APP/Contents/Resources/Products.storekit"
cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleExecutable</key><string>$NAME</string>
  <key>CFBundleIdentifier</key><string>net.tosijs.spike.storekit</string>
  <key>CFBundleName</key><string>storekit spike</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>0.0.0</string>
  <key>CFBundleVersion</key><string>0.0.0</string>
  <key>LSMinimumSystemVersion</key><string>14.0</string>
  <key>LSApplicationCategoryType</key><string>public.app-category.games</string>
  <key>NSHighResolutionCapable</key><true/>
</dict>
</plist>
PLIST
ENT="$PWD/build/mac-$CONFIG${SANDBOX:+-sandbox}/app.entitlements"
{
  echo '<?xml version="1.0" encoding="UTF-8"?>'
  echo '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">'
  echo '<plist version="1.0"><dict>'
  # storekitd serves a test session only to an app "installed for development".
  [ "$CONFIG" = debug ] && echo '  <key>com.apple.security.get-task-allow</key><true/>'
  [ -n "$SANDBOX" ] && echo '  <key>com.apple.security.app-sandbox</key><true/>'
  # A sandboxed WKWebView shows a blank page without this, even for a custom scheme
  # (measured: the page never ran with app-sandbox alone). NO_NETWORK=1 leaves it out.
  [ -n "$SANDBOX" ] && [ -z "$NO_NETWORK" ] && echo '  <key>com.apple.security.network.client</key><true/>'
  echo '</dict></plist>'
} > "$ENT"
codesign --force --sign - --entitlements "$ENT" "$APP"
echo "built $APP"
