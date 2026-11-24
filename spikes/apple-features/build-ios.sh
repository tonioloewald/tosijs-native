#!/bin/zsh
# Builds the iOS Simulator app with swiftc, as bin/ios.ts does (no Xcode project).
#   ./build-ios.sh            universal (iPhone + iPad)
#   FAMILY=1 ./build-ios.sh   iPhone only: on an iPad it runs in the iPhone idiom
#   PHOTOS_USAGE="Save pictures" ./build-ios.sh   with NSPhotoLibraryAddUsageDescription
set -e
cd "$(dirname "$0")"
APP="build/ios/Spike.app"
rm -rf "$APP"; mkdir -p "$APP"
xcrun -sdk iphonesimulator swiftc -target arm64-apple-ios17.0-simulator -swift-version 6 \
  -parse-as-library -D DEBUG -Onone -module-name Spike \
  Sources/SpikeCore/Core.swift ios/main.swift -o "$APP/Spike"
cp -R web "$APP/web"
FAMILY_XML=""
for f in ${=FAMILY:-1 2}; do FAMILY_XML="$FAMILY_XML<integer>$f</integer>"; done
cat > "$APP/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleExecutable</key><string>Spike</string>
  <key>CFBundleIdentifier</key><string>net.tosijs.spike.features</string>
  <key>CFBundleName</key><string>Spike features</string>
  <key>CFBundleDisplayName</key><string>Spike</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>0.0.0</string>
  <key>CFBundleVersion</key><string>0.0.0</string>
  <key>CFBundleSupportedPlatforms</key><array><string>iPhoneSimulator</string></array>
  <key>MinimumOSVersion</key><string>17.0</string>
  <key>LSRequiresIPhoneOS</key><true/>
  <key>UIDeviceFamily</key><array>$FAMILY_XML</array>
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
# PHOTOS_USAGE="why": adds NSPhotoLibraryAddUsageDescription (the share sheet's "Save Image")
[[ -n $PHOTOS_USAGE ]] && /usr/libexec/PlistBuddy -c "Add :NSPhotoLibraryAddUsageDescription string $PHOTOS_USAGE" "$APP/Info.plist"
codesign --force --sign - "$APP" 2>&1
echo "built $APP (UIDeviceFamily ${FAMILY:-1 2})"
