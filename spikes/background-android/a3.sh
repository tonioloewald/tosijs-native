#!/bin/sh
# A.3: what moves a job's run, read from the scheduler itself; then a reboot.
. "$(dirname "$0")/env.sh"
out=$S/logs/a3-jobs.log
A install -r $S/spike/app/build/outputs/apk/plain/debug/app-plain-debug.apk > /dev/null
job() { A shell dumpsys jobscheduler | awk '/JOB #u0a[0-9]+\/1: .*spike/,/Ready:/' | grep -E 'JOB #|PERIODIC|PERSISTED|Standby bucket|Satisfied constraints|Unsatisfied constraints|Required constraints|Dynamic constraints|Restricted due|Ready:|Minimum latency|Earliest run|Latest run' | cut -c1-220; }
ran() { L | grep -E 'job\.(start|done|stop)' | cut -c1-150; L | grep 'job.done' | grep -oE 'host[^,]*,?[^,]*' | sed 's/\\//g' | head -1; }
{
for kind in periodic soon; do
echo "=== unattended: job=$kind, the process killed after HOME, nobody forcing it (the log is kept from the schedule on)"
start "job=$kind,mixed" "tick=1000" "host=http://10.0.2.2:8757/a3-$kind"; sleep 2; L | grep 'job scheduled' | cut -c1-300
A shell input keyevent KEYCODE_HOME; sleep 2; A shell am kill $PKG; sleep 1; echo "$(date +%H:%M:%S) pid after am kill: [$(A shell pidof $PKG | tr -d '\r')]"
n=0; while [ $n -lt 36 ] && ! L | grep -q 'job.done'; do sleep 5; n=$((n+1)); done
echo "$(date +%H:%M:%S) after $((n*5)) s more:"; L | grep -E 'activity onCreate|job\.(start|done)|activity onStop' | cut -c1-200; grep "a3-$kind" $S/server/requests.log | tail -1 | cut -c1-60
done
echo "=== a period under the minimum (asks for 60 s)"
start "job=short" "tick=1000" ""; sleep 2; L | grep 'job scheduled' | cut -c1-300
echo "=== the job as scheduled, bucket $(A shell am get-standby-bucket $PKG)"
start "job=late,mixed" "tick=1000" "host=http://10.0.2.2:8757/a3-bucket"; sleep 2; job
A shell input keyevent KEYCODE_HOME; sleep 2
echo "=== restricted bucket"
A shell am set-standby-bucket $PKG restricted; echo "bucket now: $(A shell am get-standby-bucket $PKG) (45 is restricted)"; sleep 2; job
A logcat -c; echo "--- cmd jobscheduler run -s (only if every constraint holds):"; A shell cmd jobscheduler run -s $PKG 1; sleep 5; ran
A logcat -c; echo "--- cmd jobscheduler run (soft override):"; A shell cmd jobscheduler run $PKG 1; sleep 6; ran
echo "=== restricted bucket, a job that declares it needs the network (NETWORK_TYPE_ANY)"
start "job=net,mixed" "tick=1000" "host=http://10.0.2.2:8757/a3-restricted-net"; sleep 3; A shell input keyevent KEYCODE_HOME; sleep 2
A shell am set-standby-bucket $PKG restricted; sleep 2; job
A logcat -c; echo "--- run -f, restricted, network declared:"; A shell cmd jobscheduler run -f $PKG 1; sleep 8; ran
A shell am set-standby-bucket $PKG active
echo "=== forced deep Doze (bucket back to $(A shell am get-standby-bucket $PKG))"
A shell dumpsys battery unplug; A shell dumpsys deviceidle force-idle; sleep 2; job
A logcat -c; echo "--- run -s in Doze:"; A shell cmd jobscheduler run -s $PKG 1; sleep 5; ran
A logcat -c; echo "--- run (soft override) in Doze:"; A shell cmd jobscheduler run $PKG 1; sleep 6; ran
A logcat -c; echo "--- run -f in Doze:"; A shell cmd jobscheduler run -f $PKG 1; sleep 6; ran
A shell dumpsys deviceidle unforce; A shell dumpsys battery reset
echo "=== force-stop: lines naming the job afterwards"
A shell am force-stop $PKG; sleep 1; A shell dumpsys jobscheduler | grep -c "$PKG/.PollJob"
echo "=== reboot with a persisted job, the app never opened afterwards"
start "job=late,persisted,mixed" "tick=1000" "host=http://10.0.2.2:8757/after-reboot"; sleep 3; A shell input keyevent KEYCODE_HOME; sleep 1; job
A reboot
"$ADB" -s emulator-5556 wait-for-device
until [ "$(A shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = "1" ]; do sleep 2; done
sleep 15
echo "booted; pid of the app: [$(A shell pidof $PKG)]"; job
A logcat -c; A shell cmd jobscheduler run -f $PKG 1; sleep 12; L | cut -c1-700
tail -1 $S/server/requests.log | cut -c1-120
echo "=== and without PERSISTED"
start "job=late" "tick=1000" ""; sleep 3; A shell input keyevent KEYCODE_HOME; sleep 1
A reboot
"$ADB" -s emulator-5556 wait-for-device
until [ "$(A shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = "1" ]; do sleep 2; done
sleep 15
echo "booted; lines naming the job: $(A shell dumpsys jobscheduler | grep -c "$PKG/.PollJob")"
A shell settings put system screen_off_timeout 1800000
A shell input keyevent KEYCODE_WAKEUP; A shell wm dismiss-keyguard
} > $out 2>&1
echo "a3 done"
