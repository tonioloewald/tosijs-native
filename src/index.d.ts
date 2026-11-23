// The published types for tosijs-native, written by hand.
//
// Hand-written because `tjs emit --dts` cannot yet produce them: it drops re-exports
// (tjs-lang #3587), types imported across files become `any` (#3588), and Types inside
// examples become `any[]` (#3589). Two tests keep this honest: `exports.test.ts` checks the
// export names match the runtime's, and `bun run typecheck` compiles a TypeScript consumer
// (`types/consumer.ts`) against the built package. Delete this file when tjs emits it.

export type Target =
  | 'web'
  | 'ios'
  | 'mac'
  | 'mac-direct'
  | 'windows'
  | 'linux'
  | 'steam'
  | 'android'

export interface Product {
  id: string
  /** the entitlements owning this product grants */
  grants: string[]
}

export interface Achievement {
  id: string
  name: string
}

export interface NativeConfig {
  appId: string
  name: string
  products: Product[]
  achievements: Achievement[]
  targets: Target[]
}

export declare const TARGETS: Target[]
export declare function defineConfig<T extends NativeConfig>(config: T): T
export declare function configProblems(config: NativeConfig): string[]
export declare function entitlementsFor(
  config: NativeConfig,
  owned: string[]
): string[]

export type BridgeMethod =
  | 'info'
  | 'products.owned'
  | 'products.purchase'
  | 'products.restore'
  | 'achievements.unlocked'
  | 'achievements.unlock'
  | 'store.get'
  | 'store.set'
  | 'store.remove'
  | 'store.keys'
  | 'splash.hide'
export type BridgeEvent = 'pause' | 'resume' | 'owned'
export type PurchaseStatus = 'purchased' | 'cancelled' | 'pending' | 'failed'
export type Durability = 'reinstall' | 'device' | 'session'

export declare const BRIDGE_METHODS: BridgeMethod[]
export declare const BRIDGE_EVENTS: BridgeEvent[]
export declare const PURCHASE_STATUSES: PurchaseStatus[]
export declare const DURABILITIES: Durability[]

/** What every shell implements. See the bridge page for each method's args and result. */
export interface Bridge {
  call(method: BridgeMethod, args?: Record<string, unknown>): Promise<any>
  on(event: BridgeEvent, listener: (payload: any) => void): () => void
}

export interface Native {
  target: string
  shell: string
  durability: Durability
  entitlements: {
    has(entitlement: string): boolean
    list(): string[]
    onChange(listener: (entitlements: string[]) => void): () => void
  }
  purchase(
    productId: string
  ): Promise<{ status: PurchaseStatus; entitlements: string[] }>
  restore(): Promise<{ entitlements: string[] }>
  achievements: {
    unlock(achievementId: string): Promise<void>
    unlocked(): Promise<string[]>
  }
  saves: {
    get(key: string): Promise<string | null>
    set(key: string, value: string): Promise<void>
    remove(key: string): Promise<void>
    keys(): Promise<string[]>
    /** A synchronous, localStorage-shaped store over the same saves (write-through). */
    storage(): SaveStorage
    /** Waits for storage() writes to reach the bridge; rejects with a failed write. */
    flush(): Promise<void>
  }
  on(event: 'pause' | 'resume', listener: () => void): () => void
  /** The first frame is up: hide the splash. */
  ready(): Promise<void>
}

export interface SaveStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
  clear(): void
  key(index: number): string | null
  readonly length: number
}

export declare function createNative(
  config: NativeConfig,
  bridge: Bridge
): Promise<Native>

/** The slice of `localStorage` the web bridge uses. */
export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
  key(index: number): string | null
  readonly length: number
}

export interface WebBridgeOptions {
  namespace?: string
  /** `fail` (the default: the web has no store), `approve` or `cancel` */
  purchases?: 'fail' | 'approve' | 'cancel'
  /** defaults to `localStorage`, or memory where that is missing or refuses writes */
  storage?: StorageLike | null
  /** defaults to `document`, for `visibilitychange` and the splash */
  document?: Document | null
}

export declare function webBridge(options?: WebBridgeOptions): Bridge
export declare function memoryStorage(): StorageLike

/** True inside a Tauri shell (`window.__TAURI__` is present). */
export declare function isTauri(): boolean
/** The JS half of the Tauri shell; throws outside one. */
export declare function tauriBridge(options?: {
  document?: Document | null
}): Bridge
/** True inside the Swift WKWebView shell (the `tosijsNative` message handler is present). */
export declare function isSwift(): boolean
/** The JS half of the Swift WKWebView shell; throws outside one. */
export declare function swiftBridge(options?: {
  document?: Document | null
}): Bridge
/** The bridge of the shell the page runs in (Swift, Tauri), the web fallback elsewhere. */
export declare function nativeBridge(options?: WebBridgeOptions): Bridge

export interface ContractHarness {
  make(): Promise<Bridge>
  purchases: 'approve' | 'manual'
  reopen?(bridge: Bridge): Promise<Bridge>
  simulate?: { pause(): Promise<void>; resume(): Promise<void> }
}

export interface ContractCase {
  name: string
  run(harness: ContractHarness): Promise<void | typeof SKIP>
}

export interface ContractResult {
  name: string
  outcome: 'passed' | 'failed' | 'skipped'
  error?: string
}

export declare const SKIP: unique symbol
export declare const CONTRACT_CONFIG: NativeConfig
export declare const contractCases: ContractCase[]
export declare function runContract(
  harness: ContractHarness
): Promise<ContractResult[]>
