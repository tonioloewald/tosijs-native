#!/bin/sh
# Builds the spike for the iOS Simulator with swiftc, no Xcode project (as bin/ios.ts does).
#   ./build-ios.sh debug     StoreKitTest linked, Products.storekit in the bundle
#   ./build-ios.sh release   neither
set -e
cd "$(dirname "$0")"
CONFIG=${1:-debug}
NAME=StoreKitSpike
APP="$PWD/build/ios-sim-$CONFIG/$NAME.app"
SDK=$(xcrun --sdk iphonesimulator --show-sdk-path)
rm -rf "$APP"
mkdir -p "$APP"
if [ "$CONFIG" = debug ]; then
  # StoreKitTest.framework is in the SDK's Developer/Library/Frameworks, not on the default
  # search path. Importing it autolinks it; its install name resolves inside the simulator
  # runtime (/Developer/Library/Frameworks/StoreKitTest.framework).
  # storekitd only serves a test session to an app whose LaunchServices record has the
  # get-task-allow entitlement ("installed for development"). In the Simulator that record
  # is read from the __TEXT,__entitlements section of the executable (Xcode's "simulated
  # entitlements"), not from the code signature.
  FLAGS="-D DEBUG -D STOREKIT_TEST -Onone -F $SDK/Developer/Library/Frameworks \
    -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __entitlements -Xlinker $PWD/simulated.entitlements"
else
  FLAGS="-O"
fi
# shellcheck disable=SC2086
xcrun -sdk iphonesimulator swiftc -target arm64-apple-ios17.0-simulator -swift-version 6 \
  -parse-as-library $FLAGS -module-name $NAME \
  Sources/TosijsNativeCore/Core.swift Sources/TosijsNativeCore/Store.swift \
  Sources/TosijsNativeCore/StoreTest.swift ios/main.swift -o "$APP/$NAME"
cp -R web "$APP/web"
[ "$CONFIG" = debug ] && cp Products.storekit "$APP/Products.storekit"
cat > "$APP/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleExecutable</key><string>$NAME</string>
  <key>CFBundleIdentifier</key><string>net.tosijs.spike.storekit</string>
  <key>CFBundleName</key><string>storekit spike</string>
  <key>CFBundleDisplayName</key><string>sk spike</string>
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
PLIST
codesign --force --sign - "$APP"
echo "built $APP"
