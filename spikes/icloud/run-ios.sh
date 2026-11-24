#!/bin/sh
# run-ios.sh <variant> <probe args...>: install build/ios-<variant> on the spike's simulator
# and run it, printing the app's own output. INSTALL=0 relaunches without reinstalling.
cd "$(dirname "$0")"
UDID=BC59E7BE-C6DF-4EC6-AE33-F018569D74F7
V=$1; shift
[ "${INSTALL:-1}" = 1 ] && xcrun simctl install $UDID build/ios-$V/Probe.app
xcrun simctl launch --console-pty --terminate-running-process $UDID net.tosijs.spike.icloud "$@" 2>&1 | grep -a "PROBE\|error\|Error" 
