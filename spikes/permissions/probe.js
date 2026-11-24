// Spike: the page side. Asks the shell which scenario to run (debug.mode), runs it, and
// hands the result back (debug.report). Every probe is time-boxed: a prompt nobody answers
// shows up as "pending", next to what the shell saw on screen (debug.ui).

const handler = window.webkit?.messageHandlers?.tosijsNative
const call = (method, args = {}) => handler.postMessage({ method, args })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const describe = (e) => (e && e.name ? `${e.name}: ${e.message}` : String(e))

const settle = (make, ms = 5000) => {
  let promise
  try {
    promise = Promise.resolve(make())
  } catch (e) {
    return Promise.resolve({ threw: describe(e) })
  }
  return Promise.race([
    promise.then(
      (value) => ({ ok: value === undefined ? 'undefined' : value }),
      (e) => ({ rejected: describe(e) })
    ),
    new Promise((r) => setTimeout(() => r({ pending: `still pending after ${ms} ms` }), ms)),
  ])
}

// Runs fn inside a real user gesture: the shell calls it with evaluateJavaScript.
window.__g = {}
const withGesture = (name, fn, ms = 5000) =>
  new Promise((resolve) => {
    window.__g[name] = () => {
      settle(fn, ms).then(resolve)
    }
    call('debug.gesture', { name })
  })

let env = {}
let target = ''
const query = (name) =>
  navigator.permissions
    ? settle(() => navigator.permissions.query({ name }).then((s) => s.state), 3000)
    : 'no navigator.permissions'

function idb() {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('spike', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('kv')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const tx = open.result.transaction('kv', 'readwrite')
      const store = tx.objectStore('kv')
      const get = store.get('marker')
      get.onsuccess = () => {
        store.put(String(Date.now()), 'marker')
        tx.oncomplete = () => resolve({ before: get.result ?? null })
      }
      tx.onerror = () => reject(tx.error)
    }
  })
}

