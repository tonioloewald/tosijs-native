// A route recorder, written as an app using tosijs-native would be: it asks for location
// when the player presses Record, keeps every fix it is given in its saves, and with
// `background` declared goes on recording when the player leaves the app.
import { createNative, nativeBridge, type Fix } from 'tosijs-native'
import config from '../tosijs-native.config'
import { checkShell } from './check'

const $ = (id: string) => document.getElementById(id)!

const bridge = nativeBridge({ capabilities: config.capabilities })
const native = await createNative(config, bridge)
const store = native.saves.storage()
const route = (): Fix[] => JSON.parse(store.getItem('route') ?? '[]')
let recording = false

// Metres between two fixes, on a sphere the size of the Earth.
const metres = (a: Fix, b: Fix) => {
  const r = (d: number) => (d * Math.PI) / 180
  const h =
    Math.sin(r(b.latitude - a.latitude) / 2) ** 2 +
    Math.cos(r(a.latitude)) *
      Math.cos(r(b.latitude)) *
      Math.sin(r(b.longitude - a.longitude) / 2) ** 2
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h)))
}
const show = () => {
  const fixes = route()
  let walked = 0
  for (let i = 1; i < fixes.length; i++)
    walked += metres(fixes[i - 1], fixes[i])
  $('route').textContent =
    fixes.length === 0
      ? 'No route yet'
      : `${fixes.length} points, ${Math.round(walked)} m`
  const last = fixes.at(-1)
  $('last').textContent = last
    ? `Last: ${last.latitude.toFixed(5)}, ${last.longitude.toFixed(
        5
      )} (±${Math.round(last.accuracy)} m) at ${new Date(
        last.at
      ).toLocaleTimeString()}`
    : ''
  $('record').textContent = recording ? 'Stop' : 'Record'
}

// Every fix, as it arrives: kept at once, so nothing is lost if the app is ended.
native.location.onFix((fix) => {
  store.setItem('route', JSON.stringify([...route(), fix]))
  show()
})

const record = async () => {
  if ((await native.permissions.request('location')) !== 'granted') {
    $('status').textContent = 'Location is not allowed.'
    return
  }
  const { status } = await native.location.watch({ distance: 5 })
  store.setItem('status', status)
  recording = status === 'background' || status === 'foreground'
  $('status').textContent =
    status === 'background'
      ? 'Keeps recording when you leave the app.'
      : status === 'foreground'
      ? 'Records while the app is open.'
      : `Cannot record (${status}).`
  show()
}
const stop = async () => {
  await native.location.stop()
  recording = false
  store.setItem('status', 'stopped')
  show()
}

$('record').onclick = () => (recording ? stop() : record())
$('clear').onclick = () => {
  store.removeItem('route')
  show()
}
// The page's own heartbeat, kept in the saves: shows from outside that it is still running.
setInterval(() => store.setItem('alive', String(Date.now())), 1000)
show()
await native.ready()

const mode = await bridge.call('debug.mode', {}).catch(() => null)
// A debug launch can press Record (bin/location-*.ts), as the player would.
if (mode?.try === 'record') await record()
if (mode?.contract)
  await bridge.call('debug.report', {
    report: await checkShell(config, bridge, native),
  })
