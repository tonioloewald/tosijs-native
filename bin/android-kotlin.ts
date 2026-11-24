/*
  The Kotlin shell on Android (shells/kotlin): one activity around the system WebView, with
  no Tauri and no Rust. In the emulator, or on a connected device.

    bun run android:kotlin              # build, install and open the hello app
    bun run android:kotlin try share    # the same, pressing a hello-page button at launch
    bun run contract:android:kotlin     # the same, running the contract inside it

  ANDROID_SERIAL picks the device; without it, the first one connected (or the AVD that
  bin/android.ts boots). The SDK and JDK are found as bin/android.ts finds them.

  Gradle is the wrapper in shells/kotlin: `gradlew` runs the Gradle named in
  gradle/wrapper/gradle-wrapper.properties, fetched from services.gradle.org and checked
  against the SHA-256 written there.

  This file is the one place the app's id, name and version are written down; Gradle is
  given them (shells/kotlin/app/build.gradle.kts has no defaults). The id is the Tauri
  Android app's, and the save file is at the same path in the same shape, so a player who
  gets the other shell in an update keeps their saves.

  As in bin/android.ts, contract mode is a `contract` marker file in the app's data
  directory (written with `adb shell run-as`, which works for debug builds), and the
  report comes back through logcat.
*/
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { PACKAGE, adb, androidEnv, device } from './android'
import { buildHello } from './hello'

const SHELL = resolve('shells/kotlin')
const version: string = JSON.parse(readFileSync('package.json', 'utf8')).version
const [major, minor, patch] = version.split(/[.+-]/).map(Number)

export const APP = {
  id: PACKAGE,
  name: 'tosijs-native hello',
  version,
  // What Tauri derives from the version, so an install over the Tauri app never goes down.
  versionCode: major * 1_000_000 + minor * 1000 + patch,
  activity: `${PACKAGE}/net.tosijs.shell.MainActivity`,
}
export const APK = join(SHELL, 'app/build/outputs/apk/debug/app-debug.apk')

// `assembleDebug`, or `assembleRelease` for the unsigned release APK.
export function buildKotlinApk(task = 'assembleDebug') {
  const r = Bun.spawnSync(
    [
      join(SHELL, 'gradlew'),
      '--project-dir',
      SHELL,
      task,
      `-Ptosijs.appId=${APP.id}`,
      `-Ptosijs.appName=${APP.name}`,
      `-Ptosijs.version=${APP.version}`,
      `-Ptosijs.versionCode=${APP.versionCode}`,
      `-Ptosijs.web=${resolve('shells/hello/dist')}`,
    ],
    { env: androidEnv(), stdout: 'inherit', stderr: 'inherit' }
  )
  if (r.exitCode !== 0 || (task === 'assembleDebug' && !existsSync(APK)))
    throw new Error(`gradlew ${task} failed`)
}

export const target = async () => process.env.ANDROID_SERIAL ?? (await device())

export const launch = (serial: string) =>
  adb('-s', serial, 'shell', 'am', 'start', '-W', '-n', APP.activity)

// The launch step of contract:android:kotlin: start the app in contract mode and print the
// report line from logcat, then stop the app. A long report arrives in numbered parts (one
// logcat entry holds about 4000 bytes) and is joined here. It exits when the report is
// whole; the runner's timeout covers an app that never sends one.
export async function reportFromLogcat(serial: string) {
  const s = ['-s', serial]
  adb(...s, 'shell', 'am', 'force-stop', APP.id)
  adb(...s, 'logcat', '-c')
  adb(...s, 'shell', 'run-as', APP.id, 'rm', '-f', 'try')
  adb(...s, 'shell', 'run-as', APP.id, 'touch', 'contract')
  const logcat = Bun.spawn(
    [
      join(androidEnv().ANDROID_HOME, 'platform-tools/adb'),
      ...s,
      'logcat',
      '-v',
      'raw',
      '-s',
      'tosijs-native:I',
    ],
    { stdout: 'pipe' }
  )
  launch(serial)
  const decoder = new TextDecoder()
  const whole = 'TOSIJS_NATIVE_CONTRACT_REPORT '
  const part = /^TOSIJS_NATIVE_CONTRACT_REPORT_PART (\d+)\/(\d+) (.*)$/
  let buffered = ''
  let report = ''
  for await (const chunk of logcat.stdout) {
    buffered += decoder.decode(chunk, { stream: true })
    // Only whole lines: the last piece may be half a line.
    const lines = buffered.split('\n').slice(0, -1)
    const line = lines.find((l) => l.startsWith(whole))
    if (line) report = line.trim()
    const parts = lines.map((l) => part.exec(l.trimEnd())).filter((m) => m)
    if (parts.length > 0 && parts.length === Number(parts[0]![2])) {
      report = whole + parts.map((m) => m![3]).join('')
    }
    if (report) break
  }
  logcat.kill()
  if (report) console.log(report)
  adb(...s, 'shell', 'run-as', APP.id, 'rm', '-f', 'contract')
  adb(...s, 'shell', 'am', 'force-stop', APP.id)
}

if (import.meta.main) {
  const [verb, value] = process.argv.slice(2)
  if (verb === 'report') {
    await reportFromLogcat(value)
  } else {
    await buildHello()
    buildKotlinApk()
    const serial = await target()
    const s = ['-s', serial]
    adb(...s, 'install', '-r', APK)
    adb(...s, 'shell', 'am', 'force-stop', APP.id)
    // Not a contract run, whatever an interrupted one left behind.
    adb(...s, 'shell', 'run-as', APP.id, 'rm', '-f', 'contract', 'try')
    if (verb === 'try' && /^[a-z-]+$/.test(value ?? '')) {
      adb(...s, 'shell', `run-as ${APP.id} sh -c 'echo ${value} > try'`)
    }
    launch(serial)
    console.log(`launched ${APP.id} (Kotlin shell) on ${serial}`)
  }
}
