#!/usr/bin/env python3
"""Timeline of a kill run (question 4): everything but ticks, relative to the SIGKILL.
Usage: bin/analyze-kill.py logs/ios-kill-NAME"""
import json
import sys

base = sys.argv[1]
host = dict((line.split()[1], int(line.split()[0])) for line in open(base + ".host"))
kill = host["SIGKILL"]
pages = []
for line in open(base + ".log"):
    e = json.loads(line)
    t = e["wall"] if e["src"] == "js" else e["nwall"]
    if e["src"] == "js" and e["page"] not in pages:
        pages.append(e["page"])
    if e["ev"] in ("tick", "ntick", "rt", "fetch") or t < kill - 1500:
        continue
    keep = {k: v for k, v in e.items() if k in ("webPid", "recover", "url", "result", "error", "name", "page", "vis", "state")}
    print(f"  {t - kill:+7.0f} ms  {e['src']:6} {e['ev']} {keep}")
for name, t in host.items():
    if name in ("background", "foreground"):
        print(f"  host: {name} at {t - kill:+.0f} ms")
print("  pages loaded in this run:", pages)
