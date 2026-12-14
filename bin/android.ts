/*
  The Tauri shell on Android, in the emulator (or a connected device). Superseded: the
  Android shell is shells/kotlin (`bun run android`, bin/android-kotlin.ts). This one is kept
  as the comparison it was measured against, and its helpers here (the SDK environment, adb,
  finding a device) serve both. It does not pass two of the window checks: see SHELLS.md.

    bun run android:tauri            # build, install and open the hello app
    bun run contract:android:tauri   # the same, running the contract inside it

  `tauri android build` drives Gradle, which calls back into the CLI through `bun tauri`
  (the `tauri` package script), so run it from this repo. The SDK, NDK and JDK are found
  here rather than in the shell profile: ANDROID_HOME (default ~/Library/Android/sdk), its
  newest NDK, and a JDK of 17 or later. Only arm64 is built: the emulator on Apple silicon
  and every current phone.

  An Android app inherits no environment and has no stdout, so contract mode is a
  `contract` marker file in the app's data directory (written with `adb shell run-as`,
  which works for debug builds), and the report comes back through logcat.
*/
import { cpSync, existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { PKG } from './app'

// Tauri turns the identifier's '-' into '_' for the Android package.
export const PACKAGE = 'net.tosijs.native_hello'
export const AVD = 'tosijs-android'
const SHELL = join(PKG, 'shells/tauri')
export const APK = join(
  SHELL,
  'gen/android/app/build/outputs/apk/universal/debug/app-universal-debug.apk'
)

const sdk = process.env.ANDROID_HOME ?? join(homedir(), 'Library/Android/sdk')
const newest = (dir: string) =>
  readdirSync(dir)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    .at(-1)!

// A JDK of 17 or later, from JAVA_HOME or macOS's java_home; undefined when there is none (or
// no java_home at all, on a machine that is not a Mac).
function javaHome(): string | undefined {
  if (process.env.JAVA_HOME) return process.env.JAVA_HOME
  try {
    const found = Bun.spawnSync(['/usr/libexec/java_home', '-v', '17+'])
    return found.exitCode === 0
      ? found.stdout.toString().trim() || undefined
      : undefined
  } catch {
    return undefined
  }
}

/*
  What an Android build needs here, and what is missing: the SDK (ANDROID_HOME, or Android
  Studio's default place) and a JDK of 17 or later. The one resolver both the build and
  `tosijs-native doctor` use, so doctor cannot call a machine ready that the build then fails
  on. No NDK: the Kotlin shell has no native code, and Android Studio installs none by default
  (0.5.0-rc.0's build demanded one, and crashed without it). Only the superseded Tauri build
  needs one (tauriAndroidEnv).
*/
export function androidSetup(): {
  env: Record<string, string>
  problems: string[]
} {
  const problems: string[] = []
  if (!existsSync(join(sdk, 'platform-tools/adb')))
    problems.push(
      `the Android SDK (${sdk}): install it with Android Studio, or set ANDROID_HOME`
    )
  const java = javaHome()
  if (!java) problems.push('a JDK, 17 or later: install one, or set JAVA_HOME')
  return {
    env: { ...process.env, ANDROID_HOME: sdk, JAVA_HOME: java ?? '' } as Record<
      string,
      string
    >,
    problems,
  }
}

export function androidEnv() {
  const { env, problems } = androidSetup()
  if (problems.length > 0)
    throw new Error(
      `tosijs-native: an Android build needs ${problems.join('; and ')}`
    )
  return env
}

// The Tauri Android build's environment: the Kotlin one's, and the newest NDK.
export function tauriAndroidEnv() {
  const env = androidEnv()
  const ndks = join(sdk, 'ndk')
  const ndk =
    process.env.NDK_HOME ??
    (existsSync(ndks) && readdirSync(ndks).length > 0
      ? join(ndks, newest(ndks))
      : undefined)
  if (!ndk)
    throw new Error(
      'tosijs-native: the Tauri Android build needs an NDK: add one in Android Studio (SDK Manager, SDK Tools, NDK), or set NDK_HOME'
    )
  return { ...env, NDK_HOME: ndk }
}

// The adb the scripts use: the SDK's, from ANDROID_HOME or its usual place.
export const adbPath = join(sdk, 'platform-tools/adb')
export const adb = (...args: string[]) => {
  const r = Bun.spawnSync([adbPath, ...args], {
    stdout: 'pipe',
    stderr: 'pipe',
  })
  if (r.exitCode !== 0)
    throw new Error(`adb ${args.join(' ')}\n${r.stdout}${r.stderr}`)
  return r.stdout.toString()
}

export function buildAndroidApk() {
  // gen/ is generated from tauri.conf.json and git-ignored, like every shell here.
  if (!existsSync(join(SHELL, 'gen/android'))) {
    const init = Bun.spawnSync(
      ['bun', 'run', 'tauri', 'android', 'init', '--ci'],
      {
        cwd: SHELL,
        env: tauriAndroidEnv(),
        stdout: 'inherit',
        stderr: 'inherit',
      }
    )
    if (init.exitCode !== 0) throw new Error('tauri android init failed')
  }
  // The launcher icons `bun run icons` made (tauri icon writes them to icons/android); copied
  // on every build so a regenerated gen/android keeps them.
  cpSync(
    join(SHELL, 'icons/android'),
    join(SHELL, 'gen/android/app/src/main/res'),
    {
      recursive: true,
    }
  )
  const r = Bun.spawnSync(
    [
      'bun',
      'run',
      'tauri',
      'android',
      'build',
      '--debug',
      '--target',
      'aarch64',
      '--apk',
    ],
    {
      cwd: SHELL,
      // The policy the shell's pages are served with, from the hello app's config.
      env: {
        ...tauriAndroidEnv(),
        TAURI_CONFIG: Bun.spawnSync(['bun', 'bin/tauri-config.ts'], {
          cwd: PKG,
        })
          .stdout.toString()
          .trim(),
      },
      stdout: 'inherit',
      stderr: 'inherit',
    }
  )
  if (r.exitCode !== 0 || !existsSync(APK))
    throw new Error('tauri android build failed')
}

/*
  The device a script that changes things on it may use: the one ANDROID_SERIAL names, else an
  emulator, never a phone unless it is named. device() takes a lone phone, which suits running an
  app; an app's screenshot script took the owner's phone that way and uninstalled its store install
  (board #5271). With no emulator attached it starts the AVD (saying so) and waits for an emulator
  alone: a phone that comes online meanwhile (one unauthorized or offline at first) is never taken,
  which device()'s wait would do (the 0.7.0 review).
*/
export async function emulatorTarget(): Promise<string> {
  return chooseEmulator(realEmulatorIo, 180)
}

// What choosing an emulator reads and does, given by a test to try it without devices.
export type EmulatorIo = {
  devices: () => string
  startAvd: () => void
  booted: (serial: string) => boolean
  sleep: (ms: number) => Promise<void>
  say: (line: string) => void
}

const realEmulatorIo: EmulatorIo = {
  devices: () => adb('devices'),
  startAvd: () =>
    Bun.spawn(
      [
        join(sdk, 'emulator/emulator'),
        '-avd',
        AVD,
        '-no-snapshot-save',
        '-no-boot-anim',
      ],
      { stdout: 'ignore', stderr: 'ignore' }
    ).unref(),
  booted: (serial) =>
    Bun.spawnSync([
      adbPath,
      '-s',
      serial,
      'shell',
      'getprop',
      'sys.boot_completed',
    ])
      .stdout.toString()
      .trim() === '1',
  sleep: (ms) => Bun.sleep(ms),
  say: (line) => console.error(line),
}

export async function chooseEmulator(
  io: EmulatorIo,
  seconds: number
): Promise<string> {
  if (process.env.ANDROID_SERIAL) return process.env.ANDROID_SERIAL
  const attached = () =>
    io
      .devices()
      .split('\n')
      .slice(1)
      .map((line) => line.trim().split(/\s+/))
      .filter(([serial, state]) => serial && state === 'device')
      .map(([serial]) => serial)
  const emulatorOf = (serials: string[]) =>
    serials.find((serial) => serial.startsWith('emulator-'))
  // One reading decides: an emulator, a phone alone (refused), or nothing (the AVD started).
  const now = attached()
  if (!emulatorOf(now)) {
    if (now.length > 0)
      throw new Error(
        `no emulator attached, only ${now.join(
          ', '
        )}: a phone is used only when ANDROID_SERIAL names it`
      )
    io.say(
      `android: starting the ${AVD} emulator (set ANDROID_SERIAL to use a device instead)`
    )
    io.startAvd()
  }
  for (let second = 0; second < seconds; second++) {
    const serial = emulatorOf(attached())
    if (serial && io.booted(serial)) return serial
    await io.sleep(1000)
  }
  throw new Error(
    `no emulator booted in ${seconds} s: is there an AVD named ${AVD}? Or set ANDROID_SERIAL to the device to use`
  )
}

// A booted device's serial: ANDROID_SERIAL if set, else a connected one, else the AVD
// booted in the background. With several attached and none named, an emulator: a phone
// plugged in to charge is never installed on, granted permissions or launched by surprise.
export async function device(): Promise<string> {
  if (process.env.ANDROID_SERIAL) return process.env.ANDROID_SERIAL
  const listed = () =>
    adb('devices')
      .split('\n')
      .slice(1)
      .map((l) => l.split('\t'))
      .filter(([, state]) => state === 'device')
      .map(([serial]) => serial)
  if (listed().length === 0) {
    Bun.spawn(
      [
        join(sdk, 'emulator/emulator'),
        '-avd',
        AVD,
        '-no-snapshot-save',
        '-no-boot-anim',
      ],
      {
        stdout: 'ignore',
        stderr: 'ignore',
      }
    ).unref()
  }
  for (let i = 0; i < 180; i++) {
    const attached = listed()
    const serial =
      attached.length > 1
        ? attached.find((name) => name.startsWith('emulator-'))
        : attached[0]
    if (attached.length > 1 && !serial)
      throw new Error(
        `several Android devices are attached (${attached.join(
          ', '
        )}) and none is an emulator: set ANDROID_SERIAL to the one to use`
      )
    if (serial) {
      const booted = Bun.spawnSync([
        adbPath,
        '-s',
        serial,
        'shell',
        'getprop',
        'sys.boot_completed',
      ])
      if (booted.stdout.toString().trim() === '1') {
        if (attached.length > 1)
          console.log(
            `android: using ${serial} (set ANDROID_SERIAL to use another of ${attached.join(
              ', '
            )})`
          )
        return serial
      }
    }
    await Bun.sleep(1000)
  }
  throw new Error(`no Android device: connect one, or create the "${AVD}" AVD`)
}

export const launch = (serial: string) =>
  adb(
    '-s',
    serial,
    'shell',
    'am',
    'start',
    '-W',
    '-n',
    `${PACKAGE}/.MainActivity`
  )

// The launch step of contract:android: start the app in contract mode and print the
// report line from logcat, then stop the app. It exits when the report arrives; the
// runner's timeout covers an app that never sends one.
export async function reportFromLogcat(serial: string) {
  const s = ['-s', serial]
  adb(...s, 'shell', 'am', 'force-stop', PACKAGE)
  adb(...s, 'logcat', '-c')
  adb(...s, 'shell', 'run-as', PACKAGE, 'touch', 'contract')
  const logcat = Bun.spawn(
    [adbPath, ...s, 'logcat', '-v', 'raw', '-s', 'tosijs-native:I'],
    {
      stdout: 'pipe',
    }
  )
  launch(serial)
  // A report is longer than one logcat entry, so it arrives in numbered parts.
  const decoder = new TextDecoder()
  const part = /^TOSIJS_NATIVE_CONTRACT_REPORT_PART (\d+)\/(\d+) (.*)$/
  let buffered = ''
  for await (const chunk of logcat.stdout) {
    buffered += decoder.decode(chunk, { stream: true })
    // Only whole lines: the last piece may be half a line.
    const parts = buffered
      .split('\n')
      .slice(0, -1)
      .map((l) => part.exec(l.trimEnd()))
      .filter((m) => m)
    if (parts.length > 0 && parts.length === Number(parts[0]![2])) {
      console.log(
        'TOSIJS_NATIVE_CONTRACT_REPORT ' + parts.map((m) => m![3]).join('')
      )
      break
    }
  }
  logcat.kill()
  adb(...s, 'shell', 'run-as', PACKAGE, 'rm', '-f', 'contract')
  adb(...s, 'shell', 'am', 'force-stop', PACKAGE)
}
