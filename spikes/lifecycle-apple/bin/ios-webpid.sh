#!/bin/sh
# Prints the pid of OUR app's web content process (logged by the app from
# WKWebView._webProcessIdentifier), after checking it really is a WebContent process of the
# spike's simulator. Usage: bin/ios-webpid.sh RUN
UDID=6BA3E229-F791-4AFA-83FF-E4DD04156AFE
ID=net.tosijs.spike.lifecycle
C=$(xcrun simctl get_app_container "$UDID" "$ID" data)
PID=$(grep -E '"ev":"(didFinish|ntick)"' "$C/Documents/$1.log" | tail -1 | sed -E 's/.*"webPid":([0-9]+).*/\1/')
CMD=$(ps -o command= -p "$PID")
case "$CMD" in *com.apple.WebKit.WebContent*) ;; *) echo "pid $PID is not a WebContent process: $CMD" >&2; exit 1 ;; esac
# the process must belong to our simulator device
ps eww -o command= -p "$PID" | grep -q "SIMULATOR_UDID=$UDID" || { echo "pid $PID is not on simulator $UDID" >&2; exit 1; }
echo "$PID"
