#!/usr/bin/env bun
/*
  The `tosijs-native` command: builds an app's native shells from its config.

    tosijs-native build [--target <target>] [--dir <folder>] [--debug]
    tosijs-native run --target <ios|mac|android> [--dir <folder>] [--debug]
    tosijs-native upload --target ios --team <id> [--dir <folder>] [--internal]
                         [--api-key <file.p8> --api-key-id <id> --api-issuer <id>]
                         [--unreviewed "<why>"]
    tosijs-native upload --target android --keystore <file> --key-alias <alias>
                         --api-key <service-account.json> [--track internal|closed|open]
                         [--notes <file>] [--dir <folder>]
    tosijs-native status --target android --api-key <service-account.json> [--dir <folder>]
    tosijs-native reviewed --tier <always-on|pre-minor|store> --report <file> [--dir <folder>]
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

  For Android, `upload` makes a new bundle signed with the upload key (--keystore and
  --key-alias, passwords in TOSIJS_KEYSTORE_PASSWORD and TOSIJS_KEY_PASSWORD) and sends it to
  a Google Play testing track (--track: internal, the default; closed; open) as the release
  "<version> (<version code>)", rolled out to that track's testers, with the notes in --notes
  (the Play Console's pasted form, `<en-US>…</en-US>` a language, or plain text). --api-key (or
  GOOGLE_PLAY_API_KEY_PATH) is a Google Cloud service account's JSON key, which the Play Console
  has given "Release apps to testing tracks" for the app (bin/play.ts). Production is never
  sent: that is the account holder's step in the Play Console. Play takes a new app's first
  bundle only through the Play Console's website. `status` lists what each of the app's tracks
  holds, reading only.

  `upload` sends only a tree a pre-release review covers (./reviewed.ts): a tester upload needs an
  always-on review, a store build a pre-minor one, recorded by `reviewed` once the review's
  majors are fixed. --unreviewed "<why>" sends anyway, and logs why.
*/
import { existsSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { loadApp, type App } from './app'
import {
  RECORD_FILE,
  UNREVIEWED_LOG,
  headOf,
  logUnreviewed,
  recordReview,
  reviewProblem,
  WEB_BUILD_NOTE,
  type Upload,
} from './reviewed'

// Which shell makes each target. Decided by the spikes in PLAN.md, not chosen per app.
const BUILDERS: Record<string, string> = Object.assign(Object.create(null), {
  ios: 'the Swift shell',
  mac: 'the Swift shell',
  'mac-direct': 'the Swift shell',
  android: 'the Kotlin shell',
})
const NOT_YET: Record<string, string> = Object.assign(Object.create(null), {
  windows: 'the Windows shell is not built yet (#4245)',
  linux:
    'Linux builds only for the hello app so far (`bun run linux deb`, in this package)',
  steam: 'the Steam shell is not built yet (PLAN.md, spikes 1 and 2)',
})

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
const VERB_FLAGS: Record<string, { values: string[]; switches: string[] }> =
  Object.assign(Object.create(null), {
    build: BUILD_FLAGS,
    run: BUILD_FLAGS,
    upload: {
      values: [
        'target',
        'dir',
        'team',
        'api-key',
        'api-key-id',
        'api-issuer',
        'keystore',
        'key-alias',
        'track',
        'notes',
        'unreviewed',
      ],
      switches: ['internal'],
    },
    reviewed: { values: ['dir', 'tier', 'report'], switches: [] },
    status: { values: ['target', 'dir', 'api-key'], switches: [] },
    doctor: { values: ['dir'], switches: [] },
  })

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

// Flags that belong to the other store: refused by name, rather than read by nobody.
function onlyFor(flags: Flags, target: string, names: string[], why: string) {
  const given = names.filter((name) => flags[name] !== undefined)
  if (given.length > 0)
    throw new Error(
      `${given
        .map((name) => `--${name}`)
        .join(', ')}: not for ${target} (${why})`
    )
}

/*
  What upload's flags alone can refuse, checked before the app is loaded: the target, the other
  store's flags, Play's track. Checked after, a mistyped track waited through a library build,
  and an app whose web build wasn't there yet hid the refusal behind that (the 0.7.0 review; it
  failed the publish dry run on a fresh checkout).
*/
export function checkUpload(flags: Flags): void {
  const target = text(flags, 'target')
  if (target === 'android') {
    onlyFor(
      flags,
      'android',
      ['team', 'api-key-id', 'api-issuer', 'internal'],
      "they are App Store Connect's; on Google Play --track says who gets the build"
    )
    const asked = text(flags, 'track') ?? 'internal'
    if (!TRACK_NAMES[asked])
      throw new Error(
        asked === 'production'
          ? 'upload sends to testing tracks only: production is released by the account holder, in the Play Console'
          : `--track ${asked}: Play's testing tracks are internal, closed and open`
      )
    return
  }
  if (target !== 'ios')
    throw new Error(
      target
        ? `upload sends iOS and Android apps only so far, not ${target}`
        : 'upload needs --target ios or --target android'
    )
  onlyFor(
    flags,
    'ios',
    ['keystore', 'key-alias', 'track', 'notes'],
    "they are Google Play's"
  )
}

/*
  A review covers what goes up (./reviewed.ts, board #5682): a tester upload (iOS --internal, Play's
  internal track) needs an always-on review; what a store reviews (iOS without --internal, Play's
  closed and open tracks, whose bundle can be promoted to production) a pre-minor one. Refused, before anything is built, unless --unreviewed says
  why, which is logged. Answers what to call as the build is about to go.
*/
function requireReview(app: App, kind: Upload, flags: Flags): () => void {
  const problem = reviewProblem(app.dir, kind, app.web)
  if (problem == null) {
    console.log(`✓ reviewed (${WEB_BUILD_NOTE})`)
    return () => {}
  }
  const reason = text(flags, 'unreviewed')
  if (!reason)
    throw new Error(
      `upload refused: ${problem}. To send it anyway: --unreviewed "<why>", logged in ${UNREVIEWED_LOG}`
    )
  console.warn(
    `⚠ no review covers it, and it will be sent all the same: ${reason}`
  )
  const head = headOf(app.dir)
  // Logged just before it goes: a build that failed sent nothing, and one whose answer was lost on the
  // way back may have gone (the 0.13.0 review).
  return () => {
    const file = logUnreviewed(app.dir, kind, reason, problem, new Date(), head)
    console.warn(
      `⚠ sending it with no review covering it: logged in ${
        relative(process.cwd(), file) || file
      } (commit it)`
    )
  }
}

// A new store build, uploaded in the developer's account: to App Store Connect by Xcode, or
// to a Google Play testing track through Play's API.
async function upload(app: App, flags: Flags) {
  checkUpload(flags)
  const android = text(flags, 'target') === 'android'
  const sending = requireReview(
    app,
    (android && (text(flags, 'track') ?? 'internal') === 'internal') ||
      flags.internal === true
      ? 'tester'
      : 'store',
    flags
  )
  await (android
    ? uploadAndroid(app, flags, sending)
    : uploadApple(app, flags, sending))
}

async function uploadApple(app: App, flags: Flags, sending: () => void) {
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
  const { askableHint, buildIosApp, iCloudContainer, uploadIosArchive } =
    await import('./ios')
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
  sending()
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
            `Signing with an API key cannot make the container itself`
          : '') +
        askableHint(app.shell.capabilities)
    )
  console.log(
    `✓ uploaded ${app.name} ${app.version} (${build}). App Store Connect processes it before TestFlight offers it (minutes; an email says when).`
  )
}

