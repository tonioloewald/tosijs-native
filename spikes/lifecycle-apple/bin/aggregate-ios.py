#!/usr/bin/env python3
"""Question 1 across every iOS log: per background cycle, which JS events fired, their
order against the native notifications and the delays.

Usage: bin/aggregate-ios.py logs/ios-*.log
"""
import json
import statistics
import sys
from collections import Counter

cycles = []
js_events = Counter()
for path in sys.argv[1:]:
    entries = [json.loads(line) for line in open(path) if line.strip()]
    for e in entries:
        e["t"] = e["wall"] if e["src"] == "js" else e["nwall"]
        # DOM events only: flush:*, native:* and lc:* are this spike's own log lines.
        if e["src"] == "js" and e["ev"] not in ("tick",) and not e["ev"].startswith(("flush", "native:", "lc:")):
            js_events[e["ev"]] += 1
    entries.sort(key=lambda e: e["t"])
    cur = None
    for e in entries:
        ev, src = e["ev"], e["src"]
        if src == "native" and ev == "willResignActive":
            cur = {"run": path, "resign": e["t"], "between": []}
            cycles.append(cur)
        if cur is None:
            continue
        if src == "native" and ev == "didEnterBackground":
            cur["bg"] = e["t"]
        if src == "native" and ev == "scene.willEnterForeground":
            cur["sceneFg"] = e["t"]
        if src == "native" and ev == "willEnterForeground":
            cur["fg"] = e["t"]
        if src == "native" and ev == "didBecomeActive" and "fg" in cur:
            cur["active"] = e["t"]
            cur = None
            continue
        if src == "js" and ev == "visibilitychange":
            cur["hidden" if e["vis"] == "hidden" else "visible"] = e["t"]
        if src == "js" and ev == "native:didEnterBackground":
            cur["pushBg"] = e["t"]
        if src == "js" and ev == "native:willEnterForeground":
            cur["pushFg"] = e["t"]
        if src == "js" and "bg" not in cur and ev not in ("tick",) and not ev.startswith(("native:", "flush", "lc:")):
            cur["between"].append(ev)

full = [c for c in cycles if "bg" in c and "fg" in c]


def stat(name, values):
    values = [v for v in values if v is not None]
    print(f"  {name}: n={len(values)} min={min(values):.0f} median={statistics.median(values):.0f} max={max(values):.0f} ms")


print(f"{len(full)} complete background/foreground cycles in {len(set(c['run'] for c in full))} runs")
print(f"  visibilitychange hidden seen in {sum('hidden' in c for c in full)}/{len(full)}, "
      f"visible seen in {sum('visible' in c for c in full)}/{len(full)}")
stat("willResignActive -> didEnterBackground", [c["bg"] - c["resign"] for c in full])
stat("didEnterBackground -> pushed event runs in JS", [c["pushBg"] - c["bg"] for c in full if "pushBg" in c])
stat("didEnterBackground -> JS visibilitychange hidden", [c["hidden"] - c["bg"] for c in full if "hidden" in c])
stat("scene.willEnterForeground -> JS visibilitychange visible", [c["visible"] - c["sceneFg"] for c in full if "visible" in c])
stat("JS visibilitychange visible -> UIApplication.willEnterForeground", [c["fg"] - c["visible"] for c in full if "visible" in c])
stat("willEnterForeground -> didBecomeActive", [c["active"] - c["fg"] for c in full if "active" in c])
print(f"  hidden before the pushed didEnterBackground: {sum(c['hidden'] < c['pushBg'] for c in full if 'hidden' in c and 'pushBg' in c)}/{len(full)}")
print(f"  visible before the pushed willEnterForeground: {sum(c['visible'] < c['pushFg'] for c in full if 'visible' in c and 'pushFg' in c)}/{len(full)}")
print(f"  JS events between willResignActive and didEnterBackground: {Counter(e for c in full for e in c['between']) or 'none'}")
late = [(c["run"].split("/")[-1], round(c["hidden"] - c["bg"])) for c in full if "hidden" in c and c["hidden"] - c["bg"] > 200]
print(f"  cycles where hidden came more than 200 ms after didEnterBackground: {late or 'none'}")
print(f"DOM events seen in all runs (other than ticks): {dict(js_events)}")
