#!/usr/bin/env python3
"""Summarises an iOS lifecycle log: per background cycle, the order of native notifications
and JS events (each on its OWN clock: JS `wall`, native `nwall`), how long JS and native
timers kept running after didEnterBackground, and the gap on resume.

Usage: bin/analyze.py logs/ios-RUN.log [--ticks]
"""
import json
import sys

path = sys.argv[1]
show_ticks = "--ticks" in sys.argv
entries = [json.loads(line) for line in open(path) if line.strip()]
for e in entries:
    e["t"] = e["wall"] if e["src"] == "js" else e["nwall"]
entries.sort(key=lambda e: e["t"])

cycles = []
current = None
for e in entries:
    if e["src"] == "native" and e["ev"] == "willResignActive":
        current = {"events": [], "bg": None, "fg": None}
        cycles.append(current)
    if current is None:
        continue
    current["events"].append(e)
    if e["src"] == "native" and e["ev"] == "didEnterBackground":
        current["bg"] = e["t"]
    if e["src"] == "native" and e["ev"] == "willEnterForeground":
        current["fg"] = e["t"]


def label(e):
    src = "JS    " if e["src"] == "js" else "native"
    extra = ""
    if e["src"] == "js":
        extra = f" vis={e['vis']}"
        if e["ev"] == "tick":
            extra += f" dWall={e['dWall']} dPerf={e['dPerf']} raf={e['raf']}"
        if e["ev"].startswith("flush"):
            for k in ("reason", "i", "ms", "steps", "gap", "maxGap", "frozen"):
                if e.get(k) is not None:
                    extra += f" {k}={e[k]}"
        lag = e["nwall"] - e["wall"]
        if lag > 50:
            extra += f" (reached native +{lag:.0f} ms later)"
    else:
        for k in ("remaining", "reason", "name", "ms", "result", "error", "i", "state", "webPid", "query"):
            if e.get(k) not in (None, -1):
                extra += f" {k}={e[k]}"
    return f"{src} {e['ev']}{extra}"


for n, c in enumerate(cycles, 1):
    bg = c["bg"] or c["events"][0]["t"]
    print(f"\n=== cycle {n}: didEnterBackground at {bg:.0f}, "
          f"background for {((c['fg'] or bg) - bg) / 1000:.1f} s ===")
    for e in c["events"]:
        if e["ev"] in ("tick", "ntick") and not show_ticks:
            continue
        print(f"  {e['t'] - bg:+8.0f} ms  {label(e)}")
    js_ticks = [e for e in c["events"] if e["ev"] == "tick"]
    nticks = [e for e in c["events"] if e["ev"] == "ntick"]
    if c["fg"]:
        during = [e for e in js_ticks if bg < e["t"] < c["fg"]]
        nduring = [e for e in nticks if bg < e["t"] < c["fg"] - 300]
        after = [e for e in js_ticks if e["t"] >= c["fg"] - 300]
        print(f"  -- JS ticks while backgrounded: {len(during)}"
              + (f", last at {during[-1]['t'] - bg:+.0f} ms, gaps (dWall) "
                 f"{[e['dWall'] for e in during]}" if during else ""))
        print(f"  -- native ticks while backgrounded: {len(nduring)}"
              + (f", last at {nduring[-1]['t'] - bg:+.0f} ms, remaining "
                 f"{[e.get('remaining') for e in nduring][:6]}..{[e.get('remaining') for e in nduring][-2:]}"
                 if nduring else ""))
        big = max(js_ticks, key=lambda e: e["dWall"]) if js_ticks else None
        if big:
            print(f"  -- biggest JS tick gap this cycle: dWall={big['dWall']} dPerf={big['dPerf']} "
                  f"at {big['t'] - bg:+.0f} ms")
        if after:
            print(f"  -- first tick after foreground: dWall={after[0]['dWall']} dPerf={after[0]['dPerf']}")
