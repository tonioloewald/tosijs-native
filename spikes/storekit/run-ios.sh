#!/bin/sh
# Installs the built app in the spike's simulator and runs one phase of the scenario page,
# printing the app's stdout. Usage: ./run-ios.sh [debug|release] [phase] [extra VAR=value ...]
cd "$(dirname "$0")"
UDID=${UDID:-541503DB-9E92-4D28-855F-10639371C8F0}
CONFIG=${1:-debug}
PHASE=${2:-1}
[ $# -ge 2 ] && shift 2 || shift $#
for pair in "$@"; do export "SIMCTL_CHILD_$pair"; done
xcrun simctl install "$UDID" "build/ios-sim-$CONFIG/StoreKitSpike.app" || exit 1
SIMCTL_CHILD_TOSIJS_NATIVE_CONTRACT=1 SIMCTL_CHILD_SPIKE_PHASE=$PHASE \
  perl -e 'alarm 240; exec @ARGV' xcrun simctl launch --console-pty --terminate-running-process \
  "$UDID" net.tosijs.spike.storekit
echo "exit: $?"
