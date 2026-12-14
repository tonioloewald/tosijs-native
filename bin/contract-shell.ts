/*
  Runs an app's checks INSIDE a native shell: builds a debug shell for the app, launches it
  with TOSIJS_NATIVE_CONTRACT=1, and reads the report the page hands back (`debug.report`,
  printed by the shell). For the hello app the checks are the contract suite
  (`runShellContract`); an example app checks the shell it was built into (bin/examples.ts).
  A failed case, a missing report or a timeout is a failure, so a shell that never reports
  can't pass.
*/
import { join } from 'node:path'
import { PKG, stage, type App } from './app'
import { testStoreEnvironment } from './ios'

// A debug shell for an app: how to build it, and the command that launches it and ends
// when it exits, its stdout being the app's.
export type Shell = {
  name: string
  build: (app: App, web: string) => void | Promise<void>
  // `session` says which launch of a contract run this is (`first:<token>`, `second:<token>`)
  launch: (app: App, web: string, session: string) => string[]
  env?: (app: App, web: string) => Record<string, string>
}

// A shell's build command, run in its directory; exits on failure.
export function build(
  cmd: string[],
  cwd: string,
  env: Record<string, string> = {}
) {
  const result = Bun.spawnSync(cmd, {
    cwd,
    env: { ...process.env, ...env },
    stdout: 'inherit',
    stderr: 'inherit',
  })
  if (result.exitCode !== 0) process.exit(result.exitCode ?? 1)
}

// The debug shells that can be built for any app. (The Tauri shell embeds its page when it
// is compiled, for the hello app only: bin/contract-tauri.ts.)
export const SHELLS = {
  // macOS: the unbundled debug binary, pointed at the app's staged web build.
  swift: {
    name: 'swift',
    build: () => build(['swift', 'build'], join(PKG, 'shells/swift')),
    launch: () => [join(PKG, 'shells/swift/.build/debug/TosijsNativeShell')],
    env: (_app, web) => ({ TOSIJS_NATIVE_WEB: web }),
  },
  // The iOS Simulator. simctl passes SIMCTL_CHILD_* variables to the app without the
  // prefix; with the test store's environment, purchase cases run instead of being skipped.
  ios: (() => {
    let udid = ''
    return {
      name: 'ios',
      build: async (app) => {
        const { buildIosApp, simulator } = await import('./ios')
        const bundle = await buildIosApp(app, { debug: true })
        udid = simulator()
        Bun.spawnSync(['xcrun', 'simctl', 'install', udid, bundle])
        // Nobody is there to answer the location prompt: an app that declares location is
        // allowed it "while using" beforehand, and the device is put somewhere, so its
        // location cases go through CoreLocation for real.
        if (app.shell.capabilities.location != null) {
          Bun.spawnSync([
            'xcrun',
            'simctl',
            'privacy',
            udid,
            'grant',
            'location',
            app.id,
          ])
          Bun.spawnSync([
            'xcrun',
            'simctl',
            'location',
            udid,
            'set',
            '47.3769,8.5417',
          ])
        }
      },
      launch: (app) => [
        'xcrun',
        'simctl',
        'launch',
        '--console-pty',
        '--terminate-running-process',
        udid,
        app.id,
      ],
      env: () => ({
        SIMCTL_CHILD_TOSIJS_NATIVE_CONTRACT: '1',
        ...testStoreEnvironment(),
      }),
    } satisfies Shell
  })(),
  // Android: the launch step starts the app in contract mode and prints the report line it
  // reads from logcat.
  android: (() => {
    let serial = ''
    return {
      name: 'android (kotlin)',
      build: async (app) => {
        // Never a phone unless ANDROID_SERIAL names it: this installs, grants and writes (#5271).
        const { adb, emulatorTarget } = await import('./android')
        const { buildKotlinApk } = await import('./android-kotlin')
        const apk = await buildKotlinApk(app, { debug: true })
        serial = await emulatorTarget()
        adb('-s', serial, 'install', '-r', apk)
        // Nobody is there to answer the dialog, so an app that declares notifications is
        // allowed them beforehand and can schedule. Android 13 and later.
        if (app.shell.capabilities.notifications != null)
          adb(
            '-s',
            serial,
            'shell',
            'pm',
            'grant',
            app.androidId,
            'android.permission.POST_NOTIFICATIONS'
          )
        // Location likewise, and the device is put somewhere (an emulator only takes a fix
        // from the console: `emu geo fix`, longitude first).
        if (app.shell.capabilities.location != null) {
          for (const permission of [
            'ACCESS_COARSE_LOCATION',
            'ACCESS_FINE_LOCATION',
          ])
            adb(
              '-s',
              serial,
              'shell',
              'pm',
              'grant',
              app.androidId,
              `android.permission.${permission}`
            )
          if (serial.startsWith('emulator-'))
            adb('-s', serial, 'emu', 'geo', 'fix', '8.5417', '47.3769')
        }
      },
      launch: (app, _web, session) => [
        'bun',
        join(PKG, 'bin/hello-run.ts'),
        'android',
        'report',
        serial,
        app.androidId,
        session,
      ],
    } satisfies Shell
  })(),
} satisfies Record<string, Shell>

