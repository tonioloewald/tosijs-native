#!/bin/sh
# A.1: how long may the job run? The job page never says job.done (hold=1); it reports its
# timer every 10 s until the system takes the job back (onStopJob, with its stop reason).
# The process state is sampled from outside every 30 s.
. "$(dirname "$0")/env.sh"
out=$S/logs/a1-hold.log
{
start "job=late" "tick=1000" "hold=1"
sleep 3
A shell input keyevent KEYCODE_HOME; sleep 2
A shell am kill $PKG; sleep 2
echo "pid after am kill: [$(A shell pidof $PKG | tr -d '\r')]"
A logcat -c
echo "--- $(date +%H:%M:%S) cmd jobscheduler run -f $PKG 1"
A shell cmd jobscheduler run -f $PKG 1
end=$(( $(date +%s) + 900 ))
while [ $(date +%s) -lt $end ]; do
  sleep 30
  echo "$(date +%H:%M:%S) $(A shell dumpsys activity processes $PKG | grep -m1 -oE 'curProcState=[0-9]+') $(A shell dumpsys activity oom | grep -E "Proc .*:$PKG/" | sed -E 's/^ *Proc #[ 0-9]+: //; s/ +/ /g' | head -1)"
  if L | grep -q 'job.stop'; then break; fi
done
echo "--- the spike's own lines"
L | cut -c1-400
} > $out 2>&1
echo "done $out"
