/*
  Checks the Swift shell's background location on the iOS Simulator, with the trail example
  (examples/trail): the app is opened and starts recording (as the player pressing Record),
  the player goes to another app, the Simulator drives the device along a route, and the
  page must have recorded the route while it was away, each fix once and in order; and the
  fixes the shell kept must survive the app being ended before the page took them.

    bun bin/location-ios.ts            (SIMULATOR_UDID picks the simulator)

  What it cannot show: whether a device keeps a page running, or only the app, while it
  records in the background. The Simulator never suspends a web view's page
  (spikes/background-apple.md); the shell keeps the fixes on disk for that case, which the
  last step checks.
*/
import { join } from 'node:path'
import { PKG, loadApp, run } from './app'
import { buildIosApp, simulator } from './ios'

const dir = join(PKG, 'examples/trail')
run(['bun', join(dir, 'build.ts')], { cwd: dir })
const app = await loadApp(dir)
const bundle = await buildIosApp(app, { debug: true })
const udid = simulator()
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))
const fail = (message: string) => {
  console.error(`✗ ${message}`)
  Bun.spawnSync(['xcrun', 'simctl', 'location', udid, 'clear'])
  process.exit(1)
}
const simctl = (...args: string[]) => run(['xcrun', 'simctl', ...args])
const launch = (tryButton?: string) =>
  Bun.spawnSync(['xcrun', 'simctl', 'launch', udid, app.id], {
    env: {
      ...process.env,
      ...(tryButton ? { SIMCTL_CHILD_TOSIJS_NATIVE_TRY: tryButton } : {}),
    },
  })

type Fix = { latitude: number; longitude: number; at: number }
simctl('install', udid, bundle)
Bun.spawnSync(['xcrun', 'simctl', 'terminate', udid, app.id])
simctl('privacy', udid, 'grant', 'location', app.id)
simctl('location', udid, 'set', '47.3769,8.5417')
const support = join(
  simctl('get_app_container', udid, app.id, 'data').trim(),
  'Library/Application Support',
  app.id
)
const saveFile = join(support, 'tosijs-native.json')
const keptFile = join(support, 'tosijs-native.location')
run(['rm', '-f', saveFile, keptFile])
const saves = () => {
  try {
    return JSON.parse(run(['cat', saveFile])).saves ?? {}
  } catch {
    return {}
  }
}
const route = (): Fix[] => JSON.parse(saves().route ?? '[]')

launch('record')
let status = ''
for (let i = 0; i < 40 && !status; i++) {
  await pause(250)
  status = saves().status ?? ''
}
if (status !== 'background')
  fail(`recording started with status "${status}", not background`)
console.log('✓ recording: the shell watches in the background')

// Away: another app in front, and the device walking north through Zurich.
simctl('launch', udid, 'com.apple.Preferences')
await pause(1000)
const left = Date.now()
const before = route().length
const waypoints = Array.from(
  { length: 6 },
  (_, i) => `${(47.3769 + i * 0.002).toFixed(4)},8.5417`
)
simctl('location', udid, 'start', '--speed=20', '--interval=1', ...waypoints)
console.log('  in another app; walking for 30 s…')
await pause(30_000)
simctl('location', udid, 'clear')
const away = route().filter((fix) => fix.at >= left)
if (away.length < 5)
  fail(
    `only ${away.length} fixes while away (${
      route().length - before
    } new in all)`
  )
const ats = route().map((fix) => fix.at)
if (ats.some((at, i) => i > 0 && at <= ats[i - 1]))
  fail('the route has a fix twice, or out of order')
const north = away.at(-1)!.latitude - away[0].latitude
if (!(north > 0.002)) fail(`the route did not go north (${north})`)
console.log(
  `✓ while away: ${away.length} fixes, in order, each once, ${Math.round(
    north * 111000
  )} m north`
)

// Kept for a page that cannot take them: the app is ended with fixes in its file, and
// the next launch's page is given them.
Bun.spawnSync(['xcrun', 'simctl', 'terminate', udid, app.id])
const count = route().length
const kept = { latitude: 47.39, longitude: 8.55, accuracy: 7, at: Date.now() }
await Bun.write(
  keptFile,
  `${JSON.stringify({
    ...kept,
    altitude: null,
    altitudeAccuracy: null,
    heading: null,
    speed: null,
  })}\n`
)
launch()
let given: Fix | undefined
for (let i = 0; i < 40 && !given; i++) {
  await pause(250)
  given = route().find((fix) => fix.at === kept.at)
}
if (!given) fail('a fix kept on disk did not reach the next launch')
if (route().length !== count + 1)
  fail(`the next launch added ${route().length - count} fixes, not 1`)
console.log('✓ a fix kept when the app ended reached the next launch, once')
Bun.spawnSync(['xcrun', 'simctl', 'terminate', udid, app.id])
