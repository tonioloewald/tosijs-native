// The contract suite, run against the web fallback. Each shell gets a file like this one,
// differing only in its harness.
import { describe, test } from 'bun:test'
import { contractCases, SKIP } from './contract.tjs'
import { webBridge, memoryStorage } from './web.tjs'

function fakeDocument() {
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

function webHarness() {
  const documents: Array<ReturnType<typeof fakeDocument>> = []
  const storages = new Map<unknown, unknown>()
  const open = (storage: unknown) => {
    const document = fakeDocument()
    documents.push(document)
    const bridge = webBridge({ purchases: 'approve', storage, document })
    storages.set(bridge, storage)
    return bridge
  }
  return {
    purchases: 'approve',
    make: async () => open(memoryStorage()),
    reopen: async (bridge: unknown) => open(storages.get(bridge)),
    simulate: {
      pause: async () => documents.at(-1)!.setVisibility('hidden'),
      resume: async () => documents.at(-1)!.setVisibility('visible'),
    },
  }
}

describe('contract: web fallback', () => {
  for (const c of contractCases) {
    test(c.name, async () => {
      const result = await c.run(webHarness())
      if (result === SKIP)
        throw new Error('skipped: the web harness should support every case')
    })
  }
})
