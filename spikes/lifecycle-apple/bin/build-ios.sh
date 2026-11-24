#!/bin/sh
# Builds the iOS Simulator app with swiftc (as tosijs-native's bin/ios.ts does) and installs
# it on the spike's simulator. Usage: bin/build-ios.sh
set -e
cd "$(dirname "$0")/.."
UDID=6BA3E229-F791-4AFA-83FF-E4DD04156AFE
APP="build/ios-sim/Lifecycle.app"
rm -rf "$APP"
mkdir -p "$APP"
xcrun -sdk iphonesimulator swiftc -target arm64-apple-ios17.0-simulator -swift-version 5 \
  -parse-as-library -Onone -module-name Lifecycle \
  Sources/LifecycleCore/Core.swift ios/main.swift -o "$APP/Lifecycle"
cp -R web "$APP/web"
cat > "$APP/Info.plist" <<'EOF'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleExecutable</key><string>Lifecycle</string>
  <key>CFBundleIdentifier</key><string>net.tosijs.spike.lifecycle</string>
  <key>CFBundleName</key><string>Lifecycle</string>
  <key>CFBundleDisplayName</key><string>Lifecycle</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>0.0.0</string>
  <key>CFBundleVersion</key><string>0.0.0</string>
  <key>CFBundleSupportedPlatforms</key><array><string>iPhoneSimulator</string></array>
  <key>MinimumOSVersion</key><string>17.0</string>
  <key>LSRequiresIPhoneOS</key><true/>
  <key>UIDeviceFamily</key><array><integer>1</integer><integer>2</integer></array>
  <key>UILaunchScreen</key><dict/>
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
EOF
codesign --force --sign - "$APP"
xcrun simctl install "$UDID" "$APP"
echo "installed $APP on $UDID"
