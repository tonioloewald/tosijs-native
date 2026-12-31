/*
  The Kotlin shell on Android (shells/kotlin): one activity around the system WebView, with
  no Tauri and no Rust. Any app, from its config (bin/app.ts); in the emulator, or on a
  connected device.

    bun run android              # build, install and open the hello app
    bun run android try share    # the same, pressing a hello-page button at launch
    bun run contract:android     # the same, running the contract inside it

  ANDROID_SERIAL picks the device; without it, the first one connected (or the AVD that
  bin/android.ts boots). The SDK and JDK are found as bin/android.ts finds them.

  Gradle is the wrapper in shells/kotlin: `gradlew` runs the Gradle named in
  gradle/wrapper/gradle-wrapper.properties, fetched from services.gradle.org and checked
  against the SHA-256 written there. It builds in the app's own work folder, so the package
  is only read. Gradle is given the app (shells/kotlin/app/build.gradle.kts has no
  defaults): its id with `_` for `-`, which Android requires and which is the id the Tauri
  Android app had, so a player who gets the other shell in an update keeps their saves (the
  save file is at the same path in the same shape).

  As in bin/android.ts, contract mode is a `contract` marker file in the app's data
  directory (written with `adb shell run-as`, which works for debug builds), and the
  report comes back through logcat.
*/
import { existsSync } from 'node:fs'
import { cp, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { PKG, fileName, stage, storeVersionCode, type App } from './app'
import { adb, androidEnv, device } from './android'
import { androidLaunch } from './launch'
import { appIcons } from './icons'

const SHELL = join(PKG, 'shells/kotlin')

export const activity = (app: App) =>
  `${app.androidId}/net.tosijs.shell.MainActivity`

export type AndroidOptions = {
  /** the bridge's debug.* methods, in a debuggable app */
  debug?: boolean
  /** run the shell's own tests (src/testBilling) instead of building; answers their report's folder */
  test?: boolean
  /** make only the debug build's manifest; answers its path */
  manifest?: boolean
  /** a release build is signed with this; without it, with the debug key */
  keystore?: { file: string; alias: string }
}

// Builds the app and returns what was built: the APK, and for a release build signed with a
// keystore the bundle a store takes (.aab) beside it.
export async function buildKotlinApk(
  app: App,
  {
    debug = false,
    keystore,
    test = false,
    manifest = false,
  }: AndroidOptions = {}
): Promise<string> {
  const staged = await stage(app)
  const icons = appIcons(app)
  const launch = await androidLaunch(app)
  const work = join(app.work, 'android')
  const kind = debug ? 'debug' : 'release'
  const r = Bun.spawnSync(
    [
      join(SHELL, 'gradlew'),
      '--project-dir',
      SHELL,
      '--project-cache-dir',
      join(work, 'gradle'),
      '--console=plain',
      ...(test
        ? ['testDebugUnitTest']
        : manifest
        ? ['processDebugManifest']
        : debug
        ? ['assembleDebug']
        : ['assembleRelease', 'bundleRelease']),
      `-Ptosijs.appId=${app.androidId}`,
      `-Ptosijs.appName=${app.name}`,
      `-Ptosijs.shortName=${app.shortName}`,
      `-Ptosijs.version=${app.version}`,
      // Signed for a store: a code that only goes up (Play refuses one it has had).
      `-Ptosijs.versionCode=${
        keystore ? storeVersionCode(new Date(), app.build) : app.build
      }`,
      `-Ptosijs.web=${staged}`,
      `-Ptosijs.icons=${icons.android}`,
      `-Ptosijs.launch=${launch}`,
      // Android's manifest can't tell a tablet apart; Android 16 lets one 600 dp and wider turn.
      `-Ptosijs.orientation=${app.orientation.phone}`,
      `-Ptosijs.buildDir=${work}`,
      `-Pkotlin.project.persistent.dir=${join(work, 'kotlin')}`,
      ...(keystore
        ? [
            `-Ptosijs.keystore=${keystore.file}`,
            `-Ptosijs.keyAlias=${keystore.alias}`,
          ]
        : []),
    ],
    { env: androidEnv(), stdout: 'pipe', stderr: 'pipe' }
  )
  const built = test
    ? join(work, 'app/test-results/testDebugUnitTest')
    : manifest
    ? join(
        work,
        'app/intermediates/merged_manifests/debug/processDebugManifest/AndroidManifest.xml'
      )
    : join(work, `app/outputs/apk/${kind}/app-${kind}.apk`)
  // Gradle is quiet unless it fails: then everything it said is the error.
  if (r.exitCode !== 0 || !existsSync(built))
    throw new Error(`gradlew failed (${kind})\n${r.stdout}${r.stderr}`)
  if (test || manifest) return built
  const out = join(app.out, 'android')
  const name = `${fileName(app.name)}-${app.version}${debug ? '-debug' : ''}`
  await mkdir(out, { recursive: true })
  await cp(built, join(out, `${name}.apk`))
  // The bundle only when it is signed for a store: one signed with the debug key is refused
  // there, and written under the same name it took the place of the one that would not be (an
  // install on a test device replaced the bundle for Google Play, 2026-12-08).
  if (!debug && keystore)
    await cp(
      join(work, 'app/outputs/bundle/release/app-release.aab'),
      join(out, `${name}.aab`)
    )
  return join(out, `${name}.apk`)
}

export const target = async () => process.env.ANDROID_SERIAL ?? (await device())

export const launch = (serial: string, id: string) =>
  adb(
    '-s',
    serial,
    'shell',
    'am',
    'start',
    '-W',
    '-n',
    `${id}/net.tosijs.shell.MainActivity`
  )

// The launch step of contract:android: start the app in contract mode and print the
// report line from logcat, then stop the app. A long report arrives in numbered parts (one
// logcat entry holds about 4000 bytes) and is joined here. It exits when the report is
// whole; the runner's timeout covers an app that never sends one.
export async function reportFromLogcat(
  serial: string,
  id: string,
  session = ''
) {
  const s = ['-s', serial]
  adb(...s, 'shell', 'am', 'force-stop', id)
  adb(...s, 'logcat', '-c')
  adb(...s, 'shell', 'run-as', id, 'rm', '-f', 'try')
  // The marker's content is which launch of a contract run this is (bin/contract-shell.ts).
  if (/^[a-z]+:[0-9a-f]+$/.test(session))
    adb(...s, 'shell', `run-as ${id} sh -c 'echo ${session} > contract'`)
  else adb(...s, 'shell', 'run-as', id, 'touch', 'contract')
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
  launch(serial, id)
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
  adb(...s, 'shell', 'run-as', id, 'rm', '-f', 'contract')
  adb(...s, 'shell', 'am', 'force-stop', id)
}

// Installs an APK on a device and opens the app there.
export async function launchOnDevice(apk: string, id: string) {
  const serial = await target()
  adb('-s', serial, 'install', '-r', apk)
  adb('-s', serial, 'shell', 'am', 'force-stop', id)
  launch(serial, id)
  return serial
}
