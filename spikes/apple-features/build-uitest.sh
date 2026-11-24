#!/bin/zsh
# Builds an XCUITest runner for the simulator with swiftc, no Xcode project: Xcode's
# XCTRunner.app as the host, the compiled test bundle in its PlugIns, and an .xctestrun file.
set -e
cd "$(dirname "$0")"
PLAT=$(xcrun --sdk iphonesimulator --show-sdk-platform-path)
ROOT=build/uitest
RUNNER=$ROOT/SpikeUITests-Runner.app
rm -rf $ROOT; mkdir -p $ROOT
cp -R "$PLAT/Developer/Library/Xcode/Agents/XCTRunner.app" $RUNNER
mv $RUNNER/XCTRunner $RUNNER/SpikeUITests-Runner
/usr/libexec/PlistBuddy -c "Set :CFBundleExecutable SpikeUITests-Runner" \
  -c "Set :CFBundleName SpikeUITests-Runner" \
  -c "Set :CFBundleIdentifier net.tosijs.spike.features.uitests.xctrunner" $RUNNER/Info.plist
mkdir -p $RUNNER/Frameworks $RUNNER/PlugIns/SpikeUITests.xctest
for f in XCTest XCUIAutomation Testing; do cp -R "$PLAT/Developer/Library/Frameworks/$f.framework" $RUNNER/Frameworks/; done
for f in XCTAutomationSupport XCTestCore XCTestSupport XCUnit; do cp -R "$PLAT/Developer/Library/PrivateFrameworks/$f.framework" $RUNNER/Frameworks/; done
cp "$PLAT/Developer/usr/lib/libXCTestSwiftSupport.dylib" "$PLAT/Developer/usr/lib/lib_TestingInterop.dylib" $RUNNER/Frameworks/ 2>/dev/null || true
xcrun -sdk iphonesimulator swiftc -target arm64-apple-ios17.0-simulator -swift-version 5 -Onone \
  -F "$PLAT/Developer/Library/Frameworks" -I "$PLAT/Developer/usr/lib" -L "$PLAT/Developer/usr/lib" \
  -emit-library -module-name SpikeUITests \
  -Xlinker -rpath -Xlinker @executable_path/Frameworks -Xlinker -rpath -Xlinker @loader_path/../../Frameworks \
  uitest/SpikeUITests.swift -o $RUNNER/PlugIns/SpikeUITests.xctest/SpikeUITests
cat > $RUNNER/PlugIns/SpikeUITests.xctest/Info.plist <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleExecutable</key><string>SpikeUITests</string>
  <key>CFBundleIdentifier</key><string>net.tosijs.spike.features.uitests</string>
  <key>CFBundleName</key><string>SpikeUITests</string>
  <key>CFBundlePackageType</key><string>BNDL</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>CFBundleSupportedPlatforms</key><array><string>iPhoneSimulator</string></array>
  <key>MinimumOSVersion</key><string>17.0</string>
</dict>
</plist>
PLIST
cp -R build/ios/Spike.app $ROOT/Spike.app
cat > $ROOT/Spike.xctestrun <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>SpikeUITests</key>
  <dict>
    <key>BlueprintName</key><string>SpikeUITests</string>
    <key>IsUITestBundle</key><true/>
    <key>IsXCTRunnerHostedTestBundle</key><true/>
    <key>ProductModuleName</key><string>SpikeUITests</string>
    <key>TestBundlePath</key><string>__TESTHOST__/PlugIns/SpikeUITests.xctest</string>
    <key>TestHostBundleIdentifier</key><string>net.tosijs.spike.features.uitests.xctrunner</string>
    <key>TestHostPath</key><string>__TESTROOT__/SpikeUITests-Runner.app</string>
    <key>UITargetAppPath</key><string>__TESTROOT__/Spike.app</string>
    <key>DependentProductPaths</key>
    <array>
      <string>__TESTROOT__/SpikeUITests-Runner.app</string>
      <string>__TESTROOT__/Spike.app</string>
    </array>
    <key>TestingEnvironmentVariables</key>
    <dict>
      <key>DYLD_FRAMEWORK_PATH</key><string>__TESTROOT__:__PLATFORMS__/iPhoneSimulator.platform/Developer/Library/Frameworks</string>
      <key>DYLD_LIBRARY_PATH</key><string>__TESTROOT__:__PLATFORMS__/iPhoneSimulator.platform/Developer/usr/lib</string>
    </dict>
  </dict>
  <key>__xctestrun_metadata__</key>
  <dict><key>FormatVersion</key><integer>1</integer></dict>
</dict>
</plist>
PLIST
codesign --force --sign - $RUNNER/PlugIns/SpikeUITests.xctest 2>&1 | grep -v replacing || true
codesign --force --sign - $RUNNER 2>&1 | grep -v replacing || true
echo "built $ROOT"
