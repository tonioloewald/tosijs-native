#!/bin/sh
# Question 3: imitate a device suspending the page (the simulator never suspends the web
# content process): background the app, SIGSTOP its web content process for N seconds,
# foreground the app, then SIGCONT, as a device resumes the page when the app returns.
# Usage: bin/ios-freeze.sh RUN SECONDS [launch args]
set -e
cd "$(dirname "$0")/.."
UDID=6BA3E229-F791-4AFA-83FF-E4DD04156AFE
ID=net.tosijs.spike.lifecycle
RUN=$1; N=$2; shift 2
ms() { perl -MTime::HiRes=time -e 'printf "%d\n", time*1000'; }
HOST=logs/ios-$RUN.host
: > "$HOST"
xcrun simctl launch --terminate-running-process "$UDID" "$ID" -run "$RUN" "$@" >/dev/null
sleep 6
PID=$(bin/ios-webpid.sh "$RUN")
echo "$(ms) webPid $PID" >> "$HOST"
echo "$(ms) background" >> "$HOST"
xcrun simctl launch "$UDID" com.apple.Preferences >/dev/null
sleep 3
echo "$(ms) SIGSTOP" >> "$HOST"
kill -STOP "$PID"
sleep "$N"
echo "$(ms) foreground" >> "$HOST"
xcrun simctl launch "$UDID" "$ID" >/dev/null
echo "$(ms) SIGCONT" >> "$HOST"
kill -CONT "$PID"
sleep 6
C=$(xcrun simctl get_app_container "$UDID" "$ID" data)
cp "$C/Documents/$RUN.log" "logs/ios-$RUN.log"
xcrun simctl terminate "$UDID" "$ID" || true
echo "done: logs/ios-$RUN.log"
