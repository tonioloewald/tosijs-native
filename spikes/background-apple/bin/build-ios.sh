#!/bin/sh
# Builds the iOS Simulator app with swiftc (as tosijs-native's bin/ios.ts does) and installs
# it on the spike's own simulator.
#   MODES="fetch processing audio remote-notification" bin/build-ios.sh
# MODES is UIBackgroundModes (default: fetch processing remote-notification; "none" for none).
set -e
cd "$(dirname "$0")/.."
UDID=6149C0F5-600A-46FD-A560-A3DF90A0E9A9
ID=net.tosijs.spike.background
APP="build/ios-sim/Background.app"
MODES=${MODES-fetch processing remote-notification}
[ "$MODES" = none ] && MODES=""
mkdir -p build/ios-sim
# compile only when the sources changed
# A Simulator build takes its entitlements from a section of the binary (bin/ios.ts): here
# aps-environment, without which a push is never delivered.
if [ ! -f build/ios-sim/Background.bin ] || [ Core.swift -nt build/ios-sim/Background.bin ] || [ ios-main.swift -nt build/ios-sim/Background.bin ] || [ simulator.entitlements -nt build/ios-sim/Background.bin ]; then
  xcrun -sdk iphonesimulator swiftc -target arm64-apple-ios17.0-simulator -swift-version 5 \
    -parse-as-library -Onone -module-name Background \
    -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __entitlements -Xlinker simulator.entitlements \
    Core.swift ios-main.swift -o build/ios-sim/Background.bin
fi
rm -rf "$APP"
mkdir -p "$APP"
cp build/ios-sim/Background.bin "$APP/Background"
cp -R web "$APP/web"
MODEXML=""
for m in $MODES; do MODEXML="$MODEXML<string>$m</string>"; done
cat > "$APP/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleExecutable</key><string>Background</string>
  <key>CFBundleIdentifier</key><string>$ID</string>
  <key>CFBundleName</key><string>Background</string>
  <key>CFBundleDisplayName</key><string>Background</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>0.0.0</string>
  <key>CFBundleVersion</key><string>0.0.0</string>
  <key>CFBundleSupportedPlatforms</key><array><string>iPhoneSimulator</string></array>
  <key>MinimumOSVersion</key><string>17.0</string>
  <key>LSRequiresIPhoneOS</key><true/>
  <key>UIDeviceFamily</key><array><integer>1</integer><integer>2</integer></array>
  <key>UILaunchScreen</key><dict/>
  <key>UIBackgroundModes</key><array>$MODEXML</array>
  <key>BGTaskSchedulerPermittedIdentifiers</key>
  <array><string>$ID.refresh</string><string>$ID.processing</string></array>
  <key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
  <key>UIApplicationSceneManifest</key>
  <dict>
    <key>UIApplicationSupportsMultipleScenes</key><false/>
    <key>UISceneConfigurations</key>
    <dict>
      <key>UIWindowSceneSessionRoleApplication</key>
      <array>
        <dict>
          <key>UISceneConfigurationName</key><string>Default</string>
          <key>UISceneDelegateClassName</key><string>SceneDelegate</string>
        </dict>
      </array>
    </dict>
  </dict>
</dict>
</plist>
PLIST
plutil -lint "$APP/Info.plist" >/dev/null
codesign --force --sign - "$APP" 2>/dev/null
xcrun simctl install "$UDID" "$APP"
echo "installed $APP on $UDID with modes: ${MODES:-none}"
