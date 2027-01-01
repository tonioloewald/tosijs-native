// The published types for tosijs-native, written by hand.
//
// Hand-written because `tjs emit --dts` is still too coarse (TJS-FINDINGS.md, 28): on
// tjs-lang 0.14.1 `createNative` comes out as `Promise<Record<string, any>>` and the status
// lists as `any[]` (tjs-lang #4569). Two tests keep this honest: `exports.test.ts` checks the
// export names match the runtime's, and `bun run typecheck` compiles a TypeScript consumer
// (`types/consumer.ts`) against the built package. Delete this file when the consumer
// compiles against what tjs emits.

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
  /**
   * An auto-renewing subscription, owned while it is paid for: its store subscription group,
   * by name, and how often it renews. Without it, a one-time purchase.
   */
  subscription?: { group: string; period: 'week' | 'month' | 'year' }
}

export interface Achievement {
  id: string
  name: string
}

/**
 * The sentence the player is shown when a permission is asked for: one for everybody, or one
 * for each of the config's `languages`, the app's own (the first) among them.
 */
export type Reason = string | { [language: string]: string }

/** What an app may use beyond the basics. Left out, or false, means not declared. */
export interface Capabilities {
  /** the web build may use the camera; the value is the reason the player is shown */
  camera?: Reason | false
  /**
   * A file input for pictures offers Take Photo and the photo library on an iPhone or iPad; the
   * page itself never gets the camera, and Android asks for no permission. Part of `camera`:
   * declare one of them. The value is the reason the player is shown.
   */
  takePhoto?: Reason | false
  /** the web build may use the microphone; the value is the reason the player is shown */
  microphone?: Reason | false
  /** the web build may use device motion; the value is the reason the player is shown */
  motion?: Reason | false
  /**
   * `native.location`: where the device is, through the shell. The reason the player is
   * shown, or that with `background` (a route the player starts keeps recording when they
   * leave the app) and `approximate` (never more precise than about a kilometre).
   */
  location?: string | LocationDeclaration | false
  /** `native.notifications`: a local notification at a time the app chooses */
  notifications?: boolean
  /**
   * Saves survive a reinstall and follow the player to their other devices, where the
   * platform has a cloud store. Also makes `saves` keep to SAVE_LIMITS on every target.
   */
  /** Audio and video from plain-HTTP addresses (media only; downloads may start at or be redirected to one). Off unless declared. */
  cleartextMedia?: boolean
  cloudSaves?: boolean
  /**
   * The app's own data (the save file, the `files` folder and the settings) in the device's own
   * backup on Android too (Google's automatic backup), as an app's storage already is in iOS's
   * iCloud and computer backups. Restored on a new device, never synced. No size limit of
   * tosijs-native's own, but Google keeps at most 25 MB per app in the cloud and backs up nothing
   * past it. End-to-end encrypted with the screen lock on Android 9 and later, where one is set.
   */
  deviceBackup?: boolean
  /**
   * `native.files`: a folder of files. `true`: the player's own documents, in a folder they can
   * find (the Files app, Finder). `'private'`: the app's own data, never shown to the player.
   */
  files?: boolean | 'private'
  /**
   * With `files`: that folder in the player's iCloud, shared by their Apple devices on one
   * iCloud account (shown under iCloud Drive with `files: true`, by nothing with `'private'`);
   * the device's own folder where iCloud isn't available (`files.info()` says).
   */
  cloudFiles?: boolean
  /**
   * `native.downloads`: files the shell fetches to disk and serves back to the page (audio
   * Apple's web view will not play from the page's own storage, files too big for it)
   */
  downloads?: boolean
  /** the screen stays on while the player plays without touching it */
  keepAwake?: boolean
  /** the system share sheet */
  share?: boolean
  /** `native.reviews`: the store's own rating prompt, and its write-a-review page */
  reviews?: boolean
  /** `native.tasks`: the app's one background task, run at most once per interval */
  tasks?: boolean
  /** `native.library`: what can be played, by name, for Siri and the car. Needs `backgroundAudio`. */
  library?: LibraryKind | false
  /** with `library`: Siri can be asked for something by name; the value is the reason the player is shown */
  siri?: Reason | false
  /** with `library`: the car's screen shows it (CarPlay, once Apple grants the app its entitlement) */
  car?: boolean
  /**
   * `native.media`: audio the player started plays on in the background, with system controls.
   * `'speech'` (a podcast, an audiobook): paused for a short spoken prompt (Siri, directions)
   * rather than ducked.
   */
  backgroundAudio?: boolean | 'speech'
  /**
   * `native.settings`: the app's settings, as an object schema (a tosijs-schema builder, or
   * the JSON Schema it makes), shown where the platform shows an app's settings (the iOS
   * Settings app, Android's App info gear, the Mac's Settings…). See SETTINGS_SCHEMA for
   * what a settings page can show.
   */
  settings?: SettingsSchema | false
  /**
   * Links the app may open outside itself: `'mailto:'`, `'https://'` (any https link), or
   * an https prefix that ends its host with `/`, e.g. `'https://example.com/'`.
   */
  openExternal?: string[] | false
  /**
   * Where the page may load data from (fetch, WebSocket, images, media, fonts): `'https://'`
   * (anywhere), or an https prefix that ends its host with `/`. Never scripts or frames.
   */
  network?: string[] | false
  /**
   * Links to the app's own site open the app where it is installed (Universal Links on iOS):
   * `native.appLinks.initial()` and `native.onAppLink(listener)`.
   */
  appLinks?: AppLinks | false
}
/** The links an app claims: on each domain, each path and everything below it. */
export interface AppLinks {
  /** host names as the browser writes them (`example.com`): no scheme, port, path or wildcard */
  domains: string[]
  /** paths that start with `/` (`/play` claims `/play` and `/play/7`); `/` is the whole site */
  paths: string[]
}
/** What a library holds, which is what Siri listens for. */
export type LibraryKind = 'podcasts' | 'music' | 'audiobooks' | 'radio'
export type LibraryIcon =
  | 'queue'
  | 'shows'
  | 'recent'
  | 'downloads'
  | 'favorites'
  | 'search'
