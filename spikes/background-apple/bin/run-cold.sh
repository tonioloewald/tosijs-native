#!/bin/sh
# "The app is not running": terminate it, then make the system start it in the background
# (a background fetch, from `simctl push` with content-available). No scene, no window.
# Usage: bin/run-cold.sh RUN [key=value ...]     (WAIT=seconds to watch afterwards, FG=1 to open it at the end)
. "$(dirname "$0")/lib.sh"
R=$1; shift
config "$R" "$@"
xcrun simctl spawn "$UDID" log stream --style compact --level debug \
  --predicate 'subsystem == "com.apple.WebKit" AND (category == "ProcessSuspension" OR category == "ViewState")' > "$ROOT/logs/ios-$R.wklog" 2>&1 &
WK=$!
terminate; sleep 2
note push; xcrun simctl push "$UDID" "$ID" "$ROOT/push.json"
sleep ${WAIT:-15}
if [ -n "$FG" ]; then fg; sleep 5; fi
kill $WK
pull
