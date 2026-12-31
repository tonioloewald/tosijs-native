// The contract suite, run against the web fallback. Each shell gets a file like this one,
// differing only in its harness.
import { describe, expect, test } from 'bun:test'
import { contractCases, CONTRACT_CONFIG, SKIP } from './contract.tjs'
import { createNative } from './native.tjs'
import { webBridge, memoryStorage } from './web.tjs'
import { memoryFiles } from './web-files.tjs'
import { fakeDocument, fakeNavigator, fakeWindow } from './test-host'

function webHarness() {
  const documents: Array<ReturnType<typeof fakeDocument>> = []
  const made = new Map<
    unknown,
    {
      storage: any
      files: any
      capabilities: unknown
      window: ReturnType<typeof fakeWindow>
      navigator: ReturnType<typeof fakeNavigator>
    }
  >()
  const open = (storage: unknown, files: unknown, capabilities: unknown) => {
    const document = fakeDocument()
    documents.push(document)
    const window = fakeWindow()
    const navigator = fakeNavigator()
    const bridge = webBridge({
      purchases: 'approve',
      storage,
      files,
      document,
      navigator,
      window,
      capabilities,
    })
    made.set(bridge, { storage, files, capabilities, window, navigator })
    return bridge
  }
  return {
    purchases: 'approve',
    expects: [
      'files',
      'keepAwake',
      'microphone',
      'motion',
      'notifications',
      'openExternal',
      'share',
      'backgroundAudio',
      'location',
      'appLinks',
      'library',
    ],
    completes: ['links', 'share', 'prompts', 'reviews'],
    make: async (capabilities: unknown = CONTRACT_CONFIG.capabilities) =>
      open(memoryStorage(), memoryFiles(), capabilities),
    reopen: async (bridge: unknown) => {
      const { storage, files, capabilities } = made.get(bridge)!
      return open(storage, files, capabilities)
    },
    simulate: {
      // The browser's store is the page's own storage: never slow to answer.
      slowStore: async () => {},
      unserved: async (bridge: any, seconds: number) => bridge.unserve(seconds),
      pause: async () => documents.at(-1)!.setVisibility('hidden'),
      resume: async () => documents.at(-1)!.setVisibility('visible'),
      woken: async (bridge: any, deadline: number) => {
        await bridge.wake(deadline)
      },
      asked: async (bridge: any, ask: any) => bridge.ask(ask),
      // The player presses a system media button: the browser calls the page's handler.
      // The device reports positions, and the browser tells the page's watch.
      located: async (bridge: unknown, fixes: any[]) => {
        for (const fix of fixes)
          made.get(bridge)!.navigator.geolocation.move(fix)
      },
      media: async (bridge: unknown, command: string, position?: number) => {
        const actions: Record<string, string> = {
          play: 'play',
          pause: 'pause',
          next: 'nexttrack',
          previous: 'previoustrack',
          seek: 'seekto',
          stop: 'stop',
          skipForward: 'seekforward',
          skipBackward: 'seekbackward',
        }
        made.get(bridge)!.navigator.mediaSession.press(actions[command], {
          seekTime: position,
          seekOffset: position,
        })
      },
      // Another tab writes the same storage, and the browser tells this one.
      saved: async (bridge: unknown, key: string, value: string | null) => {
        const { storage, window } = made.get(bridge)!
        const stored = `tosijs-native:${key}`
        if (value === null) storage.removeItem(stored)
        else storage.setItem(stored, value)
        window.storageEvent(stored)
      },
      // Another tab changes a setting, and the browser tells this one.
      setting: async (bridge: unknown, key: string, value: unknown) => {
        const { storage, window } = made.get(bridge)!
        const stored = 'tosijs-native/settings'
        const values = JSON.parse(storage.getItem(stored) ?? '{}')
        storage.setItem(stored, JSON.stringify({ ...values, [key]: value }))
        window.storageEvent(stored)
      },
      // Something else puts a file in the folder, and the folder's watcher notices.
      filed: async (bridge: unknown, name: string, base64: string) => {
        const { files } = made.get(bridge)!
        await files.write(
          name,
          Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
        )
        files.notify()
      },
      // The player clicks the notification the browser is showing.
      opened: async (bridge: unknown, id: string) => {
        const { window } = made.get(bridge)!
        const shown = window.Notification.shown
        for (let i = 0; i < 200 && !shown.some((n) => n.tag === id); i++)
          await new Promise((resolve) => setTimeout(resolve, 5))
        shown.find((n) => n.tag === id)!.onclick!()
      },
      // The store takes the purchase back: here, another tab's stored list loses the
      // product, and the browser tells this tab.
      refunded: async (bridge: unknown, productId: string) => {
        const { storage, window } = made.get(bridge)!
        const stored = 'tosijs-native/owned'
        const owned: string[] = JSON.parse(storage.getItem(stored) ?? '[]')
        storage.setItem(
          stored,
          JSON.stringify(owned.filter((id) => id !== productId))
        )
        window.storageEvent(stored)
      },
      // A subscription lapses as a refund does here: the stored list loses it.
      expired: async (bridge: unknown, productId: string) => {
        const { storage, window } = made.get(bridge)!
        const stored = 'tosijs-native/owned'
        const owned: string[] = JSON.parse(storage.getItem(stored) ?? '[]')
        storage.setItem(
          stored,
          JSON.stringify(owned.filter((id) => id !== productId))
        )
        window.storageEvent(stored)
      },
    },
  }
}

