#!/usr/bin/env bun
/*
  The package as an adopter gets it: installs a tarball into a new app outside this repo and
  builds that app's Mac, iOS (Simulator) and Android shells with the installed `tosijs-native`
  command. Tier 0 checks the
  package's shape; this checks it works: a script the command imports but the package leaves
  out, a shell file missing from `files`, or a dependency only this repo has, fails here.

    SMOKE_TARBALL=tosijs-native-<version>.tgz bun bin/smoke-consumer.ts
    bun bin/smoke-consumer.ts <tarball>       (or pack this tree first: npm pack)

  Run by the practices' publish-smoke tool as `test-consumer` (it prints the tarball's path, as
  that tool requires). It needs Xcode (the Mac and Simulator builds) and the Android SDK; a
  target this machine cannot build is reported as skipped, never as passed.
*/
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const given = process.env.SMOKE_TARBALL ?? process.argv[2]
if (!given || !existsSync(given)) {
  console.error(
    `usage: SMOKE_TARBALL=<tarball> bun bin/smoke-consumer.ts (got ${
      given ?? 'nothing'
    })`
  )
  process.exit(2)
}
const tarball = resolve(given)
console.log(`smoke-consumer: ${tarball}`)

const app = mkdtempSync(join(tmpdir(), 'tosijs-native-smoke-'))
const step = (
  what: string,
  command: string[],
  env?: Record<string, string>
) => {
  const result = Bun.spawnSync(command, {
    cwd: app,
    stdout: 'pipe',
    stderr: 'pipe',
    env: env ? { ...process.env, ...env } : undefined,
  })
  if (result.exitCode !== 0) {
    console.error(`✗ ${what}\n${result.stdout}${result.stderr}`)
    console.error(`(the app is left in ${app})`)
    process.exit(1)
  }
  console.log(`✓ ${what}`)
  return String(result.stdout)
}

// A small app: a config, an icon, and a web build of one page.
writeFileSync(
  join(app, 'package.json'),
  JSON.stringify({ name: 'smoke-app', private: true, type: 'module' }, null, 2)
)
writeFileSync(
  join(app, 'tosijs-native.config.ts'),
  `import { defineConfig } from 'tosijs-native'

export default defineConfig({
  appId: 'net.tosijs.smoke-app',
  name: 'Smoke App',
  version: '1.0.0',
  // What sells and what Siri asks have sources of their own, which the package must carry.
  products: [{ id: 'smoke_pro', grants: ['pro'] }],
  achievements: [],
  targets: ['web', 'mac-direct', 'ios', 'android'],
  capabilities: {
    backgroundAudio: true,
    library: 'podcasts',
    siri: 'So you can ask for a show by name.',
  },
  icon: { square: 'icon.svg', background: '#1d3557' },
})
`
)
writeFileSync(
  join(app, 'icon.svg'),
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle cx="50" cy="50" r="30" fill="#f1faee"/></svg>'
)
mkdirSync(join(app, 'dist'))
writeFileSync(
  join(app, 'dist/index.html'),
  '<!doctype html><title>Smoke App</title><p>Hello from the package.</p>'
)

try {
  step('installs from the tarball', ['bun', 'add', tarball])
  // doctor answers, whether or not this machine has everything (a ✗ is an answer; a crash
  // is not).
  const doctor = Bun.spawnSync(['bunx', 'tosijs-native', 'doctor'], {
    cwd: app,
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const said = `${doctor.stdout}${doctor.stderr}`
  if (![0, 1].includes(doctor.exitCode ?? -1) || !/[✓✗] /.test(said)) {
    console.error(
      `✗ the installed command answers\n${said}\n(the app is left in ${app})`
    )
    process.exit(1)
  }
  console.log('✓ the installed command answers')
  // What each target leaves, as the command names it.
  // The Mac and iOS builds need Xcode, so macOS: elsewhere (CI's Linux runners) they are
  // skipped and say so. The release machine runs all three before it tags.
  const apple = () =>
    process.platform === 'darwin'
      ? undefined
      : 'Mac and iOS apps are built on macOS'
  const made: [string, string, () => string | undefined][] = [
    ['mac', 'native/mac/Smoke App.app/Contents/Info.plist', apple],
    ['ios', 'native/ios-simulator/Smoke App.app/Info.plist', apple],
    [
      'android',
      'native/android/Smoke App-1.0.0.apk',
      // Android's icons and launch image are drawn with macOS tools as well.
      () =>
        process.platform !== 'darwin'
          ? 'Android apps are built on macOS for now (icons and launch image use its tools)'
          : process.env.ANDROID_HOME ||
            existsSync(join(process.env.HOME ?? '', 'Library/Android/sdk'))
          ? undefined
          : 'no Android SDK on this machine',
    ],
  ]
  // Android builds against this machine's SDK as Android Studio installs it, with no NDK: a
  // view of it without ndk/ (0.5.0-rc.0 needed one it never used, which a machine that has
  // one could not see).
  const sdk =
    process.env.ANDROID_HOME ??
    join(process.env.HOME ?? '', 'Library/Android/sdk')
  const bare = join(app, 'sdk-without-ndk')
  if (existsSync(sdk)) {
    mkdirSync(bare)
    for (const name of readdirSync(sdk))
      if (!name.startsWith('ndk'))
        symlinkSync(join(sdk, name), join(bare, name))
  }
  const envFor: Record<string, Record<string, string>> = {
    // With no Gradle daemon: one left running remembers this SDK, and broke this repo's own next
    // build once the folder had gone (2026-12-29).
    android: {
      ANDROID_HOME: bare,
      GRADLE_OPTS: '-Dorg.gradle.daemon=false',
    },
  }
  let skipped = 0
  for (const [target, file, unavailable] of made) {
    const why = unavailable()
    if (why) {
      console.log(`– ${target}: skipped (${why})`)
      skipped++
      continue
    }
    const built = step(
      `the installed command builds the ${target} app${
        target === 'android' ? ' (on an SDK with no NDK)' : ''
      }`,
      ['bunx', 'tosijs-native', 'build', '--target', target],
      envFor[target]
    )
    if (!existsSync(join(app, file))) throw new Error(`no ${file}:\n${built}`)
  }
  rmSync(app, { recursive: true, force: true })
  if (skipped > 0) console.log(`smoke-consumer: ${skipped} target(s) skipped`)
  console.log('smoke-consumer: passed')
} catch (error) {
  console.error(`✗ ${(error as Error).message}\n(the app is left in ${app})`)
  process.exit(1)
}
