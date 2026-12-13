/*
  Checks the Kotlin shell's background task end to end, through Android's own JobScheduler,
  with the feed example (examples/feed): the app is opened (its page schedules the task and
  runs it once, as catch-up), sent home and killed, and the job is forced; the system starts
  the app with no window, and the page must run the task headless and record it.

    ANDROID_SERIAL=emulator-5554 bun bin/tasks-android.ts

  What it cannot show: when the system would have run the job by itself (minutes to hours,
  or never in Doze): spikes/background-android.md.
*/
import { adb, androidEnv, emulatorTarget } from './android'
import { buildKotlinApk, launch } from './android-kotlin'
import { join } from 'node:path'
import { PKG, loadApp, run as sh } from './app'

const dir = join(PKG, 'examples/feed')
sh(['bun', join(dir, 'build.ts')], { cwd: dir })
const app = await loadApp(dir)
const apk = await buildKotlinApk(app, { debug: true })
const serial = await emulatorTarget()
const s = ['-s', serial]
const id = app.androidId
const adbPath = `${androidEnv().ANDROID_HOME}/platform-tools/adb`
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))
const fail = (message: string) => {
  console.error(`✗ ${message}`)
  process.exit(1)
}
// The app's process id, or '' when it is not running (pidof fails then).
const pid = () =>
  Bun.spawnSync([adbPath, ...s, 'shell', 'pidof', id])
    .stdout.toString()
    .trim()
const saveFile = () =>
  JSON.parse(adb(...s, 'shell', 'run-as', id, 'cat', 'tosijs-native.json'))
// The page's newest recorded run.
const lastTask = () => {
  try {
    const runs = saveFile().saves?.runs
    return runs ? JSON.parse(runs)[0] ?? null : null
  } catch {
    return null
  }
}
// adb shell joins its arguments into one command line, so the file goes in on stdin.
const writeSaveFile = (data: unknown) =>
  Bun.spawnSync(
    [adbPath, ...s, 'shell', `run-as ${id} sh -c 'cat > tosijs-native.json'`],
    { stdin: new TextEncoder().encode(JSON.stringify(data)) }
  )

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
  'try',
  'tosijs-native.json'
)
launch(serial, id)
let first = null
for (let i = 0; i < 40 && !first; i++) {
  await pause(250)
  first = lastTask()
}
if (first?.reason !== 'catch-up')
  fail(`the page's first run was ${JSON.stringify(first)}`)
console.log('✓ opened: the page scheduled its task and ran it as catch-up')

// Away from the app, and its process gone, as when the system reclaims it. Not force-stop,
// which also deletes the app's jobs; `am kill` spares an app that was just in front.
adb(...s, 'shell', 'input', 'keyevent', 'KEYCODE_HOME')
await pause(500)
if (pid() !== '') adb(...s, 'shell', 'run-as', id, 'kill', '-9', pid())
await pause(500)
if (pid() !== '') fail(`the app is still running (${pid()})`)
// The job runs at most once per interval: make the last run old, as if the time had passed.
const record = saveFile()
record.tasks.lastRun = 1
writeSaveFile(record)
if (saveFile().tasks.lastRun !== 1) fail('could not age the last run')

adb(...s, 'shell', 'cmd', 'jobscheduler', 'run', '-f', id, '1')
let run = null
for (let i = 0; i < 60 && !run; i++) {
  await pause(250)
  const task = lastTask()
  if (task?.reason === 'background') run = task
}
if (!run)
  fail(`no background run recorded (last: ${JSON.stringify(lastTask())})`)
if (run.headless !== true) fail(`the run had a window: ${JSON.stringify(run)}`)
const resumed = adb(...s, 'shell', 'dumpsys', 'activity', 'activities')
  .split('\n')
  .filter((line) => /ResumedActivity/.test(line))
  .join('\n')
if (resumed.includes(id))
  fail(`the app came to the front for the run:\n${resumed}`)
console.log(
  '✓ forced job: the system started the app with no window, and the page ran its task headless'
)
await pause(1000)
const lastRun = saveFile().tasks.lastRun
if (!(lastRun > 1))
  fail(`the shell did not record the run (lastRun ${lastRun})`)
console.log('✓ the shell recorded the run')
adb(...s, 'shell', 'cmd', 'jobscheduler', 'cancel', id, '1')
