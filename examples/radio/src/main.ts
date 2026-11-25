// A radio, written as an app using tosijs-native would be: it plays its tracks one after
// another, tells the system what is playing, and answers the system's buttons. With
// `backgroundAudio` it plays on when the player leaves the app, where the platform allows.
import { createNative, nativeBridge } from 'tosijs-native'
import config from '../tosijs-native.config'
import { checkShell } from './check'

const TRACKS = ['Silence One', 'Silence Two', 'Silence Three']
const $ = (id: string) => document.getElementById(id)!

const bridge = nativeBridge({ capabilities: config.capabilities })
const native = await createNative(config, bridge)
const store = native.saves.storage()
// The silence is long, and played track after track: Android's player stalls on `loop`.
const audio = new Audio('track.wav')
let index = 0

const tell = async () => {
  const { status } = await native.media.update({
    title: TRACKS[index],
    artist: 'Radio Example',
    duration: Number.isFinite(audio.duration) ? audio.duration : undefined,
    position: audio.currentTime,
    playing: !audio.paused,
  })
  store.setItem('status', status)
  $('status').textContent =
    status === 'background'
      ? 'Plays on when you leave the app.'
      : status === 'foreground'
      ? 'Stops when you leave the app.'
      : 'This device has no media controls.'
  $('track').textContent = `${audio.paused ? 'Paused' : 'Playing'}: ${
    TRACKS[index]
  }`
  $('play').textContent = audio.paused ? 'Play' : 'Pause'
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
  index = (index + by + TRACKS.length) % TRACKS.length
  audio.currentTime = 0
  await play()
}
audio.addEventListener('ended', () => skip(1))

$('play').onclick = () => (audio.paused ? play() : pause())
$('next').onclick = () => skip(1)
$('previous').onclick = () => skip(-1)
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