export interface LibraryItem {
  id: string
  title: string
  subtitle?: string
  /** an https image the config's `network` allows */
  artwork?: string
  /** it is what is playing now */
  playing?: boolean
  /** how much has been heard, 0 to 1 */
  progress?: number
}
export interface Library {
  /** the car's tabs, at most four shown */
  tabs?: {
    id: string
    title: string
    icon?: LibraryIcon
    /** what the car says where the rows would be, when there are none; without it, nothing */
    empty?: string
    items: LibraryItem[]
  }[]
  /**
   * what can be asked for by name, the likeliest first; one that is `untaught` is matched here and
   * left out of what Siri is taught, such as a private feed's (asked for, what `look` answers is
   * still given to Siri, and said)
   */
  names?: { id: string; title: string; untaught?: boolean }[]
}
/** What an ask would play; its `id` is what the handler is then given. */
export interface LibraryFound {
  id: string
  title: string
  /** the show, the artist */
  subtitle?: string
}
export interface LibraryAsk {
  /** what was picked in the car, or the entry a spoken name means; null for neither */
  id: string | null
  /** the name as it was said; null to carry on with whatever was playing */
  name: string | null
  /** the newest is wanted: of what the name says, or of everything */
  latest: boolean
  from: 'siri' | 'car'
}
export interface LocationDeclaration {
  /** the sentence the player is shown when asked */
  reason: Reason
  /** a watch the player starts keeps going when they leave the app or lock the screen */
  background?: boolean
  /** never more precise than about a kilometre */
  approximate?: boolean
}
export type Capability = keyof Capabilities
/** The capabilities the player grants or refuses. */
export type Permission =
  | 'camera'
  | 'location'
  | 'microphone'
  | 'motion'
  | 'notifications'
  | 'siri'
export type PermissionState = 'granted' | 'denied' | 'prompt' | 'unavailable'
export type NotificationStatus = 'scheduled' | 'denied' | 'unavailable'

/** The app's icon: a full-bleed square, and optionally Apple's layered icon. */
export interface AppIcon {
  /** an SVG, or a PNG of 1024 pixels or more; never pre-rounded */
  square: string
  /** an Icon Composer bundle (`.icon`) */
  layered?: string
  /** the colour behind the square in Android's adaptive icon, `#rrggbb` (default white) */
  background?: string
}

/** How a phone or tablet may be held. */
export type Orientation = 'any' | 'portrait' | 'landscape'
/** How the launch screen's image is drawn. */
export type LaunchFit = 'center' | 'contain' | 'cover'
/** What the player sees from tapping the icon until the page calls `native.ready()`. */
export interface LaunchScreen {
  /** `#rrggbb` (default: the icon's background, then white) */
  background?: string
  /** `#rrggbb`, in dark mode (default: `background`) */
  darkBackground?: string
  /** Android's own colours, where its look differs (default: the two above) */
  android?: { background?: string; darkBackground?: string }
  /** an SVG or a PNG, in place of the app's icon and name; `false`: the colour alone */
  image?: string | false
  /** `center` (default): `width` points wide; `contain`: fits the screen; `cover`: fills it, cropped */
  fit?: LaunchFit
  /** points, for `center` (default 200) */
  width?: number
}

