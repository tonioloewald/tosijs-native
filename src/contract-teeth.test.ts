// The contract must be able to fail. Each broken bridge here is a real shell bug, and the
// suite has to name the case it breaks; a suite that passes these is not a gate.
import { expect, test } from 'bun:test'
import { runContract } from './contract.tjs'
import { webBridge, memoryStorage } from './web.tjs'

type Bridge = { call: (method: string, args?: any) => Promise<any>; on: any }

function broken(
  patch: (method: string, args: any, real: Bridge) => Promise<any> | undefined
) {
  return {
    purchases: 'approve',
    make: async () => {
      const real = webBridge({
        purchases: 'approve',
        storage: memoryStorage(),
      }) as Bridge
      return {
        on: real.on,
        call: (method: string, args: any) =>
          patch(method, args, real) ?? real.call(method, args),
      }
    },
    // The same bridge over the same memory storage, as hello.ts does in a shell.
    reopen: async (bridge: Bridge) => bridge,
  }
}

async function failures(harness: any) {
  const report = await runContract(harness)
  return report
    .filter((r: any) => r.outcome === 'failed')
    .map((r: any) => r.name)
}

test('a purchase that does not report ownership fails the contract', async () => {
  const harness = broken((method, args, real) =>
    method === 'products.purchase'
      ? real.call(method, args).then((r) => ({ ...r, owned: [] }))
      : undefined
  )
  expect(await failures(harness)).toContain(
    'a purchase grants its entitlements, synchronously afterwards'
  )
})

test('a store that drops non-ASCII fails the contract', async () => {
  const harness = broken((method, args, real) =>
    method === 'store.set'
      ? real.call(method, {
          ...args,
          value: args.value.replace(/[^\x00-\x7f]/g, '?'),
        })
      : undefined
  )
  expect(await failures(harness)).toContain(
    'saves round-trip strings, list keys and remove'
  )
})

test('a missing protocol method fails the contract', async () => {
  const harness = broken((method) =>
    method === 'store.keys'
      ? Promise.reject(new Error('not implemented'))
      : undefined
  )
  expect(await failures(harness)).toContain(
    'the bridge answers every protocol method'
  )
})

test('a store that drops writes fails the synchronous saves case', async () => {
  const harness = broken((method) =>
    method === 'store.set' ? Promise.resolve({}) : undefined
  )
  expect(await failures(harness)).toContain(
    'saves.storage() reads and writes synchronously, in step with saves'
  )
})

test('a store that lists no keys leaves saves.storage() empty, and fails', async () => {
  const harness = broken((method) =>
    method === 'store.keys' ? Promise.resolve({ keys: [] }) : undefined
  )
  expect(await failures(harness)).toContain(
    'saves.storage() is filled before createNative resolves'
  )
})

test('an unknown purchase status is refused', async () => {
  const harness = broken((method) =>
    method === 'products.purchase'
      ? Promise.resolve({ status: 'ok', owned: [] })
      : undefined
  )
  expect(await failures(harness)).toContain(
    'purchase status is one of the known statuses'
  )
})

test('a harness that cannot buy or simulate is skipped, not passed', async () => {
  const report = await runContract({
    purchases: 'manual',
    make: async () => webBridge({ storage: memoryStorage() }),
  })
  const skipped = report
    .filter((r: any) => r.outcome === 'skipped')
    .map((r: any) => r.name)
  expect(skipped).toContain(
    'a purchase grants its entitlements, synchronously afterwards'
  )
  expect(skipped).toContain(
    'pause and resume reach listeners until unsubscribed'
  )
  expect(report.filter((r: any) => r.outcome === 'failed')).toEqual([])
})
