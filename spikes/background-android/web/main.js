// The page of the activity. Everything it sees goes to logcat through the bridge, with the
// state that matters attached. Query:
//   tick=100            the interval timer whose cadence shows throttling (ms)
//   audio=element|webaudio|both
//   ms=1                give navigator.mediaSession metadata and handlers
//   np=session|fgs      tell the native side (MediaSession; fgs adds the foreground service)
//   fetch=<url>&every=5000   fetch that url on a timer (the "next track" request)
//   fgsAfter=<ms>       ask for the foreground service that long after the native `pause`
//                       (the app is in the background by then: is it refused?)
//   fgsOnMedia=1        ask for it when the system's play button arrives (is that allowed?)
const q = new URLSearchParams(location.search)
const call = (method, args = {}) => webkit.messageHandlers.tosijsNative.postMessage({ method, args })
const log = (text) => call('log', { text })
const audio = document.getElementById('a')
let ctx = null
let timeupdates = 0
let track = 1

const state = () =>
  JSON.stringify({
    vis: document.visibilityState,
    focus: document.hasFocus(),
    paused: audio.paused,
    t: +audio.currentTime.toFixed(2),
    tu: timeupdates,
    ctx: ctx ? ctx.state : '-',
    ctxT: ctx ? +ctx.currentTime.toFixed(2) : 0,
  })

for (const e of ['visibilitychange', 'freeze', 'resume', 'pagehide', 'pageshow'])
  document.addEventListener(e, () => log(`event document.${e} ${state()}`))
// A message to the native side sent while the page is being frozen may never arrive, so the
// lifecycle events are also written down here, and read back when the activity resumes.
const seen = []
for (const e of ['freeze', 'resume'])
  document.addEventListener(e, () => {
    seen.push(`${e}@${Date.now()}`)
    try { localStorage.setItem('lifecycle', seen.join(' ')) } catch (x) {}
  })
for (const e of ['pagehide', 'pageshow', 'focus', 'blur'])
  window.addEventListener(e, () => log(`event window.${e} ${state()}`))
for (const e of ['play', 'playing', 'pause', 'waiting', 'stalled', 'ended', 'error', 'volumechange'])
  audio.addEventListener(e, () => {
    log(`event audio.${e} ${state()} volume=${audio.volume} muted=${audio.muted}`)
    if ((e === 'playing' || e === 'pause') && q.get('np')) tellNative()
  })
audio.addEventListener('timeupdate', () => timeupdates++)

const tellNative = () =>
  call('playback.state', {
    playing: !audio.paused,
    position: audio.currentTime,
    duration: audio.duration || 0,
    title: `Track ${track}`,
    artist: 'Spike',
  })

// What the system's buttons do, whichever way they arrive.
const askForService = async (why) => {
  const r = await call('playback.start', {
    fgs: true,
    playing: !audio.paused,
    position: audio.currentTime,
    duration: audio.duration || 0,
    title: `Track ${track}`,
    artist: 'Spike',
  })
  log(`playback.start (${why}) -> ${JSON.stringify(r)} ${state()}`)
}

const act = async (action) => {
  if (action === 'play') {
    if (q.get('fgsOnMedia')) await askForService('on the system play button')
    audio.play().then(
      () => log(`audio.play() from the play button resolved ${state()}`),
      (e) => log(`audio.play() from the play button rejected: ${e}`)
    )
  }
  else if (action === 'pause') audio.pause()
  else if (action === 'next' || action === 'nexttrack') {
    track++
    fetch('data.json', { cache: 'no-store' }).then((r) => {
      log(`next track: fetch ${r.status}, now track ${track}`)
      audio.currentTime = 0
      if (q.get('np')) tellNative()
    })
  } else if (action === 'previous' || action === 'previoustrack') {
    track--
    audio.currentTime = 0
    if (q.get('np')) tellNative()
  }
}

for (const e of ['pause', 'resume', 'media', 'job'])
  window.addEventListener('tosijs-native:' + e, (event) => {
    log(`native ${e} ${JSON.stringify(event.detail)} ${state()}`)
    if (e === 'media') act(event.detail.action)
    if (e === 'pause' && q.get('fgsAfter')) setTimeout(() => askForService('from the background'), +q.get('fgsAfter'))
    if (e === 'job') job(event.detail)
    if (e === 'resume') log(`lifecycle events written down: [${localStorage.getItem('lifecycle') || ''}] now=${Date.now()}`)
  })

