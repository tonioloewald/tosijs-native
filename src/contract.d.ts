// The types of `tosijs-native/contract` (src/contract.tjs), hand-written as src/index.d.ts is.
import type {
  Bridge,
  Capabilities,
  Capability,
  Fix,
  NativeConfig,
} from './index'

export interface ContractHarness {
  /** a fresh bridge for CONTRACT_CONFIG, or as if the config declared exactly `capabilities` */
  make(capabilities?: Capabilities): Promise<Bridge>
  purchases: 'approve' | 'manual'
  /** a store serving CONTRACT_CONFIG's products answers this shell (prices are asked of it) */
  store?: boolean
  /** capabilities this shell must report for CONTRACT_CONFIG */
  expects?: Capability[]
  /** interactions that finish with no person present */
  completes?: Array<'links' | 'share' | 'prompts' | 'reviews'>
  reopen?(bridge: Bridge): Promise<Bridge>
  simulate?: {
    pause(): Promise<void>
    resume(): Promise<void>
    /** a save arrives as if another device wrote it; null for one removed there */
    saved?(bridge: Bridge, key: string, value: string | null): Promise<void>
    /** a file appears in the app's folder from outside */
    filed?(bridge: Bridge, name: string, base64: string): Promise<void>
    /** the player opens the app through that notification */
    opened?(bridge: Bridge, id: string): Promise<void>
    /** the store takes that purchase back (a refund), outside any call the game made */
    refunded?(bridge: Bridge, productId: string): Promise<void>
    /** the store takes that long to say what is owned the next time it is asked (a weak connection) */
    slowStore?(bridge: Bridge, seconds: number): Promise<void>
    /** the store serves none of the app's products for that long from now, as when unreachable (0: served again at once) */
    unserved?(bridge: Bridge, seconds: number): Promise<void>
    /**
     * another app takes the audio (`began`) or gives it back (`ended`, with the system saying to
     * resume or not), where the system interrupts an app's audio session
     */
    interrupt?(
      bridge: Bridge,
      phase: 'began' | 'ended',
      resume?: boolean
    ): Promise<unknown>
    /**
     * the same, for the shell's own player: another app takes the audio for a while (`began`), which
     * stops it, or gives it back (`ended`), which the system says to resume at
     */
    interruptPlayer?(bridge: Bridge, phase: 'began' | 'ended'): Promise<unknown>
    /** the headphones go while the shell's player plays, which stops it */
    route?(bridge: Bridge): Promise<unknown>
    /**
     * the headphones go while another app has the audio, which must keep the shell's player from
     * playing on when it gives it back. Not on iOS yet: what it says then isn't known (#6254)
     */
    routeInterrupted?(bridge: Bridge): Promise<unknown>
    /** the system's media service starts again, and every player made before is dead */
    mediaReset?(bridge: Bridge): Promise<unknown>
    /** the system wakes the app for a background run of its task, with that deadline */
    woken?(bridge: Bridge, deadline: number): Promise<void>
    /**
     * Siri or the car asks for something; resolves with the page's answer (`playing`, `notFound`
     * or `failed`), or for a `look` with `{ status, id, title, subtitle }`.
     */
    asked?(
      bridge: Bridge,
      ask: {
        from: 'siri' | 'car'
        id?: string
        name?: string
        latest?: boolean
        look?: boolean
      }
    ): Promise<unknown>
    /** the player presses one of the system's media buttons (`seek` has a position in seconds) */
    media?(bridge: Bridge, command: string, position?: number): Promise<void>
    /** the device reports these positions to the watch, in order, as the system would */
    located?(bridge: Bridge, fixes: Fix[]): Promise<void>
    /** the player taps the status bar (an iPhone's), which asks the open page to scroll to its top */
    top?(bridge: Bridge): Promise<void>
    /** the player sets the system's text size to that factor (null: back to the real setting) */
    textScale?(bridge: Bridge, scale: number | null): Promise<void>
    /** a download is kept as if fetched (`plain`: over plain HTTP, with cleartextMedia) */
    downloaded?(
      bridge: Bridge,
      name: string,
      base64: string,
      type: string,
      plain: boolean
    ): Promise<void>
  }
  /** whether the shell is holding the app awake right now (shells that hold on pause) */
  holding?(): Promise<boolean>
  /**
   * how long a case waits for what should come, as a share of what a real shell needs (0 to 1,
   * default 1): an in-process bridge answers at once, so its tests may wait less
   */
  patience?: number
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
  harness: ContractHarness,
  /** `only`: run just the case of that name */
  options?: { only?: string | null }
): Promise<ContractResult[]>