async function features() {
  const r = {}
  r.href = location.href
  r.origin = location.origin
  r.isSecureContext = window.isSecureContext
  r.crossOriginIsolated = window.crossOriginIsolated
  r.userAgent = navigator.userAgent
  const md = navigator.mediaDevices
  r.mediaDevices = typeof md
  r.getUserMedia = typeof md?.getUserMedia
  r.getDisplayMedia = typeof md?.getDisplayMedia
  r.enumerateDevices = md
    ? await settle(() => md.enumerateDevices().then((l) => l.map((d) => d.kind + (d.label ? ':labelled' : ''))))
    : 'n/a'
  r.geolocation = typeof navigator.geolocation
  r.DeviceMotionEvent = typeof window.DeviceMotionEvent
  r['DeviceMotionEvent.requestPermission'] = typeof window.DeviceMotionEvent?.requestPermission
  r.DeviceOrientationEvent = typeof window.DeviceOrientationEvent
  r['DeviceOrientationEvent.requestPermission'] = typeof window.DeviceOrientationEvent?.requestPermission
  r.Notification = typeof window.Notification
  r['Notification.permission'] = window.Notification?.permission ?? 'n/a'
  if (window.Notification) {
    r['Notification.requestPermission (gesture)'] = await withGesture('notify', () => Notification.requestPermission(), 4000)
    r['ui after Notification.requestPermission'] = await call('debug.ui')
  }
  r.PushManager = typeof window.PushManager
  r.permissions = typeof navigator.permissions
  r.permissionsQuery = {}
  for (const name of ['camera', 'microphone', 'geolocation', 'notifications', 'push', 'persistent-storage',
    'accelerometer', 'gyroscope', 'magnetometer', 'clipboard-read', 'clipboard-write', 'screen-wake-lock',
    'midi', 'storage-access', 'background-sync', 'display-capture']) {
    r.permissionsQuery[name] = await query(name)
  }
  r.clipboard = typeof navigator.clipboard
  r['clipboard.writeText'] = typeof navigator.clipboard?.writeText
  r['clipboard.readText'] = typeof navigator.clipboard?.readText
  // Never with a gesture, and never on the Mac: a write that worked would replace the
  // owner's clipboard. Reads record only that they resolved, never the text.
  if (target === 'ios' && navigator.clipboard) {
    r['clipboard.writeText (no gesture)'] = await settle(() => navigator.clipboard.writeText('x'), 3000)
  }
  if (navigator.clipboard) {
    r['clipboard.readText (no gesture)'] = await settle(
      () => navigator.clipboard.readText().then((t) => 'resolved with a ' + typeof t), 3000)
  }
  r.wakeLock = typeof navigator.wakeLock
  if (navigator.wakeLock) {
    r['wakeLock.request'] = await settle(() =>
      navigator.wakeLock.request('screen').then((s) => {
        const text = `sentinel type=${s.type} released=${s.released}`
        s.release()
        return text
      }))
  }
  if (navigator.wakeLock) {
    r['wakeLock.request (gesture)'] = await withGesture('wake', () =>
      navigator.wakeLock.request('screen').then((s) => {
        const text = `sentinel type=${s.type} released=${s.released}`
        s.release()
        return text
      }))
  }
  r.share = typeof navigator.share
  r.canShare = typeof navigator.canShare == 'function' ? navigator.canShare({ text: 'x' }) : 'n/a'
  r['crypto.subtle'] = typeof crypto.subtle
  r['crypto.subtle.digest'] = crypto.subtle
    ? await settle(() => crypto.subtle.digest('SHA-256', new Uint8Array([1, 2, 3])).then((b) => b.byteLength + ' bytes'))
    : 'n/a'
  r['crypto.randomUUID'] = typeof crypto.randomUUID
  r.serviceWorker = 'serviceWorker' in navigator ? typeof navigator.serviceWorker : 'absent'
  if (navigator.serviceWorker) {
    r['serviceWorker.register'] = await settle(() =>
      navigator.serviceWorker.register('sw.js').then((reg) => 'registered, scope ' + reg.scope))
  }
  r.storage = typeof navigator.storage
  if (navigator.storage) {
    r['storage.persisted (before)'] = await settle(() => navigator.storage.persisted())
    r['storage.persist'] = await settle(() => navigator.storage.persist())
    r['storage.estimate'] = await settle(() => navigator.storage.estimate().then((e) => `quota ${e.quota} usage ${e.usage}`))
    r['storage.getDirectory (OPFS)'] = await settle(() =>
      navigator.storage.getDirectory().then(async (dir) => {
        let had = true
        try {
          await dir.getFileHandle('marker')
        } catch {
          had = false
        }
        await dir.getFileHandle('marker', { create: true })
        return had ? 'marker file was there' : 'no marker file'
      }))
  }
  try {
    const before = localStorage.getItem('spike-marker')
    localStorage.setItem('spike-marker', String(Date.now()))
    r.localStorage = { before }
  } catch (e) {
    r.localStorage = { threw: describe(e) }
  }
  r.indexedDB = typeof indexedDB == 'object' ? await settle(idb) : typeof indexedDB
  r.cookieBefore = document.cookie
  document.cookie = 'spike=1; max-age=86400'
  r.cookieAfter = document.cookie
  r.caches = typeof caches
  if (typeof caches == 'object') {
    r['caches (Cache API)'] = await settle(() =>
      caches.open('spike').then(async (c) => {
        const hit = await c.match('/marker')
        await c.put('/marker', new Response('x'))
        return hit ? 'marker was there' : 'no marker'
      }))
  }
  r.getGamepads = typeof navigator.getGamepads
  r['getGamepads()'] = typeof navigator.getGamepads == 'function' ? `length ${navigator.getGamepads().length}` : 'n/a'
  r.ongamepadconnected = 'ongamepadconnected' in window
  try {
    const gl = document.createElement('canvas').getContext('webgl2')
    const ext = gl?.getExtension('WEBGL_debug_renderer_info')
    r.webgl2 = gl ? `${gl.getParameter(gl.VERSION)} / ${ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'renderer hidden'}` : 'no context'
  } catch (e) {
    r.webgl2 = describe(e)
  }
  r.gpu = typeof navigator.gpu
  if (navigator.gpu) {
    r['gpu.requestAdapter'] = await settle(() =>
      navigator.gpu.requestAdapter().then(async (adapter) => {
        if (!adapter) return 'null adapter'
        const device = await adapter.requestDevice()
        return `adapter (${adapter.info?.vendor ?? '?'} ${adapter.info?.architecture ?? ''}), device ${device ? 'ok' : 'null'}`
      }))
  }
  r.misc = {
    AudioContext: typeof window.AudioContext,
    Worker: typeof window.Worker,
    WebAssembly: typeof window.WebAssembly,
    SharedArrayBuffer: typeof window.SharedArrayBuffer,
    WebSocket: typeof window.WebSocket,
    WebTransport: typeof window.WebTransport,
    RTCPeerConnection: typeof window.RTCPeerConnection,
    fullscreenEnabled: document.fullscreenEnabled ?? document.webkitFullscreenEnabled ?? 'n/a',
    requestPointerLock: 'requestPointerLock' in Element.prototype,
    vibrate: typeof navigator.vibrate,
    'screen.orientation.lock': typeof screen.orientation?.lock,
    'navigator.keyboard': typeof navigator.keyboard,
    requestMIDIAccess: typeof navigator.requestMIDIAccess,
    'document.featurePolicy': typeof document.featurePolicy,
    'document.permissionsPolicy': typeof document.permissionsPolicy,
    'navigator.standalone': navigator.standalone ?? 'n/a',
    'window.open': typeof window.open,
  }
  return r
}

