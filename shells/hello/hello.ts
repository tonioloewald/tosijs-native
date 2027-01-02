// The hello-world page every shell loads: it builds the API over whichever bridge it finds,
// says where it is running, and runs the contract suite in place. When the shell was launched
// for a contract run (`debug.mode`), it hands the report back to the shell and the shell exits
// with it, which is how `bun run contract:tauri` reads a result from inside the web view.
// Opened by a person, it also has a button per capability, for what only a person can check.
import { createNative, nativeBridge, CAPABILITIES } from '../../src/index.tjs'
import { runContract, CONTRACT_CONFIG } from '../../src/contract.tjs'

const $ = (id: string) => document.getElementById(id)!

// The safe area as a page pads by it (top right bottom left, px): WebKit's env(), or the
// shell's --tosi-safe-* where env() lags or falls short (Android's bars; iOS before WebKit has
// the insets). Read first thing, before anything awaits, and again once settled, for the shell
// check below: a page that pads by it must not jump once drawn.
const safeAreaNow = () => {
  const probe = document.createElement('div')
  const side = (name: string) =>
    `max(env(safe-area-inset-${name}), var(--tosi-safe-${name}, 0px))`
  probe.style.cssText = `position:fixed;visibility:hidden;padding:${[
    'top',
    'right',
    'bottom',
    'left',
  ]
    .map(side)
    .join(' ')}`
  document.documentElement.append(probe)
  const style = getComputedStyle(probe)
  const said = [
    style.paddingTop,
    style.paddingRight,
    style.paddingBottom,
    style.paddingLeft,
  ]
    .map((value) => Math.round(parseFloat(value)))
    .join(' ')
  probe.remove()
  return said
}
const firstSafeArea = safeAreaNow()
const firstSafeAreaAt = Math.round(performance.now())

const bridge = nativeBridge({ capabilities: CONTRACT_CONFIG.capabilities })
// The page's own API is made after the contract has run: an app has one API per bridge,
// and this one must not be answering the shell's events while the cases run.
const where = await bridge.call('info', {})
$('shell').textContent = `${where.shell} (${where.target})`

const inShell = where.shell !== 'web'
// A release build has no debug.* methods. The contract needs them (a fresh state for every
// case), so in a release build it is not run: the page says so, and still checks the window.
const debug = inShell
  ? await bridge.call('debug.mode', {}).catch(() => null)
  : {}
const release = debug === null
const mode = debug ?? {}
const unattended = mode.contract === true
// A shell with a local test store (the Swift shell in the Simulator) completes a purchase,
// and can refund one, with nobody there. Any other shell needs a person at its payment sheet.
const testStore = unattended && mode.store === true
// A contract run is two launches of the app (bin/contract-shell.ts): `first:<token>` runs the
// suite and leaves marks for the next launch, `second:<token>` checks they are still there,
// which is the only way to know the shell wrote anything to disk.
const [phase, token] =
  unattended && typeof mode.session === 'string'
    ? mode.session.split(':')
    : ['', '']
const RELAUNCH =
  'a save, a file and an achievement from one launch are there in the next'

// What each shell in this repo must be able to do for the contract config. A shell that
// loses one fails the contract instead of quietly skipping its cases.
const EXPECTS: Record<string, string[]> = {
  'swift/mac-direct': [
    'backgroundAudio',
    'files',
    'keepAwake',
    'library',
    'network',
    'openExternal',
    'settings',
    'share',
  ],
  'swift/ios': [
    'appLinks',
    'backgroundAudio',
    'car',
    'files',
    'keepAwake',
    'library',
    'location',
    'microphone',
    'motion',
    'network',
    'notifications',
    'openExternal',
    'reviews',
    'settings',
    'share',
    'siri',
  ],
  'kotlin/android': [
    'appLinks',
    'backgroundAudio',
    'files',
    'keepAwake',
    'location',
    'microphone',
    'motion',
    'network',
    'notifications',
    'openExternal',
    'settings',
    'share',
  ],
  'tauri/mac-direct': [
    'files',
    'keepAwake',
    'network',
    'openExternal',
    'settings',
  ],
  'tauri/android': ['files', 'network', 'openExternal'],
  'tauri/linux': ['files', 'network', 'openExternal'],
  'tauri/windows': ['files', 'network', 'openExternal'],
}

