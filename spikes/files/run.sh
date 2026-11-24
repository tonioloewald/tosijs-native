#!/bin/bash
# Runs one test mode and prints the report.
#   ./run.sh ios MODE [VAR=value ...]     in the spike's simulator
#   ./run.sh mac MODE [VAR=value ...]     the macOS app (APPDIR=mac-plain by default)
# TAG names the output files (out/TAG.log, out/TAG.json). The page asks for host actions by
# logging `SPIKE_HOST ...` lines: `external` (drop a file in the app's folder from outside)
# and `screenshot NAME` (simulator only: the owner's screen is never captured).
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
UDID=85498F70-2816-41B1-AB39-0BB576A369DE
ID=net.tosijs.spike.files
PLAT=$1; MODE=$2; shift 2
TAG="${TAG:-$PLAT-$MODE}"
LOG="$HERE/out/$TAG.log"; mkdir -p "$HERE/out"; : > "$LOG"
nap() { perl -e 'select(undef,undef,undef,$ARGV[0])' "$1"; }
if [ "$PLAT" = ios ]; then
  DATA="$(xcrun simctl get_app_container "$UDID" "$ID" data)"
  FOLDER="$DATA/Documents"; REPORT="$DATA/tmp/report.json"; rm -f "$REPORT"
  envs=("SIMCTL_CHILD_SPIKE_MODE=$MODE"); for kv in "$@"; do envs+=("SIMCTL_CHILD_$kv"); done
  env "${envs[@]}" xcrun simctl launch --console-pty --terminate-running-process "$UDID" "$ID" > "$LOG" 2>&1 &
else
  FOLDER="$HERE/out/mac-files"; mkdir -p "$FOLDER"; REPORT="$HERE/out/$TAG.report"; rm -f "$REPORT"
  env "SPIKE_MODE=$MODE" "SPIKE_FILES_DIR=$FOLDER" "SPIKE_STATE_DIR=$HERE/out/mac-state" "SPIKE_REPORT_FILE=$REPORT" "$@" \
    "$HERE/build/${APPDIR:-mac-plain}/Spike.app/Contents/MacOS/Spike" > "$LOG" 2>&1 &
fi
PID=$!
handled=0; start=$SECONDS
while kill -0 $PID 2>/dev/null; do
  if [ $((SECONDS - start)) -gt "${TIMEOUT:-90}" ]; then
    echo "TIMEOUT after ${TIMEOUT:-90}s"
    [ "$PLAT" = ios ] && xcrun simctl terminate "$UDID" "$ID" >/dev/null 2>&1
    kill $PID 2>/dev/null; break
  fi
  n=$(grep -c 'SPIKE_HOST ' "$LOG")
  if [ "$n" -gt "$handled" ]; then
    handled=$((handled + 1))
    cmd=$(grep 'SPIKE_HOST ' "$LOG" | sed -n "${handled}p" | tr -d '\r')
    case "$cmd" in
      *"SPIKE_HOST external"*) nap 0.5; echo '{"from":"another process"}' > "$FOLDER/external.json" ;;
      *"SPIKE_HOST screenshot "*)
        if [ "$PLAT" = ios ]; then nap 1.5; xcrun simctl io "$UDID" screenshot "$HERE/out/$TAG-${cmd##*screenshot }.png" >/dev/null 2>&1; fi ;;
    esac
  fi
  nap 0.1
done
wait $PID 2>/dev/null; echo "exit code $?"
grep -v 'SPIKE_HOST' "$LOG" | tr -d '\r' | head -40
if [ -f "$REPORT" ]; then cp "$REPORT" "$HERE/out/$TAG.json"; python3 -m json.tool "$HERE/out/$TAG.json"; else echo "NO REPORT"; fi