export interface NativeConfig {
  appId: string
  name: string
  products: Product[]
  achievements: Achievement[]
  targets: Target[]
  capabilities?: Capabilities
  /** the name under the icon, where the full name is too long (default: `name`) */
  shortName?: string
  /** three numbers, `1.2.3` (default: the version in the package.json beside the config) */
  version?: string
  /** the folder holding the web build, relative to the config (default `dist`) */
  web?: string
  /** a square image's path, or the square with a layered icon and a background colour */
  icon?: string | AppIcon
  /** the app's number in the App Store, as digits: where `reviews.open()` goes on Apple platforms */
  appStoreId?: string
  /** how a phone or tablet may be held, or each apart (default `any`; a side left out is `any`) */
  orientation?: Orientation | { phone?: Orientation; tablet?: Orientation }
  /**
   * the app's languages, its own first, e.g. `['fi', 'sv', 'en']`: the App Store's page lists them,
   * and Apple's own words inside the app follow them (default: English, as far as Apple knows)
   */
  languages?: string[]
  /** the launch screen (default: the app's icon and name) */
  launch?: LaunchScreen
  /** App Store Connect's export-compliance answer (default: none, so it asks for every build) */
  usesNonExemptEncryption?: boolean
}

export declare const TARGETS: Target[]
export declare const ORIENTATIONS: Orientation[]
export declare const LAUNCH_FITS: LaunchFit[]
/** The launch screen's colours, and the name's on each: black or white. */
export interface LaunchColours {
  background: string
  darkBackground: string
  text: string
  darkText: string
}
/** The config's `launch` with its defaults filled in. */
export declare function launchScreen(config: NativeConfig): LaunchColours & {
  android: LaunchColours
  image: string | null
  fit: LaunchFit | null
  width: number | null
  /** the app's, drawn under its icon; null with an image, or with `image: false` */
  name: string | null
}
export declare const CAPABILITIES: Capability[]
export declare const PERMISSIONS: Permission[]
/** What `saves` holds when `cloudSaves` is declared: the smallest cloud store's limits. */
export declare const SAVE_LIMITS: {
  keys: number
  keyBytes: number
  totalBytes: number
}
export declare function defineConfig<T extends NativeConfig>(config: T): T
/** What is wrong with a settings schema, each problem naming its setting. */
export declare function settingsProblems(schema: SettingsSchema): string[]
/** Every setting in order, flat. */
export declare function settingFields(
  schema: SettingsSchema | null | undefined
): SettingField[]
/**
 * A choice setting's options, in order, with their titles. `lang`: the title is in that
 * language (shown as written, never translated).
 */
export declare function settingChoices(
  setting: Record<string, any>
): { value: string | number; title: string; lang?: string }[]
/** The schema a settings schema must fit (a tosijs-schema builder). */
export declare const SETTINGS_SCHEMA: { schema: Record<string, any> }
export declare function configProblems(config: NativeConfig): string[]
export declare function entitlementsFor(
  config: NativeConfig,
  owned: string[]
): string[]
/** The config's capabilities, with the switched-off ones removed. */
export declare function declaredCapabilities(config: NativeConfig): Capabilities
/** What each language is shown when a permission is asked for, by capability, where the config gives more than one. */
export declare function permissionReasons(
  config: NativeConfig
): Partial<Record<Capability, { [language: string]: string }>>
/** The link as the browser would write it if `entries` allow it, else null. */
export declare function allowedLink(
  entries: string[],
  url: string
): string | null
/**
 * The link if the config's `appLinks` claim it (https, a declared domain exactly, a declared
 * path or below one; query and fragment ignored), else null.
 */
export declare function allowedAppLink(
  appLinks: AppLinks,
  url: string
): string | null
/**
 * The apple-app-site-association file for the config's `appLinks`, as JSON text, for the
 * site to serve at /.well-known/apple-app-site-association. `team` is the Apple team id.
 */
export declare function appSiteAssociation(
  config: NativeConfig,
  team: string
): string
/**
 * The Digital Asset Links file for the config's `appLinks` on Android, as JSON text, for the
 * site to serve at /.well-known/assetlinks.json: the app's package may handle its links when
 * signed with one of `fingerprints` (SHA-256 certificate fingerprints, as keytool and Play
 * Console print them: Play's app signing key for a store install, the debug key for one from
 * a computer).
 */
export declare function assetLinks(
  config: NativeConfig,
  fingerprints: string[]
): string
/** What a shell is built with: written into the app bundle as tosijs-native.config.json. */
export declare function shellConfig(config: NativeConfig): {
  appId: string
  name: string
  /** product ids */
  products: string[]
  /** achievement ids */
  achievements: string[]
  capabilities: Capabilities
  /** where the store's write-a-review page is on Apple platforms */
  appStoreId: string | null
  /** the Content-Security-Policy the shell serves with every page */
  csp: string
  /** what the shell draws over the web view until `ready()`; the image is in the bundle */
  launch: LaunchColours & {
    android: LaunchColours
    image: boolean
    fit: LaunchFit | null
    width: number | null
    name: string | null
  }
}
/** The policy a shell serves with every page: the app's files, and `network` for data. */
export declare function contentSecurityPolicy(
  config: NativeConfig,
  shell?: { connect?: string }
): string

