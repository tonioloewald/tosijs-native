/*
  Builds each example app (examples/*) with the `tosijs-native` command, as a consumer
  would, and checks the result: that proves a shell is made from an app's own config, not
  from the hello app's.

    bun run examples             # every example, on macOS, the iOS Simulator and Android
    bun run examples mac ios     # only those
    bun run examples trail ios   # one example, on one target

  Two kinds of check, per target:
  - inside the shell: a debug build is launched for a check run, and the example's page
    checks the shell it was built into (it has what the config declares, and itself refuses
    what the config does not) and hands back a report, as the hello app does;
  - the release build the command makes: its id, name, version, and that it asks the
    system for nothing the config does not declare. On iOS also the store build
    (`--store`): an archive App Store Connect would take, as far as can be told without an
    account.
*/
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { PKG, api, fileName, loadApp, run, type App, buildExample } from './app'
import { SHELLS, runInShell } from './contract-shell'

const TARGETS = ['mac', 'ios', 'android']
const wanted = process.argv.slice(2)
const wantedTargets = wanted.filter((word) => TARGETS.includes(word))
const wantedExamples = wanted.filter((word) => !TARGETS.includes(word))
const targets = TARGETS.filter(
  (target) => wantedTargets.length === 0 || wantedTargets.includes(target)
)
const SHELL = { mac: SHELLS.swift, ios: SHELLS.ios, android: SHELLS.android }

// What each capability makes a build ask the system for: Android's manifest permissions, and
// Apple's usage strings (the reasons shown to the player).
const ANDROID_NEEDS = {
  backgroundAudio: [
    'FOREGROUND_SERVICE',
    'FOREGROUND_SERVICE_MEDIA_PLAYBACK',
    'POST_NOTIFICATIONS',
    // The shell's player keeps the CPU (and a stream's Wi-Fi) awake with the screen off.
    'WAKE_LOCK',
  ],
  camera: ['CAMERA'],
  microphone: ['MODIFY_AUDIO_SETTINGS', 'RECORD_AUDIO'],
  network: ['INTERNET'],
  notifications: ['POST_NOTIFICATIONS', 'RECEIVE_BOOT_COMPLETED'],
  tasks: ['ACCESS_NETWORK_STATE', 'RECEIVE_BOOT_COMPLETED'],
}
// The Android components that serve a capability, with whether an app's capabilities call for
// each.
const COMPONENTS: [string, (capabilities: Record<string, any>) => boolean][] = [
  ['AppSettings', (c) => c.settings != null],
  ['MediaService', (c) => c.backgroundAudio != null],
  ['LocationService', (c) => c.location?.background === true],
  ['TaskJob', (c) => c.tasks != null],
  ['NoticeReceiver', (c) => c.notifications != null],
]
const APPLE_NEEDS = {
  camera: ['NSCameraUsageDescription'],
  takePhoto: ['NSCameraUsageDescription'],
  microphone: ['NSMicrophoneUsageDescription'],
  location: ['NSLocationWhenInUseUsageDescription'],
}
// macOS reads location's reason under a second key too, and keeps files in Documents, which
// it asks for.
const MAC_NEEDS = {
  ...APPLE_NEEDS,
  location: [
    'NSLocationUsageDescription',
    'NSLocationWhenInUseUsageDescription',
  ],
  files: ['NSDocumentsFolderUsageDescription'],
  // A Mac's file panel never offers the camera.
  takePhoto: [],
}
// The orientations an iPhone app lists for each config value, and an iPad app.
const IPHONE_ORIENTATIONS = {
  any: ['Portrait', 'LandscapeLeft', 'LandscapeRight'],
  portrait: ['Portrait'],
  landscape: ['LandscapeLeft', 'LandscapeRight'],
}
const IPAD_ORIENTATIONS = {
  any: ['Portrait', 'PortraitUpsideDown', 'LandscapeLeft', 'LandscapeRight'],
  portrait: ['Portrait', 'PortraitUpsideDown'],
  landscape: ['LandscapeLeft', 'LandscapeRight'],
}

let failed = 0
const check = (ok: boolean, what: string) => {
  console.log(`${ok ? '✓' : '✗'} ${what}`)
  if (!ok) failed++
}

