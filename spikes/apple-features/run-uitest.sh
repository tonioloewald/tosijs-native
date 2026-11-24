#!/bin/zsh
# Runs one XCUITest method against the app on the spike's simulator, then prints the app's log.
#   ./run-uitest.sh testNotifications      (fresh install each time, so the prompt shows)
cd "$(dirname "$0")"
UDID=439CA0F7-DDEC-4B99-AE72-51DF8A409E81
BUNDLE=net.tosijs.spike.features
TEST=$1
xcrun simctl uninstall $UDID $BUNDLE 2>/dev/null
rm -rf build/uitest/result-$TEST.xcresult
xcodebuild test-without-building -xctestrun build/uitest/Spike.xctestrun \
  -destination "platform=iOS Simulator,id=$UDID" -parallel-testing-enabled NO \
  -derivedDataPath build/uitest/dd -resultBundlePath build/uitest/result-$TEST.xcresult \
  -only-testing:SpikeUITests/SpikeUITests/$TEST > logs/uitest-$TEST.xcodebuild.log 2>&1
echo "[host] xcodebuild exit $?"
grep -E "UITEST (tapping|nothing|terminated|Popover|cells|Save|app state|springboard|alert)|Test Case|error:|XCTAssert|\*\* TEST" logs/uitest-$TEST.xcodebuild.log | cut -c1-300
DATA=$(xcrun simctl get_app_container $UDID $BUNDLE data 2>/dev/null)
echo "--- app log"
cp "$DATA/Documents/spike.log" logs/uitest-$TEST.log 2>/dev/null && cat logs/uitest-$TEST.log
xcrun simctl terminate $UDID $BUNDLE 2>/dev/null
true
