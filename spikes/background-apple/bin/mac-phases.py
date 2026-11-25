# Per phase of a macOS run: page timer gaps (the 500 ms heartbeat), native timer gaps, audio,
# and what the page was told. mac-phases.py RUN
import json, sys, statistics as st
ev = [json.loads(l) for l in open(f'logs/mac-{sys.argv[1]}.log')]
t0 = ev[0]['nwall']
phase, rows, cur = None, [], None
for e in ev:
    k = e.get('ev')
    if k == 'phase:begin':
        cur = {'phase': e['phase'], 't': (e['nwall'] - t0) / 1000, 'p': [], 'n': [], 'ct': [], 'ev': [], 'end': None}
        rows.append(cur)
    elif k == 'phase:end' and cur:
        cur['end'] = (e['nwall'] - t0) / 1000
    elif cur is None:
        continue
    elif k == 'tick' and e['src'] == 'js':
        cur['p'].append((e['wall'] - t0) / 1000, ) or cur.setdefault('dw', []).append(e['dWall'])
        cur['ct'].append(e.get('ct'))
        cur['vis'] = e.get('vis')
    elif k == 'ntick':
        cur['n'].append(e['dWall'])
    elif e['src'] == 'js' and k not in ('tick', 'load'):
        cur['ev'].append(f"{(e.get('wall', e['nwall']) - t0) / 1000:.1f}:{k}")
    elif k and k.startswith(('scheduler', 'win.', 'app.')):
        cur['ev'].append(f"{(e['nwall'] - t0) / 1000:.1f}:{k}")
for r in rows:
    dw = r.get('dw', [])
    gaps = sorted(dw)
    print(f"{r['phase']:12s} {r['t']:6.1f}-{r['end'] or 0:6.1f}s  page ticks={len(dw):3d} dWall med={st.median(dw) if dw else 0:.0f} max={max(dw) if dw else 0} | native ticks={len(r['n'])} max={max(r['n']) if r['n'] else 0:.0f} | ct {r['ct'][0] if r['ct'] else '-'} -> {r['ct'][-1] if r['ct'] else '-'} | vis={r.get('vis')}")
    if r['ev']: print('     ', ' '.join(r['ev'])[:600])
