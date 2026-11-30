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
  const watchers = new Map<number, (position: any) => void>()
  let nextWatch = 1
  const positionOf = (fix: any) => ({
    coords: {
      latitude: fix.latitude,
      longitude: fix.longitude,
      accuracy: fix.accuracy,
      altitude: fix.altitude ?? null,
      altitudeAccuracy: fix.altitudeAccuracy ?? null,
      heading: fix.heading ?? null,
      speed: fix.speed ?? null,
    },
    timestamp: fix.at,
  })
  const geolocation = {
    state: 'granted' as 'granted' | 'denied' | 'prompt',
    here: {
      latitude: 47.3769,
      longitude: 8.5417,
      accuracy: 20,
      at: Date.now(),
    } as any,
    getCurrentPosition: (
      found: (position: any) => void,
      failed: (error: any) => void
    ) => {
      if (geolocation.state === 'granted') found(positionOf(geolocation.here))
      else failed({ code: 1, message: 'User denied Geolocation' })
    },
    watchPosition: (found: (position: any) => void) => {
      watchers.set(nextWatch, found)
      return nextWatch++
    },
    clearWatch: (id: number) => {
      watchers.delete(id)
    },
    // Not the browser's: the device moves, and every watch hears it.
    move: (fix: any) => {
      geolocation.here = fix
      for (const watcher of [...watchers.values()]) watcher(positionOf(fix))
    },
  }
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
    // The browser's location: allowed, at a place a test can move. `state` is what the
    // Permissions API says about it.
    geolocation,
    permissions: {
      query: async ({ name }: { name: string }) => ({
        state: name === 'geolocation' ? geolocation.state : 'prompt',
      }),
    },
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