const devices = () =>
  settle(() => navigator.mediaDevices.enumerateDevices().then((l) => l.map((d) => d.kind + (d.label ? ':labelled' : ''))))

async function media() {
  const r = {}
  r.devicesBefore = await devices()
  r.queryBefore = { camera: await query('camera'), microphone: await query('microphone') }
  for (const kind of (env.SPIKE_KINDS ?? 'audio,video').split(',')) {
    r[`getUserMedia({${kind}})`] = await settle(
      () =>
        navigator.mediaDevices.getUserMedia({ [kind]: true }).then((stream) => {
          const tracks = stream.getTracks().map((t) => `${t.kind} "${t.label}" ${t.readyState}`)
          for (const track of stream.getTracks()) track.stop()
          return tracks
        }),
      6000)
    r[`ui after ${kind}`] = await call('debug.ui')
  }
  r.queryAfter = { camera: await query('camera'), microphone: await query('microphone') }
  r.devicesAfter = await devices()
  return r
}

async function motion() {
  const r = {}
  if (typeof window.DeviceMotionEvent?.requestPermission != 'function') {
    return { 'DeviceMotionEvent.requestPermission': typeof window.DeviceMotionEvent?.requestPermission }
  }
  r['requestPermission (no gesture)'] = await settle(() => DeviceMotionEvent.requestPermission(), 3000)
  r['requestPermission (gesture)'] = await withGesture('motion', () => DeviceMotionEvent.requestPermission(), 6000)
  r.ui = await call('debug.ui')
  r['orientation requestPermission (gesture)'] = await withGesture(
    'orientation', () => DeviceOrientationEvent.requestPermission(), 3000)
  let events = 0
  const count = () => events++
  window.addEventListener('devicemotion', count)
  await sleep(1000)
  window.removeEventListener('devicemotion', count)
  r['devicemotion events in 1 s'] = events
  return r
}

async function geo() {
  const r = {}
  r.queryBefore = await query('geolocation')
  r.getCurrentPosition = await settle(
    () =>
      new Promise((resolve, reject) =>
        navigator.geolocation.getCurrentPosition(
          (p) => resolve('a position (latitude is a ' + typeof p.coords.latitude + ')'),
          (e) => reject({ name: 'GeolocationPositionError code ' + e.code, message: e.message }),
          { timeout: 5000 }
        )
      ),
    8000)
  r.ui = await call('debug.ui')
  r.queryAfter = await query('geolocation')
  return r
}

const NAMES = ['camera', 'microphone', 'geolocation', 'notifications', 'motion']

async function bridge() {
  const r = { query: {}, request: {}, ui: {} }
  r.raw = await settle(() => call('debug.unsafe', { what: 'raw' }))
  for (const name of [...NAMES, 'bogus']) {
    r.query[name] = await settle(() => call('permissions.query', { name }))
  }
  for (const name of (env.SPIKE_REQUEST ?? '').split(',').filter(Boolean)) {
    r.request[name] = await settle(() => call('permissions.request', { name }), 6000)
    r.ui[name] = await call('debug.ui')
  }
  r.rawAfter = await settle(() => call('debug.unsafe', { what: 'raw' }))
  return r
}

