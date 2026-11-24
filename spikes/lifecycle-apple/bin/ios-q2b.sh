#!/bin/sh
# Second iOS series: the limits of the callAsyncJavaScript hold, inactiveSchedulingPolicy,
# then questions 3 (freeze) and 4 (kill the web content process).
cd "$(dirname "$0")/.."
bin/build-ios.sh
bin/ios-cycle.sh q2-asyncjs-expire 1 50 5 -flushOn asyncjs -flushMs 120000
bin/ios-cycle.sh q2-policy-throttle-hold 1 12 5 -bgtask hold -hold flush -flushOn native -flushMs 5000 -inactivePolicy throttle
bin/ios-cycle.sh q2-policy-none-hold 1 12 5 -bgtask hold -hold flush -flushOn native -flushMs 5000 -inactivePolicy none
bin/ios-cycle.sh q2-asyncjs-resign 2 12 5 -flushOn asyncjs -asyncOn willResignActive -flushMs 5000
bin/ios-freeze.sh freeze20 20
bin/ios-freeze.sh freeze60 60
bin/ios-kill.sh kill-fg-none fg
bin/ios-kill.sh kill-fg-reload fg -recover reload
bin/ios-kill.sh kill-bg-none bg
bin/ios-kill.sh kill-bg-reload bg -recover reload
