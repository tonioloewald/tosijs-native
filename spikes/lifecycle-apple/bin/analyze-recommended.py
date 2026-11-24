#!/usr/bin/env python3
"""The recommended-design run: per cycle, the lifecycle state machine's events, the flush
and the hold, relative to scene.didEnterBackground; then the alternation check.
Usage: bin/analyze-recommended.py logs/ios-recommended.log"""
import json
import sys

rows = []
for line in open(sys.argv[1]):
    e = json.loads(line)
    if e["ev"].startswith(("lc:", "pause:", "bgtask:")) or e["ev"] in ("flush:done", "flush:gap", "scene.didEnterBackground", "scene.willEnterForeground"):
        rows.append((e["wall"] if e["src"] == "js" else e["nwall"], e))
rows.sort(key=lambda r: r[0])
bg = None
sequence = []
for t, e in rows:
    if e["ev"] == "scene.didEnterBackground":
        bg = t
        print()
    keep = {k: v for k, v in e.items() if k in ("source", "what", "steps", "ms", "frozen", "ok", "reason", "remaining", "gap")}
    print("  %+7.0f ms  %-6s %s %s" % (t - (bg or t), e["src"], e["ev"], keep))
    if e["ev"] in ("lc:pause", "lc:resume"):
        sequence.append(e["ev"][3:])
print("\nevents the game saw:", " ".join(sequence))
print("strict alternation:", all(a != b for a, b in zip(sequence, sequence[1:])) and sequence[:1] == ["pause"])
