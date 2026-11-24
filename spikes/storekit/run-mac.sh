#!/bin/sh
# Runs one phase of the scenario page in the macOS app, in the background (an accessory
# app whose small window is never activated), and prints the app's stdout.
# Usage: ./run-mac.sh [debug|release|debug-sandbox|...] [phase] [VAR=value ...]
cd "$(dirname "$0")"
VARIANT=${1:-debug}
PHASE=${2:-1}
[ $# -ge 2 ] && shift 2 || shift $#
for pair in "$@"; do export "$pair"; done
# SPIKE_HEARTBEAT: the window is shown but the app is never activated, so WebKit treats the
# page as hidden and stops its timers; the shell pokes it every 2 s to keep them running.
# SPIKE_ACTIVATE: the page simulates "the app became active" after out-of-app changes.
SPIKE_HEARTBEAT=1 SPIKE_ACTIVATE=${SPIKE_ACTIVATE-1} SPIKE_BACKGROUND=1 TOSIJS_NATIVE_CONTRACT=1 SPIKE_PHASE=$PHASE \
  perl -e 'alarm 150; exec @ARGV' "build/mac-$VARIANT/StoreKitSpike.app/Contents/MacOS/StoreKitSpike"
echo "exit: $?"
