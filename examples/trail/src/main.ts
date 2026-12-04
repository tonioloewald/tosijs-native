// A route recorder, written as an app using tosijs-native would be: it asks for location
// when the player presses Record, keeps every fix it is given in its saves, and with
// `background` declared goes on recording when the player leaves the app. The page is tosijs
// and tosijs-ui, in the look of the shell it runs in (../../shared/look.ts).
import { createNative, nativeBridge, type Fix } from 'tosijs-native'
import { bind, elements, tosi } from 'tosijs'
import { icons } from 'tosijs-ui/icons'
import config from '../tosijs-native.config'
import { card, startApp } from '../../shared/look'
import { checkShell } from './check'

const bridge = nativeBridge({ capabilities: config.capabilities })
const native = await createNative(config, bridge)
const store = native.saves.storage()
const route = (): Fix[] => JSON.parse(store.getItem('route') ?? '[]')

const { trailExample: app } = tosi({
  trailExample: {
    recording: false,
    points: 0,
    metres: 0,
    last: '',
    status: '',
    // Not allowed, or location switched off: only the system's settings can change it.
    blocked: false,
  },
})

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
  app.points.value = fixes.length
  app.metres.value = Math.round(walked)
  const last = fixes.at(-1)
  app.last.value = last
    ? `Last: ${last.latitude.toFixed(5)}, ${last.longitude.toFixed(
        5
      )} (±${Math.round(last.accuracy)} m) at ${new Date(
        last.at
      ).toLocaleTimeString()}`
    : 'No route yet'
}

// Every fix, as it arrives: kept at once, so nothing is lost if the app is ended.
native.location.onFix((fix) => {
  store.setItem('route', JSON.stringify([...route(), fix]))
  show()
})

const record = async () => {
  // Asked first; the watch then says why it cannot record, if it cannot (not allowed, or the
  // device's location switched off, which no permission changes).
  await native.permissions.request('location')
  const { status } = await native.location.watch({ distance: 5 })
  store.setItem('status', status)
  app.recording.value = status === 'background' || status === 'foreground'
  app.blocked.value = status === 'off' || status === 'denied'
  app.status.value =
    status === 'background'
      ? 'Keeps recording when you leave the app.'
      : status === 'foreground'
      ? 'Records while the app is open.'
      : status === 'off'
      ? 'Location is off on this device. Turn it on, then press Record.'
      : status === 'denied'
      ? 'Location is not allowed.'
      : `Cannot record (${status}).`
}
const stop = async () => {
  await native.location.stop()
  app.recording.value = false
  app.status.value = ''
  store.setItem('status', 'stopped')
}

const { main } = startApp({
  title: 'Trail',
  target: native.target,
  accent: config.icon.background,
})
const { div, p, strong, small, button } = elements
const recordButton = button({
  class: 'filled',
  onClick: () => (app.recording.value ? stop() : record()),
})
bind(recordButton, app.recording, {
  toDOM: (element: Element, recording: boolean) =>
    element.replaceChildren(
      recording ? icons.stopCircle() : icons.mapPin(),
      recording ? 'Stop' : 'Record'
    ),
})
main.append(
  card(
    null,
    div(
      { class: 'stats' },
      div(strong(app.metres), small('metres walked')),
      div(strong(app.points), small('points'))
    ),
    p({ class: 'muted' }, app.last)
  ),
  div(
    { class: 'row' },
    recordButton,
    button(
      {
        class: 'text danger',
        disabled: app.points.tosi.as((n: number) => n === 0),
        onClick: () => {
          store.removeItem('route')
          show()
        },
      },
      icons.trash(),
      'Clear'
    )
  ),
  p({ class: 'muted' }, app.status),
  button(
    {
      class: 'text',
      hidden: app.blocked.tosi.as((blocked: boolean) => !blocked),
      onClick: async () => {
        if (await native.permissions.settings('location'))
          app.blocked.value = false
      },
    },
    icons.settings(),
    'Open Settings'
  )
)

// The page's own heartbeat, kept in the saves: shows from outside that it is still running.
setInterval(() => store.setItem('alive', String(Date.now())), 1000)
show()
await native.ready()

const mode = await bridge.call('debug.mode', {}).catch(() => null)
// A debug launch can press Record (bin/location-*.ts), as the player would.
if (mode?.try === 'record') await record()
// ... and Record then Open Settings, when recording cannot start.
if (mode?.try === 'settings') {
  await record()
  if (app.blocked.value)
    store.setItem(
      'settings',
      String(await native.permissions.settings('location'))
    )
}
if (mode?.contract)
  await bridge.call('debug.report', {
    report: await checkShell(config, bridge, native),
  })
