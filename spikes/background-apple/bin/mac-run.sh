#!/bin/sh
# Runs the macOS spike app once without activating it, and waits for it to finish.
# Usage: bin/mac-run.sh RUN [app args, e.g. -phases visible:8,miniaturized:30 -autoplay audio]
cd "$(dirname "$0")/.."
RUN=$1; shift
rm -f "logs/mac-$RUN.log"
log stream --style compact --level debug \
  --predicate 'subsystem == "com.apple.WebKit" AND category == "ProcessSuspension" AND process == "BackgroundMac"' \
  > "logs/mac-$RUN.wklog" 2>&1 &
WKLOG=$!
sleep 1
open -g -n -W build/mac/Background.app --args -log "$PWD/logs/mac-$RUN.log" -server http://127.0.0.1:8747 "$@"
kill $WKLOG 2>/dev/null
echo "logs/mac-$RUN.log: $(wc -l < "logs/mac-$RUN.log") lines"