// What a browser cannot do at all: nothing holds a page awake once its tab is hidden.
const NOT_ON_THE_WEB = [
  'the shell holds the app awake until the page has settled, and no longer',
  // Nor has a browser a settings page of its own that could ask the page to show its own.
  'the system asking the app to show its settings reaches onShow, even before anyone listened',
  // A unit test does not go out to the internet (and a page could not read it anyway).
  'net.text reads text a page may not read itself (its server sends no CORS header)',
  'net.text answers "same", with no text, for what the page has already, and reads it again for a mark it does not know',
  'net.text refuses a redirect to a host the network does not allow, before reading it',
  // Nor has a page an audio session another app can interrupt (a browser pauses it itself).
  'an audio interruption (another app, a call) reaches onCommand as a pause, and its end as a play only when the system says to resume',
  "the shell's player is made again when the system's media service starts again: the same source, at the same place, and it plays",
  // Nor has a page a player of its own: native.media.audio() is its own audio element there.
  "the shell's player says why it paused: the page, a button, another app, the headphones, its end or an error",
  "the shell's audio player plays, seeks, changes speed, pauses and ends as an audio element does, the system's play and pause act on it, and a source the network does not allow is refused",
  // Nor does a page keep files on disk: it keeps them in its own storage.
  'downloads keep a file on disk and serve it to the page a byte range at a time, whole or in part',
  // Nor does a page hear a tap on the status bar: Safari scrolls the document itself.
  "a tap on the status bar reaches on('scrollToTop'), once a tap, and not after unsubscribing",
  // A page is opened by its address once (the case below checks it), and a link opened while
  // it runs is a navigation, not something it hears of.
  'a link the config claims, opened while the app runs, reaches onAppLink once, and not after unsubscribing',
  "a link to a domain or path the config does not claim never reaches the page, nor even the shell's event",
  'the link that launched the app is answered once by appLinks.initial, and only one the config claims',
  // Nor does a browser say when its text size changes (a page reads it again on a reload), and a
  // unit test has no page for the variable to be on.
  "the same text size again leaves the page's own --tosi-text-scale alone, and sends no event",
  // Nor does a page keep downloads (the case above), let alone ones over plain HTTP.
  'a download that came over plain HTTP is media the page can play but never read',
]

describe('contract: web fallback', () => {
  for (const c of contractCases) {
    test(c.name, async () => {
      const result = await c.run(webHarness())
      if (result === SKIP && !NOT_ON_THE_WEB.includes(c.name))
        throw new Error('skipped: the web harness should support every case')
    })
  }
})

describe('app links: web fallback', () => {
  const opened = (
    href: string | undefined,
    capabilities: unknown = CONTRACT_CONFIG.capabilities
  ) =>
    webBridge({
      storage: memoryStorage(),
      files: memoryFiles(),
      capabilities: capabilities as any,
      window: {
        ...fakeWindow(),
        location: href === undefined ? undefined : { href },
      },
    })

  test("the page's own address is the link that opened it, once, when the config claims it", async () => {
    const bridge = opened('https://tosijs.net/hello/episode/7?t=42')
    expect(await bridge.call('appLinks.initial', {})).toEqual({
      url: 'https://tosijs.net/hello/episode/7?t=42',
    })
    expect(await bridge.call('appLinks.initial', {})).toEqual({ url: null })
  })

  test('an address the config does not claim, or no address at all, is no link', async () => {
    for (const href of [
      'https://tosijs.net/other',
      'https://localhost:8046/hello',
      undefined,
    ])
      expect(await opened(href).call('appLinks.initial', {})).toEqual({
        url: null,
      })
  })

  test('the API hands on what the config claims, and the page has it as can() says', async () => {
    const n = await createNative(
      CONTRACT_CONFIG,
      opened('https://tosijs.net/hello'),
      { heartbeat: 0 }
    )
    expect(n.can('appLinks')).toBe(true)
    expect(await n.appLinks.initial()).toBe('https://tosijs.net/hello')
    expect(await n.appLinks.initial()).toBe(null)
  })
})
