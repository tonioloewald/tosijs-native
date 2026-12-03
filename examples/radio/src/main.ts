// A radio, written as an app using tosijs-native would be: it plays its tracks one after
// another, tells the system what is playing, and answers the system's buttons. With
// `backgroundAudio` it plays on when the player leaves the app, where the platform allows.
// The page is tosijs and tosijs-ui, in the look of the shell it runs in (../../shared/look.ts).
import { createNative, nativeBridge } from 'tosijs-native'
import { bind, elements, tosi } from 'tosijs'
import { icons } from 'tosijs-ui/icons'
import config from '../tosijs-native.config'
import { card, startApp } from '../../shared/look'
import { checkShell } from './check'

const TRACKS = ['Silence One', 'Silence Two', 'Silence Three']

const bridge = nativeBridge({ capabilities: config.capabilities })
const native = await createNative(config, bridge)
const store = native.saves.storage()
// The silence is long, and played track after track: Android's player stalls on `loop`.
const audio = new Audio('track.wav')

const { radioExample: app } = tosi({
  radioExample: {
    index: 0,
    track: TRACKS[0],
    playing: false,
    state: 'Paused',
    reach: '',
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
const skip = async (by: number) => {
  app.index.value = (app.index.value + by + TRACKS.length) % TRACKS.length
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
    const icon = playing ? icons.pause() : icons.play()
    // A triangle's weight sits left of its box's centre: nudged right, it looks centred
    // (tosijs-ui #4676).
    if (!playing) (icon as SVGElement).style.transform = 'translateX(9%)'
    element.replaceChildren(icon)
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
    p({ class: 'muted center' }, app.reach)
  )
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
// The page's own heartbeat, kept in the saves: shows from outside that it is still running.
setInterval(() => store.setItem('alive', String(Date.now())), 1000)
await native.ready()

const mode = await bridge.call('debug.mode', {}).catch(() => null)
// A debug launch can press Play (bin/media-android.ts), as the player would.
if (mode?.try === 'play') await play()
if (mode?.contract)
  await bridge.call('debug.report', {
    report: await checkShell(config, bridge, native),
  })
