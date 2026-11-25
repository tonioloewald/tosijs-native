#!/bin/sh
# A.3: a periodic job that may run only in the last 5 minutes of its 15 (job=late), the
# process killed after HOME, the screen left as it is, and nobody forcing anything: when
# does it run by itself, and what does it manage with the process dead?
. "$(dirname "$0")/env.sh"
out=$S/logs/a3-natural.log
{
A logcat -G 4M; t0=$(date +%s)
start "job=late,mixed" "tick=1000" "host=http://10.0.2.2:8757/a3-late"
sleep 2; L | grep 'job scheduled' | cut -c1-200
A shell input keyevent KEYCODE_HOME; sleep 2; A shell am kill $PKG; sleep 1
echo "$(date +%H:%M:%S) +$(( $(date +%s) - t0 ))s pid after am kill: [$(A shell pidof $PKG | tr -d '\r')] bucket=$(A shell am get-standby-bucket $PKG | tr -d '\r')"
while [ $(( $(date +%s) - t0 )) -lt 1080 ] && ! L | grep -q 'job.done'; do sleep 15; done
echo "$(date +%H:%M:%S) +$(( $(date +%s) - t0 ))s"
L | grep -E 'activity onCreate|job\.(start|done|stop)|web view made' | cut -c1-400
grep a3-late $S/server/requests.log | tail -2 | cut -c1-60
} > $out 2>&1
echo "done $out"