// The shell sends the event itself, as it would for the app switcher or a sleep; resolved
// once it has come back through the bridge.
const shellSends = (event: 'pause' | 'resume') =>
  new Promise<void>((resolve) => {
    const off = bridge.on(event, () => {
      off()
      resolve()
    })
    bridge.call('debug.emit', { event })
  })

// Every case gets its own view of the one native bridge, and the previous case's view goes
// deaf: an app has one API per bridge, and a case's API must not go on answering events (or
// emptying the shell's lists) during the cases after it.
let listening: Array<() => void> = []
const freshView = () => {
  for (const off of listening) off()
  listening = []
  return {
    call: bridge.call,
    on: (event: string, listener: (payload: unknown) => unknown) => {
      const off = bridge.on(event, listener)
      listening.push(off)
      return off
    },
  }
}

// A notification the player opened the app through, read now: the contract run below
// resets the shell, and with it the shell's list of them.
const openedThrough: string[] =
  inShell && !unattended && where.capabilities?.includes('notifications')
    ? (await bridge.call('notifications.opened', {})).ids
    : []

// A position the first launch leaves for the second to be given.
const RELAUNCH_FIX = {
  latitude: 51.5072,
  longitude: -0.1276,
  accuracy: 8,
  altitude: 11,
  altitudeAccuracy: null,
  heading: null,
  speed: null,
  at: 1764460800000,
}

// The second launch: before anything resets the shell, what the first one left must be there.
async function secondLaunch() {
  const outcome = {
    name: RELAUNCH,
    outcome: 'passed',
    error: undefined as string | undefined,
  }
  try {
    const n = await createNative(CONTRACT_CONFIG, freshView(), { heartbeat: 0 })
    const saved = n.saves.storage().getItem('contract-relaunch')
    if (saved !== token) throw new Error(`the save is ${JSON.stringify(saved)}`)
    if (n.can('files')) {
      const filed = await n.files.readText('contract-relaunch.txt')
      if (filed !== token)
        throw new Error(`the file holds ${JSON.stringify(filed)}`)
    }
    if (n.can('settings') && n.settings.values().name !== token.slice(0, 20))
      throw new Error(
        `the setting is ${JSON.stringify(n.settings.values().name)}`
      )
    const unlocked = await n.achievements.unlocked()
    if (!unlocked.includes('contract_second'))
      throw new Error(`unlocked: ${JSON.stringify(unlocked)}`)
    // A fix the shell kept for a page that never took it: on disk, not in memory.
    if (n.can('location')) {
      const fixes: unknown[] = []
      n.location.onFix((fix) => fixes.push(fix))
      for (let i = 0; i < 100 && fixes.length === 0; i++)
        await new Promise((resolve) => setTimeout(resolve, 10))
      if (JSON.stringify(fixes) !== JSON.stringify([RELAUNCH_FIX]))
        throw new Error(`the kept fixes are ${JSON.stringify(fixes)}`)
    }
  } catch (e) {
    outcome.outcome = 'failed'
    outcome.error = (e as Error).message
  }
  await bridge.call('debug.reset', {})
  return [outcome]
}

