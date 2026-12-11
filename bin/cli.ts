#!/usr/bin/env bun
/*
  The `tosijs-native` command: builds an app's native shells from its config.

    tosijs-native build [--target <target>] [--dir <folder>] [--debug]
    tosijs-native run --target <ios|mac|android> [--dir <folder>] [--debug]
    tosijs-native upload --target ios --team <id> [--dir <folder>] [--internal]
                         [--api-key <file.p8> --api-key-id <id> --api-issuer <id>]
    tosijs-native doctor [--dir <folder>]

  The app is the folder holding `tosijs-native.config.ts` (the current one, or --dir) and
  the web build the config names. Build the web app first: this wraps what is there.
  Without --target, `build` makes every target the config lists that can be made here.

  What a build is signed with decides where it runs, and this command never looks for a
  credential: it uses only what it is told.
    ios      the Simulator. --device builds for a phone, signed when --identity, --profile
             and --team are given (or APPLE_SIGNING_IDENTITY, APPLE_PROVISIONING_PROFILE,
             APPLE_TEAM_ID). A profile whose App ID prefix is not the team's is refused:
             a store build could not install over that one. --legacy-prefix allows it, for
             an app that will never come from a store.
             --store --team <id> makes an archive for App Store Connect,
             signed ad hoc: Xcode signs it for the store as `upload` sends it.
    mac      ad hoc, which runs on this Mac. Signing for others is `bun run release`'s job.
    android  the debug key, which installs on a test device, unless --keystore and
             --key-alias are given (passwords in TOSIJS_KEYSTORE_PASSWORD and
             TOSIJS_KEY_PASSWORD).

  --debug builds the shell with its debug.* bridge methods, which let a page reset the
  shell's state: for this package's own checks, never for a build anyone else gets.

  `upload` is the one command that acts in an account: it makes a new store build and has
  Xcode sign it with the team's distribution certificate and send it to App Store Connect,
  using the Apple account Xcode is signed in to (Xcode makes the certificate and the App Store
  profile if the team has none). --internal keeps the build to internal TestFlight testing:
  App Store Connect will not take it to external testers or App Review. --api-key, with its
  id and issuer (or APP_STORE_CONNECT_API_KEY_PATH, APP_STORE_CONNECT_API_KEY_ID and
  APP_STORE_CONNECT_API_ISSUER_ID), has Xcode use an App
  Store Connect API key instead of its signed-in account; only the key's path is passed on.
*/
import { existsSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { loadApp, type App } from './app'

// Which shell makes each target. Decided by the spikes in PLAN.md, not chosen per app.
const BUILDERS: Record<string, string> = {
  ios: 'the Swift shell',
  mac: 'the Swift shell',
  'mac-direct': 'the Swift shell',
  android: 'the Kotlin shell',
}
const NOT_YET: Record<string, string> = {
  windows: 'the Windows shell is not built yet (#4245)',
  linux:
    'Linux builds only for the hello app so far (`bun run linux deb`, in this package)',
  steam: 'the Steam shell is not built yet (PLAN.md, spikes 1 and 2)',
}

type Flags = Record<string, string | true>

/*
  Each verb's flags: those that take a value, and switches, which take none. Anything else is
  refused, naming them: a misspelled switch was taken as a flag nobody read, so `upload
  --interal` sent a build that was meant for internal testing only on its way to the store
  (the 0.6.0 review). A switch given a value (`--internal=true`, `--internal yes`) is refused
  too, rather than read as off.
*/
const BUILD_FLAGS = {
  values: [
    'target',
    'dir',
    'identity',
    'profile',
    'team',
    'keystore',
    'key-alias',
  ],
  switches: ['debug', 'store', 'device', 'legacy-prefix'],
}
const VERB_FLAGS: Record<string, { values: string[]; switches: string[] }> = {
  build: BUILD_FLAGS,
  run: BUILD_FLAGS,
  upload: {
    values: ['target', 'dir', 'team', 'api-key', 'api-key-id', 'api-issuer'],
    switches: ['internal'],
  },
  doctor: { values: ['dir'], switches: [] },
}

export function parse(argv: string[]): { verb: string; flags: Flags } {
  const [verb = 'help', ...rest] = argv
  const flags: Flags = {}
  const known = VERB_FLAGS[verb]
  if (known == null) return { verb, flags }
  const valid = () =>
    [
      ...known.values.map((name) => `--${name} <value>`),
      ...known.switches.map((name) => `--${name}`),
    ].join(', ') || 'none'
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]
    if (!arg.startsWith('--')) throw new Error(`unexpected "${arg}"`)
    const [name, inline] = arg.slice(2).split('=', 2)
    if (known.switches.includes(name)) {
      const next = rest[i + 1]
      if (
        inline !== undefined ||
        (next !== undefined && !next.startsWith('--'))
      )
        throw new Error(
          `--${name} takes no value (${verb}'s flags: ${valid()})`
        )
      flags[name] = true
    } else if (known.values.includes(name)) {
      const value = inline ?? rest[i + 1]
      if (
        value === undefined ||
        value === '' ||
        (inline === undefined && value.startsWith('--'))
      )
        throw new Error(`--${name} needs a value`)
      flags[name] = value
      if (inline === undefined) i++
    } else
      throw new Error(`${verb} has no flag --${name} (its flags: ${valid()})`)
  }
  return { verb, flags }
}

