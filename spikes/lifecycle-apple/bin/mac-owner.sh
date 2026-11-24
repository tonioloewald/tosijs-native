#!/bin/sh
# FOR THE OWNER, with the display awake and the screen unlocked (the spike could only run
# with the display asleep). A small window appears bottom-left for about four minutes.
#   bin/mac-owner.sh visible   # never takes focus: visible, covered, minimised, hidden
#   bin/mac-owner.sh focus     # TAKES KEYBOARD FOCUS for 30 s, then gives it up: blur/focus
#   bin/mac-owner.sh sleep     # runs 3 minutes: choose Apple menu > Sleep, wake after 30 s
cd "$(dirname "$0")/.."
case "$1" in
  visible) bin/mac-run.sh owner-visible -phases visible,covered,miniaturized,hidden,orderedOut -flushOn visibility -flushMs 3000 ;;
  focus) bin/mac-run.sh owner-focus -phases active,deactivated,visible -phase 30 ;;
  sleep) bin/mac-run.sh owner-sleep -phases visible -phase 180 ;;
  *) echo "usage: bin/mac-owner.sh visible|focus|sleep"; exit 1 ;;
esac
python3 bin/analyze-mac.py "logs/mac-owner-$1.log"
[ "$1" = sleep ] && python3 - <<'PY'
import json
es = [json.loads(l) for l in open("logs/mac-owner-sleep.log")]
print("workspace notifications:", [(e["ev"], e["nwall"]) for e in es if e["ev"].startswith("workspace.")])
print("JS ticks with a gap over 3 s (dWall = wall clock, dPerf = performance.now):",
      [(e["dWall"], e["dPerf"]) for e in es if e["ev"] == "tick" and e["dWall"] > 3000])
PY
