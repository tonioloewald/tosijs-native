// The page a job loads, with nobody looking. It measures what it is given (timers, frames,
// storage, the network) and hands the result to the native side with `job.done`.
// Query: host=<url> also fetches that url; hold=1 never finishes (how long may a job run?).
const q = new URLSearchParams(location.search)
const call = (method, args = {}) => webkit.messageHandlers.tosijsNative.postMessage({ method, args })
const log = (text) => call('log', { text })
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms))

;(async () => {
  const started = performance.now()
  const r = { vis: document.visibilityState, hidden: document.hidden, focus: document.hasFocus() }
  log(`job page running ${JSON.stringify(r)}`)
  // Ten 100 ms timeouts in a chain: each gap, in ms.
  const gaps = []
  let t = performance.now()
  for (let i = 0; i < 10; i++) {
    await sleep(100)
    const now = performance.now()
    gaps.push(Math.round(now - t))
    t = now
  }
  r.timeouts = gaps
  // Does a frame ever come?
  r.raf = await Promise.race([new Promise((ok) => requestAnimationFrame(() => ok(true))), sleep(1500).then(() => false)])
  // The profile is the app's: what the main page wrote.
  r.localStorage = localStorage.getItem('spike')
  localStorage.setItem('spike-job', 'written by the job page at ' + Date.now())
  try {
    const res = await fetch('data.json', { cache: 'no-store' })
    r.own = { status: res.status, body: await res.json() }
  } catch (e) {
    r.own = String(e)
  }
  if (q.get('host')) {
    const s = performance.now()
    try {
      const res = await fetch(q.get('host'), { cache: 'no-store' })
      r.host = { status: res.status, body: (await res.text()).slice(0, 80), ms: Math.round(performance.now() - s) }
    } catch (e) {
      r.host = String(e)
    }
  }
  r.ms = Math.round(performance.now() - started)
  if (q.get('hold')) {
    log(`job page holding ${JSON.stringify(r)}`)
    let n = 0
    let last = performance.now()
    let maxGap = 0
    let lastReport = last
    setInterval(() => {
      const now = performance.now()
      maxGap = Math.max(maxGap, now - last)
      last = now
      n++
      if (now - lastReport >= 10000) {
        log(`job hold tick n=${n} span=${Math.round(now - lastReport)} maxGap=${Math.round(maxGap)} since=${Math.round((now - started) / 1000)}s`)
        n = 0
        maxGap = 0
        lastReport = now
      }
    }, 100)
    return
  }
  await call('job.done', { summary: JSON.stringify(r) })
})()
