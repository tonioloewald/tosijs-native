#!/usr/bin/env python3
"""For each pause of a recommended-design run: what WebKit's process throttler did to the
page's process while the pause call was pending (it should stay Foreground until the call
settles), beside the app's own 500 ms timer (a stall there is the host, not the hold).
Usage: bin/analyze-hold.py logs/ios-recommended"""
import json
import re
import sys
from datetime import datetime

base = sys.argv[1]
es = [json.loads(line) for line in open(base + ".log")]
web = {e["webPid"] for e in es if e.get("ev") == "didFinish"}
bgs = [e["nwall"] for e in es if e["ev"] == "scene.didEnterBackground"]
settled = [e["nwall"] for e in es if e["ev"] == "pause:settled"]
nticks = [e["nwall"] for e in es if e["ev"] == "ntick"]
stamp = re.compile(r"^(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d+)\s+\S+\s+Lifecycle\[")
kind = re.compile(r"type to (\d)")
names = {"0": "Suspended", "1": "Background", "3": "Foreground"}
wk = []
for line in open(base + ".wklog", errors="replace"):
    m = stamp.match(line)
    if m:
        t = datetime.strptime(m.group(1), "%Y-%m-%d %H:%M:%S.%f").timestamp() * 1000
        wk.append((t, line.split("] ", 2)[-1].strip()))
for n, (bg, done) in enumerate(zip(bgs, settled), 1):
    out = []
    for t, text in wk:
        if not bg - 50 <= t <= done + 1500:
            continue
        at = "%+.0f" % (t - bg)
        if "setThrottleState" in text and any("PID=%d" % p in text for p in web):
            out.append(at + ":" + names.get(kind.search(text).group(1), "?"))
        elif "runJavaScriptInFrameInScriptWorld" in text:
            out.append(at + (":start-runJS" if "Starting" in text else ":end-runJS"))
        elif "not allowed" in text or "expired" in text.lower():
            out.append(at + ":" + text[-60:])
    inside = [t for t in nticks if bg <= t <= done]
    gaps = [round(b - a) for a, b in zip(inside, inside[1:])]
    # "Pending" ends when WebKit ends its own activity for the call (the app's log line for
    # the reply lands a millisecond later), so compare against that, not the app's clock.
    ends = [float(o.split(":")[0]) for o in out if o.endswith(":end-runJS")]
    limit = max(ends) if ends else done - bg
    during = [o for o in out if not o.split(":")[1].startswith(("start", "end")) and float(o.split(":")[0]) < limit]
    print("cycle %d, pause settled at +%.0f ms" % (n, done - bg))
    print("   throttler: " + " ".join(out))
    print("   state changes while pending: %s; app 500 ms timer max gap while pending: %s ms"
          % (during or "none (stayed Foreground)", max(gaps) if gaps else "n/a"))
