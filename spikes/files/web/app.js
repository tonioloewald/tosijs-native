// Spike page: runs the tests named by SPIKE_MODE (comma separated) and hands the report
// back through debug.report.

const call = (method, args = {}) => webkit.messageHandlers.spike.postMessage({ method, args })
const log = (text) => call('debug.log', { text: String(text) })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const since = (t0) => Math.round((performance.now() - t0) * 10) / 10
const withTimeout = (promise, ms, label) =>
  Promise.race([promise, sleep(ms).then(() => ({ timeout: `${label}: nothing in ${ms} ms` }))])
const err = (e) => ({ error: e instanceof Error ? `${e.name}: ${e.message}` : String(e) })

const same = (a, b) => {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

const fileReaderBase64 = (bytes) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(',') + 1))
    reader.onerror = reject
    reader.readAsDataURL(new Blob([bytes]))
  })
const chunkedBtoa = (bytes) => {
  let out = ''
  const step = 3 * 8192
  for (let i = 0; i < bytes.length; i += step) out += btoa(String.fromCharCode.apply(null, bytes.subarray(i, i + step)))
  return out
}
const atobLoop = (s) => {
  const bin = atob(s)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}
const hasNativeBase64 = typeof Uint8Array.prototype.toBase64 === 'function'
const toBase64 = (bytes) => (hasNativeBase64 ? bytes.toBase64() : fileReaderBase64(bytes))
const fromBase64 = (s) => (hasNativeBase64 ? Uint8Array.fromBase64(s) : atobLoop(s))

const changes = []
window.addEventListener('tosijs-native:files.changed', (e) => changes.push({ ...e.detail, t: Math.round(performance.now()) }))