const report = release
  ? []
  : phase === 'second'
  ? await secondLaunch()
  : await runContract({
      purchases: !inShell || testStore ? 'approve' : 'manual',
      // The local test store prices the config's products; no other harness has a store.
      store: testStore,
      expects: EXPECTS[`${where.shell}/${where.target}`] ?? [],
      // Unattended, a shell checks a link or a share and answers without showing anything.
      // With a person watching, or in a browser, the real thing would open: skip those.
      // Asked for a permission, it answers what is already so (in the Swift shells, quiet
      // notifications are allowed without asking).
      completes: unattended
        ? ['links', 'share', 'prompts', 'reviews', 'internet']
        : [],
      make: async (capabilities?: unknown) => {
        if (inShell) {
          await bridge.call(
            'debug.reset',
            capabilities === undefined ? {} : { capabilities }
          )
          return freshView()
        }
        const { webBridge, memoryStorage } = await import('../../src/index.tjs')
        return webBridge({
          purchases: 'approve',
          storage: memoryStorage(),
          capabilities: capabilities ?? CONTRACT_CONFIG.capabilities,
        })
      },
      // The Swift shells hold the app awake while the page pauses, and can say so.
      ...(where.shell === 'swift'
        ? {
            holding: async () =>
              (await bridge.call('debug.holding', {})).holding === true,
          }
        : {}),
      ...(inShell
        ? {
            reopen: async (b: unknown) => b,
            simulate: {
              pause: () => shellSends('pause'),
              resume: () => shellSends('resume'),
              // The player presses one of the system's media buttons.
              media: (_: unknown, command: string, position?: number) =>
                bridge.call('debug.media', { command, position }),
              // Another app takes the audio, or gives it back (an iPhone's audio session).
              ...(where.shell === 'swift' && where.target === 'ios'
                ? {
                    interrupt: (_: unknown, phase: string, resume?: boolean) =>
                      bridge.call('debug.interrupt', { phase, resume }),
                    // The player taps the status bar (TopTap.swift).
                    top: () => bridge.call('debug.top', {}),
                  }
                : {}),
              // The system's media service starts again, and every player made before is dead.
              ...(where.shell === 'swift' || where.shell === 'kotlin'
                ? { mediaReset: () => bridge.call('debug.mediaReset', {}) }
                : {}),
              // Under the shell's player: another app takes the audio for a while and gives it back, and
              // the headphones go (a Mac tells an app of neither).
              ...(where.target === 'ios' || where.shell === 'kotlin'
                ? {
                    interruptPlayer: (_: unknown, phase: string) =>
                      bridge.call('debug.interrupt', { phase, resume: true }),
                    route: () => bridge.call('debug.route', {}),
                  }
                : {}),
              // They go during a call. Not on iOS: whether it says to resume then isn't known (#6254).
              ...(where.shell === 'kotlin'
                ? { routeInterrupted: () => bridge.call('debug.route', {}) }
                : {}),
              // The player changes the system's text size (Dynamic Type, Android's font scale).
              ...(where.shell === 'swift' || where.shell === 'kotlin'
                ? {
                    textScale: (_bridge: unknown, scale: number | null) =>
                      bridge.call('debug.textScale', { scale }),
                    // A download kept as if fetched, over plain HTTP or not.
                    downloaded: (
                      _bridge: unknown,
                      name: string,
                      base64: string,
                      type: string,
                      plain: boolean
                    ) =>
                      bridge.call('debug.download', {
                        name,
                        base64,
                        type,
                        plain,
                      }),
                  }
                : {}),
              // The system hands the shell a link to the app's site (a Universal Link, an App
              // Link), as the iOS scene, the Mac's app delegate and Android's activity do: the
              // one that launched it, or one later.
              ...(where.shell === 'swift' || where.shell === 'kotlin'
                ? {
                    appLink: (_: unknown, url: string, launch?: boolean) =>
                      bridge.call('debug.appLink', {
                        url,
                        launch: launch === true,
                      }),
                  }
                : {}),
              // The device reports positions, as the system's location service would.
              located: (_: unknown, fixes: unknown[]) =>
                bridge.call('debug.location', { fixes }),
              // The system wakes the app for a background run of its task.
              woken: (_: unknown, deadline: number) =>
                bridge.call('debug.task', { deadline }),
              // A look says what was found; any other ask, only how it ended.
              asked: async (_: unknown, ask: any) => {
                const said = await bridge.call('debug.library', ask)
                return ask.look ? said : said.status
              },
              // The shell takes the save as its cloud store would deliver it.
              saved: (_: unknown, key: string, value: string | null) =>
                bridge.call('debug.external', { key, value }),
              // Something other than the app puts a file in its folder.
              filed: (_: unknown, name: string, base64: string) =>
                bridge.call('debug.file', { name, base64 }),
              // The player opens the app through a notification.
              opened: (_: unknown, id: string) =>
                bridge.call('debug.notification', { id }),
              // The player changes a setting in the system's own settings page.
              setting: (_: unknown, key: string, value: unknown) =>
                bridge.call('debug.setting', { key, value }),
              // The system asks the app to show its settings.
              showSettings: () => bridge.call('debug.showSettings', {}),
              // The store slow to say what is owned, as on a weak connection.
              ...(testStore || where.shell === 'kotlin'
                ? {
                    slowStore: (_: unknown, seconds: number) =>
                      bridge.call('debug.store.slow', { seconds }),
                  }
                : {}),
              // The store refunds a purchase, and the shell hears of it as it would in the wild.
              ...(testStore
                ? {
                    refunded: (_: unknown, productId: string) =>
                      bridge.call('debug.store.refund', { productId }),
                    // The subscription lapses (its period over, not renewed).
                    expired: (_: unknown, productId: string) =>
                      bridge.call('debug.store.expire', { productId }),
                    // StoreKit serving none of the app's products for a while (unreachable).
                    unserved: (_: unknown, seconds: number) =>
                      bridge.call('debug.store.unserved', { seconds }),
                  }
                : {}),
            },
          }
        : {}),
    })
