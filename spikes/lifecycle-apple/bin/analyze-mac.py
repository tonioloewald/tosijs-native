#!/usr/bin/env python3
"""Summarises a macOS lifecycle log: per phase, the native notifications and JS events in
order (each on its own clock), then the JS 250 ms tick gaps, rAF frames and the native
500 ms tick gaps while the phase lasted.

Usage: bin/analyze-mac.py logs/mac-RUN.log [--events-only]
"""
import json
import statistics
import sys

entries = [json.loads(line) for line in open(sys.argv[1]) if line.strip()]
for e in entries:
    e["t"] = e["wall"] if e["src"] == "js" else e["nwall"]
entries.sort(key=lambda e: e["t"])
t0 = entries[0]["t"]

KEEP = ("phase", "active", "hidden", "mini", "winVisible", "appVisible", "name", "ms", "result",
        "error", "why", "kind", "reason", "i")


def label(e):
    if e["src"] == "js":
        extra = f"vis={e['vis']} foc={e['foc']}"
        if e["ev"].startswith("flush"):
            for k in ("reason", "i", "ms", "steps", "gap", "maxGap", "frozen"):
                if e.get(k) is not None:
                    extra += f" {k}={e[k]}"
        return f"JS     {e['ev']} {extra}"
    extra = " ".join(f"{k}={e[k]}" for k in KEEP if e.get(k) is not None)
    return f"native {e['ev']} {extra}"


def stats(values):
    if not values:
        return "none"
    values = sorted(values)
    return (f"n={len(values)} min={values[0]} median={statistics.median(values):.0f} "
            f"max={values[-1]}")


phase = None
start = None
for e in entries:
    if e["ev"] in ("tick", "ntick", "push:reply", "rt", "fetch", "flush:step"):
        continue
    print(f"{(e['t'] - t0) / 1000:8.2f} s  {label(e)}")
    if e["ev"] == "phase:begin":
        phase, start = e["phase"], e["t"]
    if e["ev"] == "phase:end" and "--events-only" not in sys.argv:
        end = e["t"]
        # skip the first 2 s: the transition itself
        ticks = [x for x in entries if x["ev"] == "tick" and start + 2000 < x["t"] <= end]
        nticks = [x for x in entries if x["ev"] == "ntick" and start + 2000 < x["t"] <= end]
        ngaps = [round(b["t"] - a["t"]) for a, b in zip(nticks, nticks[1:])]
        frames = sum(x["raf"] for x in ticks)
        seconds = (end - start - 2000) / 1000
        print(f"           >> {phase}: JS tick gaps (250 ms timer) {stats([x['dWall'] for x in ticks])}; "
              f"rAF {frames} frames in {seconds:.0f} s ({frames / seconds:.1f}/s); "
              f"native 500 ms timer gaps {stats(ngaps)}")
        all_ticks = [x for x in entries if x["ev"] == "tick" and start < x["t"] <= end]
        if all_ticks:
            print(f"           >> last JS tick {(all_ticks[-1]['t'] - start) / 1000:.1f} s into the phase, "
                  f"then silent for {(end - all_ticks[-1]['t']) / 1000:.1f} s until it ended; "
                  f"{len(all_ticks)} ticks in {(end - start) / 1000:.0f} s")
        else:
            print(f"           >> NO JS tick at all in this phase ({(end - start) / 1000:.0f} s)")
        late = [x for x in ticks if x["dWall"] > 2000]
        if late:
            print(f"           >> gaps over 2 s: {[(round((x['t'] - start) / 1000), x['dWall']) for x in late]}")
