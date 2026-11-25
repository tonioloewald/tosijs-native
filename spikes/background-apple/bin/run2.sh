#!/bin/sh
# What the system says when a task request is submitted and a launch simulated, in the
# foreground (the app must be running to hear the command).
. "$(dirname "$0")/lib.sh"
config "${1:-submit}" taskMode=hold submitOn=never
xcrun simctl spawn "$UDID" log stream --style compact --level debug \
  --predicate 'process == "Background" AND (subsystem CONTAINS[c] "background" OR subsystem CONTAINS[c] "duet" OR eventMessage CONTAINS[c] "task") OR process == "dasd"' \
  > "$ROOT/logs/ios-$RUN.syslog" 2>&1 &
SYS=$!
sleep 1
launch; sleep 4
cmd submit-refresh; sleep 2
cmd simulate-refresh; sleep 4
kill $SYS
pull
terminate
