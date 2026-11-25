#!/bin/sh
# The interesting lines of a run's WebKit log: wk.sh RUN [extra grep -E pattern]
cd "$(dirname "$0")/.."
grep -v "^Filtering\|^Timestamp" "logs/ios-$1.wklog" | grep "Background\[" | sed -E 's/^[0-9-]+ //; s/ D[fb] Background\[[0-9:a-f]+\] \[com.apple.WebKit:/ [/; s/0x[0-9a-f]+ - //' \
 | grep -E "${2:-not allowed|setAllowsActivities|ProcessStateMonitor|BackgroundTaskManager|Ignored|near-suspended|NearSuspended|ApplicationStateTracker|Successfully took|Trying to take|expired|invalidated|updateThrottleState|Taking|Releasing .*MediaPlayback|addActivity|Starting .* activity|Ending .* activity}" | cut -c1-260
