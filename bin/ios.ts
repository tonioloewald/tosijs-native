/*
  The Swift shell on iOS / iPadOS: any app, from its config (bin/app.ts).

    bun run ios            # build, install and open the hello app in a Simulator
    bun run contract:ios   # the same, running the contract inside it (exits with the result)
    SIMULATOR=iPad bun run contract:ios   # on an iPad
    SIMULATOR_UDID=<udid> bun run contract:ios   # on exactly that booted simulator

  SwiftPM can't make an iOS .app, so this compiles TosijsNativeCore and ios/main.swift
  into one module with swiftc and assembles the bundle: Info.plist, the web build in
  `web/`, and the icon compiled by actool. Simulator builds are signed ad hoc. A device
  build is signed only with an identity and a provisioning profile the caller names
  (`sign`): this script never looks for one.

  A debug build carries the bridge's debug.* methods and, when the config names products, a
  local App Store for the contract suite (see TEST STORE below). None of that may reach a
  release build, and `assertNoTestStore` checks every release build made here.
*/
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { mkdtempSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  PKG,
  copyFolder,
  declares,
  fileName,
  run,
  stage,
  xml,
  type App,
} from './app'
import { appIcons } from './icons'
import { iosLaunch } from './launch'
import { iosSettingsBundle } from './settings-bundle'

const DIR = join(PKG, 'shells/swift')

export type IosOptions = {
  /** the bridge's debug.* methods, and the test store where there are products */
  debug?: boolean
  /** for a device, not the Simulator */
  device?: boolean
  /** a device build is signed with these, when all three are given */
  sign?: { identity: string; profile: string; team: string }
}

// TEST STORE (debug only). Purchases in the Simulator are answered by StoreKitTest's
// SKTestSession, from a StoreKit configuration file: no App Store Connect, no account, no
// person. Four things make that work, each found by a failure (spikes/storekit.md):
//   1. `-D STOREKIT_TEST` and StoreKitTest on the framework path, which compile and link
//      shells/swift/Sources/TosijsNativeCore/StoreTest.swift (nothing without the flag);
//   2. `Products.storekit` in the bundle, written here from the config's product ids;
//   3. `get-task-allow` in the app's entitlements, or the system refuses the session;
//   4. XCTest loadable when the app starts, which is the launch's job: see
//      `testStoreEnvironment`, used by bin/contract-ios.ts.

// A StoreKit configuration with each product as a non-consumable. Only the ids matter: the
// shell asks the store about ids and maps nothing.
const storeKitConfiguration = (products: string[]) =>
  JSON.stringify(
    {
      identifier: 'TOSIJS00',
      nonRenewingSubscriptions: [],
      products: products.map((productID, index) => ({
        displayPrice: '0.99',
        familyShareable: false,
        internalID: `TOSIJS${String(index + 1).padStart(2, '0')}`,
        localizations: [
          { description: productID, displayName: productID, locale: 'en_US' },
        ],
        productID,
        referenceName: productID,
        type: 'NonConsumable',
      })),
      settings: {},
      subscriptionGroups: [],
      version: { major: 4, minor: 0 },
    },
    null,
    2
  ) + '\n'

// A release build must carry none of the test store. StoreKitTest and XCTest exist only in
// Xcode and the Simulator, so an app that links them does not launch anywhere else, and
// `get-task-allow` is what notarisation and the App Store refuse. Throws, naming what it
// found. Run on every build here that is not a debug build, for iOS and for the Mac.
export function assertNoTestStore(app: string, binary: string) {
  const out = (cmd: string[]) => {
    const r = Bun.spawnSync(cmd, { stdout: 'pipe', stderr: 'pipe' })
    return r.stdout.toString() + r.stderr.toString()
  }
  const found: string[] = []
  if (/StoreKitTest|XCTest/.test(out(['otool', '-L', binary])))
    found.push('links StoreKitTest or XCTest')
  if (/SKTestSession|debug\.store\./.test(out(['strings', '-a', binary])))
    found.push('contains the test store code')
  if (out(['otool', '-l', binary]).includes('__entitlements'))
    found.push('has an entitlements section in the binary')
  if (out(['find', app, '-name', '*.storekit']).trim() !== '')
    found.push('contains a .storekit file')
  if (
    out(['codesign', '-d', '--entitlements', '-', '--xml', app]).includes(
      'get-task-allow'
    )
  )
    found.push('is signed with get-task-allow')
  if (found.length > 0)
    throw new Error(
      `${app} is a release build but ${found.join(
        ', '
      )}: the test store is for debug builds only (bin/ios.ts)`
    )
}

