#!/bin/sh
# build-ios.sh <variant>   variant: none | section | codesign | both
# Builds build/ios-<variant>/Probe.app for the iOS Simulator with swiftc, no Xcode project.
#   section:  entitlements linked in as __TEXT,__entitlements (what Xcode does for the Simulator)
#   codesign: entitlements in the ad hoc code signature (codesign --entitlements)
set -e
cd "$(dirname "$0")"
V=${1:-none}
ID=SPIKETEAM0.net.tosijs.spike.icloud${2:+.$2}   # optional 2nd arg: a fresh store identifier suffix
sed "s/SPIKETEAM0.net.tosijs.spike.icloud/$ID/g" kvs.entitlements > build/kvs-$V.entitlements 2>/dev/null || { mkdir -p build; sed "s/SPIKETEAM0.net.tosijs.spike.icloud/$ID/g" kvs.entitlements > build/kvs-$V.entitlements; }
APP=build/ios-$V/Probe.app
rm -rf "$APP"; mkdir -p "$APP"
SECT=""
case $V in section|both) SECT="-Xlinker -sectcreate -Xlinker __TEXT -Xlinker __entitlements -Xlinker build/kvs-$V.entitlements";; esac
xcrun -sdk iphonesimulator swiftc -target arm64-apple-ios17.0-simulator -swift-version 5 \
  -parse-as-library -Onone -module-name Probe Probe.swift ios-main.swift $SECT -o "$APP/Probe"
cat > "$APP/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleExecutable</key><string>Probe</string>
  <key>CFBundleIdentifier</key><string>net.tosijs.spike.icloud</string>
  <key>CFBundleName</key><string>icloud probe</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>0.0.0</string>
  <key>CFBundleVersion</key><string>0.0.0</string>
  <key>CFBundleSupportedPlatforms</key><array><string>iPhoneSimulator</string></array>
  <key>MinimumOSVersion</key><string>17.0</string>
  <key>LSRequiresIPhoneOS</key><true/>
  <key>UIDeviceFamily</key><array><integer>1</integer><integer>2</integer></array>
  <key>UILaunchScreen</key><dict/>
</dict>
</plist>
PLIST
case $V in
  codesign|both) codesign --force --sign - --entitlements build/kvs-$V.entitlements "$APP";;
  *) codesign --force --sign - "$APP";;
esac
echo "built $APP"