// Leave the shell as it started: the app's own config, no contract leftovers.
if (inShell && !release) await bridge.call('debug.reset', {})
if (release) {
  $('report').before(
    'A release build: the contract suite runs in debug builds, where it may reset the app.'
  )
}

// What the contract cannot see, because it is the shell's window and not its bridge: the
// page is closed in. Each check is reported like a contract case.
if (inShell && phase !== 'second') {
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
  // A check that returns a reason was skipped: never counted as passed.
  const shellChecks: Array<[string, () => Promise<void | string>]> = [
    [
      'shell: a frame inside the page cannot reach the bridge',
      async () => {
        const answer = new Promise<string>((resolve) => {
          addEventListener('message', (e) => {
            if (typeof e.data === 'string' && e.data.startsWith('frame:'))
              resolve(e.data)
          })
          setTimeout(() => resolve('frame:silent'), 3000)
        })
        const frame = document.createElement('iframe')
        frame.style.display = 'none'
        // The frame's own script is a file of the app (the page's policy allows no inline
        // script), so the frame is same-origin: the hardest case for the shell to refuse.
        frame.src = './frame.html'
        document.body.append(frame)
        const said = await answer
        frame.remove()
        if (said !== 'frame:refused' && said !== 'frame:no-bridge')
          throw new Error(`the frame got "${said}"`)
      },
    ],
    [
      'shell: the page can reach only where the config says (a policy refuses the rest)',
      async () => {
        // Fetches, and says whether a policy refused it (the violation names what it blocked).
        const reach = async (url: string) => {
          let refused = false
          const seen = (event: SecurityPolicyViolationEvent) => {
            if (event.blockedURI.startsWith(new URL(url).origin)) refused = true
          }
          document.addEventListener('securitypolicyviolation', seen)
          const outcome = await fetch(url).then(
            () => 'fetched',
            () => 'failed'
          )
          await wait(50)
          document.removeEventListener('securitypolicyviolation', seen)
          return { refused, outcome }
        }
        const elsewhere = await reach('https://example.com/')
        if (elsewhere.outcome === 'fetched')
          throw new Error(
            'a fetch to a site the config does not name went through'
          )
        if (!elsewhere.refused)
          throw new Error(
            'the fetch failed, but not because a policy refused it'
          )
        // The config names https://allowed.invalid/, a host that cannot exist: the fetch
        // fails for want of the host, and no policy stands in its way.
        const named = await reach('https://allowed.invalid/hello')
        if (named.refused)
          throw new Error('a policy refused a site the config names')
      },
    ],
    [
      'shell: a file is served as what it is (audio, an image, a font, WebAssembly)',
      async () => {
        // A browser will not play audio, run a script or compile WebAssembly of the wrong
        // type.
        const kinds: Record<string, string[]> = {
          mp3: ['audio/mpeg'],
          jpg: ['image/jpeg'],
          woff2: ['font/woff2'],
          wasm: ['application/wasm'],
          glb: ['model/gltf-binary'],
          json: ['application/json'],
        }
        for (const [extension, kind] of Object.entries(kinds)) {
          const response = await fetch(`_types/sample.${extension}`)
          if (!response.ok)
            throw new Error(`.${extension} is not served (${response.status})`)
          const served = (response.headers.get('content-type') ?? '')
            .split(';')[0]
            .trim()
          if (!kind.includes(served))
            throw new Error(
              `.${extension} is served as "${served}", not ${kind[0]}`
            )
        }
      },
    ],
    [
      'shell: a file can be read in pieces, as audio and video are (a range request)',
      async () => {
        const whole = await (await fetch('_types/silence.wav')).arrayBuffer()
        const response = await fetch('_types/silence.wav', {
          headers: { Range: 'bytes=4-11' },
        })
        if (response.status !== 206)
          throw new Error(`a range was answered ${response.status}, not 206`)
        const piece = new Uint8Array(await response.arrayBuffer())
        const expected = new Uint8Array(whole.slice(4, 12))
        if (piece.join() !== expected.join())
          throw new Error(`bytes 4-11 came back as ${piece.length} wrong bytes`)
        const range = response.headers.get('content-range')
        if (range !== `bytes 4-11/${whole.byteLength}`)
          throw new Error(`Content-Range is ${JSON.stringify(range)}`)
      },
    ],
    [
      "shell: an element's full screen opens and closes, and the app lives through it",
      async () => {
        // WebKit takes the web view out of the window for it, and an iPhone app whose window alone
        // held the view died there (#6379): then no report comes, and the run fails.
        if (!document.fullscreenEnabled)
          return 'skipped: this shell has no full screen for an element'
        if (where.target?.startsWith('mac'))
          return 'skipped on a Mac: it would take the screen from whoever is using it'
        const box = document.createElement('div')
        box.textContent = 'Full screen'
        document.body.append(box)
        // It wants a tap. What the shell runs in the page counts as one in WebKit.
        const asked = new Promise<string>((done) => {
          const ask = () =>
            box.requestFullscreen().then(
              () => done('opened'),
              (e) => done(String(e?.message ?? e))
            )
          addEventListener('tosijs-native:hello.tap', ask, { once: true })
          setTimeout(() => done('nothing after 8 s'), 8000)
        })
        try {
          await bridge.call('debug.emit', { event: 'hello.tap' })
          const said = await asked
          // WebKit's words for it, and Chromium's.
          if (/activation|user gesture|permissions check/i.test(said))
            return 'skipped: nothing here stands in for the tap it wants'
          // The contract's display on Linux is Xvfb with no window manager, and nobody answers.
          if (where.target === 'linux' && said.startsWith('nothing after'))
            return 'skipped on Linux: nothing answered in 8 s, as on a display with no window manager'
          if (said !== 'opened') throw new Error(said)
          // The end of the animation is where it died.
          await wait(1500)
          if (document.fullscreenElement !== box)
            throw new Error('it opened, and is not full screen')
          await document.exitFullscreen()
          await wait(1500)
          if (document.fullscreenElement)
            throw new Error('it is still full screen after closing')
        } finally {
          box.remove()
        }
      },
    ],
    [
      "shell: a sound from the app's own files loads",
      async () => {
        // WebKitGTK does not load media from Tauri's scheme yet (#4305). A skip, never a pass.
        if (where.shell === 'tauri' && where.target === 'linux')
          return 'skipped on Linux: WebKitGTK does not load media from the app (#4305)'
        const sound = new Audio('_types/silence.wav')
        sound.muted = true
        sound.preload = 'auto'
        const loaded = await new Promise<string>((done) => {
          sound.addEventListener('loadedmetadata', () => done('loaded'))
          sound.addEventListener('error', () =>
            done(`error ${sound.error?.code}: ${sound.error?.message ?? ''}`)
          )
          setTimeout(() => done('nothing after 5 s'), 5000)
          sound.load()
        })
        if (loaded !== 'loaded') throw new Error(loaded)
        if (Math.abs(sound.duration - 0.5) > 0.05)
          throw new Error(`its duration is ${sound.duration} s, not 0.5`)
      },
    ],
    [
      'shell: a looping sound keeps looping, with no tap first',
      async () => {
        // On the Android 16 emulator a loop stalls after its first time round, in the
        // WebView's player, not the shell (#4304). A skip, never a pass.
        if (where.shell === 'kotlin')
          return 'skipped on Android: a loop stalls after its first round (#4304)'
        if (where.shell === 'tauri' && where.target === 'linux')
          return 'skipped on Linux: WebKitGTK does not load media from the app (#4305)'
        const loops = async (): Promise<string | null> => {
          // The file is silence, so it is not muted: a muted element is a different path in
          // some players.
          const sound = new Audio('_types/silence.wav')
          sound.loop = true
          const seen: string[] = []
          for (const event of [
            'ended',
            'seeking',
            'seeked',
            'error',
            'stalled',
            'waiting',
            'playing',
            'pause',
          ])
            sound.addEventListener(event, () => seen.push(event))
          // A refused play() rejects; a play() that waits for something that never comes would
          // hang the whole run, so it gets three seconds.
          const started = await Promise.race([
            sound.play().then(
              () => 'playing',
              (e: Error) => `refused: ${e.name} ${e.message}`
            ),
            wait(3000).then(() => 'play() had not settled after 3 s'),
          ])
          if (started !== 'playing') return started as string
          // Half a second long, so it comes round twice in a second or so; up to 6 s is allowed, and
          // it stops as soon as it has (under load, three shells' runs at once, the Mac's player
          // took longer over the seek back to the start: once in 2.5 s, seen twice). Timed by the
          // shell, not by the page's timers: on the Mac, WebKit suspends a hidden page (this run's
          // window may be behind others, or the display asleep) once it stops talking to the
          // shell, and silent audio does not keep it awake; a call to the shell does.
          let rounds = 0
          let last = 0
          const until = Date.now() + 6000
          while (Date.now() < until && rounds < 2) {
            await bridge.call('info', {})
            if (sound.currentTime < last) rounds++
            last = sound.currentTime
          }
          // As it was, before it is stopped here: paused was always true in this until 0.13.1 (#4731).
          const was = `currentTime ${sound.currentTime}, paused ${
            sound.paused
          }, readyState ${sound.readyState}, page ${
            document.visibilityState
          }, seekable ${
            sound.seekable.length ? sound.seekable.end(0) : 'none'
          }, events ${seen.join(' ') || 'none'}`
          sound.pause()
          return rounds < 2
            ? `it came round ${rounds} times in 6 s (${was})`
            : null
        }
        // Twice, with a player of its own each time: on a busy Mac the system's player now and then stands
        // still after its seek back to the start (7 runs in 44, the page hidden or not: #5898), which is no
        // fault of the shell's. A shell that lets nothing loop fails both.
        const first = await loops()
        if (first == null) return
        const second = await loops()
        if (second != null) throw new Error(`twice: ${first}; then ${second}`)
      },
    ],
    [
      'shell: the page does not zoom (no pinch, no double-tap zoom), as a native app does not',
      async () => {
        // iOS's web view zooms a page unless its viewport says not to; the shell says so for it
        // (noPageZoom). Android's is set in WebSettings, which the page cannot see; the desktop
        // shells' web views do not pinch-zoom a page.
        if (where.target !== 'ios')
          return `skipped on ${where.target}: only iOS's web view zooms a page by itself`
        const viewport =
          document
            .querySelector('meta[name="viewport"]')
            ?.getAttribute('content') ?? ''
        if (
          !/user-scalable\s*=\s*no/.test(viewport) ||
          !/maximum-scale\s*=\s*1(\.0*)?(\s*,|\s*$)/.test(viewport)
        )
          throw new Error(
            `the viewport still lets the page zoom: "${viewport}"`
          )
        const touch = getComputedStyle(document.documentElement).touchAction
        if (touch !== 'manipulation')
          throw new Error(
            `a double tap can still zoom: the page's touch-action is "${touch}"`
          )
      },
    ],
    [
      "shell: a file chooser never offers the camera to an app that doesn't declare it (iOS's Take Photo would crash it)",
      async () => {
        // The contract's config does not declare camera. Only iOS's chooser offers the
        // camera; the other shells' choosers are their own and never do.
        if (where.target !== 'ios')
          return `skipped on ${where.target}: only iOS's file chooser offers the camera`
        const input = (accept: string | null, capture = false) => {
          const element = document.createElement('input')
          element.type = 'file'
          if (accept != null) element.accept = accept
          if (capture) element.setAttribute('capture', 'environment')
          return element
        }
        // No user gesture here, so WebKit opens no chooser: the guard runs all the same.
        // A tap, a label or the keyboard reaches a file input in the page as a click event.
        const tapped = input(null)
        document.body.append(tapped)
        tapped.dispatchEvent(new MouseEvent('click', { bubbles: true }))
        tapped.remove()
        // An app may open one that is not in the page at all, with click().
        const photo = input('image/*', true)
        photo.click()
        const named = input('.png, .heic')
        named.click()
        const backup = input('.json,application/json')
        backup.click()
        // What WebKit takes for a film, for anything, or for a type it doesn't know.
        const others = [
          'audio/*',
          '*/*',
          '.mpg',
          '.opml',
          '.dng',
          'text/plain;charset=utf-8',
        ].map((accept) => {
          const element = input(accept, true)
          element.click()
          return [`click() on one with accept="${accept}"`, element] as const
        })
        const seen = (element: HTMLInputElement) =>
          `accept "${element.getAttribute('accept')}"${
            element.hasAttribute('capture') ? ' with capture' : ''
          }`
        for (const [what, element] of [
          ['a tapped input with no accept', tapped],
          ['click() on one for photos (image/*, capture)', photo],
          ['click() on one naming image files (.png, .heic)', named],
          ...others,
        ] as const) {
          if (seen(element) !== 'accept "application/octet-stream"')
            throw new Error(`${what} was opened with ${seen(element)}`)
        }
        if (seen(backup) !== 'accept ".json,application/json"')
          throw new Error(
            `one for JSON, which offers no camera, was changed: ${seen(backup)}`
          )
      },
    ],
    [
      "shell: the page's own request for the camera is stopped before the system sees it (it would end an app that declares only the microphone)",
      async () => {
        // This app is that one. The guard is the Swift shell's; the others refuse in their own.
        if (where.shell !== 'swift')
          return `skipped on ${where.shell}: only Apple's system ends an app for asking`
        if (!navigator.mediaDevices)
          return 'skipped: this web view gives the page no media devices'
        // On the object, and not its class, the guard goes when WebKit makes the object again.
        if (Object.keys(navigator.mediaDevices).length > 0)
          throw new Error('the guard is on navigator.mediaDevices itself')
        // WebKit takes null for a yes.
        for (const wants of [{ video: true }, { audio: true, video: null }]) {
          const answer = await navigator.mediaDevices
            .getUserMedia(wants as MediaStreamConstraints)
            .then(
              () => 'the camera was given',
              (error) => String(error.message)
            )
          if (!answer.includes('not declared in the config'))
            throw new Error(
              `the guard did not answer ${JSON.stringify(wants)}: ${answer}`
            )
        }
      },
    ],
    [
      'shell: the page has its safe area from its first script, not some frames later',
      async () => {
        await wait(1500)
        const settled = safeAreaNow()
        if (settled !== firstSafeArea)
          throw new Error(
            `${firstSafeArea} (top right bottom left) ${firstSafeAreaAt} ms after the page began, ${settled} once settled: everything padded by it jumps`
          )
      },
    ],
    [
      "shell: the status bar's icons follow the page's appearance, dark on a light page and light on a dark one, switched with the app open",
      async () => {
        // iOS's status bar follows the appearance by itself (its default style), and the
        // desktops have none over the page. Android's took the launch screen's colour, in dark
        // mode too, and kept it when the phone switched with the app open (the clock dark on a
        // dark page, seen in the podcast app's Play screenshots).
        if (where.shell !== 'kotlin')
          return `skipped on ${where.target} (${where.shell}): only Android's status bar is the shell's to set`
        const darkPage = matchMedia('(prefers-color-scheme: dark)')
        const wrong: string[] = []
        try {
          for (const dark of [true, false]) {
            await bridge.call('debug.appearance', { dark })
            for (let i = 0; i < 30 && darkPage.matches !== dark; i++)
              await wait(100)
            if (darkPage.matches !== dark)
              throw new Error(
                `the page stayed ${dark ? 'light' : 'dark'} with the app made ${
                  dark ? 'dark' : 'light'
                }`
              )
            await wait(300)
            const { darkIcons } = await bridge.call('debug.appearance', {})
            if (darkIcons === dark)
              wrong.push(
                `${dark ? 'dark' : 'light'} page, ${
                  darkIcons ? 'dark' : 'light'
                } icons`
              )
          }
        } finally {
          await bridge.call('debug.appearance', { dark: null })
        }
        if (wrong.length) throw new Error(wrong.join('; '))
      },
    ],
    [
      'shell: the window cannot be sent to another site, nor open one',
      async () => {
        const opened = window.open('https://example.com/')
        if (opened != null) throw new Error('window.open returned a window')
        const link = document.createElement('a')
        link.href = 'https://example.com/'
        document.body.append(link)
        link.click()
        link.remove()
        // Still here to say so is the pass: a shell that let go never reports.
        await wait(400)
        if (location.hostname === 'example.com')
          throw new Error('navigated away')
      },
    ],
  ]
  for (const [name, check] of shellChecks) {
    try {
      const skipped = await check()
      report.push(
        typeof skipped === 'string'
          ? { name, outcome: 'skipped', error: skipped }
          : { name, outcome: 'passed' }
      )
    } catch (e) {
      report.push({ name, outcome: 'failed', error: (e as Error).message })
    }
  }
}

