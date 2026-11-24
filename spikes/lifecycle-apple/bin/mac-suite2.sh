#!/bin/sh
# macOS runs made while the display was asleep (every window occluded): `-occlusion off`
# (private) lets the web view count as visible while its window is on screen.
cd "$(dirname "$0")/.."
F="-flushOn visibility -flushMs 3000"
bin/mac-run.sh occl-off -occlusion off -phases visible,miniaturized,hidden,orderedOut $F
bin/mac-run.sh occl-off-none -occlusion off -inactivePolicy none -phases visible,miniaturized,hidden,orderedOut $F
bin/mac-run.sh occl-off-throttle -occlusion off -inactivePolicy throttle -phases visible,miniaturized,hidden,orderedOut $F
bin/mac-run.sh hold-asyncjs -occlusion off -phases visible,miniaturized -holdOn win.didMiniaturize -flushMs 15000 -flushDelay 100
bin/mac-run.sh quit-plain -phases visible -phase 3 -quit plain -flushOn native -pauseOn shouldTerminate -flushMs 2000
bin/mac-run.sh quit-hold -phases visible -phase 3 -quit hold -flushMs 2000
bin/mac-run.sh asleep-policy-none -inactivePolicy none -phases visible,miniaturized
