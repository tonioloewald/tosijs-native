#!/bin/sh
# One unattended scenario, start to finish:
#   scenario.sh <name> <opts> <page query> <job query> <steps...>
# A step is: home | off (screen off) | on (screen on, unlocked) | back (the app to the front)
#            | doze (force deep idle) | undoze | wait:<seconds> | sh:<adb shell command>
#            | emu:<emulator console command, e.g. gsm call 5551234>
# During every wait the process state is sampled every 5 s from outside (dumpsys does not
# wake the app). Leaves logs/<name>.spike.log (the page's and the shell's own lines),
# logs/<name>.state.log (the samples) and logs/<name>.events.log (freezer and process events).
. "$(dirname "$0")/env.sh"
name=$1; opts=$2; q=$3; jobq=$4; shift 4
out=$S/logs/$name
t0=$(date +%s)
APPUID=$(A shell cmd package list packages -U $PKG | sed -E 's/.*uid://' | tr -d '\r')
stamp() { echo "$(date +%H:%M:%S) +$(( $(date +%s) - t0 ))s $*" >> $out.state.log; }
sample() {
  line=$(A shell dumpsys activity processes $PKG | awk '
    /ProcessRecord\{/ && /\*APP\*/ { who = ($0 ~ /sandboxed/) ? "renderer" : "app" }
    /curProcState=/ { split($1, a, "="); st[who] = a[2] }
    /isFrozen=/ { n = split($0, f, " "); for (i = 1; i <= n; i++) if (f[i] ~ /isFrozen/) fr[who] = f[i] }
    END { printf "app procState=%s %s | renderer procState=%s %s", st["app"], fr["app"], st["renderer"], fr["renderer"] }')
  adj=$(A shell dumpsys activity oom | grep -E "Proc .*:$PKG/" | sed -E 's/^ *Proc #[ 0-9]+: //; s/ +/ /g' | head -1)
  # the system's own view of the page's audio: each player of this uid, and who holds focus
  audio=$(A shell dumpsys audio | awk -v uid="u/pid:$APPUID/" '
    index($0, uid) { st = ""; mu = ""; n = split($0, f, " "); for (i = 1; i <= n; i++) { if (f[i] ~ /^state:/) st = f[i]; if (f[i] ~ /^mutedState:/) mu = f[i]; if (f[i] ~ /^type:/) ty = f[i] } players = players " [" ty " " st " " mu "]" }
    /Audio Focus stack entries/ { infocus = 1; next }
    infocus && /source:/ { top = $0; sub(/.*client: /, "", top); sub(/ -- flags.*loss: /, " loss:", top); sub(/ -- notified.*/, "", top); sub(/android.media.AudioManager@[0-9a-f]+/, "", top); depth++ }
    infocus && /^$/ { infocus = 0 }
    END { printf "players:%s | focus depth=%d top=%s", (players == "" ? " none" : players), depth, top }')
  stamp "$line | $adj | $audio"
}
: > $out.state.log
A logcat -b events -c
start "$opts" "$q" "$jobq" >> $out.state.log
sleep 6
sample
for step in "$@"; do
  stamp "STEP $step"
  case $step in
    home) A shell input keyevent KEYCODE_HOME ;;
    off) A shell input keyevent KEYCODE_SLEEP ;;
    on) A shell input keyevent KEYCODE_WAKEUP; A shell wm dismiss-keyguard ;;
    back) A shell am start -n $ACT > /dev/null ;;
    doze) A shell dumpsys battery unplug; A shell dumpsys deviceidle force-idle >> $out.state.log ;;
    undoze) A shell dumpsys deviceidle unforce >> $out.state.log; A shell dumpsys battery reset ;;
    wait:*) end=$(( $(date +%s) + ${step#wait:} )); while [ $(date +%s) -lt $end ]; do sleep 5; sample; done ;;
    sh:*) A shell "${step#sh:}" >> $out.state.log 2>&1 ;;
    emu:*) A emu ${step#emu:} >> $out.state.log 2>&1 ;;
  esac
done
sleep 3
sample
L > $out.spike.log
A logcat -d -b events -v time < /dev/null | grep -E "am_freeze|am_unfreeze|am_proc_died|am_kill|am_proc_start" | grep -E "spike" | cut -c1-220 > $out.events.log
echo "done $name: $(wc -l < $out.spike.log) lines"
