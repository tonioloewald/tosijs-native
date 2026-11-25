#!/bin/sh
# Media session: does a remote command (what the lock screen and Control Center send) reach
# the page's navigator.mediaSession action handlers? Captures mediaremoted in full and the
# WebKit lines about remote control commands, from every process.
# Usage: bin/run-ms.sh RUN "STEPS" [key=value ...]   (STEPS as in run-audio.sh)
. "$(dirname "$0")/lib.sh"
R=$1; STEPS=$2; shift 2
config "$R" "$@"
xcrun simctl spawn "$UDID" log stream --style compact --level debug \
  --predicate 'process == "mediaremoted" OR (subsystem == "com.apple.WebKit" AND (eventMessage CONTAINS[c] "remotecontrol" OR eventMessage CONTAINS[c] "remotecommand" OR eventMessage CONTAINS[c] "NowPlaying")) OR (subsystem == "com.apple.WebCore" AND (eventMessage CONTAINS[c] "remotecontrol" OR eventMessage CONTAINS[c] "remotecommand"))' \
  > "$ROOT/logs/ios-$R.mrlog" 2>&1 &
MR=$!
sleep 1
launch
for step in $STEPS; do
  case "$step" in
    [0-9]*) sleep "$step" ;;
    bg) bg ;;
    fg) fg ;;
    mr:*) note "remote ${step#mr:}: $(xcrun simctl spawn "$UDID" "$ROOT/build/simtool" $(echo "${step#mr:}" | tr ':' ' ') 2>&1 | tr '\n' ';')" ;;
    np) note "nowplaying: $(xcrun simctl spawn "$UDID" "$ROOT/build/simtool" nowplaying 2>&1 | tr '\n' ';')" ;;
    *) cmd "$step" ;;
  esac
done
kill $MR
pull
