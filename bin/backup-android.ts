/*
  Checks deviceBackup end to end on the emulator, with the notes example (which declares it): what
  the app keeps is backed up by Android's own backup and comes back when the app is installed
  again, as on a new phone, and what belongs to this phone does not.

    bun bin/backup-android.ts        (an emulator, started if none is attached; ANDROID_SERIAL picks one)

  Comes back: a note (the files folder), the save file and the settings. Stays behind: a download
  (fetched again) and the refusals the shell remembers. The backup goes to Android's local test
  transport (`bmgr`), never to a Google account; the transport the device had is put back after.
*/
import { join } from 'node:path'
import { adb, emulatorTarget } from './android'
import { buildKotlinApk, launch } from './android-kotlin'
import { buildExample, loadApp, PKG } from './app'

const dir = join(PKG, 'examples/notes')
await buildExample(dir)
const app = await loadApp(dir)
if (!app.shell.capabilities.deviceBackup)
  throw new Error('the notes example no longer declares deviceBackup')
const apk = await buildKotlinApk(app, { debug: true })
const serial = await emulatorTarget()
const s = ['-s', serial]
const id = app.androidId
const token = `backup-${Date.now()}`
const inApp = (command: string) =>
  adb(...s, 'shell', 'run-as', id, 'sh', '-c', `'${command}'`)
const read = (path: string) => {
  try {
    return inApp(`cat ${path} 2>/dev/null`)
  } catch {
    return ''
  }
}
const problems: string[] = []
const check = (ok: boolean, what: string) => {
  console.log(`${ok ? '✓' : '✗'} ${what}`)
  if (!ok) problems.push(what)
}

// The transport the device had, put back at the end.
const transports = adb(...s, 'shell', 'bmgr', 'list', 'transports')
const before = /^\s*\*\s*(\S+)/m.exec(transports)?.[1]
const local = 'com.android.localtransport/.LocalTransport'
const wasEnabled =
  /enabled/.test(adb(...s, 'shell', 'bmgr', 'enabled')) &&
  !/disabled/.test(adb(...s, 'shell', 'bmgr', 'enabled'))

try {
  adb(...s, 'install', '-r', apk)
  adb(...s, 'shell', 'am', 'force-stop', id)
  // What the app keeps, written where the shell keeps it (Shell.kt): a note, the save file and the
  // settings; and what belongs to this phone: a download and the remembered refusals.
  inApp(
    [
      'mkdir -p files/files files/tosijs-downloads shared_prefs',
      `echo ${token} > files/files/backup-check.txt`,
      `echo "{\\"saves\\":{\\"backup-check\\":\\"${token}\\"}}" > tosijs-native.json`,
      `echo "<map><string name=\\"backup-check\\">${token}</string></map>" > shared_prefs/tosijs-native.settings.xml`,
      `echo ${token} > files/tosijs-downloads/download-check.bin`,
      `echo "<map><string name=\\"refused\\">${token}</string></map>" > shared_prefs/tosijs-native.xml`,
    ].join(' && ')
  )
  check(
    read('files/files/backup-check.txt').includes(token),
    'the note is written before the backup'
  )

  // Used once, as on a real phone: Android never backs up an app in its stopped state (installed
  // or force-stopped, and not opened since), and says only "Backup is not allowed".
  launch(serial, id)
  await new Promise((done) => setTimeout(done, 3000))
  adb(...s, 'shell', 'input', 'keyevent', 'KEYCODE_HOME')

  adb(...s, 'shell', 'bmgr', 'enable', 'true')
  adb(...s, 'shell', 'bmgr', 'transport', local)
  const backup = adb(...s, 'shell', 'bmgr', 'backupnow', id)
  const result =
    new RegExp(`Package ${id} with result: (.*)`).exec(backup)?.[1] ??
    'no result'
  check(result === 'Success', `Android backs it up (${result})`)

  // Gone, then installed again: Android restores what it backed up as the app is installed.
  adb(...s, 'uninstall', id)
  check(
    !/package:/.test(adb(...s, 'shell', 'pm', 'list', 'packages', id)),
    'the app and its data are gone'
  )
  adb(...s, 'install', apk)

  check(
    read('files/files/backup-check.txt').includes(token),
    'the note comes back'
  )
  check(read('tosijs-native.json').includes(token), 'the save file comes back')
  check(
    read('shared_prefs/tosijs-native.settings.xml').includes(token),
    'the settings come back'
  )
  check(
    !read('files/tosijs-downloads/download-check.bin').includes(token),
    'a download does not come back'
  )
  check(
    !read('shared_prefs/tosijs-native.xml').includes(token),
    'the remembered refusals do not come back'
  )
} finally {
  if (before && before !== local)
    adb(...s, 'shell', 'bmgr', 'transport', before)
  if (!wasEnabled) adb(...s, 'shell', 'bmgr', 'enable', 'false')
}

if (problems.length) {
  console.error(`✗ deviceBackup on Android: ${problems.length} failed`)
  process.exit(1)
}
console.log(
  '✓ deviceBackup on Android: a note, the save file and the settings come back; the rest stays behind'
)
