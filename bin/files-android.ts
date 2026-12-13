/*
  Checks the Kotlin shell's file chooser end to end, with the hello app: a tap on a file input
  opens the system's document picker (WebView opens nothing unless the shell answers
  onShowFileChooser), backing out tells the page it was cancelled, and a file picked there
  reaches the page whole.

    ANDROID_SERIAL=emulator-5554 bun bin/files-android.ts

  The hello page's input covers the screen in this mode (`try` is `choose`), so a tap anywhere
  is a real tap on it: a chooser opens only for one. The file is picked from the picker's
  Recent list, by its name, read off the picker's own views.
*/
import { join } from 'node:path'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { adb, emulatorTarget } from './android'
import { buildKotlinApk, launch } from './android-kotlin'
import { helloApp } from './hello'

const app = await helloApp()
const apk = await buildKotlinApk(app, { debug: true })
const serial = await emulatorTarget()
const s = ['-s', serial]
const id = app.androidId
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))
const fail = (message: string) => {
  console.error(`✗ ${message}`)
  adb(...s, 'shell', 'run-as', id, 'rm', '-f', 'try')
  process.exit(1)
}
const chose = () => {
  try {
    return (
      JSON.parse(adb(...s, 'shell', 'run-as', id, 'cat', 'tosijs-native.json'))
        .saves?.chose ?? ''
    )
  } catch {
    return ''
  }
}
const until = async (what: () => boolean, ms = 6000) => {
  for (const end = Date.now() + ms; Date.now() < end; await pause(250))
    if (what()) return true
  return false
}
const resumed = () =>
  adb(...s, 'shell', 'dumpsys', 'activity', 'activities')
    .split('\n')
    .find((line) => line.includes('topResumedActivity')) ?? ''
const picking = () => /documentsui/.test(resumed())
const [width, height] = (
  adb(...s, 'shell', 'wm', 'size').match(/(\d+)x(\d+)/) ?? []
)
  .slice(1)
  .map(Number)
const tapTheInput = () =>
  adb(...s, 'shell', 'input', 'tap', String(width >> 1), String(height >> 1))

// A file only this run made, which the media store knows, so the picker's Recent lists it.
const name = `tosijs-files-${Date.now()}.txt`
const text = `picked by bin/files-android.ts at ${new Date().toISOString()}`
const local = join(mkdtempSync(join(tmpdir(), 'tosijs-files-')), name)
writeFileSync(local, text)
adb(...s, 'push', local, `/sdcard/Download/${name}`)
rmSync(join(local, '..'), { recursive: true })
adb(
  ...s,
  'shell',
  'content',
  'call',
  '--uri',
  'content://media',
  '--method',
  'scan_volume',
  '--arg',
  'external_primary'
)

adb(...s, 'install', '-r', apk)
adb(...s, 'shell', 'am', 'force-stop', id)
adb(...s, 'shell', 'run-as', id, 'rm', '-f', 'contract', 'tosijs-native.json')
adb(...s, 'shell', `run-as ${id} sh -c 'echo choose > try'`)
launch(serial, id)
if (!(await until(() => chose() === 'ready', 20000)))
  fail(`the page did not get ready (it said "${chose()}")`)

tapTheInput()
if (!(await until(picking)))
  fail(`a tap on a file input opened nothing (${resumed().trim()})`)
const asked = adb(...s, 'shell', 'dumpsys', 'activity', 'activities').match(
  /Intent \{ act=android\.intent\.action\.OPEN_DOCUMENT[^}]*\}/
)
if (!asked) fail('the picker was not opened with OPEN_DOCUMENT')
console.log(`✓ a tap on a file input opens the document picker (${asked![0]})`)

adb(...s, 'shell', 'input', 'keyevent', 'KEYCODE_BACK')
if (!(await until(() => chose() === 'cancelled')))
  fail(
    `backing out of the picker did not reach the page (it said "${chose()}")`
  )
console.log('✓ backing out of the picker tells the page it was cancelled')

tapTheInput()
if (!(await until(picking))) fail('the second tap opened nothing')
// The file's row in the picker, from its own views.
let bounds: number[] = []
for (let i = 0; i < 12 && bounds.length === 0; i++) {
  await pause(500)
  adb(...s, 'shell', 'uiautomator', 'dump', '/sdcard/tosijs-files.xml')
  const views = adb(...s, 'shell', 'cat', '/sdcard/tosijs-files.xml')
  const row = views.match(
    new RegExp(
      `text="${name.replace(
        /\./g,
        '\\.'
      )}"[^>]*bounds="\\[(\\d+),(\\d+)\\]\\[(\\d+),(\\d+)\\]"`
    )
  )
  if (row) bounds = row.slice(1).map(Number)
}
if (bounds.length === 0) fail(`the picker's Recent list has no ${name}`)
adb(
  ...s,
  'shell',
  'input',
  'tap',
  String((bounds[0] + bounds[2]) >> 1),
  String((bounds[1] + bounds[3]) >> 1)
)
const whole = `${name}, ${text.length} bytes: ${text.slice(0, 40)}`
if (!(await until(() => chose() === whole)))
  fail(
    `the file picked did not reach the page whole: it said "${chose()}", not "${whole}"`
  )
console.log(
  '✓ a file picked in the picker reaches the page, name, size and contents'
)

adb(
  ...s,
  'shell',
  'rm',
  '-f',
  `/sdcard/Download/${name}`,
  '/sdcard/tosijs-files.xml'
)
adb(...s, 'shell', 'run-as', id, 'rm', '-f', 'try')
adb(...s, 'shell', 'am', 'force-stop', id)
