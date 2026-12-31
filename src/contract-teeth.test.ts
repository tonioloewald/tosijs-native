// The contract must be able to fail. Each broken bridge here is a real shell bug, and the
// suite has to name the case it breaks; a suite that passes these is not a gate.
import { expect, test } from 'bun:test'
import { contractCases, runContract, CONTRACT_CONFIG } from './contract.tjs'
import { createNative } from './native.tjs'
import { allowedAppLink } from './config.tjs'
import { webBridge, memoryStorage } from './web.tjs'
import { memoryFiles } from './web-files.tjs'
import { fakeDocument, fakeNavigator, fakeWindow } from './test-host'

type Bridge = { call: (method: string, args?: any) => Promise<any>; on: any }

// How long the store takes to answer its next products.owned (simulate.slowStore).
let storeSlowness = 0

// A working web bridge with one thing wrong: `patch` answers the calls it wants to break
// and returns undefined for the rest. `on` can break the event half the same way.
function broken(
  patch: (method: string, args: any, real: Bridge) => Promise<any> | undefined,
  on?: (real: Bridge) => Bridge['on']
) {
  const documents: Array<ReturnType<typeof fakeDocument>> = []
  const made = new Map<
    unknown,
    {
      storage: any
      files: any
      window: ReturnType<typeof fakeWindow>
      real: any
      navigator: ReturnType<typeof fakeNavigator>
    }
  >()
  return {
    purchases: 'approve',
    completes: ['links', 'share', 'prompts', 'reviews'],
    make: async (capabilities: unknown = CONTRACT_CONFIG.capabilities) => {
      const document = fakeDocument()
      documents.push(document)
      const storage = memoryStorage()
      const files = memoryFiles()
      const window = fakeWindow()
      const navigator = fakeNavigator()
      const real = webBridge({
        purchases: 'approve',
        storage,
        files,
        document,
        navigator,
        window,
        capabilities,
      }) as Bridge
      const bridge = {
        on: on ? on(real) : real.on,
        call: (method: string, args: any) =>
          patch(method, args, real) ?? real.call(method, args),
      }
      made.set(bridge, { storage, files, window, real, navigator })
      return bridge
    },
    // The same bridge over the same memory storage, as hello.ts does in a shell.
    reopen: async (bridge: Bridge) => bridge,
    simulate: {
      pause: async () => documents.at(-1)!.setVisibility('hidden'),
      resume: async () => documents.at(-1)!.setVisibility('visible'),
      woken: async (bridge: unknown, deadline: number) => {
        await made.get(bridge)!.real.wake(deadline)
      },
      asked: async (bridge: unknown, ask: any) =>
        (made.get(bridge)!.real as any).ask(ask),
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
      saved: async (bridge: unknown, key: string, value: string | null) => {
        const { storage, window } = made.get(bridge)!
        const stored = `tosijs-native:${key}`
        if (value === null) storage.removeItem(stored)
        else storage.setItem(stored, value)
        window.storageEvent(stored)
      },
      setting: async (bridge: unknown, key: string, value: unknown) => {
        const { storage, window } = made.get(bridge)!
        const stored = 'tosijs-native/settings'
        const values = JSON.parse(storage.getItem(stored) ?? '{}')
        storage.setItem(stored, JSON.stringify({ ...values, [key]: value }))
        window.storageEvent(stored)
      },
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

// The names of the cases this harness fails. Given `only`, just that case is run: a broken
// bridge is expected to fail one named case, and running the other fifty to find that out
// made this file take half a minute.
// The cases a harness fails (only the one named, when given). In-process bridges answer at once,
// so a broken one's cases wait a tenth of a shell's allowance before failing (patience).
async function failures(harness: any, only?: string) {
  const report = await runContract(
    { ...harness, patience: harness.patience ?? 0.1 },
    { only: only ?? null }
  )
  return report
    .filter((each) => each.outcome === 'failed')
    .map((each) => each.name)
}

test('a purchase that does not report ownership fails the contract', async () => {
  const harness = broken((method, args, real) =>
    method === 'products.purchase'
      ? real.call(method, args).then((r) => ({ ...r, owned: [] }))
      : undefined
  )
  expect(
    await failures(
      harness,
      'a purchase grants its entitlements, synchronously afterwards'
    )
  ).toContain('a purchase grants its entitlements, synchronously afterwards')
})

test('a bridge that never says a purchase was refunded fails', async () => {
  const harness = broken(
    () => undefined,
    (real) => (event: string, listener: (payload: unknown) => void) =>
      event === 'owned' ? () => undefined : real.on(event, listener)
  )
  expect(
    await failures(
      harness,
      'a refund takes the entitlement away, and the game is told'
    )
  ).toContain('a refund takes the entitlement away, and the game is told')
  // The case waits five seconds for a store before it gives up.
}, 20_000)

test('a bridge that waits for a slow store before saying what is owned fails', async () => {
  const base = broken((method, args, real) => {
    if (method !== 'products.owned' || storeSlowness === 0) return undefined
    const wait = storeSlowness * 1000
    storeSlowness = 0
    return new Promise((resolve) => setTimeout(resolve, wait)).then(() =>
      real.call(method, args)
    )
  })
  // Only here: the next products.owned waits this long.
  const harness = {
    ...base,
    simulate: {
      ...base.simulate,
      slowStore: async (_bridge: unknown, seconds: number) => {
        storeSlowness = seconds
      },
    },
  }
  expect(
    await failures(
      harness,
      'a store slow to say what is owned does not hold the app up'
    )
  ).toContain('a store slow to say what is owned does not hold the app up')
}, 20_000)

// A store serving none of the app's products until a moment from now (simulate.unserved), and
// a shell's purchase over it: `served()` says whether the store serves them now, `ask()` makes
// the purchase, `owned()` is what is owned. A good shell asks again for a while before failing,
// and says why it failed.
function unservedStore(
  purchase: (
    served: () => boolean,
    ask: () => Promise<any>,
    owned: () => Promise<string[]>
  ) => Promise<any>
) {
  let until = 0
  const base = broken((method, args, real) =>
    method === 'products.purchase'
      ? purchase(
          () => Date.now() >= until,
          () => real.call(method, args),
          () => real.call('products.owned', {}).then((r: any) => r.owned)
        )
      : undefined
  )
  return {
    ...base,
    simulate: {
      ...base.simulate,
      unserved: async (_bridge: unknown, seconds: number) => {
        until = Date.now() + seconds * 1000
      },
    },
  }
}
const askingAgain = async (served: () => boolean) => {
  for (let i = 0; i < 25 && !served(); i++)
    await new Promise((resolve) => setTimeout(resolve, 20))
  return served()
}
const WAITS =
  'a purchase waits a moment for a store that has not served the product yet'
const SAYS_WHY = 'a purchase the store cannot make fails, and says why'

test('a shell that asks the store again, and says why a purchase failed, passes both purchase-failure cases', async () => {
  const harness = unservedStore(async (served, ask, owned) =>
    (await askingAgain(served))
      ? ask()
      : {
          status: 'failed',
          owned: await owned(),
          reason: 'the store did not serve it',
        }
  )
  expect(await failures(harness, WAITS)).toEqual([])
  expect(await failures(harness, SAYS_WHY)).toEqual([])
})

test('a shell that asks the store for a product only once fails', async () => {
  // One that gives up at the first answer: a store slow for a moment is a player who can't buy.
  const harness = unservedStore(async (served, ask, owned) =>
    served()
      ? ask()
      : {
          status: 'failed',
          owned: await owned(),
          reason: 'the store did not serve it',
        }
  )
  expect(await failures(harness, WAITS)).toEqual([WAITS])
})

test('a shell whose failed purchase gives no reason fails', async () => {
  const harness = unservedStore(async (served, ask, owned) =>
    (await askingAgain(served))
      ? ask()
      : { status: 'failed', owned: await owned() }
  )
  expect(await failures(harness, SAYS_WHY)).toEqual([SAYS_WHY])
})

test('a failed purchase carries the reason through the API, and one a shell left out is said to be missing', async () => {
  const make = createNative
  const config = { ...CONTRACT_CONFIG, targets: ['web'] }
  const failing = await make(
    config,
    webBridge({
      purchases: 'fail',
      storage: memoryStorage(),
      files: memoryFiles(),
    }) as any
  )
  expect(await failing.purchase('contract_unlock')).toEqual({
    status: 'failed',
    entitlements: [],
    reason: 'the web build has no store',
  })
  const silent = webBridge({
    purchases: 'fail',
    storage: memoryStorage(),
    files: memoryFiles(),
  }) as Bridge
  const old = await make(config, {
    on: silent.on,
    call: (method: string, args: any) =>
      method === 'products.purchase'
        ? Promise.resolve({ status: 'failed', owned: [] })
        : silent.call(method, args),
  } as any)
  expect((await old.purchase('contract_unlock')).reason).toBe(
    'the shell gave no reason'
  )
  const cancelling = await make(
    config,
    webBridge({
      purchases: 'cancel',
      storage: memoryStorage(),
      files: memoryFiles(),
    }) as any
  )
  expect(await cancelling.purchase('contract_unlock')).toEqual({
    status: 'cancelled',
    entitlements: [],
  })
})

test('a bridge whose restore brings back a refunded purchase fails', async () => {
  const bought = new WeakMap<Bridge, string[]>()
  const harness = broken((method, args, real) => {
    if (method === 'products.purchase')
      bought.set(real, [...(bought.get(real) ?? []), args.productId])
    return method === 'products.restore'
      ? Promise.resolve({ owned: bought.get(real) ?? [] })
      : undefined
  })
  expect(
    await failures(
      harness,
      'a refund takes the entitlement away, and the game is told'
    )
  ).toContain('a refund takes the entitlement away, and the game is told')
})

test('a purchase that comes without its proof fails', async () => {
  const harness = broken((method, args, real) =>
    method === 'products.purchase'
      ? real.call(method, args).then(({ proof, ...rest }: any) => rest)
      : undefined
  )
  expect(
    await failures(harness, "a purchase comes with the store's proof of it")
  ).toContain("a purchase comes with the store's proof of it")
})

test('proofs for something not owned fail', async () => {
  const harness = broken((method) =>
    method === 'products.proofs'
      ? Promise.resolve({
          proofs: [{ productId: 'contract_sale', proof: 'signed' }],
        })
      : undefined
  )
  expect(
    await failures(harness, 'proofs lists what is owned, and nothing else')
  ).toContain('proofs lists what is owned, and nothing else')
})

test('a shell that takes any account fails', async () => {
  const harness = broken((method, args, real) =>
    method === 'products.purchase' && args?.account != null
      ? real.call(method, { productId: args.productId })
      : undefined
  )
  expect(
    await failures(
      harness,
      'a purchase for an account takes a UUID, and the shell checks it too'
    )
  ).toContain(
    'a purchase for an account takes a UUID, and the shell checks it too'
  )
})

test('a subscription that never lapses fails', async () => {
  const harness = broken(
    () => undefined,
    (real) => (event: string, listener: (payload: unknown) => void) =>
      event === 'owned' ? () => undefined : real.on(event, listener)
  )
  expect(
    await failures(
      harness,
      'a subscription is owned while it lasts, and the game is told when it lapses'
    )
  ).toContain(
    'a subscription is owned while it lasts, and the game is told when it lapses'
  )
}, 20_000)

test('a store that drops non-ASCII fails the contract', async () => {
  const harness = broken((method, args, real) =>
    method === 'store.set'
      ? real.call(method, {
          ...args,
          value: args.value.replace(/[^\x00-\x7f]/g, '?'),
        })
      : undefined
  )
  expect(
    await failures(harness, 'saves round-trip strings, list keys and remove')
  ).toContain('saves round-trip strings, list keys and remove')
})

test('a missing protocol method fails the contract', async () => {
  const harness = broken((method) =>
    method === 'store.keys'
      ? Promise.reject(new Error('not implemented'))
      : undefined
  )
  expect(
    await failures(harness, 'the bridge answers every protocol method')
  ).toContain('the bridge answers every protocol method')
})

test('a store that drops writes fails the synchronous saves case', async () => {
  const harness = broken((method) =>
    method === 'store.set' ? Promise.resolve({}) : undefined
  )
  expect(
    await failures(
      harness,
      'saves.storage() reads and writes synchronously, in step with saves'
    )
  ).toContain(
    'saves.storage() reads and writes synchronously, in step with saves'
  )
})

test('a store that lists no keys leaves saves.storage() empty, and fails', async () => {
  const harness = broken((method) =>
    method === 'store.keys' ? Promise.resolve({ keys: [] }) : undefined
  )
  expect(
    await failures(
      harness,
      'saves.storage() is filled before createNative resolves'
    )
  ).toContain('saves.storage() is filled before createNative resolves')
})

test('an unknown purchase status is refused', async () => {
  const harness = broken((method) =>
    method === 'products.purchase'
      ? Promise.resolve({ status: 'ok', owned: [] })
      : undefined
  )
  expect(
    await failures(harness, 'purchase status is one of the known statuses')
  ).toContain('purchase status is one of the known statuses')
})

test('a bridge that answers an undeclared capability fails the gate', async () => {
  const harness = broken((method) =>
    method === 'share.open'
      ? Promise.resolve({ status: 'cancelled' })
      : undefined
  )
  expect(
    await failures(
      harness,
      'the bridge refuses a capability the config does not declare, naming it'
    )
  ).toContain(
    'the bridge refuses a capability the config does not declare, naming it'
  )
})

test('a bridge that reports a capability the config does not declare fails', async () => {
  const harness = broken((method, args, real) =>
    method === 'info'
      ? real.call(method, args).then((info) => ({
          ...info,
          capabilities: ['keepAwake', 'openExternal', 'share'],
        }))
      : undefined
  )
  expect(
    await failures(
      harness,
      'info lists the declared capabilities this shell has, and no others'
    )
  ).toContain(
    'info lists the declared capabilities this shell has, and no others'
  )
})

test('a shell that lost a capability it should have fails, not skips', async () => {
  const harness = {
    ...broken((method, args, real) =>
      method === 'info'
        ? real.call(method, args).then((info) => ({
            ...info,
            capabilities: info.capabilities.filter(
              (name: string) => name !== 'keepAwake'
            ),
          }))
        : undefined
    ),
    expects: ['keepAwake', 'openExternal', 'share'],
  }
  expect(
    await failures(
      harness,
      'info lists the declared capabilities this shell has, and no others'
    )
  ).toContain(
    'info lists the declared capabilities this shell has, and no others'
  )
})

test('a wake lock that never takes fails the keepAwake case', async () => {
  const harness = broken((method) =>
    method === 'awake.set' ? Promise.resolve({ on: false }) : undefined
  )
  expect(
    await failures(
      harness,
      'keepAwake turns on and off, reporting the real state'
    )
  ).toContain('keepAwake turns on and off, reporting the real state')
})

test('a wake lock that never lets go fails the keepAwake case', async () => {
  const harness = broken((method) =>
    method === 'awake.set' ? Promise.resolve({ on: true }) : undefined
  )
  expect(
    await failures(
      harness,
      'keepAwake turns on and off, reporting the real state'
    )
  ).toContain('keepAwake turns on and off, reporting the real state')
})

test('a bridge that opens any link fails', async () => {
  const harness = broken((method) =>
    method === 'links.open' ? Promise.resolve({}) : undefined
  )
  expect(
    await failures(
      harness,
      'the bridge itself refuses a link the config does not allow'
    )
  ).toContain('the bridge itself refuses a link the config does not allow')
})

test('a bridge that only compares the start of a link fails', async () => {
  const harness = broken((method, args) =>
    method === 'links.open' &&
    String(args.url).startsWith('https://tosijs.net/native/')
      ? Promise.resolve({})
      : undefined
  )
  expect(
    await failures(
      harness,
      'the bridge itself refuses a link the config does not allow'
    )
  ).toContain('the bridge itself refuses a link the config does not allow')
})

test('a bridge that reads any address it is given fails', async () => {
  const harness = broken((method) =>
    method === 'net.text'
      ? Promise.resolve({
          status: 'ok',
          code: 200,
          type: 'text/plain',
          text: 'anything',
        })
      : undefined
  )
  expect(
    await failures(
      harness,
      'net.text refuses an address the network does not allow, and so does the shell'
    )
  ).toContain(
    'net.text refuses an address the network does not allow, and so does the shell'
  )
})

// A shell passing an iPhone's status-bar tap on to the page `times` times a tap.
function tapping(times: number) {
  const listeners = new Set<(payload: unknown) => void>()
  const base = broken(
    () => undefined,
    (real) => (event: string, listener: (payload: unknown) => void) => {
      if (event !== 'scroll.top') return real.on(event, listener)
      listeners.add(listener)
      return () => listeners.delete(listener)
    }
  )
  return {
    ...base,
    simulate: {
      ...base.simulate,
      top: async () => {
        for (let i = 0; i < times; i++)
          for (const listener of [...listeners]) listener({})
      },
    },
  }
}

test('a shell that loses the status-bar tap, or sends it twice, fails', async () => {
  const name =
    "a tap on the status bar reaches on('scrollToTop'), once a tap, and not after unsubscribing"
  expect(await failures(tapping(1), name)).not.toContain(name)
  expect(await failures(tapping(0), name)).toContain(name)
  expect(await failures(tapping(2), name)).toContain(name)
})

// A shell passing the system's text size on: `sends` says what it reports for a change (the
// factor it was given, or null: nothing at all), and whether it goes back after.
function scaling(sends: (scale: number | null) => number | null | 'nothing') {
  const listeners = new Set<(payload: unknown) => void>()
  const base = broken(
    () => undefined,
    (real) => (event: string, listener: (payload: unknown) => void) => {
      if (event !== 'text.scale') return real.on(event, listener)
      listeners.add(listener)
      return () => listeners.delete(listener)
    }
  )
  return {
    ...base,
    simulate: {
      ...base.simulate,
      textScale: async (_bridge: unknown, scale: number | null) => {
        const said = sends(scale)
        if (said === 'nothing') return
        for (const listener of [...listeners]) listener({ scale: said ?? 1 })
      },
    },
  }
}

test("a shell that loses the system's text size, gets it wrong, or never goes back fails", async () => {
  const name =
    "the system's text size reaches the page: textScale(), --tosi-text-scale, and the textScale event when it changes"
  expect(
    await failures(
      scaling((scale) => scale),
      name
    )
  ).not.toContain(name)
  expect(
    await failures(
      scaling(() => 'nothing'),
      name
    )
  ).toContain(name)
  expect(
    await failures(
      scaling((scale) => (scale == null ? null : scale * 2)),
      name
    )
  ).toContain(name)
  expect(
    await failures(
      scaling((scale) => (scale == null ? 'nothing' : scale)),
      name
    )
  ).toContain(name)
}, 30000)

// A page for the cases that read one: a root whose inline custom properties getComputedStyle
// reports, as a web view's does. Put back afterwards.
function withPage() {
  const props = new Map<string, string>()
  const root = {
    style: {
      setProperty: (name: string, value: string) =>
        props.set(name, String(value)),
      removeProperty: (name: string) => props.delete(name),
    },
  }
  const g = globalThis as any
  const before = { document: g.document, getComputedStyle: g.getComputedStyle }
  g.document = { documentElement: root }
  g.getComputedStyle = () => ({
    getPropertyValue: (name: string) => props.get(name) ?? '',
  })
  return () => {
    g.document = before.document
    g.getComputedStyle = before.getComputedStyle
  }
}

// A shell telling the page the system's text size: only when it changes, or (broken) on every
// configuration change, which undoes a page's own.
function rewriting(always: boolean) {
  const listeners = new Set<(payload: unknown) => void>()
  let told = 1
  const base = broken(
    () => undefined,
    (real) => (event: string, listener: (payload: unknown) => void) => {
      if (event !== 'text.scale') return real.on(event, listener)
      listeners.add(listener)
      return () => listeners.delete(listener)
    }
  )
  return {
    ...base,
    simulate: {
      ...base.simulate,
      textScale: async (_bridge: unknown, scale: number | null) => {
        const next = scale ?? 1
        if (!always && next === told) return
        told = next
        ;(globalThis as any).document.documentElement.style.setProperty(
          '--tosi-text-scale',
          String(next)
        )
        for (const listener of [...listeners]) listener({ scale: next })
      },
    },
  }
}

test("a shell that tells the page the same text size again, undoing the page's own, fails", async () => {
  const name =
    "the same text size again leaves the page's own --tosi-text-scale alone, and sends no event"
  const done = withPage()
  try {
    expect(await failures(rewriting(false), name)).not.toContain(name)
    expect(await failures(rewriting(true), name)).toContain(name)
  } finally {
    done()
  }
})

// A shell taking the links the system hands it (appLinks). `checks` holds each to the config's
// rule, as a shell must; `times` sends one opened while the app runs that many times; `once`
// answers the one that launched the app once, then null; `keeps` keeps that one at all.
function linking({ checks = true, times = 1, once = true, keeps = true } = {}) {
  const listeners = new Set<(payload: unknown) => void>()
  let launch: string | null = null
  const appLinks = (CONTRACT_CONFIG.capabilities as any).appLinks
  const base = broken(
    (method) => {
      if (method !== 'appLinks.initial') return undefined
      const url = launch
      if (once) launch = null
      return Promise.resolve({ url })
    },
    (real) => (event: string, listener: (payload: unknown) => void) => {
      if (event !== 'appLink') return real.on(event, listener)
      listeners.add(listener)
      return () => listeners.delete(listener)
    }
  )
  return {
    ...base,
    make: async (capabilities?: unknown) => {
      launch = null
      return base.make(capabilities)
    },
    simulate: {
      ...base.simulate,
      appLink: async (_: unknown, url: string, launching: boolean) => {
        if (checks && allowedAppLink(appLinks, url) !== url) return
        if (launching) {
          if (keeps) launch = url
          return
        }
        for (let i = 0; i < times; i++)
          for (const listener of [...listeners]) listener({ url })
      },
    },
  }
}

const LINK_REACHES =
  'a link the config claims, opened while the app runs, reaches onAppLink once, and not after unsubscribing'
const LINK_REFUSED =
  "a link to a domain or path the config does not claim never reaches the page, nor even the shell's event"
const LINK_LAUNCHED =
  'the link that launched the app is answered once by appLinks.initial, and only one the config claims'
const LINK_NONE =
  'appLinks.initial answers null after a normal launch, and when asked again'

test('a shell that loses a link opened while the app runs, or sends it twice, fails', async () => {
  expect(await failures(linking(), LINK_REACHES)).not.toContain(LINK_REACHES)
  expect(await failures(linking({ times: 0 }), LINK_REACHES)).toContain(
    LINK_REACHES
  )
  expect(await failures(linking({ times: 2 }), LINK_REACHES)).toContain(
    LINK_REACHES
  )
})

test('a shell that hands the page a link the config does not claim fails, though the API drops it', async () => {
  expect(await failures(linking(), LINK_REFUSED)).not.toContain(LINK_REFUSED)
  expect(await failures(linking({ checks: false }), LINK_REFUSED)).toContain(
    LINK_REFUSED
  )
})

test('a shell that keeps any launch link, answers it every time, or loses it, fails', async () => {
  expect(await failures(linking(), LINK_LAUNCHED)).not.toContain(LINK_LAUNCHED)
  expect(await failures(linking({ checks: false }), LINK_LAUNCHED)).toContain(
    LINK_LAUNCHED
  )
  expect(await failures(linking({ once: false }), LINK_LAUNCHED)).toContain(
    LINK_LAUNCHED
  )
  expect(await failures(linking({ keeps: false }), LINK_LAUNCHED)).toContain(
    LINK_LAUNCHED
  )
})

test('a shell that answers a launch link after a normal launch fails', async () => {
  expect(await failures(linking(), LINK_NONE)).not.toContain(LINK_NONE)
  const invented = broken((method) =>
    method === 'appLinks.initial'
      ? Promise.resolve({ url: 'https://tosijs.net/hello' })
      : undefined
  )
  expect(await failures(invented, LINK_NONE)).toContain(LINK_NONE)
})

test('the API drops a link the config does not claim, whatever the shell sends', async () => {
  const harness = linking({ checks: false, keeps: true, once: false })
  const bridge = await harness.make()
  const n = await createNative(CONTRACT_CONFIG, bridge, { heartbeat: 0 })
  const heard: string[] = []
  n.onAppLink((url: string) => heard.push(url))
  for (const url of [
    'https://example.com/hello',
    'https://tosijs.net/other',
    'https://tosijs.net/hello/../other',
  ]) {
    await harness.simulate.appLink(bridge, url, false)
    await harness.simulate.appLink(bridge, url, true)
    expect(await n.appLinks.initial()).toBe(null)
  }
  expect(heard).toEqual([])
  // One that arrives before anyone listens waits for the first listener.
  const later = await createNative(CONTRACT_CONFIG, await harness.make(), {
    heartbeat: 0,
  })
  await harness.simulate.appLink(null, 'https://tosijs.net/hello/1', false)
  const waited: string[] = []
  later.onAppLink((url: string) => waited.push(url))
  expect(waited).toEqual(['https://tosijs.net/hello/1'])
})

test('a shell that does not pass an audio interruption on to the page fails', async () => {
  const name =
    'an audio interruption (another app, a call) reaches onCommand as a pause, and its end as a play only when the system says to resume'
  const base = broken(() => undefined)
  const harness = {
    ...base,
    simulate: { ...base.simulate, interrupt: async () => undefined },
  }
  expect(await failures(harness, name)).toContain(name)
})

test('a bridge that downloads from anywhere, or under any name, fails', async () => {
  const name =
    'downloads refuse an address the network does not allow and a name that is not plain, and so does the shell'
  const harness = broken((method) =>
    method === 'downloads.start' || method === 'downloads.remove'
      ? Promise.resolve({ status: 'started' })
      : undefined
  )
  expect(await failures(harness, name)).toContain(name)
})

test('a bridge that cannot read, or reads the wrong thing, fails', async () => {
  const name =
    'net.text reads text a page may not read itself (its server sends no CORS header)'
  // Patched, so nothing goes out: a harness that completes 'internet', and a read that fails.
  const fails = {
    ...broken((method) =>
      method === 'net.text'
        ? Promise.resolve({ status: 'failed', reason: 'no CORS header' })
        : undefined
    ),
    completes: ['links', 'share', 'prompts', 'reviews', 'internet'],
  }
  expect(await failures(fails, name)).toContain(name)
  const wrong = {
    ...broken((method) =>
      method === 'net.text'
        ? Promise.resolve({
            status: 'ok',
            code: 200,
            type: 'text/html',
            text: '<html>',
          })
        : undefined
    ),
    completes: ['links', 'share', 'prompts', 'reviews', 'internet'],
  }
  expect(await failures(wrong, name)).toContain(name)
})

test('a bridge that sends the text again, or says "same" of anything, fails; one that knows its marks passes', async () => {
  const name =
    'net.text answers "same", with no text, for what the page has already, and reads it again for a mark it does not know'
  const text = 'User-agent: *'
  const reader = (answer: (url: string, have?: string) => object) => ({
    ...broken((method, args: any) =>
      method === 'net.text'
        ? Promise.resolve(answer(args.url, args.have))
        : undefined
    ),
    completes: ['links', 'share', 'prompts', 'reviews', 'internet'],
  })
  const ok = (url: string, mark: string | null = 'mark') =>
    url.includes('no-such-page')
      ? { status: 'ok', code: 404, type: 'text/html', text: 'none', mark: null }
      : { status: 'ok', code: 200, type: 'text/plain', text, mark }
  const same = { status: 'same', mark: 'mark' }
  const knows = (url: string, have?: string) =>
    have === 'mark' ? same : ok(url)
  expect(await failures(reader(knows), name)).toEqual([])
  for (const wrong of [
    (url: string) => ok(url),
    (url: string, have?: string) => (have ? same : ok(url)),
    (url: string, have?: string) => ({ ...knows(url, have), text }),
    (url: string, have?: string) => (have === 'mark' ? same : ok(url, null)),
    (url: string, have?: string) =>
      have === 'mark' ? same : { ...ok(url), mark: 'mark' },
  ])
    expect(await failures(reader(wrong), name)).toContain(name)
})

test('a bridge that opens no link at all fails', async () => {
  const harness = broken((method) =>
    method === 'links.open' ? Promise.reject(new Error('refused')) : undefined
  )
  expect(await failures(harness, 'an allowed link is opened')).toContain(
    'an allowed link is opened'
  )
})

test('a bridge that shares a path, or an unknown status, fails', async () => {
  const sharesAnything = broken((method) =>
    method === 'share.open' ? Promise.resolve({ status: 'shared' }) : undefined
  )
  expect(
    await failures(
      sharesAnything,
      'the bridge itself refuses a share with a path for a file name, or a url that is not https'
    )
  ).toContain(
    'the bridge itself refuses a share with a path for a file name, or a url that is not https'
  )
  const unknownStatus = broken((method, args) =>
    method === 'share.open' && args.text
      ? Promise.resolve({ status: 'ok' })
      : undefined
  )
  expect(
    await failures(
      unknownStatus,
      'share reports a known status that agrees with can()'
    )
  ).toContain('share reports a known status that agrees with can()')
})

test('a review request that answers a status of its own, or disagrees with can(), fails', async () => {
  const CASE =
    'asking for a review answers a known status that agrees with can(), and says nothing more'
  // A shell that says it has reviews (the web fallback has none), answering `answer`.
  const answering = (answer: object) =>
    broken((method, args, real) => {
      if (method === 'info')
        return real.call(method, args).then((info) => ({
          ...info,
          capabilities: [...info.capabilities, 'reviews'],
        }))
      if (method === 'reviews.request') return Promise.resolve(answer)
      return undefined
    })
  // Whether the prompt was shown is something no store says: a shell must not invent it.
  expect(await failures(answering({ status: 'shown' }), CASE)).toContain(CASE)
  expect(await failures(answering({ status: 'unavailable' }), CASE)).toContain(
    CASE
  )
  expect(await failures(answering({ status: 'requested' }), CASE)).toEqual([])
  const gate =
    'the bridge refuses a capability the config does not declare, naming it'
  const answersUndeclared = broken((method) =>
    method === 'reviews.open' ? Promise.resolve({ opened: true }) : undefined
  )
  expect(await failures(answersUndeclared, gate)).toContain(gate)
})

test('a shell that forgets a task ran, or loses or keeps the run it was woken for, fails', async () => {
  const RECORDED =
    'an overdue task runs once when its handler is given, and the run is recorded'
  const forgets = broken((method) =>
    method === 'tasks.info'
      ? Promise.resolve({ every: 15 * 60 * 1000, lastRun: null })
      : method === 'tasks.done'
      ? Promise.resolve({})
      : undefined
  )
  expect(await failures(forgets, RECORDED)).toContain(RECORDED)
  const WOKEN =
    'a background run reaches the page, whether or not it had a handler yet, and is finished'
  const loses = broken((method) =>
    method === 'tasks.due'
      ? Promise.resolve({ due: false, deadline: null })
      : undefined
  )
  expect(await failures(loses, WOKEN)).toContain(WOKEN)
  const keeps = broken((method) =>
    method === 'tasks.due'
      ? Promise.resolve({ due: true, deadline: Date.now() + 20000 })
      : undefined
  )
  expect(await failures(keeps, WOKEN)).toContain(WOKEN)
  expect(
    await failures(
      broken(() => undefined),
      WOKEN
    )
  ).toEqual([])
  expect(
    await failures(
      broken(() => undefined),
      RECORDED
    )
  ).toEqual([])
})

test('a shell that fetches artwork from anywhere, or drops the skip buttons, fails', async () => {
  const UPDATE =
    'a media update is checked, answers a known status that agrees with can(), and stop is accepted'
  // Takes any artwork address: the shell would fetch from a host the config never named.
  const anyArtwork = broken((method, args) =>
    method === 'media.update' && args?.artwork != null
      ? Promise.resolve({ status: 'foreground' })
      : undefined
  )
  expect(await failures(anyArtwork, UPDATE)).toContain(UPDATE)
  const BUTTONS =
    "the system's media buttons reach onCommand, with the position for a seek and the seconds for a skip"
  // Hears play, pause, seek and next, but never a skip.
  const noSkips = broken(
    () => undefined,
    (real) => (event: string, listener: any) =>
      event === 'media'
        ? real.on(event, (payload: any) => {
            if (!String(payload?.command).startsWith('skip')) listener(payload)
          })
        : real.on(event, listener)
  )
  expect(await failures(noSkips, BUTTONS)).toContain(BUTTONS)
})

test('a media update with a status of its own, or media buttons that never arrive, fail', async () => {
  const UPDATE =
    'a media update is checked, answers a known status that agrees with can(), and stop is accepted'
  const ownStatus = broken((method) =>
    method === 'media.update'
      ? Promise.resolve({ status: 'playing' })
      : undefined
  )
  expect(await failures(ownStatus, UPDATE)).toContain(UPDATE)
  const BUTTONS =
    "the system's media buttons reach onCommand, with the position for a seek and the seconds for a skip"
  const deaf = broken(
    () => undefined,
    (real) => (event: string, listener: any) =>
      event === 'media' ? () => undefined : real.on(event, listener)
  )
  expect(await failures(deaf, BUTTONS)).toContain(BUTTONS)
  expect(
    await failures(
      broken(() => undefined),
      BUTTONS
    )
  ).toEqual([])
  expect(
    await failures(
      broken(() => undefined),
      UPDATE
    )
  ).toEqual([])
})

const CURRENT =
  'where the device is: a fix or null, null unless location is allowed, and nothing asked'
const WATCH =
  'a location watch answers a status that agrees with the permission and the config, and stops'
const ONCE =
  'every fix the device reports reaches onFix once and in order, kept until someone listens'
const KEPT = 'fixes the page had not taken are still kept in a new session'
const locationPermission = (state: string) => (method: string, args: any) =>
  method === 'permissions.query' && args?.name === 'location'
    ? Promise.resolve({ state })
    : undefined

test('a location answer that is not a fix, comes without permission, or asks, fails', async () => {
  const notAFix = broken((method) =>
    method === 'location.current'
      ? Promise.resolve({
          fix: { latitude: 200, longitude: 0, accuracy: 5, at: 1 },
        })
      : undefined
  )
  expect(await failures(notAFix, CURRENT)).toContain(CURRENT)
  // The browser has a position to give; the bridge says nobody allowed it.
  const unallowed = broken(locationPermission('prompt'))
  expect(await failures(unallowed, CURRENT)).toContain(CURRENT)
  // Asking for the position raises the prompt, and the player says yes.
  let asked = false
  const asking = broken((method, args) => {
    if (method === 'permissions.query' && args?.name === 'location')
      return Promise.resolve({ state: asked ? 'granted' : 'prompt' })
    if (method === 'location.current') {
      asked = true
      return Promise.resolve({ fix: null })
    }
    return undefined
  })
  expect(await failures(asking, CURRENT)).toContain(CURRENT)
  expect(
    await failures(
      broken(() => undefined),
      CURRENT
    )
  ).toEqual([])
})

test('a location watch with a status of its own, or one that ignores the permission, fails', async () => {
  const ownStatus = broken((method) =>
    method === 'location.watch'
      ? Promise.resolve({ status: 'watching' })
      : undefined
  )
  expect(await failures(ownStatus, WATCH)).toContain(WATCH)
  // The player refused; the bridge watches anyway.
  expect(await failures(broken(locationPermission('denied')), WATCH)).toContain(
    WATCH
  )
  expect(
    await failures(
      broken(() => undefined),
      WATCH
    )
  ).toEqual([])
})

test('a bridge that doubles, drops, reorders or never announces fixes fails', async () => {
  // Never empties its list: every take gives everything again.
  const all: unknown[] = []
  const doubling = broken((method, args, real) =>
    method === 'location.fixes'
      ? real.call(method, args).then(({ fixes }: any) => {
          all.push(...fixes)
          return { fixes: [...all] }
        })
      : undefined
  )
  expect(await failures(doubling, ONCE)).toContain(ONCE)
  // Keeps nothing for a page that is not listening yet: the first take finds the list gone.
  let taken = 0
  const forgetting = broken((method, args, real) =>
    method === 'location.fixes' && taken++ === 0
      ? real.call(method, args).then(() => ({ fixes: [] }))
      : undefined
  )
  expect(await failures(forgetting, ONCE)).toContain(ONCE)
  const reversed = broken((method, args, real) =>
    method === 'location.fixes'
      ? real
          .call(method, args)
          .then(({ fixes }: any) => ({ fixes: [...fixes].reverse() }))
      : undefined
  )
  expect(await failures(reversed, ONCE)).toContain(ONCE)
  const silent = broken(
    () => undefined,
    (real) => (event: string, listener: any) =>
      event === 'location' ? () => undefined : real.on(event, listener)
  )
  expect(await failures(silent, ONCE)).toContain(ONCE)
  expect(
    await failures(
      broken(() => undefined),
      ONCE
    )
  ).toEqual([])
})

test('a bridge that keeps fixes only in memory loses them to a new session, and fails', async () => {
  const forgetful: any = broken(() => undefined)
  forgetful.reopen = async (bridge: Bridge) => ({
    on: bridge.on,
    call: (method: string, args: any) =>
      method === 'location.fixes'
        ? Promise.resolve({ fixes: [] })
        : bridge.call(method, args),
  })
  expect(await failures(forgetful, KEPT)).toContain(KEPT)
  expect(
    await failures(
      broken(() => undefined),
      KEPT
    )
  ).toEqual([])
})

test('a file store that damages bytes fails the round trip', async () => {
  // Bytes above 127 are what a store that treats files as text gets wrong.
  const harness = broken((method, args, real) =>
    method === 'files.read'
      ? real.call(method, args).then((r) =>
          r.base64 == null
            ? r
            : {
                base64: btoa(atob(r.base64).replace(/[\x80-\xff]/g, '?')),
              }
        )
      : undefined
  )
  expect(
    await failures(
      harness,
      'files round-trip bytes and text, are listed, replaced and removed'
    )
  ).toContain(
    'files round-trip bytes and text, are listed, replaced and removed'
  )
})

test('a file store that answers something for a file that is not there fails', async () => {
  const harness = broken((method, args, real) =>
    method === 'files.read'
      ? real.call(method, args).then((r) => ({ base64: r.base64 ?? '' }))
      : undefined
  )
  expect(
    await failures(
      harness,
      'files round-trip bytes and text, are listed, replaced and removed'
    )
  ).toContain(
    'files round-trip bytes and text, are listed, replaced and removed'
  )
})

test('a bridge that takes a path for a file name fails', async () => {
  const harness = broken((method) =>
    method === 'files.write' ? Promise.resolve({}) : undefined
  )
  expect(
    await failures(
      harness,
      'the bridge itself refuses a file name that is a path'
    )
  ).toContain('the bridge itself refuses a file name that is a path')
})

test('a bridge that forgets files between sessions fails', async () => {
  const harness = broken((method, args, real) =>
    method === 'files.read' && args.name === 'contract-keep.txt'
      ? real.call('files.remove', args).then(() => real.call(method, args))
      : undefined
  )
  expect(
    await failures(
      harness,
      'files outlive a session, and stay apart from saves'
    )
  ).toContain('files outlive a session, and stay apart from saves')
})

test('a bridge that never says its folder changed, or says so for its own writes, fails', async () => {
  const silent = broken(
    () => undefined,
    (real) => (event: string, listener: (payload: unknown) => void) =>
      event === 'files.changed' ? () => undefined : real.on(event, listener)
  )
  const name =
    "a change to the folder from outside is reported, and the app's own writes are not"
  expect(await failures(silent, name)).toContain(name)
  // A watcher that fires for the app's own write, as a raw folder watcher does.
  let tell: ((payload: unknown) => void) | null = null
  const noisy = broken(
    (method, args, real) =>
      method === 'files.write'
        ? real.call(method, args).then((r) => {
            tell?.({})
            return r
          })
        : undefined,
    (real) => (event: string, listener: (payload: unknown) => void) => {
      if (event === 'files.changed') tell = listener
      return real.on(event, listener)
    }
  )
  expect(await failures(noisy, name)).toContain(name)
})

test('a bridge that answers for a permission the config does not declare fails', async () => {
  const harness = broken((method) =>
    method === 'permissions.query'
      ? Promise.resolve({ state: 'granted' })
      : undefined
  )
  expect(
    await failures(
      harness,
      'the bridge itself refuses a permission the config does not declare'
    )
  ).toContain(
    'the bridge itself refuses a permission the config does not declare'
  )
})

test('a bridge that opens settings for a permission the config does not declare fails', async () => {
  const harness = broken((method) =>
    method === 'permissions.settings'
      ? Promise.resolve({ opened: true })
      : undefined
  )
  expect(
    await failures(
      harness,
      'the bridge itself refuses a permission the config does not declare'
    )
  ).toContain(
    'the bridge itself refuses a permission the config does not declare'
  )
})

test('a bridge with a permission state of its own fails', async () => {
  const harness = broken((method, args) =>
    method === 'permissions.query' && args.name === 'notifications'
      ? Promise.resolve({ state: 'yes' })
      : undefined
  )
  expect(
    await failures(
      harness,
      'a declared permission answers a known state, and an undeclared one is refused'
    )
  ).toContain(
    'a declared permission answers a known state, and an undeclared one is refused'
  )
})

test('a bridge that forgets what it scheduled, or cannot cancel, fails', async () => {
  const forgets = broken((method) =>
    method === 'notifications.pending'
      ? Promise.resolve({ ids: [] })
      : undefined
  )
  const name = 'a notification is scheduled, listed, replaced and cancelled'
  expect(await failures(forgets, name)).toContain(name)
  const keeps = broken((method) =>
    method === 'notifications.cancel' ? Promise.resolve({}) : undefined
  )
  expect(await failures(keeps, name)).toContain(name)
})

test('a bridge that loses a notification opened before anyone listened fails', async () => {
  // It sends the event, but its list is empty: a tap that started the app would be lost.
  const harness = broken((method) =>
    method === 'notifications.opened' ? Promise.resolve({ ids: [] }) : undefined
  )
  expect(
    await failures(
      harness,
      'a notification the player opens reaches onOpen, even one opened before anyone listened'
    )
  ).toContain(
    'a notification the player opens reaches onOpen, even one opened before anyone listened'
  )
})

test('a bridge that never says a save changed elsewhere fails', async () => {
  const harness = broken(
    () => undefined,
    (real) => (event: string, listener: (payload: unknown) => void) =>
      event === 'store.changed' ? () => undefined : real.on(event, listener)
  )
  expect(
    await failures(
      harness,
      'a save from another device reaches the cache and saves.onChange'
    )
  ).toContain('a save from another device reaches the cache and saves.onChange')
})

test('a bridge that still answers the old value after a change fails', async () => {
  let first: string | null = null
  const harness = broken((method, args, real) =>
    method === 'store.get' && args.key === 'slot-1'
      ? real.call(method, args).then((r) => {
          first = first ?? r.value
          return { value: first }
        })
      : undefined
  )
  expect(
    await failures(
      harness,
      'a save from another device reaches the cache and saves.onChange'
    )
  ).toContain('a save from another device reaches the cache and saves.onChange')
})

test('a bridge that refuses with a bare string instead of an Error fails', async () => {
  // What Tauri's invoke does; its JS half has to turn the string into an Error.
  const harness = broken((method, args, real) =>
    method === 'share.open'
      ? real.call(method, args).catch((e) => Promise.reject(String(e.message)))
      : undefined
  )
  expect(
    await failures(
      harness,
      'the bridge refuses a capability the config does not declare, naming it'
    )
  ).toContain(
    'the bridge refuses a capability the config does not declare, naming it'
  )
})

test('a bridge with no lifecycle.settled fails', async () => {
  const harness = broken((method) =>
    method === 'lifecycle.settled'
      ? Promise.reject(new Error('unknown method'))
      : undefined
  )
  expect(
    await failures(harness, 'the bridge answers every protocol method')
  ).toContain('the bridge answers every protocol method')
})

test('a bridge that reports every pause twice still gives the game one', async () => {
  // Not a failure: the API owes the game a strict alternation over a noisy bridge.
  const harness = broken(
    () => undefined,
    (real) => (event: string, listener: (payload: unknown) => void) =>
      event === 'pause' || event === 'resume'
        ? real.on(event, (payload: unknown) => {
            listener(payload)
            listener(payload)
          })
        : real.on(event, listener)
  )
  expect(await failures(harness)).toEqual([])
  // The whole suite: about 4 s here, past bun's default 5 s on a slower machine.
}, 30_000)

test('a harness that cannot buy or simulate is skipped, not passed', async () => {
  const report = await runContract({
    purchases: 'manual',
    make: async (capabilities: unknown = CONTRACT_CONFIG.capabilities) =>
      webBridge({
        storage: memoryStorage(),
        files: memoryFiles(),
        capabilities,
      }),
  })
  const skipped = report
    .filter((r: any) => r.outcome === 'skipped')
    .map((r: any) => r.name)
  expect(skipped).toContain(
    'a purchase grants its entitlements, synchronously afterwards'
  )
  expect(skipped).toContain(
    'a refund takes the entitlement away, and the game is told'
  )
  expect(skipped).toContain(
    'pause and resume reach listeners until unsubscribed'
  )
  // Nothing here finishes without a person, so the cases that open a link or a share
  // sheet are skipped too.
  expect(skipped).toContain('an allowed link is opened')
  expect(skipped).toContain(
    'asking for a permission answers a known state, and the same when asked again'
  )
  expect(skipped).toContain(
    'share reports a known status that agrees with can()'
  )
  // Nor can a link be handed to it as the system would.
  expect(skipped).toContain(LINK_REACHES)
  expect(skipped).toContain(LINK_LAUNCHED)
  expect(report.filter((r: any) => r.outcome === 'failed')).toEqual([])
  // The whole suite, as above.
}, 30_000)

const KEEPS =
  'settings start at their defaults, and set() keeps them in the shell'
const REFUSES =
  'settings refuse a key that is not one and a value the schema refuses, and so does the shell'
const OUTSIDE =
  'a setting changed outside the app reaches values() and onChange; one the schema refuses reads as its default'

test('a shell that drops a setting, or forgets what it stored, fails', async () => {
  const drops = broken((method) =>
    method === 'settings.set' ? Promise.resolve({}) : undefined
  )
  expect(await failures(drops, KEEPS)).toContain(KEEPS)
  const forgets = broken((method) =>
    method === 'settings.values'
      ? Promise.resolve({ values: {}, show: false })
      : undefined
  )
  expect(await failures(forgets, KEEPS)).toContain(KEEPS)
})

test('a shell that stores an undeclared setting, or a value of the wrong kind, fails', async () => {
  const takesAnything = broken((method) =>
    method === 'settings.set' ? Promise.resolve({}) : undefined
  )
  expect(await failures(takesAnything, REFUSES)).toContain(REFUSES)
})

test('a shell that never says a setting changed outside the app fails', async () => {
  const silent = broken(
    () => undefined,
    (real) => (event: string, listener: any) =>
      event === 'settings.changed' ? () => undefined : real.on(event, listener)
  )
  expect(await failures(silent, OUTSIDE)).toContain(OUTSIDE)
})

// cloudFiles: the folder's own word for where it is has to agree with itself and with the install.
const ICLOUD_CASE =
  'the files folder is in iCloud only with cloudFiles, says so, and the install reports it'
test('a folder that says it is in iCloud but not synced fails', async () => {
  const harness = broken((method) =>
    method === 'files.info'
      ? Promise.resolve({ kind: 'icloud', visible: true, synced: false })
      : undefined
  )
  expect(await failures(harness, ICLOUD_CASE)).toContain(ICLOUD_CASE)
})
test('a device folder that says it is synced fails', async () => {
  const harness = broken((method) =>
    method === 'files.info'
      ? Promise.resolve({ kind: 'folder', visible: true, synced: true })
      : undefined
  )
  expect(await failures(harness, ICLOUD_CASE)).toContain(ICLOUD_CASE)
})
test('a folder in iCloud the install does not report as cloudFiles fails', async () => {
  const harness = broken((method) =>
    method === 'files.info'
      ? Promise.resolve({ kind: 'icloud', visible: true, synced: true })
      : undefined
  )
  expect(await failures(harness, ICLOUD_CASE)).toContain(ICLOUD_CASE)
})

// files: 'private': the folder is never shown, and says so.
const PRIVATE_CASE =
  'a private files folder is never shown, in iCloud or on the device'
test('a private folder that says the player can see it fails', async () => {
  const harness = broken((method) =>
    method === 'files.info'
      ? Promise.resolve({ kind: 'private', visible: true, synced: false })
      : undefined
  )
  expect(await failures(harness, PRIVATE_CASE)).toContain(PRIVATE_CASE)
})
test('a private folder in iCloud Drive, listed there, fails', async () => {
  const harness = broken((method) =>
    method === 'files.info'
      ? Promise.resolve({ kind: 'icloud', visible: true, synced: true })
      : undefined
  )
  expect(await failures(harness, PRIVATE_CASE)).toContain(PRIVATE_CASE)
})
test('a private folder that is a folder the player can find fails', async () => {
  const harness = broken((method) =>
    method === 'files.info'
      ? Promise.resolve({ kind: 'folder', visible: false, synced: false })
      : undefined
  )
  expect(await failures(harness, PRIVATE_CASE)).toContain(PRIVATE_CASE)
})
test('the private case passes on the web fallback, which is private', async () => {
  expect(
    await failures(
      broken(() => undefined),
      PRIVATE_CASE
    )
  ).toEqual([])
})

/*
  The shell's audio player: a stand-in player that does what a shell's does (it passes), and the
  ways a shell could get it wrong, each of which must fail the case.
*/
const PLAYER =
  "the shell's audio player plays, seeks, changes speed, pauses and ends as an audio element does, the system's play and pause act on it, and a source the network does not allow is refused"

function fakePlayer(breakage: string) {
  const listeners = new Set<(payload: any) => void>()
  let src = ''
  let position = 0
  let paused = true
  let ended = false
  let rate = 1
  let seq = 0
  let duration: number | null = null
  let ready = 0
  let error: any = null
  let pausedAt: number | null = null
  let pausedBy: string | null = null
  let interrupted = false
  let headphonesGone = false
  let timer: ReturnType<typeof setInterval> | null = null
  const state = () => ({
    src,
    position,
    duration,
    live: false,
    paused,
    ended,
    seeking: false,
    readyState: ready,
    rate,
    volume: 1,
    error,
    ...(breakage === 'no-pause-time' ? {} : { pausedAt }),
    ...(breakage === 'no-reason'
      ? {}
      : { pausedBy, pausedNote: pausedBy && `said: ${pausedBy}`, interrupted }),
    seq,
  })
  const report = (events: string[]) => {
    for (const listener of [...listeners]) listener({ events, state: state() })
  }
  const stop = () => {
    if (timer) clearInterval(timer)
    timer = null
  }
  const run = () => {
    stop()
    timer = setInterval(() => {
      if (breakage !== 'frozen')
        position = Math.min(duration ?? 0, position + 0.05 * rate)
      if (position >= (duration ?? 0)) {
        stop()
        paused = true
        pausedBy = breakage === 'end-is-a-pause' ? 'system' : 'end'
        ended = true
        report(['timeupdate', 'pause', 'ended'])
      } else report(['timeupdate'])
    }, 50)
  }
  const own = (s: string) => !s.includes('://')
  const allowed = (s: string) =>
    s.startsWith('https://allowed.invalid/') ||
    s.startsWith('https://www.iana.org/')
  return {
    on: (heard: (payload: any) => void) => {
      listeners.add(heard)
      return () => listeners.delete(heard)
    },
    call: async (method: string, args: any) => {
      if (typeof args?.seq === 'number') seq = Math.max(seq, args.seq)
      switch (method) {
        case 'playback.load': {
          const s = String(args?.src)
          if (!own(s) && !allowed(s) && breakage !== 'any-source')
            throw Error(`playback.load: "${s}" is not allowed`)
          stop()
          src = s
          position = 0
          paused = true
          pausedBy = null
          ended = false
          error = null
          duration = null
          ready = 0
          setTimeout(() => {
            if (src !== s) return
            if (own(s)) {
              duration = 3
              ready = 4
              report(['durationchange', 'loadedmetadata', 'canplay'])
            } else {
              error = { code: 2, message: 'no such host' }
              if (!paused) pausedBy = 'error'
              paused = true
              report(['error'])
            }
          }, 20)
          return { status: 'loading' }
        }
        case 'playback.play':
          if (src === '' || error) return { status: 'ok' }
          // Played after its end: from the start, as an audio element does.
          if (ended) position = 0
          paused = false
          pausedAt = null
          pausedBy = null
          interrupted = false
          ended = false
          if (ready === 0) return { status: 'ok' }
          run()
          setTimeout(() => report(['playing']), 10)
          return { status: 'ok' }
        case 'playback.pause':
          if (breakage !== 'pause-ignored') {
            const answers = interrupted && breakage !== 'page-takes-the-blame'
            const crossed = paused
            if (!paused) pausedBy = answers ? 'interruption' : 'page'
            paused = true
            pausedAt = Date.now()
            stop()
            if (answers && !(crossed && breakage === 'crossing-unanswered'))
              report([])
          }
          return { status: 'ok' }
        case 'playback.seek':
          position = args.position
          ended = false
          setTimeout(
            () =>
              report(
                breakage === 'never-seeked'
                  ? ['timeupdate']
                  : ['timeupdate', 'seeked']
              ),
            10
          )
          return { status: 'ok' }
        case 'playback.rate':
          rate = args.rate
          return { status: 'ok' }
        case 'playback.unload':
          stop()
          src = ''
          return { status: 'ok' }
        case 'playback.state':
          return { state: src === '' ? null : state() }
        default:
          return { status: 'ok' }
      }
    },
    // The system's media service has started again: every player made before it is dead.
    reset: () => {
      if (src === '') return
      const playing = !paused
      stop()
      if (breakage === 'dead-after-reset') {
        ready = 0
        paused = true
        return
      }
      if (breakage === 'starts-over') position = 0
      if (breakage === 'forgets-its-end') ended = false
      ready = 4
      report(['loadedmetadata', 'canplay'])
      if (playing && breakage !== 'stops-at-reset') run()
      else paused = true
    },
    // Another app takes the audio for a while, or gives it back.
    interrupt: (phase: string) => {
      interrupted = phase === 'began'
      if (phase === 'began') {
        // The system's own pause reaches the page a moment later, after any of the page's.
        setTimeout(() => {
          if (paused || !interrupted) return
          paused = true
          pausedBy =
            breakage === 'interruption-unsaid' ? 'system' : 'interruption'
          stop()
          report(['pause'])
        }, 20)
      } else if (headphonesGone) {
        headphonesGone = false
        report([])
      } else {
        paused = false
        pausedBy = null
        run()
        report(['play', 'playing'])
      }
    },
    routeInterrupted: () => {
      headphonesGone = breakage !== 'aloud-after-a-call'
    },
    route: () => {
      if (breakage === 'plays-on-aloud') return
      paused = true
      pausedBy = 'route'
      stop()
      report(['pause'])
    },
    // A headset's play or pause, as the shell acts on it.
    press: (command: string) => {
      if (breakage === 'system-ignored' || src === '') return
      if (command === 'play' && paused) {
        paused = false
        pausedBy = null
        run()
        report(['play', 'playing'])
      }
      if (command === 'pause' && !paused) {
        paused = true
        pausedBy = breakage === 'button-is-the-page' ? 'page' : 'command'
        stop()
        report(['pause'])
      }
    },
  }
}

function withPlayer(breakage = '') {
  let player = fakePlayer(breakage)
  const harness: any = broken(
    (method, args, real) => {
      if (method === 'info')
        return real
          .call(method, args)
          .then((info: any) => ({ ...info, playback: 'native' }))
      if (method.startsWith('playback.')) return player.call(method, args)
      return undefined
    },
    (real) => (event: string, listener: any) =>
      event === 'playback' ? player.on(listener) : real.on(event, listener)
  )
  const make = harness.make
  harness.make = async (capabilities?: unknown) => {
    player = fakePlayer(breakage)
    return make(capabilities)
  }
  const media = harness.simulate.media
  harness.simulate.media = async (
    bridge: unknown,
    command: string,
    position?: number
  ) => {
    player.press(command)
    return media(bridge, command, position)
  }
  harness.simulate.mediaReset = async () => player.reset()
  harness.simulate.interruptPlayer = async (_: unknown, phase: string) =>
    player.interrupt(phase)
  harness.simulate.route = async () => player.route()
  harness.simulate.routeInterrupted = async () => player.routeInterrupted()
  return harness
}

test("the shell's audio player: a working one passes, and one that ignores pause, never seeks, stands still, ignores the headset or plays any source fails", async () => {
  const working = withPlayer()
  const ran = contractCases.find((c) => c.name === PLAYER)!
  expect(await ran.run(working)).not.toBe(
    Symbol.for('tosijs-native.contract.skip')
  )
  for (const breakage of [
    'pause-ignored',
    'never-seeked',
    'frozen',
    'system-ignored',
    'any-source',
    'no-pause-time',
  ])
    expect([
      breakage,
      ...(await failures(withPlayer(breakage), PLAYER)),
    ]).toEqual([breakage, PLAYER])
}, 60_000)

test('a shell that does not say why its player paused, or says it wrong, or plays on aloud when the headphones go, fails', async () => {
  const name =
    "the shell's player says why it paused: the page, a button, another app, the headphones, its end or an error"
  // The case plays its last half second out, and the tenth of its patience the teeth run with is hardly more
  // than that (0.095 passed, 0.09 failed): GitHub's machine once took longer, and a player that works failed.
  const toTheEnd = (breakage = '') => ({
    ...withPlayer(breakage),
    patience: 0.3,
  })
  expect(await failures(toTheEnd(), name)).toEqual([])
  expect(await failures(toTheEnd('end-is-a-pause'), name)).toEqual([name])
  for (const breakage of [
    'no-reason',
    'button-is-the-page',
    'interruption-unsaid',
    'page-takes-the-blame',
    'plays-on-aloud',
    'crossing-unanswered',
    'aloud-after-a-call',
  ])
    expect([breakage, ...(await failures(withPlayer(breakage), name))]).toEqual(
      [breakage, name]
    )
}, 120_000)

test("a shell whose player is dead after the media service starts again, starts over, forgets its end, or doesn't play on fails", async () => {
  const name =
    "the shell's player is made again when the system's media service starts again: the same source, at the same place, and it plays"
  expect(await failures(withPlayer(), name)).toEqual([])
  for (const breakage of [
    'dead-after-reset',
    'starts-over',
    'stops-at-reset',
    'forgets-its-end',
  ])
    expect([breakage, ...(await failures(withPlayer(breakage), name))]).toEqual(
      [breakage, name]
    )
}, 60_000)

test('prices: a shell that prices an unsold product, says nothing, gets a period wrong, or prices nothing at a store fails; one that prices right passes', async () => {
  const PRICES =
    "prices are the store's, one for each configured product it serves, with the period the config gives a subscription, and none where there is no store"
  const right = {
    contract_unlock: { price: '$0.99', period: null },
    contract_sale: { price: '$1.99', period: null },
    contract_monthly: { price: '$0.99', period: 'month' },
  }
  // A shell with a store: the harness says so, and its prices are what `answer` says.
  const atStore = (answer: Record<string, unknown>) => {
    const harness: any = broken((method) =>
      method === 'products.prices'
        ? Promise.resolve({ prices: answer })
        : undefined
    )
    harness.store = true
    return harness
  }
  expect(await failures(atStore(right), PRICES)).toEqual([])
  expect(
    await failures(
      atStore({ ...right, contract_gold: { price: '$9.99', period: null } }),
      PRICES
    )
  ).toContain(PRICES)
  expect(
    await failures(
      atStore({ ...right, contract_sale: { price: ' ', period: null } }),
      PRICES
    )
  ).toContain(PRICES)
  expect(
    await failures(
      atStore({
        ...right,
        contract_monthly: { price: '$0.99', period: 'year' },
      }),
      PRICES
    )
  ).toContain(PRICES)
  expect(
    await failures(
      atStore({
        ...right,
        contract_unlock: { price: '$0.99', period: 'month' },
      }),
      PRICES
    )
  ).toContain(PRICES)
  // A store that prices nothing, and a shell with no store that prices something.
  expect(await failures(atStore({}), PRICES)).toContain(PRICES)
  expect(
    await failures(
      broken((method) =>
        method === 'products.prices'
          ? Promise.resolve({ prices: right })
          : undefined
      ),
      PRICES
    )
  ).toContain(PRICES)
})

test('manageSubscriptions: a shell that shows no page at a store, or one where there is none or for a product nobody sells, or says neither, fails', async () => {
  const MANAGE =
    "manageSubscriptions says whether the store's page was shown: it is where the store serves the subscription, and only there, and an app with no subscription may not ask"
  const served = { contract_monthly: { price: '€0.99', period: 'month' } }
  const shell = (answer: (productId: string) => unknown, store = true) =>
    broken((method, args: any) =>
      method === 'products.manage'
        ? Promise.resolve({ opened: answer(args.productId) })
        : method === 'products.prices'
        ? Promise.resolve({ prices: store ? served : {} })
        : undefined
    )
  const sold = (id: string) => id === 'contract_monthly'
  expect(await failures(shell(sold), MANAGE)).toEqual([])
  expect(
    await failures(
      shell(() => false, false),
      MANAGE
    )
  ).toEqual([])
  expect(
    await failures(
      shell(() => false),
      MANAGE
    )
  ).toContain(MANAGE)
  expect(await failures(shell(sold, false), MANAGE)).toContain(MANAGE)
  expect(
    await failures(
      shell(() => true),
      MANAGE
    )
  ).toContain(MANAGE)
  expect(
    await failures(
      shell((id) => id.startsWith('contract_monthly')),
      MANAGE
    )
  ).toContain(MANAGE)
  expect(
    await failures(
      shell(() => undefined, false),
      MANAGE
    )
  ).toContain(MANAGE)
})

const ASKED =
  'what Siri or a car asks for reaches the page once, listening yet or not, and the answer goes back'

test('a shell that loses what was asked before the page listened fails', async () => {
  const harness = broken((method) =>
    method === 'library.asked' ? Promise.resolve({ ask: null }) : undefined
  )
  expect(await failures(harness, ASKED)).toContain(ASKED)
})

test('a shell that says everything asked for is playing fails', async () => {
  const harness = broken((method, args, real) =>
    method === 'library.answer'
      ? real.call(method, { ...args, status: 'playing' })
      : undefined
  )
  expect(await failures(harness, ASKED)).toContain(ASKED)
})

test('a shell that loses what a look found fails', async () => {
  const LOOK = 'a look says what an ask would play, and starts nothing'
  const harness = broken((method, args, real) =>
    method === 'library.answer'
      ? real.call(method, { seq: args.seq, status: args.status })
      : undefined
  )
  expect(await failures(harness, LOOK)).toContain(LOOK)
})

test('a shell that holds the app up until its store answers fails', async () => {
  const DRAWS = 'an app is there to draw while its store is still being asked'
  const harness = broken((method, args, real) =>
    method === 'products.owned'
      ? new Promise((resolve) => setTimeout(resolve, 3000)).then(() =>
          real.call(method, args)
        )
      : undefined
  )
  harness.simulate = { ...harness.simulate, slowStore: async () => {} } as any
  expect(await failures(harness, DRAWS)).toContain(DRAWS)
})

// What was asked before the page listened comes by `library.asked` as well as by the event, and
// that answer can come after a newer ask's event: the older one is over, and must not start its
// episode over the newer's (the 0.11.0 review: nothing failed without this).
test('an ask that comes again after a newer one is not run again', async () => {
  const real: any = webBridge({
    capabilities: CONTRACT_CONFIG.capabilities,
    storage: memoryStorage(),
    files: memoryFiles(),
    document: fakeDocument(),
    navigator: fakeNavigator(),
    window: fakeWindow(),
  } as any)
  let letGo = () => {}
  const held = new Promise<void>((resolve) => (letGo = resolve))
  const bridge: any = {
    ...real,
    on: (event: string, listener: any) => real.on(event, listener),
    call: async (method: string, args: any) => {
      if (method !== 'library.asked') return real.call(method, args)
      // As the shell had it when the page asked, and slow to arrive.
      await held
      return { ask: { seq: 1, from: 'siri', id: 'old', name: null } }
    },
  }
  const native: any = await createNative(CONTRACT_CONFIG, bridge, {
    heartbeat: 0,
  })
  const ran: string[] = []
  native.library.onAsk(async ({ id }: { id: string }) => {
    ran.push(id)
    return true
  })
  await real.ask({ from: 'siri', id: 'old' })
  await real.ask({ from: 'siri', id: 'new' })
  letGo()
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(ran).toEqual(['old', 'new'])
})