export type BridgeMethod =
  | 'info'
  | 'products.owned'
  | 'products.purchase'
  | 'products.restore'
  | 'products.manage'
  | 'products.proofs'
  | 'products.prices'
  | 'achievements.unlocked'
  | 'achievements.unlock'
  | 'store.get'
  | 'store.set'
  | 'store.remove'
  | 'store.keys'
  | 'splash.hide'
  | 'lifecycle.settled'
  | 'awake.set'
  | 'links.open'
  | 'share.open'
  | 'reviews.request'
  | 'reviews.open'
  | 'tasks.schedule'
  | 'tasks.cancel'
  | 'tasks.info'
  | 'tasks.due'
  | 'tasks.done'
  | 'media.update'
  | 'media.stop'
  | 'playback.load'
  | 'playback.play'
  | 'playback.pause'
  | 'playback.seek'
  | 'playback.rate'
  | 'playback.volume'
  | 'playback.unload'
  | 'playback.state'
  | 'location.current'
  | 'location.watch'
  | 'location.stop'
  | 'location.fixes'
  | 'permissions.query'
  | 'permissions.request'
  | 'permissions.settings'
  | 'notifications.schedule'
  | 'notifications.cancel'
  | 'notifications.pending'
  | 'notifications.opened'
  | 'files.info'
  | 'files.list'
  | 'files.read'
  | 'files.write'
  | 'files.remove'
  | 'settings.values'
  | 'settings.set'
  | 'net.text'
  | 'downloads.start'
  | 'downloads.list'
  | 'downloads.remove'
  | 'appLinks.initial'
  | 'library.set'
  | 'library.asked'
  | 'library.answer'
export type BridgeEvent =
  | 'pause'
  | 'resume'
  | 'owned'
  | 'store.changed'
  | 'notification'
  | 'files.changed'
  | 'task'
  | 'media'
  | 'location'
  | 'settings.changed'
  | 'settings.show'
  | 'downloads'
  | 'scroll.top'
  | 'text.scale'
  | 'appLink'
  | 'playback'
  | 'library'
export type PurchaseStatus = 'purchased' | 'cancelled' | 'pending' | 'failed'
export type ShareStatus = 'shared' | 'cancelled' | 'unavailable'
/** What the app's folder is: its iCloud Drive folder, a plain folder, or private storage. */
export type FileKind = 'icloud' | 'folder' | 'private'
/**
 * What saves survive: `reinstall` (a cloud store holds them), `backup` (they are in the
 * device's own backup), `device` (a restart, not a reinstall) or `session` (memory only).
 */
export type Durability = 'reinstall' | 'backup' | 'device' | 'session'

export declare const BRIDGE_METHODS: BridgeMethod[]
/** The capability each gated method belongs to; a shell refuses it when undeclared. */
export declare const METHOD_CAPABILITY: Partial<
  Record<BridgeMethod, Capability>
>
/** The methods gated by the permission their `name` argument names. */
export declare const NAMED_CAPABILITY: BridgeMethod[]
export declare const SHARE_STATUSES: ShareStatus[]
export type ReviewStatus = 'requested' | 'unavailable'
export declare const REVIEW_STATUSES: ReviewStatus[]
/** What `net.text` answers: the text, that the page has it already, a failure, or no HTTP client in this shell. */
export type NetStatus = 'ok' | 'same' | 'failed' | 'unavailable'
export declare const NET_STATUSES: NetStatus[]
/** What starting a download answers, and how one ends (`downloads.onEnd`). */
export type DownloadStatus = 'started' | 'unavailable'
export type DownloadEnd = 'done' | 'failed' | 'cancelled'
export declare const DOWNLOAD_STATUSES: DownloadStatus[]
export declare const DOWNLOAD_ENDS: DownloadEnd[]
/**
 * A file the shell keeps. `src` is where the page plays or reads it (byte ranges and all);
 * `total` is the whole file's size, which for a range (`ranged`) is more than `size`.
 */
export interface Download {
  name: string
  size: number
  total: number
  ranged: boolean
  type: string
  src: string
}
export type DownloadEvent =
  | ({ status: 'done' } & Download)
  | { name: string; status: 'failed'; reason: string }
  | { name: string; status: 'cancelled' }
/** `mark` names the text to ask with next time (`have`); null for an answer other than 200. */
export type NetText =
  | {
      status: 'ok'
      code: number
      type: string
      text: string
      mark: string | null
    }
  | { status: 'failed'; reason: string }
  | { status: 'unavailable' }
/** What was there last time (`have`) is still what is there: no text is sent. */
export type NetSame = { status: 'same'; mark: string }
/** Where a scheduled task can run: also in the background, or only while the app is open. */
export type TaskStatus = 'background' | 'foreground' | 'unavailable'
export declare const TASK_STATUSES: TaskStatus[]
/** The shortest task interval, everywhere: 15 minutes, in ms. */
export declare const TASK_MIN_INTERVAL: number
/** Where audio the player started can play: on in the background, or only in front. */
export type MediaStatus = 'background' | 'foreground' | 'unavailable'
export declare const MEDIA_STATUSES: MediaStatus[]
/**
 * What stopped the shell's player: the page, one of the system's buttons (a headset, the lock
 * screen, a car), another app or a call, the headphones going, its end, an error, or `system`: it
 * stopped by itself and nothing said why.
 */
