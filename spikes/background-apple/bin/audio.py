# One line per second of a run: what the app and the page say about the audio.
# audio.py RUN     columns: t(s) | app state, bg time left | native ticks | page ticks (by the page's own clock) | paused, currentTime | ctx state, ctx time | vis
import json, sys
ev = [json.loads(l) for l in open(f'logs/ios-{sys.argv[1]}.log')]
t0 = ev[0]['nwall']
host = [(int(l.split()[0]), ' '.join(l.split()[1:])) for l in open(f'logs/ios-{sys.argv[1]}.host')]
end = max(e['nwall'] for e in ev)
sec = lambda t: int((t - t0) // 1000)
rows = {}
for e in ev:
    if e.get('ev') == 'ntick':
        r = rows.setdefault(sec(e['nwall']), {}); r['n'] = r.get('n', 0) + 1; r['state'] = e['state']; r['rem'] = e['remaining']; r['cat'] = e['session']['cat']; r['np'] = e['np']
    elif e.get('ev') == 'tick':
        r = rows.setdefault(sec(e['wall']), {}); r['p'] = r.get('p', 0) + 1; r['a'] = e
marks = {}
for t, w in host: marks.setdefault(sec(t), []).append(w)
for e in ev:
    if e['src'] == 'js' and e.get('ev') not in ('tick', 'load') or e.get('ev', '').startswith(('audio.', 'uitask', 'bgtask:exp', 'fetch:')):
        marks.setdefault(sec(e.get('wall', e['nwall'])), []).append(e['ev'] + (':' + str(e.get('ctx')) if e['ev'].startswith('ctx') else ''))
for s in range(0, sec(end) + 1):
    r = rows.get(s, {}); a = r.get('a')
    print(f"{s:4d} | {r.get('state', '-'):10s} {str(r.get('rem', '')):>5s} | n={r.get('n', 0)} p={r.get('p', 0)} | " +
          (f"paused={str(a['paused'])[0]} ct={a['ct']:7.2f} | ctx={a['ctx']} {a['ctxT']} | {a['vis'][:3]} dW={a['dWall']}" if a else "(no page tick)") +
          f" | {r.get('cat', '')} np={r.get('np', {}).get('title')}/{r.get('np', {}).get('state')}" + ("   <- " + ', '.join(marks[s]) if s in marks else ''))
