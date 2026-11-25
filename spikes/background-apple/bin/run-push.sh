#!/bin/sh
# A silent push to the app while it is suspended in the background with its web view alive.
# Usage: bin/run-push.sh RUN [key=value ...]
. "$(dirname "$0")/lib.sh"
R=$1; shift
config "$R" "$@"
xcrun simctl spawn "$UDID" log stream --style compact --level debug \
  --predicate 'subsystem == "com.apple.WebKit" AND category == "ProcessSuspension"' > "$ROOT/logs/ios-$R.wklog" 2>&1 &
WK=$!
xcrun simctl spawn "$UDID" log stream --style compact --level info \
  --predicate 'eventMessage CONTAINS[c] "net.tosijs.spike.background" AND (process == "SpringBoard" OR process == "apsd" OR process == "runningboardd" OR process == "dasd")' > "$ROOT/logs/ios-$R.syslog" 2>&1 &
SYS=$!
launch; sleep 5
bg; sleep 10
note push; xcrun simctl push "$UDID" "$ID" "$ROOT/push.json"
sleep ${WAIT:-20}
kill $WK $SYS
pull
