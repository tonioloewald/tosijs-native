#!/bin/sh
# Third iOS series: does WebKit still grant the callAsyncJavaScript hold when the call is
# made late (after the view stopped being visible)?
cd "$(dirname "$0")/.."
bin/build-ios.sh
bin/ios-cycle.sh q2-asyncjs-late150 2 12 5 -bgtask hold -hold flush -flushOn asyncjs -asyncDelay 0.15 -flushMs 5000
bin/ios-cycle.sh q2-asyncjs-late600 2 12 5 -bgtask hold -hold flush -flushOn asyncjs -asyncDelay 0.6 -flushMs 5000
bin/ios-cycle.sh q2-asyncjs-late3000 1 12 5 -bgtask hold -hold flush -flushOn asyncjs -asyncDelay 3 -flushMs 5000
# The recommended design, 6 cycles: strict pause/resume alternation, and every pause's
# 3 s flush finishing in the background.
bin/ios-cycle.sh recommended 6 10 4 -mode recommended -flushMs 3000
