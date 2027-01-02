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
import { join } from 'node:path'
import { PKG, loadApp, run, buildExample } from './app'
import { buildIosApp, simulator } from './ios'
import { silentPush, simctl } from './simulator'

const dir = join(PKG, 'examples/feed')
await buildExample(dir)
const app = await loadApp(dir)
const bundle = await buildIosApp(app, { debug: true })
const udid = simulator()
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))
const fail = (message: string) => {
  console.error(`✗ ${message}`)
  process.exit(1)
}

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
// However this ends, the example starts afresh next time: a run that failed half way left its checking
// switched off, and the example's own check then found no task (2 January 2027).
process.on('exit', () => {
  Bun.spawnSync(['xcrun', 'simctl', 'terminate', udid, app.id])
  Bun.spawnSync(['rm', '-f', saveFile])
})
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
// What a debug build leaves when it asks the system for the next run (the Simulator refuses them all).
const askedFile = join(data, 'tmp/task-asked.json')
run(['rm', '-f', askedFile])
silentPush(udid, app.id)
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
// A run that launched the app must ask for the next one, or there is none until the player opens the app (#6405).
type Asked = { by: string; every: number | null; headless: boolean }[]
const asks = (): Promise<Asked> =>
  Bun.file(askedFile)
    .json()
    .catch(() => [])
const asked = await asks()
for (const by of ['shell', 'page'])
  if (!asked.some((a) => a.by === by && a.headless && a.every! >= 15 * 60))
    fail(
      `the ${by} did not ask for the next run in that one: ${JSON.stringify(
        asked
      )}`
    )
console.log('✓ and it asked for the next, by the shell and by its page')

// Switched off by the player, and the system has a run left: its page takes back what the shell asked for.
Bun.spawnSync(['xcrun', 'simctl', 'terminate', udid, app.id])
await pause(500)
const kept = JSON.parse(run(['cat', saveFile]))
kept.saves.checking = 'off'
await Bun.write(saveFile, JSON.stringify(kept))
run(['rm', '-f', askedFile])
silentPush(udid, app.id)
for (let i = 0; i < 60 && (await asks()).at(-1)?.by !== 'cancel'; i++)
  await pause(250)
const last = (await asks()).at(-1)
if (last?.by !== 'cancel' || last.every !== null || !last.headless)
  fail(`a cancelled task is still asked for: ${JSON.stringify(await asks())}`)
console.log('✓ cancelled from a run with no window, nothing is asked for')
await pause(1000)
Bun.spawnSync(['xcrun', 'simctl', 'terminate', udid, app.id])
const again = JSON.parse(run(['cat', saveFile]))
if (again.tasks?.every != null) fail('the save file still has its interval')
delete again.saves.checking
again.tasks = { ...again.tasks, every: 15 * 60 * 1000 }
await Bun.write(saveFile, JSON.stringify(again))

// From here the app is one that asked for its task in an earlier launch and does not ask again: the installed
// copy's page calls something harmless instead (#6448). The next run must be asked for all the same.
const installed = simctl('get_app_container', udid, app.id, 'app').trim()
const script = run(['find', installed, '-name', 'main.js']).trim()
const page = await Bun.file(script).text()
if (page.split('.tasks.schedule(').length !== 2)
  fail('the example no longer calls tasks.schedule once')
await Bun.write(script, page.replace('.tasks.schedule(', '.tasks.info('))
run(['rm', '-f', askedFile])

// Warm: the app was opened and is suspended in the background, its page alive. The run goes
// to that page. (The Simulator never suspends a web view's page, so this shows the path
// through the shell, not that a device holds the page: spikes/background-apple.md.)
Bun.spawnSync(['xcrun', 'simctl', 'terminate', udid, app.id])
simctl('launch', udid, app.id)
await pause(3000)
simctl('launch', udid, 'com.apple.Preferences')
await pause(2000)
const before = lastRun()?.at ?? 0
silentPush(udid, app.id)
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
const next = await asks()
if (!next.some((a) => a.by === 'shell' && !a.headless && a.every === 15 * 60))
  fail(`a page that did not ask again has no next run: ${JSON.stringify(next)}`)
if (next.some((a) => a.by === 'page'))
  fail('the page asked, so this shows nothing')
console.log('✓ and asked for the next, by the interval in the save file')
Bun.spawnSync(['xcrun', 'simctl', 'terminate', udid, 'com.apple.Preferences'])
Bun.spawnSync(['xcrun', 'simctl', 'terminate', udid, app.id])