// What a built app says about itself, read back from the build.
function inspect(app: App, target: string): Record<string, any> {
  const name = fileName(app.name)
  if (target === 'android') {
    const sdk =
      process.env.ANDROID_HOME ?? join(homedir(), 'Library/Android/sdk')
    const tools = join(sdk, 'build-tools')
    const aapt = join(tools, readdirSync(tools).sort().at(-1)!, 'aapt2')
    const apk = join(app.out, 'android', `${name}-${app.version}.apk`)
    const badging = run([aapt, 'dump', 'badging', apk])
    const tree = run([
      aapt,
      'dump',
      'xmltree',
      '--file',
      'AndroidManifest.xml',
      apk,
    ])
    const resources = run([aapt, 'dump', 'resources', apk])
    // The backup rules a manifest attribute points at, read from the APK (whose resource files R8
    // renames): each section's rules as 'include root:tosijs-native.json', sorted.
    const rules = (attribute: string) => {
      const id = new RegExp(`${attribute}\\([^)]*\\)=@(0x[0-9a-f]+)`).exec(
        tree
      )?.[1]
      const file =
        id &&
        new RegExp(
          `resource ${id} [^\\n]*\\n\\s*\\(\\) \\(file\\) (\\S+)`
        ).exec(resources)?.[1]
      if (!file) return null
      const sections: Record<string, string[]> = {}
      let section = ''
      let rule: Record<string, string> | null = null
      for (const line of run([
        aapt,
        'dump',
        'xmltree',
        '--file',
        file,
        apk,
      ]).split('\n')) {
        const element = /E: ([\w-]+)/.exec(line)?.[1]
        if (element === 'include' || element === 'exclude') {
          rule = { kind: element }
          ;(sections[section] ??= []).push(rule as any)
        } else if (element) {
          section = element
          rule = null
        }
        const attribute = /A: (domain|path)="([^"]*)"/.exec(line)
        if (attribute && rule) rule[attribute[1]] = attribute[2]
      }
      return Object.fromEntries(
        Object.entries(sections).map(([name, list]) => [
          name,
          (list as any[]).map((r) => `${r.kind} ${r.domain}:${r.path}`).sort(),
        ])
      )
    }
    return {
      id: /package: name='([^']+)'/.exec(badging)?.[1],
      version: /versionName='([^']+)'/.exec(badging)?.[1],
      name: /application-label:'([^']+)'/.exec(badging)?.[1],
      shortName: /launchable-activity:.* label='([^']*)'/.exec(badging)?.[1],
      permissions: [...badging.matchAll(/uses-permission: name='([^']+)'/g)]
        .map((m) => m[1].replace('android.permission.', ''))
        // A provider's own private permission, which AGP adds to every app.
        .filter((p) => !p.includes('DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION'))
        .sort(),
      backup: /allowBackup\([^)]*\)=(\w+)/.exec(tree)?.[1] === 'true',
      backupRules: rules('fullBackupContent'),
      extractionRules: rules('dataExtractionRules'),
      // Plain-HTTP traffic allowed (cleartextMedia only).
      cleartext:
        /usesCleartextTraffic\([^)]*\)=(\w+)/.exec(tree)?.[1] === 'true',
      // The activity's screenOrientation, as a number (-1 unspecified, 11 userLandscape,
      // 12 userPortrait).
      orientation: Number(
        /screenOrientation\([^)]*\)=(-?\d+)/.exec(tree)?.[1] ?? NaN
      ),
      launchColour:
        /color\/launch_background[^\n]*\n[^\n]*#ff([0-9a-f]{6})/i.exec(
          resources
        )?.[1],
      // The night theme's (values-night): darkBackground. None when it is the day's: aapt2
      // keeps one value for the two (an app with no launch screen is white by day and by night),
      // and Android then takes the day's, so that is what it opens on.
      launchColourNight:
        /color\/launch_background[^\n]*\n(?:[^\n]*\n){0,3}?[^\n]*\(night[^)]*\)[^\n]*#ff([0-9a-f]{6})/i.exec(
          resources
        )?.[1] ??
        /color\/launch_background[^\n]*\n[^\n]*#ff([0-9a-f]{6})/i.exec(
          resources
        )?.[1],
      // Play's review library brings its own activity with it.
      // Play's review library (Billing's own version tag also says com.google.android.play).
      playLibrary: tree.includes('com.google.android.play.core'),
      billing: tree.includes('com.google.android.play.billingclient'),
      // What Billing's library would report its use to Google with.
      reportsToGoogle: tree.includes('TransportBackendDiscovery'),
      debuggable: /debuggable\([^)]*\)=true/.test(tree),
      // The components the manifest names that serve a capability, each there only when
      // its capability is declared (#4743): the App info gear, the media and location
      // services, the task's job and the notifications' receiver.
      components: COMPONENTS.map(([component]) => component).filter(
        (component) => new RegExp(`\\.${component}"`).test(tree)
      ),
      // Gradle made the bundle a store takes (beside the APK only when a keystore signs it).
      bundle: existsSync(
        join(app.work, 'android', 'app/outputs/bundle/release/app-release.aab')
      ),
    }
  }
  const bundle =
    target === 'mac'
      ? join(app.out, 'mac', `${name}.app`, 'Contents')
      : join(app.out, 'ios-simulator', `${name}.app`)
  const plist = JSON.parse(
    run(['plutil', '-convert', 'json', '-o', '-', join(bundle, 'Info.plist')])
  )
  const config = JSON.parse(
    run([
      'cat',
      join(
        bundle,
        target === 'mac' ? 'Resources/web' : 'web',
        'tosijs-native.config.json'
      ),
    ])
  )
  // What the binary calls in the system: App Store Connect asks a reason of an app that can
  // request location or the camera, so the request must not be in one that does not declare
  // them.
  const calls =
    target === 'ios'
      ? run(['nm', '-u', join(bundle, plist.CFBundleExecutable)])
      : ''
  return {
    id: plist.CFBundleIdentifier,
    version: plist.CFBundleShortVersionString,
    name: plist.CFBundleName,
    platform: plist.DTPlatformName ?? null,
    encryption: plist.ITSAppUsesNonExemptEncryption ?? null,
    privacyManifest: existsSync(join(bundle, 'PrivacyInfo.xcprivacy')),
    locationCode: calls.includes('CLLocationManager'),
    captureCode: calls.includes('AVCaptureDevice'),
    shortName: plist.CFBundleDisplayName,
    permissions: Object.keys(plist)
      .filter((key) => key.endsWith('UsageDescription'))
      .sort(),
    // The languages Apple takes the app to be in, its own first, and what each is shown when the
    // camera is asked for.
    language: plist.CFBundleDevelopmentRegion ?? null,
    languages: new Map(
      [
        ...new Bun.Glob('*.lproj/InfoPlist.strings').scanSync(
          join(bundle, target === 'mac' ? 'Resources' : '')
        ),
      ].map((file) => [
        file.replace(/\.lproj\/.*/, ''),
        JSON.parse(
          run([
            'plutil',
            '-convert',
            'json',
            '-o',
            '-',
            join(bundle, target === 'mac' ? 'Resources' : '', file),
          ])
        ) as Record<string, string>,
      ])
    ),
    cameraReason: plist.NSCameraUsageDescription ?? null,
    filesApp: plist.UIFileSharingEnabled === true,
    // Plain HTTP past App Transport Security (cleartextMedia only).
    cleartext: plist.NSAppTransportSecurity?.NSAllowsArbitraryLoads === true,
    backgroundModes: (plist.UIBackgroundModes ?? []).slice().sort(),
    orientations: (plist.UISupportedInterfaceOrientations ?? []).map(
      (name: string) => name.replace('UIInterfaceOrientation', '')
    ),
    ipadOrientations: (
      plist['UISupportedInterfaceOrientations~ipad'] ?? []
    ).map((name: string) => name.replace('UIInterfaceOrientation', '')),
    fullScreen: plist.UIRequiresFullScreen === true,
    reducedAccuracy: plist.NSLocationDefaultAccuracyReduced === true,
    launchStoryboard: plist.UILaunchStoryboardName ?? null,
    // The launch storyboard's named colour, and its colour in dark mode (darkBackground), as
    // Assets.car holds them: #rrggbb each, light then dark.
    launchColours:
      target === 'mac' || !existsSync(join(bundle, 'Assets.car'))
        ? []
        : (
            JSON.parse(
              run(['xcrun', 'assetutil', '--info', join(bundle, 'Assets.car')])
            ) as Record<string, any>[]
          )
            .filter((asset) => asset.Name === 'LaunchBackground')
            .sort((a, b) =>
              String(a.Appearance ?? '').localeCompare(
                String(b.Appearance ?? '')
              )
            )
            .map((asset) =>
              (asset['Color components'] as number[])
                .slice(0, 3)
                .map((part) =>
                  Math.round(part * 255)
                    .toString(16)
                    .padStart(2, '0')
                )
                .join('')
            ),
    launchImage: existsSync(
      join(bundle, target === 'mac' ? 'Resources' : '', 'LaunchImage@2x.png')
    ),
    // The launch storyboard's text: the app's name is drawn in it where the config has no image.
    launchText:
      target === 'mac'
        ? ''
        : [
            ...new Bun.Glob('*.nib').scanSync(
              join(bundle, 'LaunchScreen.storyboardc')
            ),
          ]
            .map((nib) =>
              readFileSync(
                join(bundle, 'LaunchScreen.storyboardc', nib),
                'utf8'
              )
            )
            .join(),
    configId: config.appId,
    capabilities: Object.keys(config.capabilities).sort(),
    // The app's page in the Settings app: how many settings it shows (groups aside).
    settingsShown: existsSync(join(bundle, 'Settings.bundle', 'Root.plist'))
      ? JSON.parse(
          run([
            'plutil',
            '-convert',
            'json',
            '-o',
            '-',
            join(bundle, 'Settings.bundle', 'Root.plist'),
          ])
        ).PreferenceSpecifiers.filter(
          (item: { Type: string }) => item.Type !== 'PSGroupSpecifier'
        ).length
      : null,
  }
}

