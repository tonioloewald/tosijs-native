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
  launchScreen,
  permissionReasons,
  settingFields,
  allowedAppLink,
  appSiteAssociation,
  type Download,
  type Fix,
  type LocationStatus,
  type Native,
  type PausedBy,
  type PurchaseStatus,
  type PricePeriod,
} from 'tosijs-native'
import { runContract } from 'tosijs-native/contract'

const config = defineConfig({
  appId: 'net.tosijs.manta',
  name: 'Manta',
  products: [{ id: 'full_game', grants: ['full_game'] }],
  achievements: [{ id: 'first_flight', name: 'First flight' }],
  targets: ['web', 'ios'],
  capabilities: {
    cloudSaves: true,
    deviceBackup: true,
    files: true,
    keepAwake: true,
    microphone: 'Talk to your wingman.',
    notifications: true,
    share: true,
    openExternal: ['https://tosijs.net/', 'mailto:'],
    network: ['https://'],
    location: { reason: 'Find the nearest launch pad.', background: true },
    appLinks: { domains: ['tosijs.net'], paths: ['/manta/play'] },
  },
  orientation: 'landscape',
  launch: { background: '#101820', image: 'splash.svg', fit: 'cover' },
})

// The app's languages, and a reason in each.
const photos = defineConfig({
  ...config,
  languages: ['fi', 'en'],
  capabilities: { takePhoto: { fi: 'Ota kuva.', en: 'Take a picture.' } },
})
const inFinnish: string | undefined =
  permissionReasons(photos).takePhoto?.['fi']
console.log(inFinnish)

// Every app has a launch screen: its icon and name, an image, or the colour alone.
const named: string | null = launchScreen(config).name
const bare = defineConfig({ ...config, launch: { image: false } })
// @ts-expect-error: a picture's path, or false
const wrong = defineConfig({ ...config, launch: { image: true } })
void [named, bare, wrong]

// A phone held upright and a tablet that turns (a till on an iPad), or only the tablet said.
defineConfig({ ...config, orientation: { phone: 'portrait', tablet: 'any' } })
defineConfig({ ...config, orientation: { tablet: 'landscape' } })
// @ts-expect-error: not an orientation
defineConfig({ ...config, orientation: { phone: 'sideways' } })

// The app's own data, never shown to the player, shared by their Apple devices.
defineConfig({
  appId: 'net.tosijs.journal',
  name: 'Journal',
  products: [],
  achievements: [],
  targets: ['ios'],
  capabilities: { files: 'private', cloudFiles: true },
})
defineConfig({
  appId: 'net.tosijs.journal',
  name: 'Journal',
  products: [],
  achievements: [],
  targets: ['ios'],
  // @ts-expect-error files is true or 'private', nothing else
  capabilities: { files: 'hidden' },
})