export type Report = { name: string; outcome: string; error?: string }[]

// Launches the built shell once and returns the report its page handed back, or null.
async function launchOnce(
  shell: Shell,
  app: App,
  web: string,
  session: string
): Promise<Report | null> {
  const running = Bun.spawn(shell.launch(app, web, session), {
    env: {
      ...process.env,
      TOSIJS_NATIVE_CONTRACT: '1',
      TOSIJS_NATIVE_SESSION: session,
      SIMCTL_CHILD_TOSIJS_NATIVE_SESSION: session,
      ...shell.env?.(app, web),
    },
    stdout: 'pipe',
    stderr: 'inherit',
  })
  const timeout = setTimeout(() => running.kill(), 60_000)
  const out = await new Response(running.stdout).text()
  await running.exited
  clearTimeout(timeout)
  const line = out
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l.startsWith('TOSIJS_NATIVE_CONTRACT_REPORT '))
  return line
    ? JSON.parse(line.slice('TOSIJS_NATIVE_CONTRACT_REPORT '.length))
    : null
}

// Builds the shell for the app, runs it, prints its report, and says whether it passed.
// With `relaunch`, the app is launched a second time to check what the first left on disk.
export async function runInShell(
  shell: Shell,
  app: App,
  { relaunch = false } = {}
): Promise<boolean> {
  const web = await stage(app)
  await shell.build(app, web)
  const token = crypto.randomUUID().slice(0, 8)
  const report: Report = []
  for (const phase of relaunch ? ['first', 'second'] : ['first']) {
    const got = await launchOnce(shell, app, web, `${phase}:${token}`)
    if (!got) {
      console.error(
        `🛑 the ${shell.name} shell exited without a report (${phase} launch)`
      )
      return false
    }
    report.push(...got)
  }
  for (const { name, outcome, error } of report) {
    const mark = outcome === 'passed' ? '✓' : outcome === 'skipped' ? '–' : '✗'
    console.log(`${mark} ${name}${error ? `: ${error}` : ''}`)
  }
  const count = (o: string) => report.filter((r) => r.outcome === o).length
  console.log(
    `${shell.name}: ${count('passed')} passed, ${count(
      'skipped'
    )} skipped, ${count('failed')} failed`
  )
  return count('failed') === 0
}

// The contract suite, in the hello app, in a shell.
export async function runShellContract(shell: Shell) {
  const { helloApp } = await import('./hello')
  const passed = await runInShell(shell, await helloApp(), { relaunch: true })
  process.exit(passed ? 0 : 1)
}
