#!/bin/sh
# A.3, the parts a3.sh got wrong: a job that declares the network (and what that needs in the
# manifest), forced deep Doze with a job that exists, the battery unplugged, and force-stop read
# from the scheduler's own job state rather than from a count of lines.
. "$(dirname "$0")/env.sh"
out=$S/logs/a3b-jobs.log
state() { A shell cmd jobscheduler get-job-state $PKG 1 | tr -d '\r'; }
ran() { L | grep -E 'job\.(start|done|stop)' | cut -c1-150; L | grep 'job.done' | grep -oE 'host[^,]*,?[^,]*' | sed 's/\\//g' | head -1; }
{
echo "=== a job with setRequiredNetworkType(NETWORK_TYPE_ANY), the manifest without ACCESS_NETWORK_STATE"
A shell am force-stop $PKG; A logcat -c
A shell "am start -W -n $ACT --es opts 'job=net,mixed' --es q tick=1000 --es jobq host=http://10.0.2.2:8757/a3-net" | grep -E 'Status'
sleep 3
A logcat -d -v time < /dev/null | grep -E "spike-bg|AndroidRuntime" | grep -E "job scheduled|FATAL|Exception|Caused by" | cut -c1-300 | head -6
echo "job state: $(state)"
echo "=== forced deep Doze, the battery unplugged, a job that exists"
start "job=late,mixed" "tick=1000" "host=http://10.0.2.2:8757/a3-doze"; sleep 2
A shell input keyevent KEYCODE_HOME; sleep 2; A shell am kill $PKG; sleep 1
A shell dumpsys battery unplug; A shell dumpsys deviceidle force-idle; sleep 2
echo "deep: $(A shell dumpsys deviceidle get deep | tr -d '\r') job state: $(state)"
A logcat -c; echo "--- run -s in Doze:"; A shell cmd jobscheduler run -s $PKG 1; sleep 6; ran
A logcat -c; echo "--- run (soft) in Doze:"; A shell cmd jobscheduler run $PKG 1; sleep 8; ran
A logcat -c; echo "--- run -f in Doze:"; A shell cmd jobscheduler run -f $PKG 1; sleep 10; ran
echo "--- the server saw:"; grep a3-doze $S/server/requests.log | tail -2 | cut -c1-60
A shell dumpsys deviceidle unforce > /dev/null; A shell dumpsys battery reset
echo "=== force-stop"
start "job=late" "tick=1000" ""; sleep 2
echo "before: $(state)"
A shell am force-stop $PKG; sleep 1
echo "after force-stop: $(state)"
echo "jobs listed for the package: $(A shell dumpsys jobscheduler | grep -c "JOB #u0a[0-9]*/1: .*$PKG/.PollJob")"
} > $out 2>&1
echo "done $out"
