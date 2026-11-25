/*
  Checks the Swift shell's background task on the iOS Simulator, with the feed example
  (examples/feed): the app is opened (its page schedules the task and runs it once, as
  catch-up), terminated, and launched in the background by a silent push; the page must run
  the task in a web view with no window, and record it.

    bun bin/tasks-ios.ts            (SIMULATOR_UDID picks the simulator)

  The Simulator cannot run a refresh task (BGTaskScheduler says it "doesn't support
  background processing"), so a debug build takes a silent push as a run: the same launch in
  the background, and the same path through the shell from there. What it cannot show: when
  iOS would run the task by itself on a device, or whether a page on a device is held for it
  as the Simulator's RunningBoard log says (spikes/background-apple.md).
*/
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PKG, loadApp, run } from './app'
import { buildIosApp, simulator } from './ios'

const dir = join(PKG, 'examples/feed')
run(['bun', join(dir, 'build.ts')], { cwd: dir })
const app = await loadApp(dir)
const bundle = await buildIosApp(app, { debug: true })
const udid = simulator()
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))
const fail = (message: string) => {
  console.error(`✗ ${message}`)
  process.exit(1)
}
const simctl = (...args: string[]) => run(['xcrun', 'simctl', ...args])

simctl('install', udid, bundle)
Bun.spawnSync(['xcrun', 'simctl', 'terminate', udid, app.id])
const data = simctl('get_app_container', udid, app.id, 'data').trim()
const saveFile = join(
  data,
  'Library/Application Support',
  app.id,
  'tosijs-native.json'
)
run(['rm', '-f', saveFile])
// The page's newest recorded run.
const lastRun = () => {
  try {
    const saves = JSON.parse(run(['cat', saveFile])).saves ?? {}
    return saves.runs ? JSON.parse(saves.runs)[0] ?? null : null
  } catch {
    return null
  }
}

simctl('launch', '--terminate-running-process', udid, app.id)
let first = null
for (let i = 0; i < 40 && !first; i++) {
  await pause(250)
  first = lastRun()
}
if (first?.reason !== 'catch-up')
  fail(`the page's first run was ${JSON.stringify(first)}`)
console.log('✓ opened: the page scheduled its task and ran it as catch-up')

Bun.spawnSync(['xcrun', 'simctl', 'terminate', udid, app.id])
await pause(1000)
const payload = join(mkdtempSync(join(tmpdir(), 'push-')), 'push.json')
writeFileSync(payload, JSON.stringify({ aps: { 'content-available': 1 } }))
simctl('push', udid, app.id, payload)
let background = null
for (let i = 0; i < 80 && !background; i++) {
  await pause(250)
  const latest = lastRun()
  if (latest?.reason === 'background') background = latest
}
if (!background)
  fail(`no background run recorded (last: ${JSON.stringify(lastRun())})`)
if (background.headless !== true)
  fail(`the run had a window: ${JSON.stringify(background)}`)
console.log(
  '✓ launched in the background: the page ran its task in a web view with no window'
)
await pause(500)
const recorded = JSON.parse(run(['cat', saveFile])).tasks?.lastRun
if (!(recorded >= background.at - 5000))
  fail(`the shell did not record the run (lastRun ${recorded})`)
console.log('✓ the shell recorded the run')

// Warm: the app was opened and is suspended in the background, its page alive. The run goes
// to that page. (The Simulator never suspends a web view's page, so this shows the path
// through the shell, not that a device holds the page: spikes/background-apple.md.)
Bun.spawnSync(['xcrun', 'simctl', 'terminate', udid, app.id])
simctl('launch', udid, app.id)
await pause(3000)
simctl('launch', udid, 'com.apple.Preferences')
await pause(2000)
const before = lastRun()?.at ?? 0
simctl('push', udid, app.id, payload)
let warm = null
for (let i = 0; i < 80 && !warm; i++) {
  await pause(250)
  const latest = lastRun()
  if (latest?.reason === 'background' && latest.at > before) warm = latest
}
if (!warm) fail(`no run while suspended (last: ${JSON.stringify(lastRun())})`)
if (warm.headless !== false)
  fail(`the suspended app's own page did not run it: ${JSON.stringify(warm)}`)
console.log("✓ suspended in the background: the app's own page ran the task")
Bun.spawnSync(['xcrun', 'simctl', 'terminate', udid, 'com.apple.Preferences'])
Bun.spawnSync(['xcrun', 'simctl', 'terminate', udid, app.id])