// What a launch must set for the test store to start. StoreKitTest loads XCTest by a path
// only Xcode has, and stops the app when it is missing; simctl hands SIMCTL_CHILD_*
// variables to the app without the prefix. Launched without this (a tap on the icon), the
// app runs with no test session.
export function testStoreEnvironment(): Record<string, string> {
  const developer = run(['xcode-select', '-p']).trim()
  return {
    SIMCTL_CHILD_DYLD_FRAMEWORK_PATH: `${developer}/Platforms/iPhoneSimulator.platform/Developer/Library/Frameworks`,
  }
}

// The App ID prefix the named profile grants this app. The app's application-identifier
// must carry it or a phone refuses the install, and it is not always the team's id: a
// team's wildcard profile can carry an older prefix (`E5ZY5BQFN8.*` on a team whose id is
// TSAD7CQ4HH). Read from the profile the caller named, never looked for.
export function profilePrefix(profile: string, id: string): string {
  const plist = join(mkdtempSync(join(tmpdir(), 'tosijs-profile-')), 'p.plist')
  run(['security', 'cms', '-D', '-i', profile, '-o', plist])
  const granted = run([
    'plutil',
    '-extract',
    'Entitlements.application-identifier',
    'raw',
    '-o',
    '-',
    plist,
  ]).trim()
  const prefix = granted.slice(0, granted.indexOf('.'))
  const pattern = granted.slice(prefix.length + 1)
  const covers = pattern.endsWith('*')
    ? id.startsWith(pattern.slice(0, -1))
    : pattern === id
  if (!prefix || !covers)
    throw new Error(`the profile ${profile} is for ${pattern}, not ${id}`)
  return prefix
}