export type PausedBy =
  | 'page'
  | 'command'
  | 'interruption'
  | 'route'
  | 'end'
  | 'error'
  | 'system'
/** The part of an audio element `native.media.audio()` gives where the shell plays. */
export interface NativeAudio {
  /** true: the shell plays it */
  readonly native: true
  /** an address the config's network allows, or a download's src; '' unloads */
  src: string
  readonly currentSrc: string
  preload: string
  /** seconds; setting it seeks */
  currentTime: number
  /** seconds, NaN until known, Infinity for a live stream */
  readonly duration: number
  readonly paused: boolean
  /**
   * what stopped it, null while it plays, and where nothing has played since its source was given;
   * the system may say more after the `pause` event, and `pausedby` fires then
   */
  readonly pausedBy: PausedBy | null
  /** what the system said of it (an error's code), for a log: nothing to decide by */
  readonly pausedNote: string | null
  /** another app or a call took the audio, and has not been heard to give it back */
  readonly interrupted: boolean
  readonly ended: boolean
  readonly seeking: boolean
  /** 0 nothing, 1 metadata, 2 current data, 3 future data, 4 enough */
  readonly readyState: number
  playbackRate: number
  defaultPlaybackRate: number
  volume: number
  /** 2 the network, 3 decoding, 4 the source */
  readonly error: { code: number; message: string } | null
  /** resolves when it plays */
  play(): Promise<void>
  pause(): void
  load(): void
  canPlayType(type: string): string
  addEventListener(
    type: string,
    listener: (event: { type: string; target: NativeAudio }) => void
  ): void
  removeEventListener(
    type: string,
    listener: (event: { type: string; target: NativeAudio }) => void
  ): void
}
/** The system's media buttons, as the page hears them. */
export type MediaCommand =
  | 'play'
  | 'pause'
  | 'next'
  | 'previous'
  | 'seek'
  | 'stop'
  | 'skipForward'
  | 'skipBackward'
export declare const MEDIA_COMMANDS: MediaCommand[]
/**
 * Where a location watch runs: on when the player leaves the app, only in front, not at all
 * because the player has not allowed location, not at all because the device's location is
 * switched off (the player's to turn on in Settings), or not on this install.
 */
export type LocationStatus =
  | 'background'
  | 'foreground'
  | 'denied'
  | 'off'
  | 'unavailable'
export declare const LOCATION_STATUSES: LocationStatus[]
/** Where the device was, as the web's GeolocationCoordinates; null for what it does not know. */
export interface Fix {
  /** degrees */
  latitude: number
  /** degrees */
  longitude: number
  /** metres: the radius the device is within */
  accuracy: number
  /** metres above sea level */
  altitude: number | null
  /** metres */
  altitudeAccuracy: number | null
  /** degrees from north */
  heading: number | null
  /** metres per second */
  speed: number | null
  /** ms since 1970 */
  at: number
}
export interface TaskRun {
  /** `catch-up`: the app started or came back and the run was overdue; `background`: the system woke the app */
  reason: 'catch-up' | 'background'
  /** ms since 1970 by which the handler must settle */
  deadline: number
}
export declare const PERMISSION_STATES: PermissionState[]
export declare const NOTIFICATION_STATUSES: NotificationStatus[]
export declare const FILE_KINDS: FileKind[]
export declare const BRIDGE_EVENTS: BridgeEvent[]
export declare const PURCHASE_STATUSES: PurchaseStatus[]
/** How often a priced subscription renews. */
export type PricePeriod = 'day' | 'week' | 'month' | 'year'
export declare const PRICE_PERIODS: PricePeriod[]
export declare const DURABILITIES: Durability[]

/** What every shell implements. See the bridge page for each method's args and result. */
export interface Bridge {
  call(method: BridgeMethod, args?: Record<string, unknown>): Promise<any>
  on(event: BridgeEvent, listener: (payload: any) => void): () => void
}