// The first launch leaves its marks last, after everything that resets the shell.
if (phase === 'first') {
  try {
    const n = await createNative(CONTRACT_CONFIG, freshView(), { heartbeat: 0 })
    await n.saves.set('contract-relaunch', token)
    if (n.can('files')) await n.files.writeText('contract-relaunch.txt', token)
    if (n.can('settings')) await n.settings.set('name', token.slice(0, 20))
    await n.achievements.unlock('contract_second')
    if (n.can('location'))
      await bridge.call('debug.location', { fixes: [RELAUNCH_FIX] })
    report.push({ name: `${RELAUNCH}: left by the first`, outcome: 'passed' })
  } catch (e) {
    report.push({
      name: `${RELAUNCH}: left by the first`,
      outcome: 'failed',
      error: (e as Error).message,
    })
  }
}

const native = await createNative(CONTRACT_CONFIG, bridge)
const can = CAPABILITIES.filter((name: string) => native.can(name))
$('info').textContent = `saves survive: ${native.durability}; can: ${
  can.join(', ') || 'nothing extra'
}`

for (const { name, outcome, error } of report) {
  const li = document.createElement('li')
  li.className = outcome
  li.textContent = `${outcome}: ${name}${error ? ` (${error})` : ''}`
  $('report').append(li)
}
await native.ready()

