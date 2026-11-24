// The contract suite, run against the web fallback. Each shell gets a file like this one,
// differing only in its harness.
import { describe, test } from 'bun:test'
import { contractCases, CONTRACT_CONFIG, SKIP } from './contract.tjs'
import { webBridge, memoryStorage } from './web.tjs'
import { fakeDocument, fakeNavigator, fakeWindow } from './test-host'

function webHarness() {
  const documents: Array<ReturnType<typeof fakeDocument>> = []
  const made = new Map<unknown, { storage: unknown; capabilities: unknown }>()
  const open = (storage: unknown, capabilities: unknown) => {
    const document = fakeDocument()
    documents.push(document)
    const bridge = webBridge({
      purchases: 'approve',
      storage,
      document,
      navigator: fakeNavigator(),
      window: fakeWindow(),
      capabilities,
    })
    made.set(bridge, { storage, capabilities })
    return bridge
  }
  return {
    purchases: 'approve',
    expects: ['keepAwake', 'openExternal', 'share'],
    completes: ['links', 'share'],
    make: async (capabilities: unknown = CONTRACT_CONFIG.capabilities) =>
      open(memoryStorage(), capabilities),
    reopen: async (bridge: unknown) => {
      const { storage, capabilities } = made.get(bridge)!
      return open(storage, capabilities)
    },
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