export interface Native {
  target: string
  shell: string
  /** What saves survive, now: it can change while the app runs. */
  readonly durability: Durability
  entitlements: {
    has(entitlement: string): boolean
    list(): string[]
    onChange(listener: (entitlements: string[]) => void): () => void
    /**
     * Replaces the entitlements the app's server says the player's account holds (bought on
     * another platform, say): `has()` is true for these and for what this device's store
     * says is owned. One no product of this build grants is ignored. Not kept: grant again
     * after hearing from the server.
     */
    grant(entitlements: string[]): void
  }
  /**
   * `account`: the app's account for the player, a UUID, handed to the store (StoreKit's
   * appAccountToken). `proof`, with a purchase: for the app's server to check with the
   * store (Apple's signed transaction; Google Play's token, which only Google can explain). `reason`, when the purchase failed: why, for the
   * developer (the store's own words where it gave some), not written for the player.
   */
  purchase(
    productId: string,
    options?: { account?: string }
  ): Promise<{
    status: PurchaseStatus
    entitlements: string[]
    proof?: string
    reason?: string
  }>
  /** Rejects when the store couldn't be asked: that is not the same as nothing to restore. */
  restore(): Promise<{ entitlements: string[] }>
  /** Each product owned now, for the app's server to check (none where there is no store). */
  proofs(): Promise<Array<{ productId: string; proof: string }>>
  /**
   * What the store asks for each of the config's products, to show before a purchase (App
   * Review asks a subscription's price and period in the app first): `price` in the store's
   * own words (localized, with its currency), `period` how often a subscription renews, `null`
   * for a one-time product. Asked afresh each time; `{}` where there is no store, and a product
   * the store does not know is left out.
   */
  prices(): Promise<
    Record<string, { price: string; period: PricePeriod | null }>
  >
  /**
   * Shows the store's own page for the player's subscriptions to this app, to change or cancel:
   * Apple's sheet over the app on iOS (resolving when it closes), Google Play's page on Android,
   * the Apple Account's page on the Mac. `false` where the store doesn't serve the app's
   * subscription (a web build, a direct download) or can't be reached now. Rejects when the store
   * fails to show it, and when none of the config's products is a subscription.
   */
  manageSubscriptions(): Promise<boolean>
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
    /**
     * Saves changed from outside this run (the player's other device, another tab). The
     * cache behind storage() is already up to date when the listener is called.
     */
    onChange(listener: (keys: string[]) => void): () => void
  }
  /**
   * `pause` and `resume` strictly alternate. A pause listener may be async: the app is held
   * awake, where the platform allows, until every listener and the save queue settle.
   */
  on(event: 'pause', listener: () => void | Promise<void>): () => void
  /** `away` is the milliseconds since the pause by the wall clock, true across a sleep. */
  on(event: 'resume', listener: (info: { away: number }) => void): () => void
  /** The system asks the open page to scroll to its top (a tap on an iPhone's status bar). */
  on(event: 'scrollToTop', listener: () => void): () => void
  /** The player changed the system's text size; `scale` is `textScale()`'s new value. */
  on(event: 'textScale', listener: (scale: number) => void): () => void
  /**
   * The system's text size as a factor of its default (1): iOS's Dynamic Type, Android's font
   * scale, the browser's default font size over 16. The shell also sets it on the page as
   * `--tosi-text-scale`; the web view does not scale text itself.
   */
  textScale(): number
  /**
   * The first frame is up: the launch screen goes. Every app has one over its page until this is
   * called, or for three seconds after the page loads, so an app that never calls it opens that late.
   */
  ready(): Promise<void>
  /** Declared in the config, and this install has it. Throws for a name that is no capability. */
  can(capability: Capability): boolean
  /** Keeps the screen on, or lets it sleep again. Resolves with the real state. */
  keepAwake(on: boolean): Promise<boolean>
  /** Opens a link the config allows in the system browser or mail app. False: unavailable here. */
  openExternal(url: string): Promise<boolean>
  /**
   * Text read by the shell, past the page's CORS rules (most podcast feeds send no CORS
   * header): an https address the config's `network` allows. At most 25 MB and 30 seconds.
   * Read again and again (a feed), ask with the `mark` of the last answer as `have`: where
   * nothing changed the answer is `same`, and no text reaches the page. Keep a mark only once what
   * you made of its text is kept, and drop it when that is gone: `same` is all you hear until the
   * text changes.
   */
  net: {
    text(url: string): Promise<NetText>
    text(
      url: string,
      options: { have?: string | null }
    ): Promise<NetText | NetSame>
  }
  /**
   * Files the shell fetches straight to disk (a folder of its own, not backed up, which the system
   * doesn't clear) and serves back at `src`: from an https address `network` allows,
   * under a plain file name, the whole file or `bytes: [first, last]` of it.
   */
  downloads: {
    /** Starts one; its end comes to `onEnd`. `unavailable` where the shell keeps no files. */
    start(
      url: string,
      name: string,
      options?: { bytes?: [number, number] }
    ): Promise<{ status: DownloadStatus }>
    list(): Promise<Download[]>
    /** Deletes one, cancelling it if it is still running. */
    remove(name: string): Promise<void>
    /** Each download's end. Returns a function that stops listening. */
    onEnd(listener: (event: DownloadEvent) => void): () => void
  }
  /** Opens the system share sheet. */
  share(content: ShareContent): Promise<{ status: ShareStatus }>
  /**
   * The store's own review prompt. Ask everyone or no one: both stores forbid asking the
   * player's opinion first and sending only the happy ones to the store.
   */
  reviews: {
    /**
     * Asks the store to show its rating prompt; the store decides whether it does, and
     * never says. Call at a natural pause after a success, not at launch.
     */
    request(): Promise<{ status: ReviewStatus }>
    /** Opens the store's write-a-review page, for a button the player presses. */
    open(): Promise<boolean>
  }
  /** True when the shell started this page only to run a task, with no window. */
  readonly headless: boolean
  /** What is playing, told to the system; and the system's media buttons. */
  media: {
    /** Call when the player presses play, and when the track, position or state changes. Times in seconds. */
    update(state: {
      title: string
      artist?: string
      album?: string
      duration?: number
      position?: number
      playing: boolean
      /** an https image the config's `network` allows, fetched and shown by the shell */
      artwork?: string
      /** the playback speed, so the system's progress runs at it */
      rate?: number
      /** skip buttons in place of next and previous, with their seconds */
      skip?: { back: number; forward: number }
    }): Promise<{ status: MediaStatus }>
    /** Nothing is playing: the system's controls go away. */
    stop(): Promise<void>
    /**
     * A system media button; `position` (seconds) comes with `seek`, and the seconds with
     * `skipForward` and `skipBackward`.
     */
    onCommand(
      listener: (command: MediaCommand, position?: number) => void
    ): () => void
    /**
     * The app's audio player, shaped like an `<audio>` element: the shell's own where it has
     * one (`audio.native`), so the app holds the audio and the system resumes it after a pause;
     * an `Audio` element elsewhere; null where there is neither (no page). The same object on
     * every call.
     */
    audio(): NativeAudio | HTMLAudioElement | null
    /**
     * What the shell's player held when the page started: iOS ends a page behind another app
     * for its memory and the shell loads it again, while the audio plays on. Null where nothing
     * was loaded, or where the page plays (no shell player). Ask before giving `audio()` a
     * source: a source given stops what plays and starts the new one.
     */
    held(): Promise<{
      src: string
      /** seconds */
      position: number
      /** seconds, null until known */
      duration: number | null
      /**
       * when it stopped, in ms (Date.now()'s): save `position` as of then. Null while it plays, and
       * where nothing has played since its source was given: there is nothing new to save.
       */
      pausedAt: number | null
      /** what stopped it, null while it plays, and where nothing has played since its source was given */
      pausedBy: PausedBy | null
      paused: boolean
    } | null>
  }
  /** Where the device is: only `permissions.request('location')` ever asks the player. */
  location: {
    /** Where the device is now, or null: not allowed, location off, or no fix within 15 s. */
    current(): Promise<Fix | null>
    /** Starts recording fixes, at least `distance` metres apart (default 0: every one). */
    watch(options?: { distance?: number }): Promise<{ status: LocationStatus }>
    /** Stops the watch; fixes from before it still reach `onFix`. */
    stop(): Promise<void>
    /** Each fix, once and in order, including those kept while the page could not run. */
    onFix(listener: (fix: Fix) => void): () => void
  }
  /**
   * The app's one task, run at most once per `every`: on start or resume when overdue (a
   * promise), while open, and in the background where the platform allows (never promised).
   */
  tasks: {
    schedule(options: {
      /** ms, at least TASK_MIN_INTERVAL */
      every: number
      /** the run needs the network: the system waits for one */
      network?: boolean
    }): Promise<{ status: TaskStatus }>
    cancel(): Promise<void>
    info(): Promise<{ every: number | null; lastRun: number | null }>
    /** The one handler; giving another replaces it. Settle before `run.deadline`. */
    onRun(handler: (run: TaskRun) => Promise<void> | void): () => void
  }
  /** What can be played, by name: for Siri, and for the car's screen. */
  library: {
    /** The whole library, each time it changes. Rejects saying what is wrong with it. */
    set(library: Library): Promise<void>
    /**
     * Something is asked for. Start it and resolve true once it plays, or false when there is
     * nothing to play. Give it after the first `set`; one handler, a new one replaces it.
     */
    onAsk(
      handler: (ask: LibraryAsk) => Promise<boolean> | boolean,
      options?: {
        /** what the ask would play, without playing it (null: nothing): what Siri says it plays */
        look?: (
          ask: LibraryAsk
        ) => Promise<LibraryFound | null> | LibraryFound | null
      }
    ): () => void
  }
  /** What the player has granted, for a permission the config declares. */
  permissions: {
    query(name: Permission): Promise<PermissionState>
    /** Asks the player, if the platform still allows asking. */
    request(name: Permission): Promise<PermissionState>
    /**
     * Opens the system's page where the player can change it (the device's Location page on
     * Android while location is switched off); whether it did, false where there is none.
     */
    settings(name: Permission): Promise<boolean>
  }
  /** Local notifications. Times are approximate; in a browser, only while the page is open. */
  notifications: {
    /** Scheduling an id again replaces it. */
    schedule(notification: {
      id: string
      title: string
      body?: string
      /** a Date, or ms since 1970; must be in the future */
      at: Date | number
    }): Promise<{ status: NotificationStatus }>
    cancel(id: string): Promise<void>
    /** The ids still to come. */
    pending(): Promise<string[]>
    /** The player opened the app through a notification, including one that started it. */
    onOpen(listener: (id: string) => void): () => void
  }
  /**
   * The app's one folder of files: the player's documents, or with `files: 'private'` the app's
   * own data, never shown. A name is one plain file name,
   * never a path. On a target with no files, list() is empty, read() is null, and write()
   * and remove() resolve false.
   */
  files: {
    /** What the folder is here. `kind` is `'none'` on a target with no files. */
    info(): Promise<{
      kind: FileKind | 'none'
      /** the player can find the folder (Finder, the Files app) */
      visible: boolean
      /** it follows the player to their other devices */
      synced: boolean
    }>
    list(): Promise<FileEntry[]>
    /** The file's bytes, or null if it is not there. */
    read(name: string): Promise<Uint8Array | null>
    /** The file as UTF-8 text, or null if it is not there. */
    readText(name: string): Promise<string | null>
    /** Replaces the whole file. False: no files on this target. */
    write(
      name: string,
      data: Blob | ArrayBuffer | ArrayBufferView
    ): Promise<boolean>
    writeText(name: string, text: string): Promise<boolean>
    /** A file that is not there is not an error. */
    remove(name: string): Promise<boolean>
    /** The folder changed from outside the app: list again. */
    onChange(listener: () => void): () => void
  }

  /**
   * The settings the config's `settings` schema declares. values() is synchronous and always
   * complete (a setting never set is its default; a stored value the schema refuses reads as
   * its default). Give it the schema's type: `values<Infer<typeof settings>>()`.
   */
  settings: {
    values<T = Record<string, any>>(): T
    /**
     * Checked against the setting's schema, then stored where the platform keeps it.
     * `key` is the stored key: `'display.size'` in a group. False: no settings here.
     */
    set(key: string, value: boolean | number | string): Promise<boolean>
    /**
     * Settings changed outside this page (the iOS Settings app, another window): their keys. `own`:
     * what the app sets itself is heard too, as it is set, for what shows settings.
     */
    onChange(
      listener: (keys: string[]) => void,
      options?: { own?: boolean }
    ): () => void
    /** The system asks the app to show its settings (Android's App info gear, the Mac's ⌘,). */
    onShow(listener: () => void): () => void
  }

  /** Links to the app's own site that the config's `appLinks` claim. */
  appLinks: {
    /**
     * The link that launched the app, once: null after that, after a normal launch, and where
     * the install has no app links. On the web, the page's own address when the config claims it.
     */
    initial(): Promise<string | null>
  }
  /**
   * A link the config's `appLinks` claim, opened while the app runs (one opened before anyone
   * listened goes to the first listener). Returns a function that stops listening.
   */
  onAppLink(listener: (url: string) => void): () => void
}