// Play's track for --track, by Play's name or the Play Console's.
const TRACK_NAMES: Record<string, string> = Object.assign(Object.create(null), {
  internal: 'internal',
  closed: 'alpha',
  alpha: 'alpha',
  open: 'beta',
  beta: 'beta',
})

function playKeyFile(flags: Flags, verb: string) {
  const file = text(flags, 'api-key', 'GOOGLE_PLAY_API_KEY_PATH')
  if (!file)
    throw new Error(
      `${verb} --target android needs Google Play's API key: --api-key <service-account.json> (or GOOGLE_PLAY_API_KEY_PATH), ` +
        "a Google Cloud service account's JSON key that the Play Console has given the app's permissions (bin/play.ts)"
    )
  return resolve(file)
}

async function uploadAndroid(app: App, flags: Flags, sending: () => void) {
  // Its flags were checked by checkUpload, before the app was loaded.
  const track = TRACK_NAMES[text(flags, 'track') ?? 'internal']
  const keystoreFile = text(flags, 'keystore', 'TOSIJS_KEYSTORE')
  const alias = text(flags, 'key-alias', 'TOSIJS_KEY_ALIAS')
  if (!keystoreFile || !alias)
    throw new Error(
      'upload --target android needs the upload key: --keystore <file> and --key-alias <alias> ' +
        '(passwords in TOSIJS_KEYSTORE_PASSWORD and TOSIJS_KEY_PASSWORD): Play refuses a bundle signed with the debug key'
    )
  const play = await import('./play')
  const notesFile = text(flags, 'notes')
  if (notesFile && !existsSync(resolve(notesFile)))
    throw new Error(`no release notes at ${resolve(notesFile)}`)
  // Read before the build, so a mistake in them costs no build.
  const notes = notesFile
    ? play.releaseNotes(await Bun.file(resolve(notesFile)).text())
    : []
  const key = play.readPlayKey(playKeyFile(flags, 'upload'))
  // The account is checked before the build too: a key or permission that fails, fails now.
  const edit = await play.PlayEdit.open(key, app.androidId)
  let committed = false
  try {
    await edit.tracks()
    console.log(
      `android: ${app.name} ${app.version}, a bundle for Google Play (${play.PLAY_TRACKS[track]})…`
    )
    const { buildKotlinApk } = await import('./android-kotlin')
    const apk = await buildKotlinApk(app, {
      keystore: { file: resolve(keystoreFile), alias },
    })
    const aab = apk.replace(/\.apk$/, '.aab')
    console.log(`✓ ${shown(aab)}\nsending it to Google Play…`)
    const { versionCode } = await edit.uploadBundle(
      new Uint8Array(await Bun.file(aab).arrayBuffer())
    )
    const name = `${app.version} (${versionCode})`
    const release = {
      name,
      versionCodes: [String(versionCode)],
      releaseNotes: notes.length > 0 ? notes : undefined,
    }
    let draft = false
    try {
      await edit.setTrack(track, { ...release, status: 'completed' })
    } catch (error) {
      // Play may take a release on an app it has not reviewed only as a draft ("Only
      // releases with status draft may be created on draft app"). Not met yet: a draft app
      // with an internal release rolled out in the Play Console took one rolled out
      // (2026-12-11).
      if (
        !/draft app/i.test((error as Error & { reason?: string }).reason ?? '')
      )
        throw error
      draft = true
      await edit.setTrack(track, { ...release, status: 'draft' })
    }
    let held = false
    // The commit is what sends it: what went before is dropped with the edit.
    sending()
    try {
      await edit.commit()
    } catch (error) {
      // With managed publishing, or changes waiting on review, Play wants the account
      // holder to send them: the edit is kept for them to.
      if (
        !/changesNotSentForReview/.test(
          (error as Error & { reason?: string }).reason ?? ''
        )
      )
        throw error
      held = true
      await edit.commit(true)
    }
    committed = true
    console.log(
      `✓ ${app.name} ${name} is on ${play.PLAY_TRACKS[track]}` +
        (draft
          ? ', as a draft: Play takes only a draft release for this app until it is first reviewed. ' +
            `Roll it out in the Play Console (Test and release › ${play.PLAY_TRACKS[track]} › Edit release › Next › Save and publish).`
          : held
          ? ': its changes wait in the Play Console for the account holder to send for review (Publishing overview).'
          : track === 'internal'
          ? ': internal testers get it in minutes.'
          : ': Play reviews it before testers get it.')
    )
  } finally {
    if (!committed) await edit.discard()
  }
}

