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
  launch: (app: App, web: string) => string[]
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
        const { adb } = await import('./android')
        const { buildKotlinApk, target } = await import('./android-kotlin')
        const apk = await buildKotlinApk(app, { debug: true })
        serial = await target()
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
      },
      launch: (app) => [
        'bun',
        join(PKG, 'bin/android-kotlin.ts'),
        'report',
        serial,
        app.androidId,
      ],
    } satisfies Shell
  })(),
} satisfies Record<string, Shell>

export type Report = { name: string; outcome: string; error?: string }[]

// Builds the shell for the app, runs it, prints its report, and says whether it passed.
export async function runInShell(shell: Shell, app: App): Promise<boolean> {
  const web = await stage(app)
  await shell.build(app, web)

  const running = Bun.spawn(shell.launch(app, web), {
    env: {
      ...process.env,
      TOSIJS_NATIVE_CONTRACT: '1',
      ...shell.env?.(app, web),
    },
    stdout: 'pipe',
    stderr: 'inherit',
  })
  const timeout = setTimeout(() => running.kill(), 60_000)
  const out = await new Response(running.stdout).text()
  const code = await running.exited
  clearTimeout(timeout)

  const line = out
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l.startsWith('TOSIJS_NATIVE_CONTRACT_REPORT '))
  if (!line) {
    console.error(`🛑 the ${shell.name} shell exited without a report`)
    return false
  }
  const report: Report = JSON.parse(
    line.slice('TOSIJS_NATIVE_CONTRACT_REPORT '.length)
  )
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
  return code === 0 && count('failed') === 0
}

// The contract suite, in the hello app, in a shell.
export async function runShellContract(shell: Shell) {
  const { helloApp } = await import('./hello')
  process.exit((await runInShell(shell, await helloApp())) ? 0 : 1)
}
