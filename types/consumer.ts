// A TypeScript consumer of the BUILT package (dist/), compiled by `bun run typecheck`.
// It exercises the published types the way manta-recon will; if src/index.d.ts drifts
// from the API in a way a caller would notice, this stops compiling.
import {
  createNative,
  defineConfig,
  webBridge,
  memoryStorage,
  nativeBridge,
  isSwift,
  runContract,
  type Native,
  type PurchaseStatus,
} from 'tosijs-native'

const config = defineConfig({
  appId: 'net.tosijs.manta',
  name: 'Manta',
  products: [{ id: 'full_game', grants: ['full_game'] }],
  achievements: [{ id: 'first_flight', name: 'First flight' }],
  targets: ['web', 'ios'],
})

export async function boot(): Promise<boolean> {
  const native: Native = await createNative(
    config,
    webBridge({ storage: memoryStorage(), purchases: 'approve' })
  )
  const { status }: { status: PurchaseStatus } = await native.purchase(
    'full_game'
  )
  await native.saves.set('slot-1', JSON.stringify({ planet: 'kepler' }))
  const save: string | null = await native.saves.get('slot-1')
  // manta's save store is synchronous and localStorage-shaped; storage() drops in for it.
  const store: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> =
    native.saves.storage()
  store.setItem('settings', '{}')
  await native.saves.flush()
  const off: () => void = native.on('pause', () => undefined)
  off()
  await native.ready()
  const report = await runContract({
    purchases: 'manual',
    make: async () => webBridge({ storage: memoryStorage() }),
  })
  return status === 'purchased' && save !== null && report.length > 0
}

// @ts-expect-error saves take strings, not objects
void (async (n: Native) => n.saves.set('slot-1', { planet: 'kepler' }))
// @ts-expect-error only lifecycle events
void ((n: Native) => n.on('owned', () => undefined))
// @ts-expect-error not a target
defineConfig({ ...config, targets: ['xbox'] })

// nativeBridge() takes the web fallback's options and returns a bridge createNative accepts
void createNative(config, nativeBridge({ purchases: 'cancel' }))
const inSwift: boolean = isSwift()
void inSwift