const tests = {
  async probe() {
    return {
      icloud: await call('icloud.probe'),
      native: await call('native.facts'),
      files: await call('files.info'),
      page: {
        userAgent: navigator.userAgent,
        origin: location.origin,
        isSecureContext,
        serviceWorker: 'serviceWorker' in navigator,
        serviceWorkerRegister: await (async () => {
          if (!('serviceWorker' in navigator)) return 'navigator.serviceWorker is undefined'
          try {
            await navigator.serviceWorker.register('/sw.js')
            return 'registered'
          } catch (e) {
            return err(e).error
          }
        })(),
        showSaveFilePicker: typeof window.showSaveFilePicker,
        showOpenFilePicker: typeof window.showOpenFilePicker,
        showDirectoryPicker: typeof window.showDirectoryPicker,
        opfs: typeof navigator.storage?.getDirectory,
        uint8ToBase64: hasNativeBase64,
        cryptoSubtle: typeof crypto.subtle,
      },
    }
  },

  async files() {
    const out = {}
    const doc = new TextEncoder().encode(JSON.stringify({ character: 'Ada', height: 1.7 }))
    out.listBefore = (await call('files.list')).files.map((f) => f.name)
    out.write = await call('files.write', { name: 'ada.json', base64: await toBase64(doc) })
    const model = new Uint8Array(1024 * 1024).fill(7)
    out.writeModel = await call('files.write', { name: 'Ada model.glb', base64: await toBase64(model) })
    out.list = (await call('files.list')).files
    const read = await call('files.read', { name: 'ada.json' })
    out.readText = new TextDecoder().decode(await fromBase64(read.base64))
    out.overwrite = await call('files.write', { name: 'ada.json', base64: await toBase64(new TextEncoder().encode('{}')) })
    out.sizeAfterOverwrite = (await call('files.list')).files.find((f) => f.name === 'ada.json').size
    out.fetchRead = await (await fetch('/__files/ada.json')).text()
    out.fetchMissing = (await fetch('/__files/nope.json')).status
    out.readMissing = await call('files.read', { name: 'nope.json' }).catch((e) => `rejected: ${e.message ?? e}`)
    out.badNames = {}
    for (const name of ['../escape.json', 'a/b.json', '', '.hidden']) {
      out.badNames[JSON.stringify(name)] = await call('files.write', { name, base64: '' }).then(
        () => 'ACCEPTED',
        (e) => `rejected: ${e.message ?? e}`
      )
    }
    await call('files.remove', { name: 'Ada model.glb' })
    out.removeMissing = await call('files.remove', { name: 'nope.json' }).then(() => 'ok', (e) => `rejected: ${e.message ?? e}`)
    out.listAfterRemove = (await call('files.list')).files.map((f) => f.name)
    await sleep(400)
    out.changesFromOwnCalls = changes.splice(0)

    // Another process changes the folder (the host script drops external.json in it).
    const t0 = performance.now()
    await log('SPIKE_HOST external')
    for (let i = 0; i < 60 && !changes.length; i++) await sleep(100)
    await sleep(300)
    out.externalChange = { waitedMs: since(t0), events: changes.splice(0) }
    out.listAfterExternal = (await call('files.list')).files.map((f) => f.name)
    return out
  },

  async bytes() {
    const { megabytes } = await call('debug.mode')
    const N = megabytes * 1024 * 1024
    const src = new Uint8Array(N)
    for (let i = 0; i < N; i += 65536) crypto.getRandomValues(src.subarray(i, Math.min(N, i + 65536)))
    const out = { bytes: N, nativeBase64: hasNativeBase64, runs: [] }
    for (let run = 0; run < (megabytes > 13 ? 1 : 3); run++) {
      const r = {}
      let t

      // A. write: base64 through the script message handler
      await call('mem.start')
      t = performance.now()
      const b64 = await toBase64(src)
      r.b64EncodeMs = since(t)
      t = performance.now()
      const w = await call('files.write', { name: 'big-b64.bin', base64: b64 })
      r.b64WriteCallMs = since(t)
      r.b64WriteNative = w
      r.b64WriteMem = await call('mem.stop')

      // B. read: base64 back through the reply
      await call('mem.start')
      t = performance.now()
      const rd = await call('files.read', { name: 'big-b64.bin' })
      r.b64ReadCallMs = since(t)
      r.b64ReadNative = { readMs: rd.readMs, encodeMs: rd.encodeMs }
      t = performance.now()
      const back = await fromBase64(rd.base64)
      r.b64DecodeMs = since(t)
      r.b64ReadMem = await call('mem.stop')
      r.b64RoundTripOk = same(src, back)

      // C. read: fetch GET on the custom scheme
      await call('mem.start')
      t = performance.now()
      const got = new Uint8Array(await (await fetch('/__files/big-b64.bin')).arrayBuffer())
      r.fetchGetMs = since(t)
      r.fetchGetMem = await call('mem.stop')
      r.fetchGetOk = same(src, got)

      // D. write: fetch PUT on the custom scheme
      await call('mem.start')
      t = performance.now()
      r.fetchPut = await fetch('/__files/big-put.bin', { method: 'PUT', body: src }).then((x) => x.json(), err)
      r.fetchPutMs = since(t)
      r.fetchPutMem = await call('mem.stop')
      const check = await fetch('/__files/big-put.bin')
      r.fetchPutOk = check.ok && same(src, new Uint8Array(await check.arrayBuffer()))
      out.runs.push(r)
      await sleep(300)
    }

    if (megabytes > 13) {
      for (const name of ['big-b64.bin', 'big-put.bin']) await call('files.remove', { name })
      return out
    }
    // The fallbacks a web view without Uint8Array.toBase64 would use (Safari before 18.2).
    out.fallbacks = {}
    let t = performance.now()
    const viaReader = await fileReaderBase64(src)
    out.fallbacks.fileReaderEncodeMs = since(t)
    t = performance.now()
    const viaBtoa = chunkedBtoa(src)
    out.fallbacks.chunkedBtoaEncodeMs = since(t)
    out.fallbacks.encodersAgree = viaReader === viaBtoa
    t = performance.now()
    const viaAtob = atobLoop(viaReader)
    out.fallbacks.atobLoopDecodeMs = since(t)
    t = performance.now()
    const viaDataUrl = new Uint8Array(await (await fetch('data:application/octet-stream;base64,' + viaReader)).arrayBuffer())
    out.fallbacks.dataUrlFetchDecodeMs = since(t)
    out.fallbacks.decodersOk = same(src, viaAtob) && same(src, viaDataUrl)

    // How does each kind of request body reach the scheme handler?
    out.bodies = {}
    const megabyte = src.subarray(0, 1024 * 1024)
    const kinds = {
      'Uint8Array 13MB': () => src,
      'ArrayBuffer 13MB': () => src.buffer,
      'Blob 13MB': () => new Blob([src]),
      'string 1MB': () => 'x'.repeat(1024 * 1024),
      'FormData file 1MB': () => {
        const form = new FormData()
        form.append('file', new Blob([megabyte]), 'a.bin')
        return form
      },
    }
    for (const [kind, make] of Object.entries(kinds)) {
      for (const method of ['POST', 'PUT']) {
        const t0 = performance.now()
        const echo = await fetch('/__echo', { method, body: make() }).then((x) => x.json(), err)
        out.bodies[`${method} ${kind}`] = { ...echo, ms: since(t0) }
      }
    }
    out.xhrBlob = await new Promise((resolve) => {
      const xhr = new XMLHttpRequest()
      xhr.open('PUT', '/__echo')
      xhr.onload = () => resolve(JSON.parse(xhr.responseText))
      xhr.onerror = () => resolve({ error: 'xhr error' })
      xhr.send(new Blob([megabyte]))
    })

    // Can a typed array cross postMessage as bytes?
    out.postMessageUint8Array = await call('debug.describe', { value: new Uint8Array([1, 2, 3, 4]) }).catch(err)
    out.postMessageArrayBuffer = await call('debug.describe', { value: new Uint8Array([1, 2, 3, 4]).buffer }).catch(err)
    out.postMessageBlob = await call('debug.describe', { value: new Blob([megabyte]) }).catch(err)

    for (const name of ['big-b64.bin', 'big-put.bin']) await call('files.remove', { name })
    return out
  },

  async cdn() {
    const base = 'https://cdn.example.net/assets/'
    const out = { shimInstalled: !!window.__cdnShim, importMapInjected: window.__cdnShim?.importMap ?? false }
    out.fetch = await withTimeout(fetch(base + 'data.json').then((r) => r.json(), err), 8000, 'fetch')
    out.fetchRequestObject = await withTimeout(fetch(new Request(base + 'data.json')).then((r) => r.json(), err), 8000, 'fetch')
    out.xhr = await withTimeout(
      new Promise((resolve) => {
        const xhr = new XMLHttpRequest()
        xhr.open('GET', base + 'data.json')
        xhr.onload = () => resolve({ status: xhr.status, text: xhr.responseText.trim() })
        xhr.onerror = () => resolve({ error: 'xhr error' })
        xhr.send()
      }),
      8000,
      'xhr'
    )
    out.imageFromScript = await withTimeout(
      new Promise((resolve) => {
        const img = new Image()
        img.onload = () => resolve({ loaded: true, width: img.naturalWidth, src: img.src })
        img.onerror = () => resolve({ loaded: false, src: img.src })
        img.src = base + 'pic.png'
      }),
      8000,
      'image'
    )
    const staticImg = document.getElementById('static')
    out.imageInMarkup = { loaded: staticImg.complete && staticImg.naturalWidth > 0, src: staticImg.getAttribute('src') }
    out.dynamicImport = await withTimeout(import(base + 'mod.js').then((m) => ({ value: m.value, dep: m.dep, importMetaUrl: m.url }), err), 8000, 'import()')
    out.staticImport = window.__static ?? 'static-import.js never ran (its import failed)'
    out.worker = await withTimeout(
      new Promise((resolve) => {
        const worker = new Worker('worker.js')
        worker.onmessage = (e) => resolve(e.data)
        worker.onerror = (e) => resolve({ error: e.message })
        worker.postMessage(0)
      }),
      8000,
      'worker'
    )
    return out
  },

  // <input type=file> with whatever the shell does by default. debug.click stands in for a tap.
  async input() {
    const input = document.getElementById('file')
    const out = { openPanel: (await call('debug.mode')).openPanel }
    const changed = new Promise((resolve) =>
      input.addEventListener('change', async () => {
        const file = input.files[0]
        const t0 = performance.now()
        const bytes = new Uint8Array(await file.arrayBuffer())
        resolve({ name: file.name, size: file.size, type: file.type, readMs: since(t0), firstByte: bytes[0] })
      })
    )
    const cancelled = new Promise((resolve) => input.addEventListener('cancel', () => resolve({ cancelEvent: true })))
    out.click = await call('debug.click', { selector: '#file' })
    await log('SPIKE_HOST screenshot input')
    out.result = await withTimeout(Promise.race([changed, cancelled]), 5000, 'change event')
    return out
  },

  // <a download> on a blob: URL.
  async download() {
    const N = 13 * 1024 * 1024
    const src = new Uint8Array(N)
    for (let i = 0; i < N; i += 65536) crypto.getRandomValues(src.subarray(i, Math.min(N, i + 65536)))
    const link = document.getElementById('dl')
    link.href = URL.createObjectURL(new Blob([src], { type: 'model/gltf-binary' }))
    link.download = 'exported.glb'
    const out = { mode: (await call('debug.mode')).download }
    const done = new Promise((resolve) => window.addEventListener('tosijs-native:download', (e) => resolve(e.detail), { once: true }))
    await call('mem.start')
    const t0 = performance.now()
    out.click = await call('debug.click', { selector: '#dl' })
    await log('SPIKE_HOST screenshot download')
    out.result = await withTimeout(done, 5000, 'download')
    out.ms = since(t0)
    out.mem = await call('mem.stop')
    out.locationAfter = location.href
    if (out.result.ok) {
      const back = new Uint8Array(await (await fetch('/__files/exported.glb')).arrayBuffer())
      out.bytesIntact = same(src, back)
      await call('files.remove', { name: 'exported.glb' })
    }
    return out
  },

  async pickers() {
    const out = {}
    const { pickerMs } = await call('debug.mode')
    for (const kind of ['open', 'save', 'folder']) {
      const args = { dismissAfterMs: pickerMs, name: 'ada.json', base64: btoa('{"character":"Ada"}'), types: ['public.json', 'public.item'] }
      const pending = call(`picker.${kind}`, args).catch(err)
      await log(`SPIKE_HOST screenshot picker-${kind}`)
      out[kind] = await pending
      await sleep(500)
    }
    return out
  },

  async bookmarkMake() {
    const { path } = await call('files.info')
    return { scoped: await call('bookmark.make', { path, scoped: true }).catch(err) }
  },
  async bookmarkResolve() {
    return { scoped: await call('bookmark.resolve', { scoped: true }).catch(err) }
  },
}

const report = {}
try {
  const { mode } = await call('debug.mode')
  for (const name of mode.split(',')) {
    report[name] = tests[name] ? await tests[name]().catch(err) : { error: `no test "${name}"` }
  }
} catch (e) {
  report.fatal = err(e)
}
document.getElementById('out').textContent = JSON.stringify(report, null, 1)
await call('debug.report', { report })
