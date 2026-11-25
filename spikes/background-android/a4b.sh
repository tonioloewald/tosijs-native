#!/bin/sh
# A.4: WorkManager's periodic work forced to run with the process dead (a4-workmanager.log
# could not find its JobScheduler id).
. "$(dirname "$0")/env.sh"
out=$S/logs/a4b-workmanager-dead.log
{
A install -r $S/spike/app/build/outputs/apk/wm/debug/app-wm-debug.apk > /dev/null
start "wm=periodic" "tick=1000" "host=http://10.0.2.2:8757/work-dead"; sleep 6
echo "--- what WorkManager gave JobScheduler:"
A shell dumpsys jobscheduler | grep -E "JOB #u0a[0-9]+/[0-9]+: .*spike" | cut -c1-200
id=$(A shell dumpsys jobscheduler | grep -E "JOB #u0a[0-9]+/[0-9]+: .*spike.*SystemJobService" | head -1 | sed -E 's/.*JOB #u0a[0-9]+\/([0-9]+):.*/\1/' | tr -d '\r')
echo "job id: [$id]"
A shell dumpsys jobscheduler | awk "/JOB #u0a[0-9]+\/$id: .*spike/,/Ready:/" | grep -E "PERIODIC|PERSISTED|Required|Ready:" | cut -c1-200
A shell input keyevent KEYCODE_HOME; sleep 2; A shell am kill $PKG; sleep 1; echo "pid after am kill: [$(A shell pidof $PKG | tr -d '\r')]"
A logcat -c; A shell cmd jobscheduler run -f $PKG $id; sleep 10; L | cut -c1-500
grep work-dead $S/server/requests.log | tail -1 | cut -c1-60
A shell am force-stop $PKG
A install -r $S/spike/app/build/outputs/apk/plain/debug/app-plain-debug.apk > /dev/null
} > $out 2>&1
echo "done $out"