const text = (flags: Flags, name: string, env?: string) => {
  const value = flags[name] ?? (env ? process.env[env] : undefined)
  return typeof value === 'string' && value !== '' ? value : undefined
}

// Builds one target and returns what was made, or null for a target with nothing to make.
async function build(
  app: App,
  target: string,
  flags: Flags
): Promise<string | null> {
  const debug = flags.debug === true
  if (target === 'web') return null
  if (flags.store === true && target !== 'ios')
    throw new Error(
      '--store makes an iOS archive only so far: give --target ios'
    )
  if (target === 'ios') {
    const { buildIosApp } = await import('./ios')
    const identity = text(flags, 'identity', 'APPLE_SIGNING_IDENTITY')
    const profile = text(flags, 'profile', 'APPLE_PROVISIONING_PROFILE')
    const team = text(flags, 'team', 'APPLE_TEAM_ID')
    const device = flags.device === true
    if (flags.store === true) {
      if (!team)
        throw new Error(
          'a store build needs the team it is for: --team <id> (or APPLE_TEAM_ID), from the Apple developer account'
        )
      return buildIosApp(app, { store: { team } })
    }
    const sign =
      device && identity && profile && team
        ? {
            identity,
            profile: resolve(profile),
            team,
            legacyPrefix: flags['legacy-prefix'] === true,
          }
        : undefined
    const bundle = await buildIosApp(app, { debug, device, sign })
    if (device && !sign)
      console.log(
        '  not signed, so it will not install: give --identity, --profile and --team'
      )
    return bundle
  }
  if (target === 'mac' || target === 'mac-direct') {
    const { buildMacApp } = await import('./mac')
    if (debug) throw new Error('--debug is not offered for a Mac app yet')
    return buildMacApp(app)
  }
  if (target === 'android') {
    const { buildKotlinApk } = await import('./android-kotlin')
    const file = text(flags, 'keystore', 'TOSIJS_KEYSTORE')
    const alias = text(flags, 'key-alias', 'TOSIJS_KEY_ALIAS')
    const keystore = file && alias ? { file: resolve(file), alias } : undefined
    const apk = await buildKotlinApk(app, { debug, keystore })
    if (!debug && !keystore)
      console.log(
        '  signed with the debug key: it installs on a test device, and a store refuses it'
      )
    return apk
  }
  throw new Error(NOT_YET[target] ?? `"${target}" is not a target`)
}

const shown = (path: string) => {
  const here = relative(process.cwd(), path)
  return here.startsWith('..') ? path : here
}

async function buildAll(app: App, flags: Flags) {
  const one = text(flags, 'target')
  const targets: string[] = one ? [one] : app.config.targets
  if (app.placeholderIcon)
    console.log('no icon in the config: using a placeholder (icon: "icon.svg")')
  let failed = false
  for (const target of targets) {
    if (!one && NOT_YET[target]) {
      console.log(`– ${target}: ${NOT_YET[target]}`)
      continue
    }
    if (target === 'web') {
      if (one) console.log('– web: the web build is the app; nothing to make')
      continue
    }
    console.log(`${target}: ${app.name} ${app.version}, ${BUILDERS[target]}…`)
    try {
      const made = await build(app, target, flags)
      if (made) console.log(`✓ ${target}: ${shown(made)}`)
    } catch (error) {
      failed = true
      console.error(`✗ ${target}: ${(error as Error).message}`)
      // One target given: nothing else to carry on with.
      if (one) break
    }
  }
  return !failed
}