// The store build: an archive Xcode's export takes (the app at the path the archive names,
// built for a device, with the toolchain's keys, a build number of its own), signed ad hoc
// for the team, with no debugger entitlement. Uploading it needs an account, so this is as
// far as a check without one goes; a development export (`xcodebuild -exportArchive`, method
// debugging) of a real app's archive was tried by hand and passes.
async function checkStoreBuild(app: App, dir: string) {
  console.log(`${app.name}: the store build (--store)`)
  const team = 'TEAM000000'
  const built = Bun.spawnSync(
    [
      'bun',
      join(PKG, 'bin/cli.ts'),
      'build',
      '--target',
      'ios',
      '--store',
      '--team',
      team,
    ],
    { cwd: dir, stdout: 'pipe', stderr: 'pipe' }
  )
  check(built.exitCode === 0, 'tosijs-native build --target ios --store')
  if (built.exitCode !== 0) return console.log(`${built.stdout}${built.stderr}`)
  const archive = join(app.out, 'ios-store', `${fileName(app.name)}.xcarchive`)
  const json = (file: string) =>
    JSON.parse(run(['plutil', '-convert', 'json', '-o', '-', file]))
  // Only its ApplicationProperties: JSON has no dates, and the archive's CreationDate is one.
  const properties = JSON.parse(
    run([
      'plutil',
      '-extract',
      'ApplicationProperties',
      'json',
      '-o',
      '-',
      join(archive, 'Info.plist'),
    ])
  )
  const bundle = join(archive, 'Products', properties.ApplicationPath ?? '')
  check(
    existsSync(join(bundle, 'Info.plist')),
    `the archive holds the app it names (${properties.ApplicationPath})`
  )
  if (!existsSync(join(bundle, 'Info.plist'))) return
  const plist = json(join(bundle, 'Info.plist'))
  check(
    plist.DTPlatformName === 'iphoneos',
    `it is built for a device (${plist.DTPlatformName})`
  )
  check(
    /^[1-9][0-9]{5}\.[0-9]+$/.test(plist.CFBundleVersion) &&
      plist.CFBundleVersion === properties.CFBundleVersion,
    `its build number is the moment it was built (${plist.CFBundleVersion}), in the archive too`
  )
  check(
    properties.CFBundleShortVersionString === app.version &&
      properties.Team === team,
    `the archive says version ${app.version}, for team ${team}`
  )
  check(
    existsSync(join(bundle, 'PrivacyInfo.xcprivacy')),
    'it has a privacy manifest'
  )
  const signature = Bun.spawnSync(['codesign', '-dv', bundle], {
    stderr: 'pipe',
  }).stderr.toString()
  const entitlements = run([
    'codesign',
    '-d',
    '--entitlements',
    '-',
    '--xml',
    bundle,
  ])
  check(
    signature.includes('Signature=adhoc') &&
      entitlements.includes(`${team}.${app.id}`) &&
      !entitlements.includes('get-task-allow'),
    `it is signed ad hoc, as ${team}.${app.id}, with no debugger allowed`
  )
  // Universal Links: the domains the config's appLinks name, each as applinks:<domain>, and
  // none for an app that declares none.
  const domains = (app.shell.capabilities.appLinks?.domains ?? []).map(
    (domain: string) => `applinks:${domain}`
  )
  const claimed = [
    ...entitlements.matchAll(/<string>(applinks:[^<]*)<\/string>/g),
  ].map((m) => m[1])
  check(
    claimed.join() === domains.join(),
    `${
      domains.length > 0
        ? `links to ${domains.join(', ')} open it`
        : "no site's links open it"
    } (it claims ${claimed.join(', ') || 'none'})`
  )
  // cloudFiles: the app's one iCloud container, and for the player's files (files: true) its
  // folder shown in iCloud Drive under the app's name; the app's private files (files:
  // 'private') sync in the container with no folder shown; none for an app that keeps its files
  // on the device.
  const files = app.shell.capabilities.files
  const inICloud =
    app.shell.capabilities.cloudFiles === true &&
    (files === true || files === 'private')
  const shownInICloud = inICloud && files === true
  const container = `iCloud.${app.id}`
  const entitled =
    entitlements.includes('com.apple.developer.icloud-container-identifiers') &&
    entitlements.includes(`<string>${container}</string>`) &&
    entitlements.includes('<string>CloudDocuments</string>')
  check(
    entitled === inICloud &&
      (plist.NSUbiquitousContainers?.[container] != null) === shownInICloud,
    shownInICloud
      ? `its files are in iCloud Drive (${container}, shown as ${plist.NSUbiquitousContainers?.[container]?.NSUbiquitousContainerName})`
      : inICloud
      ? `its private files are in iCloud (${container}), shown nowhere`
      : 'its files stay on the device (no iCloud container)'
  )
}