export async function boot(): Promise<boolean> {
  const native: Native = await createNative(
    config,
    webBridge({ storage: memoryStorage(), purchases: 'approve' })
  )
  // What the store asks, to show before selling: none on the web, the store's words in an app.
  const prices: Record<string, { price: string; period: PricePeriod | null }> =
    await native.prices()
  const shown: string = prices.full_game?.price ?? ''
  void shown
  const managed: boolean = await native.manageSubscriptions()
  void managed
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
  const off: () => void = native.on('pause', async () => {
    await native.saves.flush()
  })
  off()
  native.on('resume', ({ away }) => void away.toFixed())
  // The system's text size: a number, and the event hands the new one.
  const scale: number = native.textScale()
  void scale.toFixed()
  native.on('textScale', (next) => void next.toFixed())
  const stop: () => void = native.saves.onChange((keys) => void keys.join())
  stop()
  // A creator app's documents: bytes and text in the app's folder.
  await native.files.writeText('ada.json', JSON.stringify({ name: 'Ada' }))
  await native.files.write('ada.glb', new Uint8Array(16))
  const model: Uint8Array | null = await native.files.read('ada.glb')
  const names: string[] = (await native.files.list()).map((file) => file.name)
  const place = await native.files.info()
  void [model, names, place.kind === 'icloud' && place.synced]
  // Settings: typed by the app, set by key, told of changes and of the system asking.
  const settings = native.settings.values<{
    sound: boolean
    display: { size: number }
  }>()
  const loud: boolean = settings.sound
  const set: boolean = await native.settings.set('display.size', 4)
  native.settings.onChange((keys) => void keys[0]!.length, { own: true })
  const unheard: () => void = native.settings.onChange(
    (keys: string[]) => void keys.join()
  )
  native.settings.onShow(() => void 0)
  void [
    loud,
    set,
    unheard,
    settingFields({ type: 'object', properties: {} }).map(
      (field) => field.kind
    ),
  ]
  if ((await native.permissions.request('notifications')) === 'granted') {
    const { status } = await native.notifications.schedule({
      id: 'fleet-back',
      title: 'Your fleet is back',
      at: Date.now() + 3600 * 1000,
    })
    void (status === 'scheduled')
  }
  native.notifications.onOpen((id) => void id.length)
  if (native.can('share')) {
    const { status } = await native.share({
      text: 'I flew 12 km',
      url: 'https://tosijs.net/manta/',
      files: [{ name: 'run.png', type: 'image/png', data: new Uint8Array(8) }],
    })
    void (status === 'shared')
  }
  const awake: boolean = await native.keepAwake(true)
  const opened: boolean = await native.openExternal(
    'https://tosijs.net/privacy/'
  )
  void [awake, opened]
  await native.media.update({
    title: 'Episode 12',
    artist: 'A Show',
    duration: 3600,
    position: 120,
    playing: true,
    artwork: 'https://feeds.example.com/art.jpg',
    rate: 1.5,
    skip: { back: 20, forward: 20 },
  })
  native.media.onCommand((command, seconds) => {
    if (command === 'skipForward' || command === 'skipBackward') void seconds
  })
  // What the shell's player held when the page started: taken up rather than replaced.
  const held = await native.media.held()
  const stopped: number | null = held?.pausedAt ?? null
  void stopped
  await native.library.set({
    tabs: [
      {
        id: 'queue',
        title: 'Up next',
        icon: 'queue',
        empty: 'Nothing up next',
        items: [{ id: '1', title: 'One', subtitle: 'A Show', progress: 0.5 }],
      },
    ],
    names: [
      { id: 'show', title: 'A Show' },
      { id: 'mine', title: 'Members Only', untaught: true },
    ],
  })
  await native.library.set({
    // @ts-expect-error: it is or it isn't
    names: [{ id: 'mine', title: 'Members Only', untaught: 'yes' }],
  })
  await native.library.set({
    // @ts-expect-error: what an empty tab says is text
    tabs: [{ id: 'a', title: 'A', empty: 7, items: [] }],
  })
  await native.library.set({
    // @ts-expect-error: an icon no shell can draw
    tabs: [{ id: 'a', title: 'A', icon: 'x', items: [] }],
  })
  const deaf: () => void = native.library.onAsk(
    ({ id, name, latest, from }) => {
      const who: 'siri' | 'car' = from
      const newest: boolean = latest
      return ((id ?? name) != null || newest) && who === 'siri'
    },
    {
      look: async ({ name }) =>
        name == null ? null : { id: 'show', title: name, subtitle: 'A Show' },
    }
  )
  // @ts-expect-error: what a look found has a title
  native.library.onAsk(() => true, { look: () => ({ id: 'show' }) })
  deaf()
  if (held != null) {
    const resumeAt: number = held.position
    const length: number | null = held.duration
    const playing: boolean = !held.paused
    const src: string = held.src
    const by: PausedBy | null = held.pausedBy
    void [resumeAt, length, playing, src, by]
  }
  // The app's player, the shell's or an audio element: the same code drives either.
  const audio = native.media.audio()
  if (audio != null) {
    audio.src = 'https://feeds.example.com/12.mp3'
    audio.currentTime = 120
    audio.playbackRate = 1.5
    audio.addEventListener('timeupdate', () => {
      const at: number = audio.currentTime
      const length: number = audio.duration
      void [at, length]
    })
    await audio.play()
    audio.pause()
    // Why it stopped, where the shell plays it: an audio element says nothing of it.
    if ('native' in audio) {
      const by: PausedBy | null = audio.pausedBy
      const note: string | null = audio.pausedNote
      const taken: boolean = audio.interrupted
      audio.addEventListener('pausedby', () => {})
      void [by, note, taken]
    }
    const byShell: boolean = 'native' in audio && audio.native
    const code: number | undefined = audio.error?.code
    void [byShell, code]
  }
  const stopHearing = native.downloads.onEnd((event) => {
    if (event.status === 'done') {
      const src: string = event.src
      const whole: number = event.total
      void [src, whole]
    } else if (event.status === 'failed') {
      const reason: string = event.reason
      void reason
    }
  })
  const started = await native.downloads.start(
    'https://feeds.example.com/episode.mp3',
    'episode.mp3',
    { bytes: [0, 999] }
  )
  if (started.status === 'started') stopHearing()
  const kept: Download[] = await native.downloads.list()
  void kept
  const feed = await native.net.text('https://feeds.example.com/show.xml')
  if (feed.status === 'ok') {
    const text: string = feed.text
    const code: number = feed.code
    void [text, code]
  } else if (feed.status === 'failed') {
    const why: string = feed.reason
    void why
  }
  // Asked again with its mark: the text only where it has changed.
  const again = await native.net.text('https://feeds.example.com/show.xml', {
    have: feed.status === 'ok' ? feed.mark : null,
  })
  if (again.status === 'same') {
    const mark: string = again.mark
    // @ts-expect-error there is no text with "same"
    void [mark, again.text]
  }
  if ((await native.permissions.request('location')) === 'granted') {
    const here: Fix | null = await native.location.current()
    void here?.latitude.toFixed()
    const { status }: { status: LocationStatus } = await native.location.watch({
      distance: 10,
    })
    const off: () => void = native.location.onFix(
      (fix) => void fix.at.toFixed()
    )
    void [status, off]
    await native.location.stop()
  }
  // A shared link opens the app: the one that launched it, and those opened while it runs.
  const launchedBy: string | null = await native.appLinks.initial()
  const unlinked: () => void = native.onAppLink((url) => void url.length)
  const site: string = appSiteAssociation(config, 'ABCDE12345')
  const linked: string | null = allowedAppLink(
    { domains: ['tosijs.net'], paths: ['/manta/play'] },
    'https://tosijs.net/manta/play/7'
  )
  void [launchedBy, unlinked, site, linked]
  await native.ready()
  const report = await runContract({
    purchases: 'manual',
    make: async (capabilities = config.capabilities) =>
      webBridge({ storage: memoryStorage(), capabilities }),
  })
  return status === 'purchased' && save !== null && report.length > 0
}