async function runApp(app: App, flags: Flags) {
  const target = text(flags, 'target')
  if (!target) throw new Error('run needs --target ios, mac or android')
  const made = await build(app, target, flags)
  if (target === 'ios') {
    if (flags.device)
      throw new Error('run opens the Simulator: leave --device out')
    const { launchInSimulator } = await import('./ios')
    const udid = launchInSimulator(made!, app.id)
    console.log(`${app.name} is open in simulator ${udid}`)
  } else if (target === 'mac' || target === 'mac-direct') {
    Bun.spawnSync(['open', made!])
    console.log(`${app.name} is open (${shown(made!)})`)
  } else if (target === 'android') {
    const { launchOnDevice } = await import('./android-kotlin')
    console.log(
      `${app.name} is open on ${await launchOnDevice(made!, app.androidId)}`
    )
  } else throw new Error(`run does not know how to open "${target}"`)
}

// A new store build, uploaded to App Store Connect by Xcode, in the developer's account.
async function upload(app: App, flags: Flags) {
  const target = text(flags, 'target')
  if (target !== 'ios')
    throw new Error(
      target
        ? `upload sends iOS apps only so far, not ${target}`
        : 'upload needs --target ios'
    )
  const team = text(flags, 'team', 'APPLE_TEAM_ID')
  if (!team)
    throw new Error(
      'upload needs the team it is for: --team <id> (or APPLE_TEAM_ID), from the Apple developer account'
    )
  const internal = flags.internal === true
  const keyFile = text(flags, 'api-key', 'APP_STORE_CONNECT_API_KEY_PATH')
  const keyId = text(flags, 'api-key-id', 'APP_STORE_CONNECT_API_KEY_ID')
  const issuer = text(flags, 'api-issuer', 'APP_STORE_CONNECT_API_ISSUER_ID')
  const parts = [
    ['--api-key <file.p8>', 'APP_STORE_CONNECT_API_KEY_PATH', keyFile],
    ['--api-key-id', 'APP_STORE_CONNECT_API_KEY_ID', keyId],
    ['--api-issuer', 'APP_STORE_CONNECT_API_ISSUER_ID', issuer],
  ]
  const missing = parts.filter(([, , value]) => !value)
  if (missing.length > 0 && missing.length < 3)
    throw new Error(
      'an App Store Connect API key needs all three; missing ' +
        missing.map(([flag, env]) => `${flag} (or ${env})`).join(' and ')
    )
  if (keyFile && !existsSync(resolve(keyFile)))
    throw new Error(`no API key file at ${resolve(keyFile)}`)
  const key =
    keyFile && keyId && issuer
      ? { file: resolve(keyFile), id: keyId, issuer }
      : undefined
  const { buildIosApp, iCloudContainer, uploadIosArchive } = await import(
    './ios'
  )
  // Always a new build: never an archive left from before, which could hold an older web build.
  console.log(`ios: ${app.name} ${app.version}, a store build…`)
  const archive = await buildIosApp(app, { store: { team } })
  const build = Bun.spawnSync([
    '/usr/libexec/PlistBuddy',
    '-c',
    'Print :ApplicationProperties:CFBundleVersion',
    join(archive, 'Info.plist'),
  ])
    .stdout.toString()
    .trim()
  console.log(
    `✓ ${shown(archive)} (build ${build})\ninternal TestFlight only: ${
      internal ? 'yes' : 'no'
    }\nXcode signs it for the App Store and uploads it…`
  )
  const status = uploadIosArchive(archive, team, { internal, key })
  if (status !== 0)
    throw new Error(
      `Xcode's upload failed (exit ${status}): its output is above` +
        // The one step signing can't take for an app (found 2026-12-07: "doesn't support the
        // iCloud.<id> iCloud Container"): the container has to exist on the account first.
        (app.shell.capabilities.cloudFiles === true
          ? `. The app declares cloudFiles: if Xcode said the profile doesn't support the iCloud container, ` +
            `the account holder makes it once (developer.apple.com, Certificates, Identifiers & Profiles: ` +
            `Identifiers, iCloud Containers, + , ${iCloudContainer(
              app.id
            )}), then turns on iCloud for the ` +
            `App ID ${app.id} with that container (CloudKit, which includes iCloud Documents), and uploads again. ` +
            `Signing with an API key cannot make the container itself.`
          : '')
    )
  console.log(
    `✓ uploaded ${app.name} ${app.version} (${build}). App Store Connect processes it before TestFlight offers it (minutes; an email says when).`
  )
}

