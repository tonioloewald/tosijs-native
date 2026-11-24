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
  return {
    shared,
    locks,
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
    canShare: () => true,
    share: async (data: unknown) => {
      if (options.share === 'cancelled') {
        throw Object.assign(new Error('cancelled'), { name: 'AbortError' })
      }
      shared.push(data)
    },
  }
}

export function fakeWindow() {
  const opened: string[] = []
  const listeners: Array<(event: unknown) => void> = []
  return {
    opened,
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
