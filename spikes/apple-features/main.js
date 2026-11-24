// The spike page: one scenario per launch (SPIKE_SCENARIO), every observation logged
// through the bridge so the host script can read it.
import { PNG } from './png.js'

const handler = webkit.messageHandlers.spike
const call = (method, args = {}) => handler.postMessage({ method, args })
const out = document.getElementById('out')
const log = async (label, value) => {
  const line = `${label} ${value === undefined ? '' : JSON.stringify(value)}`
  out.textContent += line + '\n'
  await call('debug.log', { line })
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const err = (e) => (e && e.name ? `${e.name}: ${e.message}` : String(e))
// log the result of fn, or its error
const attempt = async (label, fn) => {
  try {
    await log(label, await fn())
  } catch (e) {
    await log(`${label} THREW`, err(e))
  }
}
// tell the host to take a screenshot now, and give it time to
const shot = async (name, ms = 3500) => {
  await log(`SHOT ${name}`)
  await sleep(ms)
}
const pngFile = () =>
  new File([Uint8Array.from(atob(PNG), (c) => c.charCodeAt(0))], 'spike.png', { type: 'image/png' })
const anchorOf = (id) => {
  const r = document.getElementById(id).getBoundingClientRect()
  return { x: r.x, y: r.y, width: r.width, height: r.height }
}
const events = []
for (const name of ['notification']) {
  addEventListener(`tosijs-native:${name}`, (e) => events.push(e.detail))
}
document.addEventListener('visibilitychange', () => {
  call('debug.log', { line: `PAGE visibilitychange ${document.visibilityState}` })
})

const { name: scenario, env } = await call('debug.scenario')
const info = await call('info')
const mac = info.target == 'mac-direct'
await log('SCENARIO', { scenario, info, env })

const scenarios = {
  // What the web platform offers in this web view, on a custom-scheme page.
  async probe() {
    await log('location', { origin: location.origin, secure: isSecureContext, ua: navigator.userAgent })
    await log('typeof', {
      share: typeof navigator.share,
      canShare: typeof navigator.canShare,
      wakeLock: typeof navigator.wakeLock,
      vibrate: typeof navigator.vibrate,
      Notification: typeof globalThis.Notification,
      permissions: typeof navigator.permissions,
      userActivation: typeof navigator.userActivation,
      clipboardWrite: typeof navigator.clipboard?.writeText,
    })
    if (navigator.canShare) {
      await attempt('canShare text', () => navigator.canShare({ text: 'hi' }))
      await attempt('canShare url', () => navigator.canShare({ url: 'https://example.com/' }))
      await attempt('canShare png file', () => navigator.canShare({ files: [pngFile()] }))
      await attempt('canShare empty', () => navigator.canShare({}))
    }
    await attempt('Notification.permission', () => globalThis.Notification?.permission)
    await attempt('permissions notifications', async () => (await navigator.permissions.query({ name: 'notifications' })).state)
    await attempt('permissions screen-wake-lock', async () => (await navigator.permissions.query({ name: 'screen-wake-lock' })).state)
    await log('userActivation in page script', navigator.userActivation?.isActive)
    await attempt('userActivation via evaluateJavaScript', () =>
      call('debug.gesture', { js: 'navigator.userActivation.isActive', via: 'evaluate' }))
    await attempt('userActivation via callAsyncJavaScript', () =>
      call('debug.gesture', { js: 'return navigator.userActivation.isActive' }))
    await attempt('haptics.impact', () => call('haptics.impact', { style: 'medium' }))
    await attempt('unknown method', () => call('nope'))
  },

  async share_empty() {
    await attempt('share {}', () => call('share', {}))
    await attempt('share empty text', () => call('share', { text: '' }))
    await attempt('share bad url', () => call('share', { url: 'javascript:alert(1)' }))
    await attempt('share bad file', () => call('share', { files: [{ name: 'x.png', base64: '!!' }] }))
  },

  // The native sheet with text + URL, anchored at the button the "player" would have tapped.
  async share_text() {
    const pending = call('share', { text: 'Hello from the spike', url: 'https://example.com/', anchor: anchorOf('btn') })
    await sleep(1500)
    await attempt('presented', () => call('debug.presented'))
    await shot('share_text')
    await attempt('dismiss', () => call('debug.dismiss'))
    await attempt('share result', () => pending)
  },

  // An image from base64, no anchor: the centre of the web view, no arrow.
  async share_image() {
    const pending = call('share', { text: 'A picture', files: [{ name: 'spike.png', base64: PNG }] })
    await sleep(1500)
    await attempt('presented', () => call('debug.presented'))
    await shot('share_image')
    await attempt('dismiss', () => call('debug.dismiss'))
    await attempt('share result', () => pending)
  },

  // iPad with no popover anchor at all: what happens?
  async share_noanchor() {
    const pending = call('share', { text: 'No anchor', debugNoAnchor: true })
    await sleep(1500)
    await attempt('presented', () => call('debug.presented'))
    await shot('share_noanchor')
    await attempt('dismiss', () => call('debug.dismiss'))
    await attempt('share result', () => pending)
  },

  // macOS: NSSharingServicePicker, shown for a moment and closed by the app.
  async share_mac() {
    await attempt('share text+url, anchored', () =>
      call('share', { text: 'Hello from the spike', url: 'https://www.apple.com/', anchor: anchorOf('btn'), debugAutoClose: 1.5 }))
    await sleep(500)
    await attempt('share image, no anchor', () =>
      call('share', { files: [{ name: 'spike.png', base64: PNG }], debugAutoClose: 1.5 }))
  },

  // macOS: navigator.share with no native code. Nothing of ours can close WebKit's picker,
  // so the app exits (which closes it) once the windows have been listed.
  async webshare_mac() {
    await attempt('navigator.share without a gesture', () => navigator.share({ text: 'no gesture' }))
    await attempt('mark windows', () => call('debug.windows', { mark: true }))
    await call('debug.windows', { delay: 1.5, exit: true })
    await call('debug.gesture', {
      detached: true,
      label: 'navigator.share',
      js: env.SPIKE_WEBSHARE == 'file'
        ? `try { await navigator.share({ files: [new File(['hello'], 'hello.txt', { type: 'text/plain' })] }); return 'resolved' } catch (e) { return e.name + ': ' + e.message }`
        : `try { await navigator.share({ title: 'Spike', text: 'Hello from navigator.share', url: 'https://www.apple.com/' }); return 'resolved' } catch (e) { return e.name + ': ' + e.message }`,
    })
    await sleep(5000)
  },

  // navigator.share with no native code at all.
  async webshare() {
    await attempt('navigator.share without a gesture', () => navigator.share({ text: 'no gesture' }))
    await call('debug.gesture', {
      detached: true,
      label: 'navigator.share(text,url)',
      js: `try { await navigator.share({ title: 'Spike', text: 'Hello from navigator.share', url: 'https://example.com/' }); return 'resolved' } catch (e) { return e.name + ': ' + e.message }`,
    })
    await sleep(1500)
    await attempt('presented', () => call('debug.presented'))
    await shot('webshare_text')
    await attempt('dismiss', () => call('debug.dismiss'))
    await sleep(1500)
    globalThis.__png = pngFile()
    await call('debug.gesture', {
      detached: true,
      label: 'navigator.share(files)',
      js: `try { await navigator.share({ files: [globalThis.__png] }); return 'resolved' } catch (e) { return e.name + ': ' + e.message }`,
    })
    await sleep(1500)
    await attempt('presented', () => call('debug.presented'))
    await shot('webshare_file')
    await attempt('dismiss', () => call('debug.dismiss'))
    await sleep(1000)
  },

  async keepawake() {
    for (const mode of mac ? ['activity', 'iopm'] : ['idleTimer']) {
      await attempt(`[${mode}] get before`, () => call('keepAwake.get'))
      await attempt(`[${mode}] set on`, () => call('keepAwake.set', { on: true, mode }))
      await attempt(`[${mode}] get`, () => call('keepAwake.get'))
      if (mac) await attempt(`[${mode}] pmset while on`, () => call('debug.pmset'))
      await attempt(`[${mode}] set on again (idempotent)`, () => call('keepAwake.set', { on: true, mode }))
      await attempt(`[${mode}] set off`, () => call('keepAwake.set', { on: false, mode }))
      await attempt(`[${mode}] get`, () => call('keepAwake.get'))
      if (mac) await attempt(`[${mode}] pmset after off`, () => call('debug.pmset'))
    }
    await attempt('set with no boolean', () => call('keepAwake.set', { on: 'yes' }))
  },

  // The web Screen Wake Lock API, and whether the native flag can see it.
  async wakelock() {
    await log('visibility', { state: document.visibilityState, focus: document.hasFocus() })
    await attempt('native state', () => call('debug.state'))
    for (let i = 0; i < 20 && document.visibilityState != 'visible'; i++) await sleep(200)
    await log('visibility after waiting', { state: document.visibilityState, focus: document.hasFocus() })
    await attempt('native get before', () => call('keepAwake.get'))
    if (mac) await attempt('pmset before', () => call('debug.pmset'))
    let sentinel
    await attempt('wakeLock.request', async () => {
      sentinel = await navigator.wakeLock.request('screen')
      return { type: sentinel.type, released: sentinel.released }
    })
    if (!sentinel) {
      await attempt('wakeLock.request via gesture', () =>
        call('debug.gesture', {
          js: `try { globalThis.__lock = await navigator.wakeLock.request('screen'); return 'ok released=' + globalThis.__lock.released } catch (e) { return e.name + ': ' + e.message }`,
        }))
      sentinel = globalThis.__lock
    }
    await sleep(500)
    await attempt('native get while web lock held', () => call('keepAwake.get'))
    if (mac) await attempt('pmset while web lock held', () => call('debug.pmset'))
    if (sentinel) {
      await sentinel.release()
      await sleep(500)
      await log('released', sentinel.released)
      await attempt('native get after release', () => call('keepAwake.get'))
      if (mac) await attempt('pmset after release', () => call('debug.pmset'))
    }
  },

  // The policy, without opening anything.
  async urlpolicy() {
    for (const url of [
      'https://example.com/page?x=1',
      'HTTPS://EXAMPLE.COM/Page',
      'https://sub.example.org/x',
      'https://example.org/',
      'mailto:someone@example.com?subject=hi',
      'https://evil.example/',
      'https://example.com.evil.example/',
      'https://example.com@evil.example/',
      'https://user:pw@example.com/',
      'https://example.com\\@evil.example/',
      'https://evil.example/?https://example.com/',
      'http://example.com/',
      'tel:+15555550100',
      'sms:+15555550100',
      'javascript:alert(1)',
      'file:///etc/passwd',
      'itms-apps://itunes.apple.com/app/id1',
      'spike://app/index.html',
      'not a url',
      '',
    ]) {
      await attempt(`check ${JSON.stringify(url)}`, () => call('url.check', { url }))
    }
    if (mac) await attempt('system handler for https', () => call('debug.handler', { url: 'https://www.apple.com/' }))
    if (mac) await attempt('system handler for mailto', () => call('debug.handler', { url: 'mailto:someone@example.com' }))
    await attempt('url.open tel (refused)', () => call('url.open', { url: 'tel:+15555550100' }))
    await attempt('url.open no arg', () => call('url.open', {}))
  },

  // Really open one (iOS Simulator only: Safari comes to the front).
  async openurl() {
    await attempt('url.open mailto', () => call('url.open', { url: 'mailto:someone@example.com' }))
    await attempt('url.open https', () => call('url.open', { url: 'https://www.apple.com/' }))
    await sleep(2500)
    await attempt('state after open', () => call('debug.state'))
    await shot('openurl')
  },

  async net() {
    await attempt('fetch https no-cors', async () => (await fetch('https://example.com/', { mode: 'no-cors' })).type)
    await attempt('wakeLock 1 (page script)', async () => (await navigator.wakeLock.request('screen')).released)
    await attempt('focus', () => ({ focus: document.hasFocus(), vis: document.visibilityState, active: navigator.userActivation.isActive, hasBeenActive: navigator.userActivation.hasBeenActive }))
    await attempt('wakeLock 2 (gesture)', () =>
      call('debug.gesture', { js: `try { globalThis.__lock = await navigator.wakeLock.request('screen'); return 'ok' } catch (e) { return e.name + ': ' + e.message }` }))
    await attempt('activation after gesture', () => ({ active: navigator.userActivation.isActive, hasBeenActive: navigator.userActivation.hasBeenActive }))
    await attempt('wakeLock 3 (page script, right after a gesture)', async () => (await navigator.wakeLock.request('screen')).released)
    await sleep(7000)
    await attempt('activation 7 s later', () => ({ active: navigator.userActivation.isActive, hasBeenActive: navigator.userActivation.hasBeenActive }))
    await attempt('wakeLock 4 (page script, 7 s later)', async () => (await navigator.wakeLock.request('screen')).released)
    await attempt('lock from the gesture still held', () => globalThis.__lock && !globalThis.__lock.released)
  },

  // target=_blank, window.open and a plain link out. Run with and without the delegates.
  async links() {
    await attempt('window.open in page script', () => String(window.open('https://example.com/?open-script')))
    await attempt('window.open with a gesture', () =>
      call('debug.gesture', { js: `const w = window.open('https://example.com/?open-gesture'); return String(w)` }))
    await attempt('click target=_blank with a gesture', () =>
      call('debug.gesture', { js: `document.getElementById('blank').click(); return 'clicked'` }))
    await sleep(1000)
    await log('still here', location.href)
    await attempt('delegate log', () => call('debug.delegateLog'))
    await attempt('location.href = mailto:', () =>
      call('debug.gesture', { js: `location.href = 'mailto:someone@example.com'; return 'set'` }))
    await sleep(1000)
    await attempt('delegate log', () => call('debug.delegateLog'))
    // Last: the plain link, which may replace this page. Native reports what is loaded after.
    await call('debug.later', {
      delay: 6,
      label: 'after plain link',
      exit: true,
      js: `JSON.stringify({ href: location.href, bridge: typeof globalThis.webkit?.messageHandlers?.spike })`,
    })
    await call('debug.later', {
      delay: 4,
      label: 'bridge call from whatever page is loaded',
      js: `globalThis.webkit?.messageHandlers?.spike?.postMessage({ method: 'info', args: {} }).then((r) => globalThis.__r = JSON.stringify(r), (e) => globalThis.__r = 'rejected: ' + e); 'sent'`,
    })
    await call('debug.later', { delay: 5.5, label: 'bridge call result', js: `String(globalThis.__r)` })
    await attempt('click plain link with a gesture', () =>
      call('debug.gesture', { js: `document.getElementById('plain').click(); return 'clicked'` }))
    await sleep(2500)
    await attempt('delegate log (only if still here)', () => call('debug.delegateLog'))
    await sleep(10000)
  },

  // Schedule one and stop: the host terminates the app, so it fires with the app not running.
  async leave() {
    await attempt('permission', () => call('notifications.permission'))
    await attempt('cancelAll', () => call('notifications.cancelAll'))
    await attempt('schedule background', () =>
      call('notifications.schedule', { id: 'background', title: 'Background', body: 'fired while not running', after: Number(env.SPIKE_AFTER ?? 4) }))
    await attempt('pending', () => call('notifications.pending'))
  },

  // No SPIKE_SCENARIO: the app was launched by the system (a tapped notification), not by a script.
  async launched() {
    await attempt('permission', () => call('notifications.permission'))
    await attempt('taps', () => call('notifications.taps'))
    await attempt('delivered', () => call('notifications.delivered'))
    await sleep(1500)
    await attempt('taps 1.5 s later', () => call('notifications.taps'))
    await log('events', events.splice(0))
  },

  // For the owner (see FINDINGS.md): answer the prompt, then click the notification.
  async owner_notify() {
    await attempt('permission at start', () => call('notifications.permission'))
    await attempt('request answered', () => call('notifications.request', {}))
    await attempt('schedule', () => call('notifications.schedule', { id: 'owner', title: 'tosijs spike', body: 'Click me', after: 5 }))
    await attempt('pending', () => call('notifications.pending'))
    for (let i = 0; i < 60; i++) {
      await sleep(500)
      const { taps } = await call('notifications.taps')
      if (taps.length) {
        await log('taps', taps)
        break
      }
    }
    await log('events', events.splice(0))
    await attempt('delivered', () => call('notifications.delivered'))
  },

  // Holds each kind of lock for a few seconds so the host can look at pmset.
  async hold() {
    await attempt('native on', () => call('keepAwake.set', { on: true }))
    await log('HOLDING native')
    await sleep(4000)
    await attempt('native off', () => call('keepAwake.set', { on: false }))
    await attempt('web lock', () =>
      call('debug.gesture', { js: `globalThis.__lock = await navigator.wakeLock.request('screen'); return 'held'` }))
    await log('HOLDING web')
    await sleep(4000)
    await globalThis.__lock?.release()
    await log('released')
    await sleep(1500)
  },

  // Driven by the XCUITest (uitest/): it taps Allow, the banner, and the banner after a terminate.
  async ui_notify() {
    await attempt('permission at start', () => call('notifications.permission'))
    await attempt('request (full) answered', () => call('notifications.request', {}))
    await attempt('schedule fg', () => call('notifications.schedule', { id: 'fg', title: 'TAPME fg', body: 'foreground', after: 3 }))
    await attempt('schedule cold', () => call('notifications.schedule', { id: 'cold', title: 'TAPME cold', body: 'cold launch', after: 18 }))
    for (let i = 0; i < 24; i++) {
      await sleep(500)
      const { taps } = await call('notifications.taps')
      if (taps.length) {
        await log('taps', taps)
        break
      }
    }
    await log('events', events.splice(0))
    await attempt('delivered', () => call('notifications.delivered'))
    await attempt('pending', () => call('notifications.pending'))
  },

  async ui_share() {
    await attempt('share 1 (the test taps Copy)', () => call('share', { text: 'Copied by the UI test', anchor: anchorOf('btn') }))
    await sleep(1000)
    await attempt('share 2 (the test taps outside)', () => call('share', { text: 'Dismissed by the UI test', anchor: anchorOf('btn') }))
  },

  // "Save Image" left in the sheet, with no NSPhotoLibraryAddUsageDescription in Info.plist.
  async ui_saveimage() {
    await attempt('share image, Save Image allowed', () =>
      call('share', { files: [{ name: 'spike.png', base64: PNG }], anchor: anchorOf('btn'), debugAllowSave: true }))
  },

  // A real tap on a real button, and navigator.share in its click handler: no native code.
  async ui_webshare() {
    await new Promise((done) => {
      document.getElementById('btn').addEventListener('click', async (e) => {
        await log('click', { isTrusted: e.isTrusted, active: navigator.userActivation.isActive })
        try {
          await navigator.share({ text: 'Shared by a real tap' })
          await log('navigator.share resolved')
        } catch (e) {
          await log('navigator.share rejected', err(e))
        }
        done()
      }, { once: true })
      log('WAITING for a tap on the button')
    })
  },

  // Local notifications, as far as they go with no tap.
  async notify() {
    await attempt('permission at start', () => call('notifications.permission'))
    await attempt('pending at start', () => call('notifications.pending'))
    await attempt('delivered at start', () => call('notifications.delivered'))
    await attempt('taps at start', () => call('notifications.taps'))
    if (env.SPIKE_NOTIFY == 'status') return
    // Before any permission: what does scheduling do?
    await attempt('schedule with no permission', () =>
      call('notifications.schedule', { id: 'early', title: 'Early', body: 'no permission yet', after: 2 }))
    await attempt('pending', () => call('notifications.pending'))
    await sleep(3500)
    await log('events', events.splice(0))
    await attempt('pending after it was due', () => call('notifications.pending'))
    await attempt('delivered after it was due', () => call('notifications.delivered'))
    if (env.SPIKE_NOTIFY == 'unprompted') return
    if (env.SPIKE_NOTIFY == 'prompt') {
      // The real prompt: nobody can tap it, so only show that it is up.
      call('notifications.request', {}).then(
        (r) => log('request (full) answered', r),
        (e) => log('request (full) THREW', err(e)))
      await sleep(1500)
      await shot('notify_prompt', 4000)
      await attempt('permission while the prompt is up', () => call('notifications.permission'))
      return
    }
    await attempt('request provisional', () => call('notifications.request', { provisional: true }))
    await attempt('permission', () => call('notifications.permission'))
    await attempt('schedule past', () =>
      call('notifications.schedule', { id: 'past', title: 'Past', at: Date.now() - 5000 }))
    await attempt('schedule far', () =>
      call('notifications.schedule', { id: 'far', title: 'Far', body: 'in a minute', at: Date.now() + 60000 }))
    await attempt('schedule soon', () =>
      call('notifications.schedule', { id: 'soon', title: 'Soon', body: 'in three seconds', at: Date.now() + 3000 }))
    await attempt('pending', () => call('notifications.pending'))
    await attempt('cancel far', () => call('notifications.cancel', { id: 'far' }))
    await attempt('pending after cancel', () => call('notifications.pending'))
    await attempt('schedule soon again (same id)', () =>
      call('notifications.schedule', { id: 'soon', title: 'Soon (replaced)', body: 'same id', at: Date.now() + 3000 }))
    await attempt('pending after re-add', () => call('notifications.pending'))
    await sleep(4500)
    await log('events', events.splice(0))
    await attempt('pending after soon fired', () => call('notifications.pending'))
    await attempt('delivered', () => call('notifications.delivered'))
    await attempt('taps', () => call('notifications.taps'))
    await shot('notify_delivered')
    // 64 pending is the documented ceiling: count what survives 70.
    for (let i = 0; i < 70; i++) {
      await call('notifications.schedule', { id: `n${String(i).padStart(2, '0')}`, title: `N${i}`, after: 3600 + i })
    }
    await attempt('pending count after 70', async () => (await call('notifications.pending')).ids.length)
    await attempt('cancelAll', () => call('notifications.cancelAll'))
    await attempt('pending after cancelAll', () => call('notifications.pending'))
    // Leave one to fire while the app is in the background / terminated.
    if (env.SPIKE_LEAVE) {
      await attempt('schedule background', () =>
        call('notifications.schedule', { id: 'background', title: 'Background', body: 'fired while not running', after: 4 }))
    }
  },
}

try {
  if (!scenarios[scenario]) throw new Error(`no scenario "${scenario}"`)
  await scenarios[scenario]()
} catch (e) {
  await log('SCENARIO THREW', err(e))
}
await log('DONE')
if (mac) await call('debug.exit')