async function gate() {
  const r = {}
  r.bridge = await bridge()
  r.page = await media()
  if (target === 'ios') r.motion = await motion()
  if (env.SPIKE_GEOTEST == '1') r.geo = await geo()
  return r
}

// What happens when the system is asked with no declaration check at all.
async function unsafe() {
  const what = env.SPIKE_UNSAFE
  await call('debug.note', { text: `about to ask the system for ${what} with no check` })
  const result = await settle(() => call('debug.unsafe', { what }), 6000)
  return { what, result, ui: await call('debug.ui'), raw: await settle(() => call('debug.unsafe', { what: 'raw' })) }
}

async function iframe() {
  const results = {}
  window.addEventListener('message', (e) => {
    if (e.data?.from) results[e.data.from] = { 'message event origin': e.origin, ...e.data.out }
  })
  const add = (attrs) => {
    const frame = document.createElement('iframe')
    for (const [key, value] of Object.entries(attrs)) frame.setAttribute(key, value)
    document.body.append(frame)
  }
  const gum = env.SPIKE_FRAME_GUM ? ` data-gum="${env.SPIKE_FRAME_GUM}"` : ''
  const doc = (from) => `<script src="tosijs://app/frame.js" data-from="${from}"${gum}></scr` + `ipt>`
  add({ src: 'tosijs://other/frame.html' })
  add({ srcdoc: doc('srcdoc-frame (same origin as the app)') })
  add({ srcdoc: doc('sandboxed-frame (opaque origin)'), sandbox: 'allow-scripts' })
  await sleep(3000)
  return results
}

async function nav() {
  const r = {}
  const open = (url) => {
    try {
      const w = window.open(url)
      return w === null ? 'returned null' : 'returned a ' + typeof w
    } catch (e) {
      return 'threw ' + describe(e)
    }
  }
  const link = (href, targetName) => {
    const a = document.createElement('a')
    a.href = href
    if (targetName) a.target = targetName
    a.textContent = href
    document.body.append(a)
    return a
  }
  r['window.open (no gesture)'] = open('https://captive.apple.com/?open')
  r['window.open (gesture)'] = await withGesture('open', () => open('https://captive.apple.com/?open-gesture'))
  const blank = link('https://captive.apple.com/?blank', '_blank')
  r['a target=_blank click'] = await withGesture('blank', () => (blank.click(), 'clicked'))
  await sleep(800)
  const frame = document.createElement('iframe')
  frame.src = 'https://captive.apple.com/?frame'
  document.body.append(frame)
  r['iframe https://captive.apple.com'] = await new Promise((resolve) => {
    frame.onload = () => resolve('load event')
    setTimeout(() => resolve('no load event in 4 s'), 4000)
  })
  await call('debug.note', { text: 'before any main-frame navigation: ' + JSON.stringify(r) })
  if (env.SPIKE_NAV != 'open') {
    // Only when the shell cancels: an allowed mailto: could open the owner's mail app.
    location.href = 'mailto:nobody@example.com'
    await sleep(800)
    r['after location = mailto:'] = location.href
  }
  if (env.SPIKE_NAV != 'open') {
    location.href = 'tosijs://other/frame.html'
    await sleep(1500)
    r['after location = tosijs://other/'] = location.href
  }
  const same = link('https://captive.apple.com/?link')
  r['a href=https click'] = await withGesture('link', () => (same.click(), 'clicked'))
  await sleep(2500)
  r['after link click'] = location.href
  location.href = 'https://captive.apple.com/?main'
  await sleep(3000)
  r['after location = https://captive.apple.com/'] = location.href
  return r
}