for (const example of readdirSync(join(PKG, 'examples')).sort()) {
  const dir = join(PKG, 'examples', example)
  if (!existsSync(join(dir, 'tosijs-native.config.ts'))) continue
  if (wantedExamples.length > 0 && !wantedExamples.includes(example)) continue
  console.log(`\n${example}: building its web app…`)
  await buildExample(dir)
  const app = await loadApp(dir)
  const declared = Object.keys(app.shell.capabilities).sort()

  for (const target of targets) {
    console.log(`\n${example}, ${target}: its own checks, inside a debug shell`)
    if (!(await runInShell(SHELL[target as keyof typeof SHELL], app))) failed++

    console.log(`${example}, ${target}: the release build the command makes`)
    const built = Bun.spawnSync(
      ['bun', join(PKG, 'bin/cli.ts'), 'build', '--target', target],
      { cwd: dir, stdout: 'pipe', stderr: 'pipe' }
    )
    check(built.exitCode === 0, `tosijs-native build --target ${target}`)
    if (built.exitCode !== 0) {
      console.log(`${built.stdout}${built.stderr}`)
      continue
    }
    const made = inspect(app, target)
    const id = target === 'android' ? app.androidId : app.id
    check(made.id === id, `its id is ${id}`)
    check(made.version === app.version, `its version is ${app.version}`)
    check(made.name === app.name, `its name is "${app.name}"`)
    if (target !== 'mac')
      check(
        made.shortName === app.shortName,
        `under its icon it says "${app.shortName}"`
      )
    // It asks the system for exactly what its capabilities need, and nothing more.
    const needs = (
      target === 'android'
        ? ANDROID_NEEDS
        : target === 'mac'
        ? MAC_NEEDS
        : APPLE_NEEDS
    ) as Record<string, string[]>
    // Location's depend on how it is declared: fine unless approximate, and the service's
    // for a background watch.
    const location = app.shell.capabilities.location
    const locationNeeds =
      target !== 'android' || !location
        ? []
        : [
            'ACCESS_COARSE_LOCATION',
            ...(location.approximate ? [] : ['ACCESS_FINE_LOCATION']),
            ...(location.background
              ? [
                  'FOREGROUND_SERVICE',
                  'FOREGROUND_SERVICE_LOCATION',
                  'POST_NOTIFICATIONS',
                ]
              : []),
          ]
    const expected = [
      ...new Set([
        // The Mac asks for Documents only for the player's files, not private ones.
        ...declared.flatMap((name) =>
          name === 'files' && app.shell.capabilities.files !== true
            ? []
            : needs[name] ?? []
        ),
        ...locationNeeds,
        // Play Billing's own permission, in an app that names products, and the one its library
        // checks the connection with. Never INTERNET, which it asks for to report its use to
        // Google (#4980).
        ...(target === 'android' && app.config.products.length > 0
          ? ['ACCESS_NETWORK_STATE', 'com.android.vending.BILLING']
          : []),
      ]),
    ].sort()
    check(
      made.permissions.join() === expected.join(),
      `it asks for ${expected.join(', ') || 'no permission'} (it asks for ${
        made.permissions.join(', ') || 'none'
      })`
    )
    // Plain HTTP only for an app that declares cleartextMedia, on every target.
    check(
      made.cleartext === declared.includes('cleartextMedia'),
      `plain HTTP is ${
        declared.includes('cleartextMedia')
          ? 'allowed (cleartextMedia)'
          : 'refused'
      } (it is ${made.cleartext ? 'allowed' : 'refused'})`
    )
    if (target === 'android') {
      const backedUp =
        declared.includes('cloudSaves') || declared.includes('deviceBackup')
      check(made.backup === backedUp, `backup is ${backedUp ? 'on' : 'off'}`)
      // What goes, read from the rules the build chose: deviceBackup's the app's own data, cloudSaves's
      // the save file alone, and with neither nothing, to the cloud or to a new phone.
      const goes = declared.includes('deviceBackup')
        ? [
            'include file:files',
            'include root:tosijs-native.json',
            'include sharedpref:tosijs-native.settings.xml',
          ]
        : ['include root:tosijs-native.json']
      const nothing = [
        'database',
        'external',
        'file',
        'root',
        'sharedpref',
      ].map((domain) => `exclude ${domain}:.`)
      const extraction = backedUp ? goes : nothing
      check(
        JSON.stringify(made.extractionRules) ===
          JSON.stringify({
            'cloud-backup': extraction,
            'device-transfer': extraction,
          }),
        `Android 12+ backs up ${
          backedUp ? goes.join(', ') : 'nothing'
        } (its rules: ${JSON.stringify(made.extractionRules)})`
      )
      if (backedUp)
        check(
          JSON.stringify(made.backupRules) ===
            JSON.stringify({ 'full-backup-content': goes }),
          `Android 6 to 11 backs up ${goes.join(
            ', '
          )} (its rules: ${JSON.stringify(made.backupRules)})`
        )
      check(!made.debuggable, 'it is not debuggable')
      check(
        made.playLibrary === declared.includes('reviews'),
        `Play's review library is ${
          declared.includes('reviews') ? 'in' : 'not in'
        } it`
      )
      check(
        made.billing === app.config.products.length > 0,
        `Google Play Billing is ${
          app.config.products.length > 0 ? 'in' : 'not in'
        } it`
      )
      check(!made.reportsToGoogle, 'nothing in it reports its use to Google')
      check(made.bundle, 'a bundle for the store (.aab) is built')
      // Each component only for its capability: Play's review asks about every foreground
      // service type a manifest names, disabled or not (#4743).
      const components = COMPONENTS.filter(([, wanted]) =>
        wanted(app.shell.capabilities)
      ).map(([component]) => component)
      check(
        made.components.join() === components.join(),
        `its manifest names ${
          components.join(', ') || 'no component'
        } of those a capability brings (it names ${
          made.components.join(', ') || 'none'
        })`
      )
      const held = { any: -1, portrait: 12, landscape: 11 }[
        app.orientation.phone
      ]
      check(
        made.orientation === held,
        `it is held ${app.orientation.phone} (screenOrientation ${made.orientation})`
      )
      const colour = app.launch.android.background.slice(1)
      check(
        made.launchColour === colour,
        `it opens on #${colour} (#${made.launchColour})`
      )
      const night = app.launch.android.darkBackground.slice(1)
      check(
        made.launchColourNight === night,
        `in dark mode it opens on #${night} (#${made.launchColourNight})`
      )
    } else {
      check(
        made.launchImage === Boolean(app.launch.image ?? app.launch.name),
        `the launch screen's picture is ${
          app.launch.image
            ? "the config's"
            : app.launch.name
            ? "the app's icon"
            : 'not in it'
        }`
      )
      if (target === 'ios') {
        // Light, then dark (darkBackground): the storyboard's colour follows dark mode.
        const colours = [app.launch.background, app.launch.darkBackground].map(
          (c) => c.slice(1)
        )
        check(
          made.launchColours.join() === colours.join(),
          `its launch screen is ${colours
            .map((c) => `#${c}`)
            .join(', then in dark mode ')} (${
            made.launchColours.join(', ') || 'none'
          })`
        )
      }
      check(made.configId === app.id, "the config inside it is this app's")
      check(
        made.capabilities.join() === declared.join(),
        `the config inside it declares ${declared.join(', ')}`
      )
    }
    if (target !== 'android') {
      check(
        [...made.languages.keys()].sort().join() ===
          [...app.languages].sort().join() &&
          (app.languages.length === 0 || made.language === app.languages[0]),
        app.languages.length > 0
          ? `its languages are ${app.languages.join(', ')} (${[
              ...made.languages.keys(),
            ].join(', ')}), its own ${made.language}`
          : `it names no languages (${[...made.languages.keys()].join()})`
      )
      const photo = app.reasons.takePhoto
      if (photo && target === 'mac')
        check(
          [...made.languages.values()].every(
            (said) => said.NSCameraUsageDescription == null
          ),
          'no language has a reason for a photo, which a Mac never asks for'
        )
      else if (photo)
        check(
          made.cameraReason === photo[app.languages[0]] &&
            app.languages.every(
              (language) =>
                made.languages.get(language)?.NSCameraUsageDescription ===
                (photo[language] ?? photo[app.languages[0]])
            ),
          'each language is shown its own reason for a photo'
        )
    }
    if (target === 'ios') {
      const settings = declared.includes('settings')
        ? (await api()).settingFields(app.shell.capabilities.settings).length
        : null
      check(
        made.settingsShown === settings,
        settings == null
          ? `it has no page in the Settings app (${
              made.settingsShown ?? 'none'
            })`
          : `its page in the Settings app shows its ${settings} settings (${made.settingsShown})`
      )
      const filesShown = app.shell.capabilities.files === true
      check(
        made.filesApp === filesShown,
        `its folder ${filesShown ? 'shows' : 'does not show'} in the Files app`
      )
      const location = app.shell.capabilities.location
      const modes = [
        ...(declared.includes('tasks') ? ['fetch'] : []),
        ...(declared.includes('backgroundAudio') ? ['audio'] : []),
        ...(location?.background ? ['location'] : []),
      ].sort()
      check(
        made.backgroundModes.join() === modes.join(),
        `in the background it may do ${
          modes.join(', ') || 'nothing'
        } (it may do ${made.backgroundModes.join(', ') || 'nothing'})`
      )
      check(
        made.reducedAccuracy === (location?.approximate === true),
        `its location is ${location?.approximate ? 'approximate' : 'precise'}`
      )
      check(
        made.launchStoryboard === 'LaunchScreen',
        "its launch screen is the config's storyboard"
      )
      if (app.launch.name)
        check(
          made.launchText.includes(app.launch.name),
          `its name is on its launch screen: ${app.launch.name}`
        )
      const ipadHeld = IPAD_ORIENTATIONS[app.orientation.tablet]
      check(
        made.ipadOrientations.join() === ipadHeld.join() &&
          made.fullScreen === (app.orientation.tablet !== 'any'),
        `an iPad holds it ${
          app.orientation.tablet
        } (${made.ipadOrientations.join(', ')}${
          made.fullScreen ? ', full screen' : ', beside other apps'
        })`
      )
      const held = IPHONE_ORIENTATIONS[app.orientation.phone]
      check(
        made.orientations.join() === held.join(),
        `an iPhone holds it ${app.orientation.phone} (${made.orientations.join(
          ', '
        )})`
      )
      check(
        made.platform === 'iphonesimulator',
        `it names the SDK it was built with (${made.platform})`
      )
      check(made.privacyManifest, 'it has a privacy manifest')
      check(
        made.encryption === app.usesNonExemptEncryption,
        app.usesNonExemptEncryption == null
          ? 'it leaves the export-compliance question to App Store Connect'
          : `it answers the export-compliance question ${app.usesNonExemptEncryption}`
      )
      const locating = declared.includes('location')
      check(
        made.locationCode === locating,
        `location's request is ${locating ? 'in' : 'not in'} its binary`
      )
      const capturing =
        declared.includes('camera') || declared.includes('microphone')
      check(
        made.captureCode === capturing,
        `the camera's and microphone's request is ${
          capturing ? 'in' : 'not in'
        } its binary`
      )
      await checkStoreBuild(app, dir)
    }
  }
}

console.log(
  failed === 0 ? '\nexamples: all passed' : `\nexamples: ${failed} failed`
)
process.exit(failed === 0 ? 0 : 1)
