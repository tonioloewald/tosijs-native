#!/bin/sh
# Background / foreground cycles on the spike's simulator, then copies the app's log out.
# Usage: bin/ios-cycle.sh RUN CYCLES BG_SECONDS FG_SECONDS [launch args, e.g. -bgtask hold -hold 20]
set -e
cd "$(dirname "$0")/.."
UDID=6BA3E229-F791-4AFA-83FF-E4DD04156AFE
ID=net.tosijs.spike.lifecycle
RUN=$1; CYCLES=$2; BG=$3; FG=$4; shift 4
ms() { perl -MTime::HiRes=time -e 'printf "%d\n", time*1000'; }
HOST=logs/ios-$RUN.host
: > "$HOST"
# WebKit's own account of what it asks RunningBoard for (process assertions, suspension).
xcrun simctl spawn "$UDID" log stream --style compact --level debug \
  --predicate 'subsystem == "com.apple.WebKit" AND category == "ProcessSuspension"' \
  > "logs/ios-$RUN.wklog" 2>&1 &
WKLOG=$!
sleep 1
xcrun simctl launch --terminate-running-process "$UDID" "$ID" -run "$RUN" "$@" >/dev/null
echo "$(ms) launched $*" >> "$HOST"
sleep 6
i=1
while [ $i -le "$CYCLES" ]; do
  echo "$(ms) background $i" >> "$HOST"
  xcrun simctl launch "$UDID" com.apple.Preferences >/dev/null
  sleep "$BG"
  echo "$(ms) foreground $i" >> "$HOST"
  xcrun simctl launch "$UDID" "$ID" >/dev/null
  sleep "$FG"
  i=$((i + 1))
done
C=$(xcrun simctl get_app_container "$UDID" "$ID" data)
cp "$C/Documents/$RUN.log" "logs/ios-$RUN.log"
xcrun simctl terminate "$UDID" "$ID" || true
kill $WKLOG 2>/dev/null || true
echo "done: logs/ios-$RUN.log ($(wc -l < logs/ios-$RUN.log) lines)"
