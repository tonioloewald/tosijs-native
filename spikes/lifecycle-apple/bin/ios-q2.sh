#!/bin/sh
# Question 2: what can the page still do after didEnterBackground, with and without a
# background task? Each line is one run of bin/ios-cycle.sh (RUN CYCLES BG_S FG_S args).
cd "$(dirname "$0")/.."
bin/ios-cycle.sh q2-none 2 12 5
bin/ios-cycle.sh q2-flush-nohold 2 12 5 -flushOn native -flushMs 5000
bin/ios-cycle.sh q2-flush-hold 3 12 5 -bgtask hold -hold flush -flushOn native -flushMs 5000
bin/ios-cycle.sh q2-flush-vis-hold 2 12 5 -bgtask hold -hold flush -flushOn visibility -flushMs 5000
bin/ios-cycle.sh q2-asyncjs-nohold 2 12 5 -flushOn asyncjs -flushMs 5000
bin/ios-cycle.sh q2-asyncjs-hold 2 12 5 -bgtask hold -hold flush -flushOn asyncjs -flushMs 5000
bin/ios-cycle.sh q2-hold20 1 30 5 -bgtask hold -hold 20
bin/ios-cycle.sh q2-expire 1 50 5 -bgtask hold -hold expire -flushOn native -flushMs 120000
bin/ios-cycle.sh q2-delay-hold 1 40 5 -bgtask hold -hold flush -flushOn native -flushMs 3000 -flushDelay 100
bin/ios-cycle.sh q2-resign-hold 2 12 5 -bgtask hold -hold flush -flushOn native -pauseOn willResignActive -flushMs 5000
