#!/bin/sh
# Question 4: kill -9 the app's web content process, in the foreground (fg) or while the
# app is backgrounded (bg), as a memory-pressure kill would. Screenshots before and after.
# Usage: bin/ios-kill.sh RUN fg|bg [launch args, e.g. -recover reload]
set -e
cd "$(dirname "$0")/.."
UDID=6BA3E229-F791-4AFA-83FF-E4DD04156AFE
ID=net.tosijs.spike.lifecycle
RUN=$1; MODE=$2; shift 2
ms() { perl -MTime::HiRes=time -e 'printf "%d\n", time*1000'; }
HOST=logs/ios-$RUN.host
: > "$HOST"
xcrun simctl launch --terminate-running-process "$UDID" "$ID" -run "$RUN" "$@" >/dev/null
sleep 6
PID=$(bin/ios-webpid.sh "$RUN")
echo "$(ms) webPid $PID" >> "$HOST"
xcrun simctl io "$UDID" screenshot "logs/ios-$RUN-before.png" >/dev/null 2>&1
if [ "$MODE" = bg ]; then
  echo "$(ms) background" >> "$HOST"
  xcrun simctl launch "$UDID" com.apple.Preferences >/dev/null
  sleep 5
fi
echo "$(ms) SIGKILL $PID" >> "$HOST"
kill -9 "$PID"
sleep 5
if [ "$MODE" = bg ]; then
  echo "$(ms) foreground" >> "$HOST"
  xcrun simctl launch "$UDID" "$ID" >/dev/null
  sleep 6
fi
xcrun simctl io "$UDID" screenshot "logs/ios-$RUN-after.png" >/dev/null 2>&1
C=$(xcrun simctl get_app_container "$UDID" "$ID" data)
cp "$C/Documents/$RUN.log" "logs/ios-$RUN.log"
xcrun simctl terminate "$UDID" "$ID" || true
echo "done: logs/ios-$RUN.log"
