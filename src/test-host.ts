// Stand-ins for the browser objects the web fallback uses, for tests: a document whose
// visibility a test can flip, a navigator with a wake lock and a share sheet, and a window
// that records what it was asked to open.

export function fakeDocument() {
  const listeners: Array<() => void> = []
  const doc = {
    visibilityState: 'visible',
    addEventListener: (type: string, listener: () => void) => {
      if (type === 'visibilitychange') listeners.push(listener)
    },
    getElementById: () => null,
    setVisibility(state: string) {
      doc.visibilityState = state
      for (const listener of listeners) listener()
    },
  }
  return doc
}

export function fakeNavigator(
  options: { share?: 'shared' | 'cancelled' } = {}
) {
  const shared: unknown[] = []
  const locks: Array<{ released: boolean }> = []
  const mediaHandlers = new Map<string, (details: any) => void>()
  return {
    shared,
    locks,
    // The browser's media session: what the page says is playing, and the system's buttons.
    mediaSession: {
      metadata: null as unknown,
      playbackState: 'none',
      setPositionState: () => undefined,
      setActionHandler: (action: string, handler: (details: any) => void) => {
        mediaHandlers.set(action, handler)
      },
      // Not the browser's: what pressing a system button does, for tests.
      press: (action: string, details: any = {}) =>
        mediaHandlers.get(action)?.({ action, ...details }),
    },
    wakeLock: {
      request: async () => {
        const lock = {
          released: false,
          addEventListener: () => undefined,
          release: async () => {
            lock.released = true
          },
        }
        locks.push(lock)
        return lock
      },
    },
    mediaDevices: {
      getUserMedia: async () => ({
        getTracks: () => [{ stop: () => undefined }],
      }),
    },
    permissions: { query: async () => ({ state: 'prompt' }) },
    canShare: () => true,
    share: async (data: unknown) => {
      if (options.share === 'cancelled') {
        throw Object.assign(new Error('cancelled'), { name: 'AbortError' })
      }
      shared.push(data)
    },
  }
}

// The browser's Notification class, as far as the web fallback uses it. `permission`
// starts as the browser's "not asked yet"; asking grants unless told otherwise.
export function fakeNotification(answer: 'granted' | 'denied' = 'granted') {
  const shown: Array<{ title: string; tag: string; onclick?: () => void }> = []
  class Notification {
    static permission = 'default'
    static shown = shown
    static async requestPermission() {
      Notification.permission = answer
      return answer
    }
    title: string
    tag: string
    onclick?: () => void
    constructor(title: string, options: { tag: string }) {
      this.title = title
      this.tag = options.tag
      shown.push(this)
    }
  }
  return Notification
}

export function fakeWindow() {
  const opened: string[] = []
  const listeners: Array<(event: unknown) => void> = []
  return {
    opened,
    Notification: fakeNotification(),
    // A browser that asks before it gives motion events (as iOS Safari does).
    DeviceMotionEvent: { requestPermission: async () => 'granted' },
    open: (url: string) => {
      opened.push(url)
      return null
    },
    addEventListener: (type: string, listener: (event: unknown) => void) => {
      if (type === 'storage') listeners.push(listener)
    },
    // What the browser does in every other tab when one tab writes localStorage.
    storageEvent(key: string | null) {
      for (const listener of listeners) listener({ key })
    },
  }
}
