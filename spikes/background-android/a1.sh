#!/bin/sh
# A.1 again, with its evidence kept: a periodic JobScheduler job, the app's process dead
# (am kill: the job stays scheduled; force-stop would cancel it), forced to run.
# The job makes a web view from the application context and loads job.html from the APK.
#   a1.sh dead      the process dead; the page's fetch reaches the host server (mixed allowed)
#   a1.sh refused   the same with the shell's default mixed-content mode: the refusal text
#   a1.sh offmain   the web view made on a HandlerThread instead of the main thread
. "$(dirname "$0")/env.sh"
what=$1
out=$S/logs/a1-$what.log
kill_app() {
  A shell input keyevent KEYCODE_HOME; sleep 2
  A shell am kill $PKG; sleep 2
  echo "pid after am kill: [$(A shell pidof $PKG | tr -d '\r')]"
  echo "job still scheduled: $(A shell dumpsys jobscheduler | grep -c "JOB #u0a[0-9]*/1: .*$PKG/.PollJob")"
}
{
case $what in
  dead) start "job=late,mixed" "tick=1000" "host=http://10.0.2.2:8757/a1-dead" ;;
  refused) start "job=late" "tick=1000" "host=http://10.0.2.2:8757/a1-refused" ;;
  offmain) start "job=late,offmain,mixed" "tick=1000" "host=http://10.0.2.2:8757/a1-offmain" ;;
esac
sleep 3
kill_app
A logcat -c
A logcat -b events -c
t=$(date +%s)
echo "--- $(date +%H:%M:%S) cmd jobscheduler run -f $PKG 1"
A shell cmd jobscheduler run -f $PKG 1
sleep 12
echo "--- the spike's own lines"
L | cut -c1-900
echo "--- process events"
A logcat -d -b events -v time < /dev/null | grep -E "am_proc_start|am_proc_died|am_kill" | grep spike | cut -c1-200
echo "--- WebView and console lines that name the fetch or a thread"
A logcat -d -v time < /dev/null | grep -iE "mixed content|cleartext|CONSOLE|thread|WebView.*(must|cannot|different)" | grep -v "spike-bg" | cut -c1-400 | head -20
echo "--- the notification the job posted"
A shell dumpsys notification --noredact | grep -E "NotificationRecord.*$PKG|android.title=|android.text=" | grep -A2 "$PKG" | head -6 | cut -c1-300
echo "--- the server's side"
grep "a1-$what" $S/server/requests.log | tail -2 | cut -c1-90
echo "--- process now: [$(A shell pidof $PKG | tr -d '\r')]"
} > $out 2>&1
echo "done $out"
