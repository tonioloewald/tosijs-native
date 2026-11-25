#!/bin/sh
# A cold background launch (terminate, then a silent push, which the Simulator delivers as a
# background fetch), recording what RunningBoard decides for the app and its page process
# (the Simulator computes the states but does not enforce them on WebKit's processes).
# Usage: bin/run-cold-rb.sh RUN [key=value ...]   (WAIT=seconds to watch)
. "$(dirname "$0")/lib.sh"
R=$1; shift
config "$R" "$@"
xcrun simctl spawn "$UDID" log stream --style compact --level debug \
  --predicate 'subsystem == "com.apple.WebKit" AND (category == "ProcessSuspension" OR category == "ViewState")' > "$ROOT/logs/ios-$R.wklog" 2>&1 &
WK=$!
xcrun simctl spawn "$UDID" log stream --style compact --level info \
  --predicate 'process == "runningboardd" AND eventMessage CONTAINS "net.tosijs.spike.background" AND (eventMessage CONTAINS "Suspending task" OR eventMessage CONTAINS "Resuming task" OR eventMessage CONTAINS "Ignoring suspend" OR eventMessage CONTAINS "Resuming assertion" OR eventMessage CONTAINS "Suspending assertion")' > "$ROOT/logs/ios-$R.syslog" 2>&1 &
SYS=$!
terminate; sleep 2
note push; xcrun simctl push "$UDID" "$ID" "$ROOT/push.json" >/dev/null
sleep ${WAIT:-40}
kill $WK $SYS
pull