// A job that found this page alive: do the work here. The page may have been hidden for
// minutes, so say whether a timer set now ever fires, and whether the network answers.
async function job(detail) {
  const started = performance.now()
  const r = { where: 'the live page', vis: document.visibilityState }
  let timer = 'never fired'
  setTimeout(() => (timer = `fired after ${Math.round(performance.now() - started)}ms`), 50)
  try {
    const res = await fetch('data.json', { cache: 'no-store' })
    r.own = { status: res.status, body: await res.json() }
  } catch (e) {
    r.own = String(e)
  }
  const host = new URLSearchParams(detail.q || '').get('host')
  if (host) {
    const s = performance.now()
    try {
      const res = await fetch(host, { cache: 'no-store' })
      r.host = { status: res.status, body: (await res.text()).slice(0, 80), ms: Math.round(performance.now() - s) }
    } catch (e) {
      r.host = String(e)
    }
  }
  r.ms = Math.round(performance.now() - started)
  r.timer50 = timer
  call('job.done', { summary: JSON.stringify(r) })
}

// The interval timer: how many ticks came, and the longest gap between two, each second.
const TICK = +(q.get('tick') || 100)
let last = performance.now()
let lastReport = last
let n = 0
let maxGap = 0
setInterval(() => {
  const now = performance.now()
  maxGap = Math.max(maxGap, now - last)
  last = now
  n++
  if (now - lastReport >= 1000) {
    log(`tick n=${n} span=${Math.round(now - lastReport)} maxGap=${Math.round(maxGap)} wall=${Date.now()} ${state()}`)
    n = 0
    maxGap = 0
    lastReport = now
  }
}, TICK)

if (q.get('fetch')) {
  setInterval(async () => {
    const started = performance.now()
    try {
      const res = await fetch(q.get('fetch'), { cache: 'no-store' })
      log(`fetch ${q.get('fetch')} -> ${res.status} in ${Math.round(performance.now() - started)}ms ${(await res.text()).slice(0, 60)}`)
    } catch (e) {
      log(`fetch ${q.get('fetch')} failed: ${e}`)
    }
  }, +(q.get('every') || 5000))
}

async function start() {
  localStorage.setItem('spike', 'written by the main page at ' + Date.now())
  log(
    `page loaded ua=${navigator.userAgent} mediaSession=${'mediaSession' in navigator} ` +
      `MediaMetadata=${typeof MediaMetadata} wakeLock=${'wakeLock' in navigator} ${state()}`
  )
  const kind = q.get('audio')
  if (kind === 'element' || kind === 'both') {
    audio.src = 'tone.wav'
    try {
      await audio.play()
      log(`audio.play() resolved duration=${audio.duration} ${state()}`)
    } catch (e) {
      log(`audio.play() rejected: ${e}`)
    }
  }
  if (kind === 'webaudio' || kind === 'both') {
    ctx = new AudioContext()
    ctx.addEventListener('statechange', () => log(`event ctx.statechange ${state()}`))
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    gain.gain.value = 0.2
    osc.frequency.value = 330
    osc.connect(gain).connect(ctx.destination)
    osc.start()
    try {
      await ctx.resume()
      log(`ctx.resume() resolved sampleRate=${ctx.sampleRate} ${state()}`)
    } catch (e) {
      log(`ctx.resume() rejected: ${e}`)
    }
  }
  if (q.get('ms') && 'mediaSession' in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({ title: 'Track 1 (web)', artist: 'Spike', album: 'From the page' })
    for (const action of ['play', 'pause', 'nexttrack', 'previoustrack', 'stop', 'seekto']) {
      try {
        navigator.mediaSession.setActionHandler(action, (details) => {
          log(`mediaSession action ${details.action} ${state()}`)
          act(details.action)
        })
      } catch (e) {
        log(`mediaSession.setActionHandler(${action}) threw ${e}`)
      }
    }
    navigator.mediaSession.playbackState = 'playing'
    log(`mediaSession set: metadata, handlers, playbackState=${navigator.mediaSession.playbackState}`)
  }
  if (q.get('np')) {
    const r = await call('playback.start', {
      fgs: q.get('np') === 'fgs',
      playing: !audio.paused || (ctx && ctx.state === 'running'),
      position: audio.currentTime,
      duration: audio.duration || 0,
      title: `Track ${track}`,
      artist: 'Spike',
    })
    log(`playback.start -> ${JSON.stringify(r)}`)
  }
}
start()