// @ts-expect-error saves take strings, not objects
void (async (n: Native) => n.saves.set('slot-1', { planet: 'kepler' }))
// @ts-expect-error only lifecycle events
void ((n: Native) => n.on('owned', () => undefined))
// @ts-expect-error not a target
defineConfig({ ...config, targets: ['xbox'] })
// @ts-expect-error a setting's value is a boolean, a number or a string
void ((n: Native) => n.settings.set('display', { size: 2 }))
// @ts-expect-error not a capability
void ((n: Native) => n.can('teleport'))
// @ts-expect-error not a permission
void ((n: Native) => n.permissions.query('share'))
// @ts-expect-error not a capability
defineConfig({ ...config, capabilities: { teleport: true } })
// @ts-expect-error not an orientation
defineConfig({ ...config, orientation: 'sideways' })
// @ts-expect-error appLinks names its domains and paths
defineConfig({ ...config, capabilities: { appLinks: ['tosijs.net'] } })
// @ts-expect-error not a fit
defineConfig({ ...config, launch: { image: 'a.png', fit: 'stretch' } })

// nativeBridge() takes the web fallback's options and returns a bridge createNative accepts
void createNative(config, nativeBridge({ purchases: 'cancel' }))
const inSwift: boolean = isSwift()
void inSwift

// The controls and the look, as an app imports them (tosijs-native/controls, tosijs-native/look):
// their types come from tsc over ui/, and must compile in an app that uses them.
import {
  tosiNavStack,
  tosiPage,
  tosiTabBar,
  row,
  openCover,
  closeCover,
  syncHistory,
  type NavStyle,
} from 'tosijs-native/controls'
import { applyLook, card, lookFor, type Look } from 'tosijs-native/look'

const look: Look = lookFor('ios')
applyLook('ios', '#5b3fa0')
const style: NavStyle = 'ios'
const stack = tosiNavStack(
  { name: 'home', label: 'Home', icon: 'home' },
  tosiPage({ heading: 'Home' })
)
const depthNow: number = stack.standing.length
const tabs = tosiTabBar(stack)
const close: () => void = openCover(card('A cover', 'text'), {
  onClose: () => {},
})
closeCover()
syncHistory()
row({ title: 'A row', onClick: () => close() })
void [look, style, depthNow, tabs]
