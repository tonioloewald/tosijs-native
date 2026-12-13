/*
  Checks the Kotlin shell's background location end to end, with the trail example
  (examples/trail): the app is opened and starts recording (as the player pressing Record),
  the player goes home, and the emulator's position moves north every two seconds for 90 s
  (past the 70 s at which Android freezes an app that has left the screen). The app must
  never be frozen, and the page must have recorded the walk to the end, each fix once and in
  order; and fixes the shell kept must survive the app being ended before the page took
  them.

  Not the page's own heartbeat: under a location service a hidden page's timers stop about
  60 s after the player leaves, while the shell's nudges still run it within milliseconds
  (spikes/location-android.md). A fix recorded late in the walk is what shows it ran.

    ANDROID_SERIAL=emulator-5554 bun bin/location-android.ts

  An emulator takes a position only from its console (`adb emu geo fix`), so this needs an
  emulator, not a phone.
*/
import { join } from 'node:path'
import { adb, emulatorTarget } from './android'
import { buildKotlinApk, launch } from './android-kotlin'
import { PKG, loadApp, run } from './app'

const dir = join(PKG, 'examples/trail')
run(['bun', join(dir, 'build.ts')], { cwd: dir })
const app = await loadApp(dir)
const apk = await buildKotlinApk(app, { debug: true })
const serial = await emulatorTarget()
if (!serial.startsWith('emulator-'))
  throw new Error(`${serial} is not an emulator: set ANDROID_SERIAL to one`)
const s = ['-s', serial]
const id = app.androidId
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))
const fail = (message: string) => {
  console.error(`✗ ${message}`)
  adb(...s, 'shell', 'run-as', id, 'rm', '-f', 'try')
  process.exit(1)
}
type Fix = { latitude: number; longitude: number; at: number }
const saves = () => {
  try {
    return (
      JSON.parse(adb(...s, 'shell', 'run-as', id, 'cat', 'tosijs-native.json'))
        .saves ?? {}
    )
  } catch {
    return {}
  }
}
const route = (): Fix[] => JSON.parse(saves().route ?? '[]')
const at = (latitude: number) =>
  adb(...s, 'emu', 'geo', 'fix', '8.5417', latitude.toFixed(5))

adb(...s, 'install', '-r', apk)
adb(...s, 'shell', 'am', 'force-stop', id)
adb(
  ...s,
  'shell',
  'run-as',
  id,
  'rm',
  '-f',
  'contract',
  'tosijs-native.json',
  'tosijs-native.location'
)
for (const permission of ['ACCESS_COARSE_LOCATION', 'ACCESS_FINE_LOCATION'])
  adb(...s, 'shell', 'pm', 'grant', id, `android.permission.${permission}`)
adb(...s, 'shell', 'pm', 'grant', id, 'android.permission.POST_NOTIFICATIONS')
at(47.3769)
adb(...s, 'shell', `run-as ${id} sh -c 'echo record > try'`)

// The device's location switched off: Record must say so and start nothing (the A17 once
// ran its location service for 17 minutes, "recording", with location off).
adb(...s, 'shell', 'cmd', 'location', 'set-location-enabled', 'false')
launch(serial, id)
let off = ''
for (let i = 0; i < 40 && !off; i++) {
  await pause(250)
  off = saves().status ?? ''
}
const service = adb(...s, 'shell', 'dumpsys', 'activity', 'services', id)
// ... and Open Settings beside the message opens the device's Location page.
adb(...s, 'shell', 'am', 'force-stop', id)
adb(...s, 'shell', `run-as ${id} sh -c 'echo settings > try'`)
launch(serial, id)
let opened = ''
for (let i = 0; i < 40 && !opened; i++) {
  await pause(250)
  opened = saves().settings ?? ''
}
await pause(1000)
const front = adb(...s, 'shell', 'dumpsys', 'activity', 'activities')
  .split('\n')
  .find((line) => /topResumedActivity|mResumedActivity/.test(line))