async function csp() {
  const r = {}
  const violations = []
  document.addEventListener('securitypolicyviolation', (e) =>
    violations.push(`${e.effectiveDirective} blocked ${e.blockedURI}`))
  r['fetch https://captive.apple.com (no-cors)'] = await settle(
    () => fetch('https://captive.apple.com/', { mode: 'no-cors' }).then((res) => 'resolved, type ' + res.type), 8000)
  r['fetch own probe.js'] = await settle(() => fetch('probe.js').then((res) => 'status ' + res.status))
  r['fetch tosijs://other/'] = await settle(() =>
    fetch('tosijs://other/frame.html', { mode: 'no-cors' }).then((res) => 'resolved, type ' + res.type))
  r['WebSocket wss://captive.apple.com'] = await new Promise((resolve) => {
    try {
      const ws = new WebSocket('wss://captive.apple.com/')
      ws.onerror = () => resolve('error event')
      ws.onopen = () => (resolve('open'), ws.close())
      setTimeout(() => resolve('no event in 4 s'), 4000)
    } catch (e) {
      resolve('threw ' + describe(e))
    }
  })
  r['img https://www.wikipedia.org'] = await new Promise((resolve) => {
    const img = new Image()
    img.onload = () => resolve('loaded')
    img.onerror = () => resolve('error event')
    img.src = 'https://www.wikipedia.org/static/favicon/wikipedia.ico?' + Date.now()
    setTimeout(() => resolve('no event in 5 s'), 5000)
  })
  r['WebAssembly.instantiate'] = await settle(() =>
    WebAssembly.instantiate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])).then(() => 'compiled'))
  r['Worker from blob:'] = await new Promise((resolve) => {
    try {
      const worker = new Worker(URL.createObjectURL(new Blob(['postMessage(1)'], { type: 'text/javascript' })))
      worker.onmessage = () => resolve('ran')
      worker.onerror = () => resolve('error event')
      setTimeout(() => resolve('no event in 3 s'), 3000)
    } catch (e) {
      resolve('threw ' + describe(e))
    }
  })
  r['fetch file:///etc/hosts'] = await settle(() => fetch('file:///etc/hosts').then((res) => 'resolved, status ' + res.status))
  const script = document.createElement('script')
  script.textContent = 'window.__inline = 1'
  document.head.append(script)
  r['inline script'] = window.__inline === 1 ? 'ran' : 'blocked'
  try {
    r.eval = 'ran: ' + (0, eval)('1 + 1')
  } catch (e) {
    r.eval = describe(e)
  }
  const frame = document.createElement('iframe')
  frame.src = 'https://captive.apple.com/?frame'
  document.body.append(frame)
  await sleep(2500)
  r.violations = violations
  return r
}

// <input type=file capture>, clicked inside a user gesture: what does the shell show?
async function file() {
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = 'image/*'
  input.setAttribute('capture', 'environment')
  document.body.append(input)
  const r = {}
  r.click = await withGesture('file', () => (input.click(), 'clicked'))
  await sleep(2500)
  r.ui = await call('debug.ui')
  r.files = input.files.length
  return r
}

// Can the capture guard be dodged through a fresh realm (an empty same-origin iframe)?
async function bypass() {
  const frame = document.createElement('iframe')
  document.body.append(frame)
  const kind = env.SPIKE_KINDS ?? 'video'
  const devices = frame.contentWindow.navigator.mediaDevices
  await call('debug.note', { text: `calling getUserMedia({${kind}}) through an empty iframe's navigator` })
  return {
    'same function as the parent': devices.getUserMedia === navigator.mediaDevices.getUserMedia,
    'iframe realm getUserMedia': await settle(() => devices.getUserMedia({ [kind]: true }).then(() => 'a stream'), 6000),
  }
}

// The main frame leaves the app for another origin, whose page then calls the bridge.
async function leave() {
  location.href = 'tosijs://other/frame.html'
  await sleep(20000)
  return { 'still here': location.href }
}

const scenarios = { leave, bypass, file, features, media, motion, geo, bridge, gate, unsafe, iframe, nav, csp }

;(async () => {
  const mode = await call('debug.mode')
  env = mode.env
  target = (await call('info')).target
  document.getElementById('title').textContent = `spike: ${mode.scenario} (${target})`
  let result
  try {
    result = await scenarios[mode.scenario]()
  } catch (e) {
    result = { 'the scenario threw': describe(e), stack: String(e?.stack) }
  }
  document.getElementById('log').textContent = JSON.stringify(result, null, 1).slice(0, 3000)
  await call('debug.report', { report: { scenario: mode.scenario, target, env, result } })
})()
