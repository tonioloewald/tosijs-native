#!/bin/sh
# Third macOS series (display asleep, `-occlusion off`): what happens when WebKit's
# "recently visible" grace period for a hidden page runs out (4 minutes; shortened here with
# WebKit's own DebugWebProcessSuspensionDelay default), and the two holds.
cd "$(dirname "$0")/.."
bin/build-mac.sh
D="-DebugWebProcessSuspensionDelay 8"
bin/mac-run.sh suspend-delay -occlusion off $D -phases visible,miniaturized -phase 40
bin/mac-run.sh suspend-delay-policy-none -occlusion off $D -inactivePolicy none -phases visible,miniaturized -phase 40
bin/mac-run.sh suspend-delay-hold -occlusion off $D -phases visible,miniaturized -phase 40 -holdOn win.didMiniaturize -flushMs 25000 -flushDelay 100
bin/mac-run.sh sync-hold -occlusion off -syncHold 1 -flushMs 2000 -phases visible -phase 3
bin/mac-run.sh asleep-wk -phases visible,miniaturized -phase 30
