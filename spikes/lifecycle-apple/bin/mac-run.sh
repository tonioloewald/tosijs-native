#!/bin/sh
# Runs the macOS spike app once in the background (never activated) and waits for it.
# Usage: bin/mac-run.sh RUN [app args, e.g. -activity userInitiated -phase 30]
cd "$(dirname "$0")/.."
RUN=$1; shift
swift bin/display-state.swift > "logs/mac-$RUN.display" 2>/dev/null
log stream --style compact --level debug \
  --predicate 'subsystem == "com.apple.WebKit" AND category == "ProcessSuspension" AND process == "LifecycleMac"' \
  > "logs/mac-$RUN.wklog" 2>&1 &
WKLOG=$!
sleep 1
open -g -n -W build/mac/Lifecycle.app --args -log "$PWD/logs/mac-$RUN.log" "$@"
kill $WKLOG 2>/dev/null
echo "done: logs/mac-$RUN.log ($(wc -l < "logs/mac-$RUN.log") lines), display: $(tr '\n' ' ' < "logs/mac-$RUN.display")"