// What each of the app's Play tracks holds. Reads only: the edit it reads in is thrown away.
async function status(app: App, flags: Flags) {
  const target = text(flags, 'target')
  if (target !== 'android')
    throw new Error(
      target
        ? `status reads Google Play only so far, not ${target}`
        : 'status needs --target android'
    )
  const play = await import('./play')
  const edit = await play.PlayEdit.open(
    play.readPlayKey(playKeyFile(flags, 'status')),
    app.androidId
  )
  try {
    for (const track of await edit.tracks())
      for (const line of play.describeTrack(track)) console.log(line)
  } finally {
    await edit.discard()
  }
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
                     [--api-key <file.p8> --api-key-id <id> --api-issuer <id>] [--unreviewed "<why>"]
tosijs-native upload --target android --keystore <file> --key-alias <alias>
                     --api-key <service-account.json> [--track internal|closed|open]
                     [--notes <file>] [--dir <folder>]
tosijs-native status --target android --api-key <service-account.json> [--dir <folder>]
tosijs-native reviewed --tier <always-on|pre-minor|store> --report <file> [--dir <folder>]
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
      checkUpload(flags)
      await upload(await loadApp(text(flags, 'dir') ?? '.'), flags)
    } else if (verb === 'reviewed') {
      const dir = resolve(text(flags, 'dir') ?? '.')
      const tier = text(flags, 'tier')
      const report = text(flags, 'report')
      if (!tier || !report)
        throw new Error(
          'reviewed needs --tier <always-on|pre-minor|store> and --report <file>'
        )
      const record = recordReview(dir, tier, report)
      console.log(
        `✓ ${record.commit.slice(
          0,
          7
        )} recorded as reviewed (${record.tiers.join(
          ' and '
        )}) in ${RECORD_FILE}: commit it`
      )
    } else if (verb === 'status') {
      await status(await loadApp(text(flags, 'dir') ?? '.'), flags)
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
