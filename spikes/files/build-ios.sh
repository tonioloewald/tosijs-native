#!/bin/bash
# Builds the iOS Simulator app with swiftc (no Xcode project), as bin/ios.ts does.
#   ./build-ios.sh            Documents shared with the Files app
#   SHARING=0 ./build-ios.sh  without UIFileSharingEnabled / LSSupportsOpeningDocumentsInPlace
#   ENT=1 ./build-ios.sh      with the iCloud entitlements in the simulator's __entitlements section
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
APP="$HERE/build/ios/Files Spike.app"
rm -rf "$APP"; mkdir -p "$APP"
LINK=()
if [ "${ENT:-0}" = 1 ]; then
  LINK=(-Xlinker -sectcreate -Xlinker __TEXT -Xlinker __entitlements -Xlinker "$HERE/icloud.entitlements")
fi
xcrun -sdk iphonesimulator swiftc -target arm64-apple-ios17.0-simulator -swift-version 5 \
  -parse-as-library -Onone -module-name FilesSpike \
  "$HERE/Core.swift" "$HERE/ios/main.swift" ${LINK[@]+"${LINK[@]}"} -o "$APP/FilesSpike"
cp -R "$HERE/web" "$APP/web"
SHARE=""
if [ "${SHARING:-1}" = 1 ]; then
  SHARE="<key>UIFileSharingEnabled</key><true/><key>LSSupportsOpeningDocumentsInPlace</key><true/>"
fi
cat > "$APP/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleExecutable</key><string>FilesSpike</string>
  <key>CFBundleIdentifier</key><string>net.tosijs.spike.files</string>
  <key>CFBundleName</key><string>Files Spike</string>
  <key>CFBundleDisplayName</key><string>Files Spike</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>0.0.0</string>
  <key>CFBundleVersion</key><string>0.0.0</string>
  <key>CFBundleSupportedPlatforms</key><array><string>iPhoneSimulator</string></array>
  <key>MinimumOSVersion</key><string>17.0</string>
  <key>LSRequiresIPhoneOS</key><true/>
  <key>UIDeviceFamily</key><array><integer>1</integer><integer>2</integer></array>
  <key>UILaunchScreen</key><dict/>
  $SHARE
  <key>NSUbiquitousContainers</key>
  <dict>
    <key>iCloud.net.tosijs.spike.files</key>
    <dict>
      <key>NSUbiquitousContainerIsDocumentScopePublic</key><true/>
      <key>NSUbiquitousContainerName</key><string>Files Spike</string>
      <key>NSUbiquitousContainerSupportedFolderLevels</key><string>Any</string>
    </dict>
  </dict>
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
codesign --force --sign - "$APP" 2>&1
echo "built $APP"