// Builds the app and returns the .app's path.
export async function buildIosApp(
  app: App,
  { debug = false, device = false, sign }: IosOptions = {}
): Promise<string> {
  const staged = await stage(app)
  const bundle = join(
    app.out,
    device ? 'ios' : 'ios-simulator',
    `${fileName(app.name)}.app`
  )
  // The executable's name is the process's: the app's name, as far as a file name allows.
  const executable = app.name.replace(/[^A-Za-z0-9]/g, '') || 'App'
  const sdk = device ? 'iphoneos' : 'iphonesimulator'
  await rm(bundle, { recursive: true, force: true })
  await mkdir(bundle, { recursive: true })

  // The app is built for its config: what the config declares decides the entitlements and
  // Info.plist keys, and nothing else gets in.
  const entitlements: string[] = []
  // iCloud's key-value store only works with its entitlement, under the team's prefix.
  if (declares(app, 'cloudSaves') && (!device || sign))
    entitlements.push(
      `<key>com.apple.developer.ubiquity-kvstore-identifier</key><string>${
        sign?.team ?? 'SIMULATOR00'
      }.${app.id}</string>`
    )
  if (sign)
    entitlements.push(
      `<key>application-identifier</key><string>${profilePrefix(
        sign.profile,
        app.id
      )}.${app.id}</string>`,
      `<key>com.apple.developer.team-identifier</key><string>${sign.team}</string>`
    )
  // The test store (see TEST STORE above): only a debug Simulator build of an app with
  // products. StoreKitTest does not exist on a device.
  const testStore: string[] = []
  if (debug && !device && app.shell.products.length > 0) {
    const sdkPath = run(['xcrun', '--sdk', sdk, '--show-sdk-path'])
    testStore.push(
      '-D',
      'STOREKIT_TEST',
      '-F',
      `${sdkPath.trim()}/Developer/Library/Frameworks`
    )
    await writeFile(
      `${bundle}/Products.storekit`,
      storeKitConfiguration(app.shell.products)
    )
  }
  // A debug Simulator build of an app with a task takes a silent push as a run, because the
  // Simulator cannot run a refresh task (bin/tasks-ios.ts); the push needs this entitlement.
  const pushRuns = debug && !device && declares(app, 'tasks')
  if (pushRuns)
    entitlements.push('<key>aps-environment</key><string>development</string>')
  // A debugger may attach to a debug build; the test store needs that too.
  if (debug && (testStore.length > 0 || sign))
    entitlements.push('<key>get-task-allow</key><true/>')
  const entitlementsFile = join(
    mkdtempSync(join(tmpdir(), 'entitlements-')),
    'app.entitlements'
  )
  await writeFile(
    entitlementsFile,
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  ${entitlements.join('\n  ')}
</dict>
</plist>
`
  )
  // A Simulator build takes entitlements from a section of the binary; signing them in
  // (codesign --entitlements) with an ad hoc signature stops the app launching at all. A
  // device build signs them with a real identity and a provisioning profile instead.
  const inBinary: string[] = []
  if (!device && entitlements.length > 0)
    for (const flag of [
      '-sectcreate',
      '__TEXT',
      '__entitlements',
      entitlementsFile,
    ])
      inBinary.push('-Xlinker', flag)
  run([
    'xcrun',
    '-sdk',
    sdk,
    'swiftc',
    '-target',
    `arm64-apple-ios17.0${device ? '' : '-simulator'}`,
    '-swift-version',
    '6',
    '-parse-as-library',
    ...(debug ? ['-D', 'DEBUG', '-Onone'] : ['-O']),
    ...testStore,
    '-module-name',
    'TosijsNativeApp',
    ...readdirSync(`${DIR}/Sources/TosijsNativeCore`)
      .filter((file) => file.endsWith('.swift'))
      .map((file) => `${DIR}/Sources/TosijsNativeCore/${file}`),
    `${DIR}/ios/main.swift`,
    ...inBinary,
    '-o',
    `${bundle}/${executable}`,
  ])
  await copyFolder(staged, `${bundle}/web`)
  // The app's page in the Settings app, when the config declares settings.
  await iosSettingsBundle(app, bundle)

  // The icon, for iPhone and iPad; actool's partial plist names it (CFBundleIcons). The
  // layered icon when the app has one, otherwise the square as a one-size app icon.
  const icons = appIcons(app)
  const tmp = mkdtempSync(join(tmpdir(), 'actool-'))
  const partial = join(tmp, 'partial.plist')
  let catalog = icons.layered
  if (!catalog) {
    catalog = join(tmp, 'Assets.xcassets')
    const set = join(catalog, `${icons.name}.appiconset`)
    await mkdir(set, { recursive: true })
    await copyFolder(icons.png1024, join(set, 'icon.png'))
    await writeFile(
      join(set, 'Contents.json'),
      JSON.stringify({
        images: [
          {
            filename: 'icon.png',
            idiom: 'universal',
            platform: 'ios',
            size: '1024x1024',
          },
        ],
        info: { author: 'xcode', version: 1 },
      })
    )
  }
  run([
    'xcrun',
    'actool',
    catalog,
    '--compile',
    bundle,
    '--output-partial-info-plist',
    partial,
    '--app-icon',
    icons.name,
    '--platform',
    sdk,
    '--target-device',
    'iphone',
    '--target-device',
    'ipad',
    '--minimum-deployment-target',
    '17.0',
  ])

  // A usage string for exactly the device permissions the config declares: the reason the
  // player is shown. Without one the system refuses the permission (and terminates an app
  // that asks), which is the gate.
  const usageStrings = (
    [
      ['camera', 'NSCameraUsageDescription'],
      ['microphone', 'NSMicrophoneUsageDescription'],
    ] as const
  )
    .filter(([capability]) => declares(app, capability))
    .map(
      ([capability, key]) => `
  <key>${key}</key><string>${xml(app.shell.capabilities[capability])}</string>`
    )
    .join('')
  // Location: "while using the app" only, its reason, and never precise when the config
  // says approximate. A background watch is still "while using": the player starts it.
  const location = app.shell.capabilities.location
  const locationKeys = location
    ? `
  <key>NSLocationWhenInUseUsageDescription</key><string>${xml(
    location.reason
  )}</string>${
        location.approximate
          ? `
  <key>NSLocationDefaultAccuracyReduced</key><true/>`
          : ''
      }`
    : ''
  // What the app may do in the background: fetch for its task, audio for background audio,
  // location for a route the player started.
  const backgroundModes = [
    ...(declares(app, 'tasks') ? ['fetch'] : []),
    ...(pushRuns ? ['remote-notification'] : []),
    ...(declares(app, 'backgroundAudio') ? ['audio'] : []),
    ...(location?.background ? ['location'] : []),
  ]
  // How the device may be held, phone and tablet apart (an iPad app may be upside down).
  const orientations = (ipad: boolean) =>
    ({
      any: [
        'UIInterfaceOrientationPortrait',
        ...(ipad ? ['UIInterfaceOrientationPortraitUpsideDown'] : []),
        'UIInterfaceOrientationLandscapeLeft',
        'UIInterfaceOrientationLandscapeRight',
      ],
      portrait: [
        'UIInterfaceOrientationPortrait',
        ...(ipad ? ['UIInterfaceOrientationPortraitUpsideDown'] : []),
      ],
      landscape: [
        'UIInterfaceOrientationLandscapeLeft',
        'UIInterfaceOrientationLandscapeRight',
      ],
    }[app.orientation]
      .map((name) => `<string>${name}</string>`)
      .join(''))
  // The launch screen the config draws, or the system's plain one.
  const launchScreen = await iosLaunch(app, bundle)
  const plist = `${bundle}/Info.plist`
  await writeFile(
    plist,
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleExecutable</key><string>${executable}</string>
  <key>CFBundleIdentifier</key><string>${app.id}</string>
  <key>CFBundleName</key><string>${xml(app.name)}</string>
  <key>CFBundleDisplayName</key><string>${xml(app.shortName)}</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>${app.version}</string>
  <key>CFBundleVersion</key><string>${app.build}</string>
  <key>CFBundleSupportedPlatforms</key><array><string>${
    device ? 'iPhoneOS' : 'iPhoneSimulator'
  }</string></array>
  <key>MinimumOSVersion</key><string>17.0</string>
  <key>LSRequiresIPhoneOS</key><true/>
  <key>UIDeviceFamily</key><array><integer>1</integer><integer>2</integer></array>
  ${
    launchScreen
      ? '<key>UILaunchStoryboardName</key><string>LaunchScreen</string>'
      : '<key>UILaunchScreen</key><dict/>'
  }
  <key>UISupportedInterfaceOrientations</key><array>${orientations(
    false
  )}</array>
  <key>UISupportedInterfaceOrientations~ipad</key><array>${orientations(
    true
  )}</array>${usageStrings}${locationKeys}${
      backgroundModes.length > 0
        ? `
  <key>UIBackgroundModes</key><array>${backgroundModes
    .map((mode) => `<string>${mode}</string>`)
    .join('')}</array>`
        : ''
    }${
      declares(app, 'tasks')
        ? `
  <key>BGTaskSchedulerPermittedIdentifiers</key><array><string>${app.id}.task</string></array>`
        : ''
    }${
      declares(app, 'files')
        ? `
  <key>UIFileSharingEnabled</key><true/>
  <key>LSSupportsOpeningDocumentsInPlace</key><true/>`
        : ''
    }
  <key>UIApplicationSceneManifest</key>
  <dict>
    <key>UIApplicationSupportsMultipleScenes</key><false/>
    <key>UISceneConfigurations</key>
    <dict>
      <key>UIWindowSceneSessionRoleApplication</key>
      <array>
        <dict>
          <key>UISceneConfigurationName</key><string>Default</string>
          <key>UISceneDelegateClassName</key><string>SceneDelegate</string>
        </dict>
      </array>
    </dict>
  </dict>
</dict>
</plist>
`
  )
  run(['/usr/libexec/PlistBuddy', '-c', `Merge ${partial}`, plist])
  if (!device) {
    run(['codesign', '--force', '--sign', '-', bundle])
  } else if (sign) {
    await copyFolder(sign.profile, `${bundle}/embedded.mobileprovision`)
    run([
      'codesign',
      '--force',
      '--sign',
      sign.identity,
      '--entitlements',
      entitlementsFile,
      bundle,
    ])
  }
  if (!debug) assertNoTestStore(bundle, `${bundle}/${executable}`)
  return bundle
}

