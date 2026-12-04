// In a shell's web view, WebKit draws the lock screen and the island from the page's own media
// session, over what the shell tells the system: an iPhone showed only the page's title and
// WebKit's own 10-second skips (2026-12-04). So in a shell the API tells the page's media
// session too, and its buttons answer through onCommand, once even when the shell's own
// command arrives as well. On the web the web bridge does this itself.
import { afterEach, expect, test } from 'bun:test'
import { createNative } from './native.tjs'
import { CONTRACT_CONFIG } from './contract.tjs'
import { webBridge, memoryStorage } from './web.tjs'
import { memoryFiles } from './web-files.tjs'
import { fakeDocument, fakeNavigator, fakeWindow } from './test-host'

const saved = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
afterEach(() => {
  if (saved) Object.defineProperty(globalThis, 'navigator', saved)
  else delete (globalThis as any).navigator
})

// The page's own navigator, where WebKit's media session lives.
const pageNavigator = () => {
  const page = fakeNavigator()
  Object.defineProperty(globalThis, 'navigator', {
    value: page,
    configurable: true,
    writable: true,
  })
  return page
}

// A bridge that says it is the named shell; its media buttons come from `system`.
const shellBridge = (shell: string) => {
  const system = fakeNavigator()
  const real = webBridge({
    purchases: 'approve',
    storage: memoryStorage(),
    files: memoryFiles(),
    document: fakeDocument(),
    navigator: system,
    window: fakeWindow(),
    capabilities: CONTRACT_CONFIG.capabilities,
  }) as any
  return {
    system,
    on: real.on,
    call: async (method: string, args: any) => {
      const result = await real.call(method, args)
      return method == 'info' ? { ...result, shell } : result
    },
  }
}

test('in a shell, what is playing reaches the page’s media session, and its buttons reach onCommand once', async () => {
  const page = pageNavigator()
  const bridge = shellBridge('swift')
  const n = await createNative(CONTRACT_CONFIG, bridge, { heartbeat: 0 })
  const heard: string[] = []
  n.media.onCommand((command: string, at?: number) =>
    heard.push(at == null ? command : `${command} ${at}`)
  )
  await n.media.update({
    title: 'Episode',
    artist: 'Show',
    duration: 3600,
    position: 1200,
    playing: true,
    artwork: 'https://allowed.invalid/art.png',
    skip: { back: 20, forward: 30 },
  })
  expect(page.mediaSession.metadata).toMatchObject({
    title: 'Episode',
    artist: 'Show',
    artwork: [{ src: 'https://allowed.invalid/art.png' }],
  })
  expect(page.mediaSession.playbackState).toBe('playing')
  page.mediaSession.press('seekforward')
  page.mediaSession.press('seekbackward', { seekOffset: 10 })
  page.mediaSession.press('seekto', { seekTime: 600 })
  // One press that reaches the page both ways: the shell's command and WebKit's session.
  bridge.system.mediaSession.press('pause')
  page.mediaSession.press('pause')
  expect(heard).toEqual([
    'skipForward 30',
    'skipBackward 10',
    'seek 600',
    'pause',
  ])
})

test('on the web the page’s media session is the web bridge’s alone', async () => {
  const page = pageNavigator()
  const n = await createNative(CONTRACT_CONFIG, shellBridge('web'), {
    heartbeat: 0,
  })
  await n.media.update({ title: 'Episode', playing: true })
  expect(page.mediaSession.metadata).toBe(null)
})
