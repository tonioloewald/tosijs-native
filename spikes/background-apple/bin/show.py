# Prints a run's log without the heartbeats: show.py RUN [extra events to hide]
import json, sys
hide = {'tick', 'ntick'} | set(sys.argv[2:])
t0 = None
for line in open(f'logs/ios-{sys.argv[1]}.log'):
    e = json.loads(line)
    if e.get('ev') in hide: continue
    for k in ('page', 'perf', 'seq', 'foc', 'wall', 'hidden'): e.pop(k, None)
    t = e.pop('nwall'); t0 = t0 or t
    print(f"{(t - t0) / 1000:8.3f} {e.pop('pid')} {e.pop('src')[:2]} {e.pop('ev')} " + json.dumps(e, sort_keys=True)[:260])