if (unattended) {
  await bridge.call('debug.report', { report })
}

// By hand: each button does the real thing and says what came back.
const say = (text: string) => {
  $('tried').textContent = text
}
const tries: Record<string, () => Promise<unknown>> = {
  share: () =>
    native.share({
      title: 'tosijs-native',
      text: 'Hello from tosijs-native',
      url: 'https://tosijs.net/native/',
    }),
  open: () => native.openExternal('https://tosijs.net/native/'),
  // Asks, then schedules one for ten seconds from now: leave the app to see it arrive.
  notify: async () => {
    const state = await native.permissions.request('notifications')
    if (state !== 'granted') return { state }
    return native.notifications.schedule({
      id: 'hello',
      title: 'Hello from tosijs-native',
      body: 'Tap to come back.',
      at: Date.now() + 10_000,
    })
  },
  'awake-on': () => native.keepAwake(true),
  'awake-off': () => native.keepAwake(false),
  review: () => native.reviews.request(),
}
for (const [id, run] of Object.entries(tries)) {
  $(id).addEventListener('click', async () => {
    try {
      say(`${id}: ${JSON.stringify(await run())}`)
    } catch (e) {
      say(`${id}: refused (${(e as Error).message})`)
    }
  })
}
// A file input, opened by each shell's own chooser: on iOS Files alone, since this app does not
// declare camera (Take Photo would crash it, #4807); on Android the system's document picker.
// What came back is said, and kept in the save for bin/files-android.ts.
const choose = $('choose') as HTMLInputElement
const chose = (what: string) => {
  say(`choose: ${what}`)
  native.saves.storage().setItem('chose', what)
}
choose.addEventListener('change', async () => {
  const file = choose.files?.[0]
  choose.value = ''
  if (file)
    chose(
      `${file.name}, ${file.size} bytes: ${(await file.text()).slice(0, 40)}`
    )
})
choose.addEventListener('cancel', () => chose('cancelled'))
// bin/files-android.ts taps the screen: a chooser opens only for a real tap, so the input
// covers it.
if (mode.try === 'choose') {
  choose.classList.add('everywhere')
  chose('ready')
}

// A debug launch can name a button to press (TOSIJS_NATIVE_TRY=share), to watch a
// capability work with nobody there to tap.
if (typeof mode.try === 'string' && tries[mode.try]) $(mode.try).click()

if (openedThrough.length > 0)
  say(`opened through the notification "${openedThrough.join('", "')}"`)
native.notifications.onOpen((id: string) =>
  say(`opened through the notification "${id}"`)
)

native.on('pause', () => say('paused'))
native.on('resume', ({ away }: { away: number }) =>
  say(`resumed after ${Math.round(away / 100) / 10} s`)
)