// What this machine has, for the targets the app lists (all of them with no app). It
// looks at tools only: never at a keychain, a profile or a key.
async function doctor(flags: Flags) {
  let targets = Object.keys(BUILDERS)
  try {
    targets = (await loadApp(text(flags, 'dir') ?? '.')).config.targets
  } catch {
    console.log('(no app here: checking for every target)')
  }
  // A tool that is not there answers as a failed one (Bun throws for a missing executable:
  // doctor crashed on Linux, where there is no xcode-select).
  const has = (cmd: string[]) => {
    try {
      return Bun.spawnSync(cmd, { stdout: 'pipe', stderr: 'pipe' })
    } catch {
      return { exitCode: 127, stdout: Buffer.from('') }
    }
  }
  const lines: [boolean, string][] = []
  const check = (ok: boolean, what: string, fix: string) =>
    lines.push([ok, ok ? what : `${what}: ${fix}`])

  // As numbers: as strings, 1.10 is older than 1.3.
  const [major, minor] = Bun.version.split('.').map(Number)
  check(
    major > 1 || (major === 1 && minor >= 3),
    `bun ${Bun.version}`,
    'tosijs-native needs Bun 1.3 or later'
  )
  const apple = targets.filter((t) => ['ios', 'mac', 'mac-direct'].includes(t))
  if (apple.length > 0 && process.platform !== 'darwin') {
    lines.push([
      false,
      `${apple.join(', ')}: built on macOS, with Xcode (this is ${
        process.platform
      })`,
    ])
  } else if (apple.length > 0) {
    const xcode = has(['xcode-select', '-p'])
    check(
      xcode.exitCode === 0 && xcode.stdout.toString().includes('Xcode'),
      'Xcode',
      'install Xcode and run `sudo xcode-select -s /Applications/Xcode.app`'
    )
    check(
      has(['xcrun', '--find', 'actool']).exitCode === 0,
      'actool (app icons)',
      'it comes with Xcode, not with the command line tools alone'
    )
  }
  if (targets.includes('ios')) {
    const runtimes = has(['xcrun', 'simctl', 'list', 'runtimes'])
    check(
      /iOS \d/.test(runtimes.stdout.toString()),
      'an iOS Simulator runtime',
      'add one in Xcode, Settings, Components'
    )
  }
  if (targets.includes('android')) {
    // The build's own resolver, so doctor says what the build will find (bin/android.ts).
    const { androidSetup } = await import('./android')
    const { env, problems } = androidSetup()
    if (problems.length === 0)
      lines.push([
        true,
        `the Android SDK (${env.ANDROID_HOME}) and a JDK (${env.JAVA_HOME})`,
      ])
    for (const problem of problems) lines.push([false, problem])
  }
  for (const target of targets)
    if (NOT_YET[target]) lines.push([false, `${target}: ${NOT_YET[target]}`])
  for (const [ok, line] of lines) console.log(`${ok ? '✓' : '✗'} ${line}`)
  return lines.every(([ok]) => ok)
}

const USAGE = `tosijs-native build [--target <target>] [--dir <folder>]
tosijs-native run --target <ios|mac|android> [--dir <folder>]
tosijs-native upload --target ios --team <id> [--dir <folder>] [--internal]
                     [--api-key <file.p8> --api-key-id <id> --api-issuer <id>]
tosijs-native doctor [--dir <folder>]

Run in the folder holding tosijs-native.config.ts, after building the web app.
Builds go to native/ beside the config.`

// Run as the command (not imported, as bin/cli.test.ts imports parse).
if (import.meta.main)
  try {
    const { verb, flags } = parse(process.argv.slice(2))
    if (verb === 'build') {
      const ok = await buildAll(await loadApp(text(flags, 'dir') ?? '.'), flags)
      process.exit(ok ? 0 : 1)
    } else if (verb === 'run') {
      await runApp(await loadApp(text(flags, 'dir') ?? '.'), flags)
    } else if (verb === 'upload') {
      await upload(await loadApp(text(flags, 'dir') ?? '.'), flags)
    } else if (verb === 'doctor') {
      process.exit((await doctor(flags)) ? 0 : 1)
    } else {
      console.log(USAGE)
      process.exit(verb === 'help' || verb === '--help' ? 0 : 2)
    }
  } catch (error) {
    console.error(`tosijs-native: ${(error as Error).message}`)
    process.exit(1)
  }