/** An object schema of settings: a tosijs-schema builder, or its plain JSON Schema. */
export type SettingsSchema = { schema: object } | Record<string, unknown>

/** One setting, flat: `key` is the stored key (`display.size` in a group). */
export interface SettingField {
  key: string
  kind: 'toggle' | 'choice' | 'number' | 'text'
  /** the setting's own JSON Schema */
  schema: Record<string, any>
  /** the group it is in, or null */
  group: { key: string; title: string; description: string | null } | null
}

export interface FileEntry {
  name: string
  /** bytes */
  size: number
  /** ms since 1970 */
  modified: number
}

export interface ShareContent {
  title?: string
  text?: string
  /** an https link */
  url?: string
  files?: ShareFile[]
}

export interface ShareFile {
  /** a plain file name, not a path */
  name: string
  /** its media type, e.g. `image/png` */
  type: string
  /** the bytes, or a string that is already base64 */
  data: Blob | ArrayBuffer | ArrayBufferView | string
}

export interface NativeOptions {
  /** ms between checks for a freeze nobody announced; 0 turns them off. Default 1000. */
  heartbeat?: number
  /** the wall clock and a repeating timer, for tests */
  clock?: {
    now(): number
    every(ms: number, tick: () => void): () => void
  } | null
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
  bridge: Bridge,
  options?: NativeOptions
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
  /** defaults to `navigator`, for the wake lock and the share sheet */
  navigator?: unknown
  /** defaults to `window`, for opening a link */
  window?: unknown
  /** the config's capabilities: what is not declared is refused. Left out: nothing is. */
  capabilities?: Capabilities | null
  /** where files go: defaults to the browser's private file system, else memory */
  files?: FileStore | null
}

/** What the web bridge keeps files in. */
export interface FileStore {
  list(): Promise<FileEntry[]>
  read(name: string): Promise<Uint8Array | null>
  write(name: string, bytes: Uint8Array): Promise<void>
  remove(name: string): Promise<void>
  /** calls the listener when the files change from outside */
  watch?(listener: () => void): void
}

export declare function webBridge(options?: WebBridgeOptions): Bridge & {
  /** Not protocol: wakes the page for a background run of its task (for tests and hosts that can). */
  wake(deadline: number): Promise<unknown>
  /** Not protocol: the stand-in store (`purchases: 'approve'`) serves no product for `seconds` (for tests). */
  unserve(seconds: number): void
}
export declare function memoryStorage(): StorageLike
/** Files in memory, gone when the page closes. `notify()` says they changed from outside. */
export declare function memoryFiles(): FileStore & { notify(): void }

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