adb(...s, 'shell', 'input', 'keyevent', 'KEYCODE_HOME')
adb(...s, 'shell', 'cmd', 'location', 'set-location-enabled', 'true')
if (off !== 'off')
  fail(`with location switched off, recording answered "${off}", not off`)
if (service.includes('LocationService'))
  fail('with location switched off, the location service started anyway')
console.log(
  '✓ location switched off: Record answers off, and no service starts'
)
if (opened !== 'true' || !/settings.*Location/i.test(front ?? ''))
  fail(`Open Settings answered "${opened}", and in front is: ${front?.trim()}`)
console.log(
  `✓ Open Settings opens the device's Location page (${front!
    .trim()
    .split(' ')
    .at(-2)})`
)
adb(...s, 'shell', 'am', 'force-stop', id)
adb(...s, 'shell', 'run-as', id, 'rm', '-f', 'tosijs-native.json')
adb(...s, 'shell', `run-as ${id} sh -c 'echo record > try'`)
await pause(1000)

adb(...s, 'logcat', '-c')
launch(serial, id)
let status = ''
for (let i = 0; i < 40 && !status; i++) {
  await pause(250)
  status = saves().status ?? ''
}
if (status !== 'background')
  fail(`recording started with status "${status}", not background`)
console.log(
  '✓ recording: the shell watches in the background (a location service)'
)

adb(...s, 'shell', 'input', 'keyevent', 'KEYCODE_HOME')
const left = Date.now()
console.log('  home; walking north for 90 s…')
for (let step = 1; step <= 45; step++) {
  at(47.3769 + step * 0.0002)
  await pause(2000)
}
const frozen = adb(...s, 'logcat', '-d', '-b', 'events')
  .split('\n')
  .filter((line) => line.includes('am_freeze') && line.includes(id))
if (frozen.length > 0) fail(`the app was frozen:\n${frozen.join('\n')}`)
const away = route().filter((fix) => fix.at >= left)
if (away.length < 30) fail(`only ${away.length} fixes while away`)
const ats = route().map((fix) => fix.at)
if (ats.some((time, i) => i > 0 && time <= ats[i - 1]))
  fail('the route has a fix twice, or out of order')
const late = away.filter((fix) => fix.at - left > 75_000)
if (late.length === 0) fail('no fix reached the page after 75 s away')
console.log(
  `✓ 90 s after leaving the app: ${
    away.length
  } fixes, in order, each once, the last ${Math.round(
    (away.at(-1)!.at - left) / 1000
  )} s in; never frozen`
)

// Kept for a page that cannot take them: the app is ended with a fix in its file, and the
// next launch's page is given it.
adb(...s, 'shell', 'run-as', id, 'rm', '-f', 'try')
adb(...s, 'shell', 'am', 'force-stop', id)
const count = route().length
const kept = {
  latitude: 47.39,
  longitude: 8.55,
  accuracy: 7,
  altitude: null,
  altitudeAccuracy: null,
  heading: null,
  speed: null,
  at: Date.now(),
}
Bun.spawnSync(
  [
    join(
      process.env.ANDROID_HOME ??
        join(process.env.HOME!, 'Library/Android/sdk'),
      'platform-tools/adb'
    ),
    ...s,
    'shell',
    `run-as ${id} sh -c 'cat > tosijs-native.location'`,
  ],
  { stdin: new TextEncoder().encode(`${JSON.stringify(kept)}\n`) }
)
launch(serial, id)
let given: Fix | undefined
for (let i = 0; i < 40 && !given; i++) {
  await pause(250)
  given = route().find((fix) => fix.at === kept.at)
}
if (!given) fail('a fix kept on disk did not reach the next launch')
if (route().length !== count + 1)
  fail(`the next launch added ${route().length - count} fixes, not 1`)
console.log('✓ a fix kept when the app ended reached the next launch, once')
adb(...s, 'shell', 'am', 'force-stop', id)
