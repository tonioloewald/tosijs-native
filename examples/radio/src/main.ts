// A radio, written as an app using tosijs-native would be: it plays its tracks one after
// another, tells the system what is playing, and answers the system's buttons. With
// `backgroundAudio` it plays on when the player leaves the app, where the platform allows.
// The page is tosijs and tosijs-ui, in the look of the shell it runs in (tosijs-native/look).
import { createNative, nativeBridge, type LibraryAsk } from 'tosijs-native'
import { bind, elements, tosi } from 'tosijs'
import { icons } from 'tosijs-ui/icons'
import config from '../tosijs-native.config'
import { card, startApp } from 'tosijs-native/look'
import { checkShell } from './check'

const TRACKS = ['Silence One', 'Silence Two', 'Silence Three']

const bridge = nativeBridge({ capabilities: config.capabilities })
const native = await createNative(config, bridge)
const store = native.saves.storage()
// How many times the page has loaded since the app was installed (bin/library-ios.ts: opening the
// phone on what Siri started must not load it again).
store.setItem('loads', String(Number(store.getItem('loads') ?? 0) + 1))
// The app's player: the shell's own where it has one (it plays on with the page asleep, and
// the system's play and pause act on it at once), an audio element elsewhere. The silence is
// long, and played track after track: Android's player stalls on `loop`.
const audio = native.media.audio() ?? new Audio()
audio.src = 'track.wav'

const { radioExample: app } = tosi({
  radioExample: {
    index: 0,
    track: TRACKS[0],
    playing: false,
    state: 'Paused',
    reach: '',
    // The store's own words for the subscription's price, '' where nothing sells it.
    price: '',
    supporter: native.entitlements.has('supporter'),
  },
})

const tell = async () => {
  app.playing.value = !audio.paused
  app.state.value = audio.paused ? 'Paused' : 'Playing'
  const { status } = await native.media.update({
    title: TRACKS[app.index.value],
    artist: 'Radio Example',
    duration: Number.isFinite(audio.duration) ? audio.duration : undefined,
    position: audio.currentTime,
    playing: !audio.paused,
  })
  store.setItem('status', status)
  app.reach.value =
    status === 'background'
      ? 'Plays on when you leave the app.'
      : status === 'foreground'
      ? 'Stops when you leave the app.'
      : 'This device has no media controls.'
}
const play = async () => {
  await audio.play()
  await tell()
}
const pause = async () => {
  audio.pause()
  await tell()
}
const skip = (by: number) =>
  start((app.index.value + by + TRACKS.length) % TRACKS.length)
const start = async (index: number) => {
  app.index.value = index
  app.track.value = TRACKS[app.index.value]
  audio.currentTime = 0
  await play()
}
audio.addEventListener('ended', () => skip(1))

const { main } = startApp({
  title: 'Radio',
  target: native.target,
  accent: config.icon.background,
})
const { div, h2, p, button } = elements
const playButton = button({
  class: 'big',
  title: 'Play or pause',
  onClick: () => (audio.paused ? play() : pause()),
})
bind(playButton, app.playing, {
  toDOM: (element: Element, playing: boolean) => {
    // tosijs-ui centres the play icon by eye since 1.20.2 (#4676).
    element.replaceChildren(playing ? icons.pause() : icons.play())
  },
})
main.append(
  card(
    null,
    div({ class: 'hero' }, icons.radio()),
    h2({ class: 'center' }, app.track),
    p({ class: 'muted center' }, app.state),
    div(
      { class: 'row center' },
      button(
        { class: 'icon text', title: 'Previous', onClick: () => skip(-1) },
        icons.skipBack()
      ),
      playButton,
      button(
        { class: 'icon text', title: 'Next', onClick: () => skip(1) },
        icons.skipForward()
      )
    ),
    p({ class: 'muted center' }, app.reach),
    // Only where a store sells it, with its price and how often it renews.
    button(
      {
        class: 'center',
        hidden: app.price.tosi.as(
          app.supporter,
          (price: string, supporter: boolean) => price === '' || supporter
        ),
        onClick: () => native.purchase('radio_supporter'),
      },
      'Support the radio: ',
      app.price,
      ' a year'
    )
  )
)
native.entitlements.onChange(() => {
  app.supporter.value = native.entitlements.has('supporter')
})
native.prices().then((prices) => {
  app.price.value = prices.radio_supporter?.price ?? ''
})

// What can be asked for: a track by its name, or just the radio. Given once here; an app whose
// library changes gives it again each time.
const id = (index: number) => `track:${index}`
await native.library.set({
  tabs: [
    {
      id: 'tracks',
      title: 'Tracks',
      icon: 'queue',
      items: TRACKS.map((title, index) => ({ id: id(index), title })),
    },
  ],
  names: TRACKS.map((title, index) => ({ id: id(index), title })),
})
// Which track an ask means: one by name or picked in a car, the last for "the latest", and the one
// loaded for neither ("play the radio"). -1: a name with no track of that name.
const wanted = ({ id: asked, name, latest }: LibraryAsk): number =>
  asked != null
    ? TRACKS.findIndex((_, index) => id(index) === asked)
    : name != null
    ? -1
    : latest
    ? TRACKS.length - 1
    : app.index.value
native.library.onAsk(
  async (ask) => {
    const index = wanted(ask)
    if (index < 0) return false
    if (index === app.index.value) await play()
    else await start(index)
    return !audio.paused
  },
  {
    // What Siri says it is playing.
    look: (ask) => {
      const index = wanted(ask)
      return index < 0
        ? null
        : { id: id(index), title: TRACKS[index], subtitle: 'Radio' }
    },
  }
)

native.media.onCommand(async (command, position) => {
  const heard = JSON.parse(store.getItem('commands') ?? '[]')
  store.setItem('commands', JSON.stringify([...heard, command]))
  if (command === 'play') await play()
  if (command === 'pause' || command === 'stop') await pause()
  if (command === 'next') await skip(1)
  if (command === 'previous') await skip(-1)
  if (command === 'seek' && position != null) {
    audio.currentTime = position
    await tell()
  }
})
// The page's heartbeat, kept in the saves: shows from outside that it is still running and
// hearing its player, where the player is, which track, and whose player it is
// (bin/media-android.ts). Beaten as the player reports (timeupdate), at most once a second, and
// by a timer: a hidden page that plays nothing itself has its timers held back to a burst every
// half minute or so, while what the shell's player reports still reaches it at once.
let beaten = 0
const beat = () => {
  if (Date.now() - beaten < 1000) return
  beaten = Date.now()
  store.setItem('alive', String(Date.now()))
  store.setItem('position', String(audio.currentTime))
  store.setItem('track', String(app.index.value))
  store.setItem('seen', `${document.visibilityState} ${innerWidth}`)
  store.setItem('player', 'native' in audio && audio.native ? 'shell' : 'page')
}
audio.addEventListener('timeupdate', beat)
setInterval(beat, 1000)
await native.ready()

const mode = await bridge.call('debug.mode', {}).catch(() => null)
// A debug launch can press Play (bin/media-android.ts), as the player would.
if (mode?.try === 'play') await play()
if (mode?.contract)
  await bridge.call('debug.report', {
    report: await checkShell(config, bridge, native),
  })
