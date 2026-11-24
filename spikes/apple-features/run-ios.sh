#!/bin/zsh
# Runs one scenario in the app on the spike's own simulator and prints its log.
#   ./run-ios.sh <scenario> [KEY=VALUE ...]     extra SPIKE_* env for the app
# The page logs "SHOT <name>" when it wants a screenshot (shots/<name>.png) and "DONE".
#   NOINSTALL=1  keep the installed app (and its notification permission)
#   KEEP=1       leave the app running at the end
cd "$(dirname "$0")"
UDID=439CA0F7-DDEC-4B99-AE72-51DF8A409E81
BUNDLE=net.tosijs.spike.features
SCENARIO=$1; shift
[[ -n $NOINSTALL ]] || xcrun simctl install $UDID build/ios/Spike.app
DATA=$(xcrun simctl get_app_container $UDID $BUNDLE data)
LOG="$DATA/Documents/spike.log"
rm -f "$LOG"
export SIMCTL_CHILD_SPIKE_SCENARIO=$SCENARIO
for kv in "$@"; do export "SIMCTL_CHILD_${kv}"; done
xcrun simctl launch --terminate-running-process $UDID $BUNDLE > /dev/null
mkdir -p shots logs
seen=0
deadline=$(( $(date +%s) + ${TIMEOUT:-45} ))
while (( $(date +%s) < deadline )); do
  sleep 0.2
  [[ -f $LOG ]] || continue
  shots=("${(@f)$(grep '^SHOT ' "$LOG")}")
  while (( ${#shots} > seen )) && [[ -n ${shots[seen+1]} ]]; do
    seen=$((seen+1)); name=${shots[seen]#SHOT }; name=${name% }
    sleep 1.2
    xcrun simctl io $UDID screenshot --type=png "shots/$name.png" > /dev/null 2>&1
    sips -Z 1100 "shots/$name.png" > /dev/null 2>&1
    echo "[host] screenshot shots/$name.png"
  done
  grep -q '^DONE' "$LOG" && break
done
grep -q '^DONE' "$LOG" || echo "[host] no DONE within ${TIMEOUT:-45}s (crashed, suspended in the background, or still waiting)"
cp "$LOG" "logs/ios-$SCENARIO${SUFFIX}.log" 2>/dev/null
cat "$LOG"
[[ -n $KEEP ]] || xcrun simctl terminate $UDID $BUNDLE 2>/dev/null
true
