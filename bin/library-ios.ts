/*
  Checks on the iOS Simulator that something asked for by voice reaches an app that isn't open
  (board #5798), with the radio example, which declares `library` and `siri`:

    bun bin/library-ios.ts            (SIMULATOR_UDID picks the simulator)

  0. Looked for, as Siri does to say what it will play: found, by name, and nothing starts.
  1. Asked with the app not running and no screen: its page starts with no window and plays, and
     the answer comes within the time Siri gives (about ten seconds).
  2. The phone is opened on it: the same page, not a second one, goes on playing in the window.
  3. Asked again with the app behind another.
  4. A release build, which in the Simulator carries no Siri entitlement, starts and stays up.

  A debug build takes a silent push as the ask, the same launch in the background as Siri's, and
  the same path through the shell from there (AppPage, Library.ask). What it cannot show: Siri
  hearing the words, or CarPlay's own screen.
*/
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PKG, loadApp, run, buildExample } from './app'
import { buildIosApp, simulator } from './ios'

const SIRI_WAITS = 9000

const dir = join(PKG, 'examples/radio')
await buildExample(dir)
const app = await loadApp(dir)
const udid = simulator()
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))
const fail = (message: string) => {
  console.error(`✗ ${message}`)
  process.exit(1)
}
const simctl = (...args: string[]) => run(['xcrun', 'simctl', ...args])
const quietly = (...args: string[]) =>
  Bun.spawnSync(['xcrun', 'simctl', ...args])

const bundle = await buildIosApp(app, { debug: true })
quietly('uninstall', udid, app.id)
simctl('install', udid, bundle)
// Where the app's files are: installing it again moves them.
const container = () => simctl('get_app_container', udid, app.id, 'data').trim()
let data = container()
const answered = () => join(data, 'tmp/library-asked.json')
const read = (file: string) => {
  try {
    return JSON.parse(run(['cat', file]))
  } catch {
    return null
  }
}
const saves = () =>
  read(join(data, 'Library/Application Support', app.id, 'tosijs-native.json'))
    ?.saves ?? {}
const running = () =>
  Bun.spawnSync(['xcrun', 'simctl', 'spawn', udid, 'launchctl', 'list'])
    .stdout.toString()
    .includes(app.id)

const payload = join(mkdtempSync(join(tmpdir(), 'push-')), 'push.json')
writeFileSync(payload, JSON.stringify({ aps: { 'content-available': 1 } }))
async function ask(
  name: string | null,
  more: { look?: boolean; latest?: boolean } = {}
) {
  Bun.spawnSync(['rm', '-f', answered()])
  // The app's own container, so written as its files are read (run).
  writeFileSync(
    join(data, 'tmp/library-ask.json'),
    JSON.stringify({ name, ...more })
  )
  simctl('push', udid, app.id, payload)
  for (let i = 0; i < 80; i++) {
    await pause(250)
    const said = read(answered())
    if (said) return said
  }
  return fail(`nothing came of asking for ${name}`)
}

// Opened once and closed, as an app someone asks for has been (and a silent push only reaches an
// app that has run).
simctl('launch', udid, app.id)
await pause(4000)
quietly('terminate', udid, app.id)
await pause(1500)
const opened = Number(saves().loads)
if (!(opened > 0)) fail('the app did not open')
// Siri asks what it would be first, and says that.
const look = await ask('Silence Two', { look: true })
if (look.cold !== true) fail('the app was already running')
if (look.status !== 'found' || look.title !== 'Silence Two' || !look.id)
  fail(`looked for Silence Two with the app closed: ${JSON.stringify(look)}`)
await pause(1500)
if (saves().track === '1') fail('looking for a track started it')
console.log(
  `✓ looked for with the app closed: “${look.title}” ${look.ms} ms after, nothing started`
)
quietly('terminate', udid, app.id)
await pause(1500)
const cold = await ask('Silence Two')
if (cold.cold !== true) fail('the app was already running')
if (cold.status !== 'playing')
  fail(`asked for Silence Two with the app closed: ${cold.status}`)
if (cold.ms > SIRI_WAITS) fail(`it took ${cold.ms} ms, longer than Siri waits`)
await pause(2500)
let now = saves()
if (now.track !== '1') fail(`it played track ${now.track}, not Silence Two`)
if (now.player !== 'shell') fail(`the ${now.player} is playing, not the shell`)
if (!/^hidden [1-9]/.test(now.seen ?? ''))
  fail(`the page with no window is "${now.seen}" (visibility, width)`)
const before = Number(now.position)
console.log(
  `✓ asked for with the app closed: playing ${cold.ms} ms after, with no screen`
)

simctl('launch', udid, app.id)
await pause(3500)
now = saves()
// Once for the look, once for the ask.
if (Number(now.loads) !== opened + 2)
  fail(`the page loaded ${Number(now.loads) - opened} times, not twice`)
if (!now.seen?.startsWith('visible')) fail(`the page opened "${now.seen}"`)
if (!(Number(now.position) > before + 2))
  fail(`it stopped as the phone opened (${before} s, then ${now.position} s)`)
console.log('✓ the phone opened on the same page, still playing')

simctl('launch', udid, 'com.apple.Preferences')
await pause(2000)
const warm = await ask('silence three')
if (warm.status !== 'playing' || warm.cold)
  fail(`asked for behind another app: ${JSON.stringify(warm)}`)
const last = await ask(null, { latest: true, look: true })
if (last.title !== 'Silence Three')
  fail(`the latest is ${JSON.stringify(last)}`)
const missing = await ask('Nothing Like It')
if (missing.status !== 'notFound')
  fail(`asked for a track it hasn't: ${missing.status}`)
console.log(`✓ asked for behind another app: playing ${warm.ms} ms after`)
quietly('terminate', udid, 'com.apple.Preferences')
quietly('terminate', udid, app.id)

const release = await buildIosApp(app, {})
simctl('install', udid, release)
data = container()
const loads = Number(saves().loads ?? 0)
simctl('launch', udid, app.id)
await pause(4000)
if (!running()) fail('the release build ended by itself')
if (Number(saves().loads) !== loads + 1) fail('its page did not get through')
console.log('✓ a release build, with no Siri in the Simulator, runs')
quietly('terminate', udid, app.id)
