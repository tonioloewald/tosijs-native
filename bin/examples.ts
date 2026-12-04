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
    system for nothing the config does not declare.
*/
import { existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { PKG, api, fileName, loadApp, run, type App } from './app'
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
  ],
  camera: ['CAMERA'],
  microphone: ['MODIFY_AUDIO_SETTINGS', 'RECORD_AUDIO'],
  network: ['INTERNET'],
  notifications: ['POST_NOTIFICATIONS', 'RECEIVE_BOOT_COMPLETED'],
  tasks: ['ACCESS_NETWORK_STATE', 'RECEIVE_BOOT_COMPLETED'],
}
const APPLE_NEEDS = {
  camera: ['NSCameraUsageDescription'],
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
}
// The orientations an iPhone app lists for each config value.
const IPHONE_ORIENTATIONS = {
  any: ['Portrait', 'LandscapeLeft', 'LandscapeRight'],
  portrait: ['Portrait'],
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
      // The activity's screenOrientation, as a number (-1 unspecified, 11 userLandscape,
      // 12 userPortrait).
      orientation: Number(
        /screenOrientation\([^)]*\)=(-?\d+)/.exec(tree)?.[1] ?? NaN
      ),
      launchColour:
        /color\/launch_background[^\n]*\n[^\n]*#ff([0-9a-f]{6})/i.exec(
          run([aapt, 'dump', 'resources', apk])
        )?.[1],
      // Play's review library brings its own activity with it.
      playLibrary: tree.includes('com.google.android.play'),
      debuggable: /debuggable\([^)]*\)=true/.test(tree),
      // The App info gear: the activity alias for APPLICATION_PREFERENCES, and whether the
      // build switched it on (its own enabled attribute, not a later element's).
      settingsGear: (() => {
        const start = tree.indexOf('E: activity-alias')
        if (start < 0) return false
        const rest = tree.slice(start)
        const end = rest
          .slice(1)
          .search(/\n\s*E: (activity|provider|receiver|service)\b/)
        const alias = end < 0 ? rest : rest.slice(0, end + 1)
        return (
          alias.includes('AppSettings') &&
          /enabled\([^)]*\)=(true|\(type 0x12\)0xffffffff)/.test(alias)
        )
      })(),
      bundle: existsSync(apk.replace(/\.apk$/, '.aab')),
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
  return {
    id: plist.CFBundleIdentifier,
    version: plist.CFBundleShortVersionString,
    name: plist.CFBundleName,
    shortName: plist.CFBundleDisplayName,
    permissions: Object.keys(plist)
      .filter((key) => key.endsWith('UsageDescription'))
      .sort(),
    filesApp: plist.UIFileSharingEnabled === true,
    backgroundModes: (plist.UIBackgroundModes ?? []).slice().sort(),
    orientations: (plist.UISupportedInterfaceOrientations ?? []).map(
      (name: string) => name.replace('UIInterfaceOrientation', '')
    ),
    reducedAccuracy: plist.NSLocationDefaultAccuracyReduced === true,
    launchStoryboard: plist.UILaunchStoryboardName ?? null,
    launchImage: existsSync(
      join(bundle, target === 'mac' ? 'Resources' : '', 'LaunchImage@2x.png')
    ),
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

for (const example of readdirSync(join(PKG, 'examples')).sort()) {
  const dir = join(PKG, 'examples', example)
  if (!existsSync(join(dir, 'tosijs-native.config.ts'))) continue
  if (wantedExamples.length > 0 && !wantedExamples.includes(example)) continue
  console.log(`\n${example}: building its web app…`)
  run(['bun', join(dir, 'build.ts')], { cwd: dir })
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
        ...declared.flatMap((name) => needs[name] ?? []),
        ...locationNeeds,
      ]),
    ].sort()
    check(
      made.permissions.join() === expected.join(),
      `it asks for ${expected.join(', ') || 'no permission'} (it asks for ${
        made.permissions.join(', ') || 'none'
      })`
    )
    if (target === 'android') {
      check(
        made.backup === declared.includes('cloudSaves'),
        `backup is ${declared.includes('cloudSaves') ? 'on' : 'off'}`
      )
      check(!made.debuggable, 'it is not debuggable')
      check(
        made.playLibrary === declared.includes('reviews'),
        `Play's review library is ${
          declared.includes('reviews') ? 'in' : 'not in'
        } it`
      )
      check(made.bundle, 'there is a bundle for the store (.aab) beside it')
      check(
        made.settingsGear === declared.includes('settings'),
        `App info ${
          declared.includes('settings') ? 'has a' : 'has no'
        } gear for its settings`
      )
      const held = { any: -1, portrait: 12, landscape: 11 }[app.orientation]
      check(
        made.orientation === held,
        `it is held ${app.orientation} (screenOrientation ${made.orientation})`
      )
      const colour = (app.launch?.background ?? '#ffffff').slice(1)
      check(
        made.launchColour === colour,
        `it opens on #${colour} (#${made.launchColour})`
      )
    } else {
      check(
        made.launchImage === Boolean(app.launch?.image),
        `the launch image is ${app.launch?.image ? 'in' : 'not in'} it`
      )
      check(made.configId === app.id, "the config inside it is this app's")
      check(
        made.capabilities.join() === declared.join(),
        `the config inside it declares ${declared.join(', ')}`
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
      check(
        made.filesApp === declared.includes('files'),
        `its folder ${
          declared.includes('files') ? 'shows' : 'does not show'
        } in the Files app`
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
        (made.launchStoryboard === 'LaunchScreen') === Boolean(app.launch),
        `its launch screen is ${
          app.launch ? "the config's storyboard" : "the system's plain one"
        }`
      )
      const held = IPHONE_ORIENTATIONS[app.orientation]
      check(
        made.orientations.join() === held.join(),
        `an iPhone holds it ${app.orientation} (${made.orientations.join(
          ', '
        )})`
      )
    }
  }
}

console.log(
  failed === 0 ? '\nexamples: all passed' : `\nexamples: ${failed} failed`
)
process.exit(failed === 0 ? 0 : 1)