// A booted simulator's UDID whose name starts with SIMULATOR (default iPhone; e.g. iPad),
// booting the newest such device if none is. SIMULATOR_UDID names one exactly, for when
// several are booted.
export function simulator(kind = process.env.SIMULATOR ?? 'iPhone'): string {
  if (process.env.SIMULATOR_UDID) return process.env.SIMULATOR_UDID
  const { devices } = JSON.parse(
    run(['xcrun', 'simctl', 'list', 'devices', 'available', '-j'])
  )
  const all = Object.entries(devices)
    .filter(([runtime]) => runtime.includes('iOS'))
    .flatMap(([, list]) => list as any[])
  const matching = all.filter((d) => d.name.startsWith(kind))
  const booted = matching.find((d) => d.state === 'Booted')
  if (booted) return booted.udid
  const device = matching.at(-1)
  if (!device)
    throw new Error(`no ${kind} simulator: install an iOS runtime in Xcode`)
  run(['xcrun', 'simctl', 'boot', device.udid])
  run(['xcrun', 'simctl', 'bootstatus', device.udid, '-b'])
  return device.udid
}

// Installs an app on a simulator and opens it there.
export function launchInSimulator(
  bundle: string,
  id: string,
  udid = simulator()
) {
  run(['xcrun', 'simctl', 'install', udid, bundle])
  run(['xcrun', 'simctl', 'launch', '--terminate-running-process', udid, id])
  return udid
}

if (import.meta.main) {
  const { helloApp } = await import('./hello')
  const app = await helloApp()
  const bundle = await buildIosApp(app, { debug: true })
  run(['open', '-a', 'Simulator'])
  const udid = launchInSimulator(bundle, app.id)
  console.log(`launched ${app.id} on simulator ${udid}`)
}
