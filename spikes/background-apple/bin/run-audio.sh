#!/bin/sh
# Audio the page plays, across a trip to the background.
# Usage: bin/run-audio.sh RUN "STEPS" [key=value ...]
# STEPS is a list of: a number (sleep that many seconds), bg, fg, lock, np (ask the system
# what is now playing), mr:pause|play|next|seek:30 (a remote command, as the lock screen
# sends), shot:NAME (a screenshot), or a command name
# (see `commands` in ios-main.swift), e.g. "6 bg 20 pause 25 fg 4".
. "$(dirname "$0")/lib.sh"
R=$1; STEPS=$2; shift 2
config "$R" "$@"
xcrun simctl spawn "$UDID" log stream --style compact --level debug \
  --predicate 'subsystem == "com.apple.WebKit" AND (category == "ProcessSuspension" OR category == "ViewState" OR category == "Media")' > "$ROOT/logs/ios-$R.wklog" 2>&1 &
WK=$!
xcrun simctl spawn "$UDID" log stream --style compact --level info \
  --predicate '(process == "runningboardd" AND eventMessage CONTAINS "net.tosijs.spike.background" AND (eventMessage CONTAINS "Suspending task" OR eventMessage CONTAINS "Resuming task" OR eventMessage CONTAINS "Ignoring suspend" OR eventMessage CONTAINS "pid_suspend" OR eventMessage CONTAINS "MediaPlayback" OR eventMessage CONTAINS "Calculated state")) OR (process == "mediaremoted" AND eventMessage CONTAINS[c] "tosijs") OR (process == "SpringBoard" AND eventMessage CONTAINS[c] "now playing")' > "$ROOT/logs/ios-$R.syslog" 2>&1 &
SYS=$!
sleep 1
launch
for step in $STEPS; do
  case "$step" in
    [0-9]*) sleep "$step" ;;
    bg) bg ;;
    fg) fg ;;
    np) note "nowplaying: $(xcrun simctl spawn "$UDID" "$ROOT/build/simtool" nowplaying 2>&1 | tr '\n' ';')" ;;
    mr:*) note "remote ${step#mr:}: $(xcrun simctl spawn "$UDID" "$ROOT/build/simtool" $(echo "${step#mr:}" | tr ':' ' ') 2>&1 | tr '\n' ';')" ;;
    lock) note "lock: $(xcrun simctl spawn "$UDID" "$ROOT/build/simtool" lock 2>&1 | tr '\n' ';')" ;;
    shot:*) note "screenshot ${step#shot:}"; xcrun simctl io "$UDID" screenshot "$ROOT/logs/ios-$R-${step#shot:}.png" >/dev/null 2>&1 ;;
    *) cmd "$step" ;;
  esac
done
kill $WK $SYS
pull
