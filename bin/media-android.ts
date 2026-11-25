/*
  Checks the Kotlin shell's background audio end to end, with the radio example
  (examples/radio): the app is opened and starts playing (as the player pressing Play), the
  player goes home, and after 90 s (past the 70 s at which Android freezes an app that has
  left the screen) the page must still be running, the system must have its media session,
  and the system's pause button must reach the page.

    ANDROID_SERIAL=emulator-5554 bun bin/media-android.ts

  The emulator runs with no sound, so "playing" is the page's and the system's state, not
  something heard; and its CPU never sleeps (spikes/background-android.md).
*/
import { join } from 'node:path'
import { adb } from './android'
import { buildKotlinApk, launch, target } from './android-kotlin'
import { PKG, loadApp, run } from './app'

const dir = join(PKG, 'examples/radio')
run(['bun', join(dir, 'build.ts')], { cwd: dir })
const app = await loadApp(dir)
const apk = await buildKotlinApk(app, { debug: true })
const serial = await target()
const s = ['-s', serial]
const id = app.androidId
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))
const fail = (message: string) => {
  console.error(`✗ ${message}`)
  adb(...s, 'shell', 'run-as', id, 'rm', '-f', 'try')
  process.exit(1)
}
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

adb(...s, 'install', '-r', apk)
adb(...s, 'shell', 'am', 'force-stop', id)
adb(...s, 'shell', 'run-as', id, 'rm', '-f', 'contract', 'tosijs-native.json')
adb(...s, 'shell', `run-as ${id} sh -c 'echo play > try'`)
adb(...s, 'logcat', '-c')
launch(serial, id)
let status = ''
for (let i = 0; i < 40 && !status; i++) {
  await pause(250)
  status = saves().status ?? ''
}
if (status !== 'background')
  fail(`playing started with status "${status}", not background`)
console.log(
  '✓ playing: the shell runs it in the background (a mediaPlayback service)'
)

adb(...s, 'shell', 'input', 'keyevent', 'KEYCODE_HOME')
const left = Date.now()
console.log('  home; waiting 90 s…')
await pause(90_000)
const alive = Number(saves().alive ?? 0)
if (Date.now() - alive > 5000)
  fail(
    `the page stopped ${Math.round(
      (Date.now() - alive) / 1000
    )} s ago (left the app ${Math.round((Date.now() - left) / 1000)} s ago)`
  )
const frozen = adb(...s, 'logcat', '-d', '-b', 'events')
  .split('\n')
  .filter((line) => line.includes('am_freeze') && line.includes(id))
if (frozen.length > 0) fail(`the app was frozen:\n${frozen.join('\n')}`)
console.log(
  '✓ 90 s after leaving the app, the page is still running and was never frozen'
)

const sessions = adb(...s, 'shell', 'dumpsys', 'media_session')
if (!sessions.includes(id)) fail('the system has no media session for the app')
adb(...s, 'shell', 'cmd', 'media_session', 'dispatch', 'pause')
let heard: string[] = []
for (let i = 0; i < 20 && !heard.includes('pause'); i++) {
  await pause(250)
  heard = JSON.parse(saves().commands ?? '[]')
}
if (!heard.includes('pause'))
  fail(
    `the system's pause button did not reach the page (heard ${JSON.stringify(
      heard
    )})`
  )
console.log("✓ the system's pause button reached the page")

adb(...s, 'shell', 'run-as', id, 'rm', '-f', 'try')
adb(...s, 'shell', 'am', 'force-stop', id)
