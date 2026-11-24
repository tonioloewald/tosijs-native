#!/usr/bin/env python3
"""Lines up WebKit's ProcessSuspension log (what the UI process asks RunningBoard for) with
the app's own log, per background cycle. The simulator does not enforce WebContent
suspension, so "last WebProcess assertion released" is when a DEVICE would freeze the page.

Usage: bin/analyze-wk.py logs/ios-RUN        (reads .log and .wklog)
"""
import json
import re
import sys
from datetime import datetime

base = sys.argv[1]
entries = [json.loads(line) for line in open(base + ".log") if line.strip()]
web_pids = {e["webPid"] for e in entries if e.get("ev") == "didFinish"}
rows = []
for e in entries:
    t = e["wall"] if e["src"] == "js" else e["nwall"]
    ev = e["ev"]
    if ev in ("tick", "ntick", "rt", "fetch", "flush:step") or ev.startswith("scene.") or ev.startswith("native:will") or ev == "native:didBecomeActive":
        continue
    if ev == "push:reply":
        continue
    extra = " ".join(f"{k}={e[k]}" for k in ("reason", "steps", "ms", "gap", "frozen", "remaining", "result", "error") if e.get(k) not in (None, -1))
    rows.append((t, f"{'JS ' if e['src'] == 'js' else 'APP'} {ev} {extra}"))

pattern = re.compile(r"^(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d+)\s+\S+\s+(\S+)\[(\d+):")
for line in open(base + ".wklog", errors="replace"):
    m = pattern.match(line)
    if not m or m.group(2) != "Lifecycle":
        continue
    t = datetime.strptime(m.group(1), "%Y-%m-%d %H:%M:%S.%f").timestamp() * 1000
    text = line.split("] ", 2)[-1].strip()
    text = re.sub(r"^0x[0-9a-f]+ -? ?", "", text)
    web = any(f"PID={p}" in text for p in web_pids)
    keep = None
    if web and "setThrottleState" in text:
        kind = re.search(r"type to (\d)", text)
        names = {"0": "Suspended", "1": "Background", "3": "Foreground"}
        keep = f"throttle state -> {names.get(kind.group(1), kind.group(1))} {text[text.find('('):]}"
    elif web and ("Releasing process assertion" in text or "Trying to take RBS assertion" in text):
        keep = re.sub(r" for process with PID=\d+", "", text.split(" - ", 1)[-1])
    elif "runJavaScriptInFrameInScriptWorld" in text:
        keep = ("start " if "Starting" in text else "end ") + "foreground activity 'runJavaScript'"
    elif "BackgroundTask" in text or "view is" in text or "expire" in text.lower() or "PrepareToSuspend(" in text and web:
        keep = text.split(" - ", 1)[-1][:150]
    if keep:
        rows.append((t, "WK  " + keep))

rows.sort()
bg = None
for t, text in rows:
    if text.startswith("APP willResignActive"):
        print()
    if text.startswith("APP didEnterBackground"):
        bg = t
    if bg is None and not text.startswith("APP willResignActive"):
        continue
    print(f"  {t - (bg or t):+8.0f} ms  {text}")
    if text.startswith("APP didBecomeActive"):
        bg = None
