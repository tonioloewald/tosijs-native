/*
  The Swift shell on iOS / iPadOS, in the Simulator.

    bun run ios            # build, install and open the hello app in a Simulator
    bun run contract:ios   # the same, running the contract inside it (exits with the result)
    SIMULATOR=iPad bun run contract:ios   # on an iPad
    SIMULATOR_UDID=<udid> bun run contract:ios   # on exactly that booted simulator

  SwiftPM can't make an iOS .app, so this compiles TosijsNativeCore and ios/main.swift
  into one module with swiftc and assembles the bundle: Info.plist, the hello page in
  `web/`, and the layered icon compiled by actool for iOS. Simulator builds are signed ad
  hoc; a device build needs a provisioning profile (Apple Developer account).
*/
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { mkdtempSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { buildHello, SHELL_CONFIG } from './hello'
import { ICON_NAME } from './icons'

export const BUNDLE_ID = 'net.tosijs.native-hello'
const DIR = resolve('shells/swift')
export const APP = resolve(DIR, 'build/ios-sim/tosijs-native hello.app')
const EXECUTABLE = 'TosijsNativeHello'

const run = (cmd: string[]) => {
  const r = Bun.spawnSync(cmd, { stdout: 'pipe', stderr: 'pipe' })
  if (r.exitCode !== 0)
    throw new Error(`${cmd.join(' ')}\n${r.stdout}${r.stderr}`)
  return r.stdout.toString()
}

export async function buildIosApp() {
  await rm(APP, { recursive: true, force: true })
  await mkdir(APP, { recursive: true })
  // The app is built for its config: what the config declares decides the entitlements and
  // Info.plist keys, and nothing else gets in.
  const config = JSON.parse(
    await readFile(`shells/hello/dist/${SHELL_CONFIG}`, 'utf8')
  )
  const declares = (capability: string) =>
    config.capabilities?.[capability] != null
  // iCloud's key-value store only works with its entitlement. A Simulator build takes
  // entitlements from a section of the binary; signing them in (codesign --entitlements)
  // with an ad hoc signature stops the app launching at all. A device or store build
  // signs them with a real identity and a provisioning profile instead.
  const entitled: string[] = []
  if (declares('cloudSaves')) {
    const entitlements = join(
      mkdtempSync(join(tmpdir(), 'entitlements-')),
      'simulator.entitlements'
    )
    await writeFile(
      entitlements,
      `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>com.apple.developer.ubiquity-kvstore-identifier</key><string>SIMULATOR00.${BUNDLE_ID}</string>
</dict>
</plist>
`
    )
    for (const flag of [
      '-sectcreate',
      '__TEXT',
      '__entitlements',
      entitlements,
    ])
      entitled.push('-Xlinker', flag)
  }
  run([
    'xcrun',
    '-sdk',
    'iphonesimulator',
    'swiftc',
    '-target',
    'arm64-apple-ios17.0-simulator',
    '-swift-version',
    '6',
    '-parse-as-library',
    '-D',
    'DEBUG',
    '-Onone',
    '-module-name',
    EXECUTABLE,
    ...readdirSync(`${DIR}/Sources/TosijsNativeCore`)
      .filter((file) => file.endsWith('.swift'))
      .map((file) => `${DIR}/Sources/TosijsNativeCore/${file}`),
    `${DIR}/ios/main.swift`,
    ...entitled,
    '-o',
    `${APP}/${EXECUTABLE}`,
  ])
  await cp('shells/hello/dist', `${APP}/web`, { recursive: true })

  // The layered icon, for iPhone and iPad; actool's partial plist names it (CFBundleIcons).
  const partial = join(mkdtempSync(join(tmpdir(), 'actool-')), 'partial.plist')
  run([
    'xcrun',
    'actool',
    resolve('shells/icon/AppIcon.icon'),
    '--compile',
    APP,
    '--output-partial-info-plist',
    partial,
    '--app-icon',
    ICON_NAME,
    '--platform',
    'iphonesimulator',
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
  const xml = (text: string) =>
    text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const usageStrings = (
    [
      ['camera', 'NSCameraUsageDescription'],
      ['microphone', 'NSMicrophoneUsageDescription'],
    ] as const
  )
    .filter(([capability]) => declares(capability))
    .map(
      ([capability, key]) => `
  <key>${key}</key><string>${xml(config.capabilities[capability])}</string>`
    )
    .join('')
  const plist = `${APP}/Info.plist`
  await writeFile(
    plist,
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleExecutable</key><string>${EXECUTABLE}</string>
  <key>CFBundleIdentifier</key><string>${BUNDLE_ID}</string>
  <key>CFBundleName</key><string>tosijs-native hello</string>
  <key>CFBundleDisplayName</key><string>tosijs hello</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>0.0.0</string>
  <key>CFBundleVersion</key><string>0.0.0</string>
  <key>CFBundleSupportedPlatforms</key><array><string>iPhoneSimulator</string></array>
  <key>MinimumOSVersion</key><string>17.0</string>
  <key>LSRequiresIPhoneOS</key><true/>
  <key>UIDeviceFamily</key><array><integer>1</integer><integer>2</integer></array>
  <key>UILaunchScreen</key><dict/>${usageStrings}${
      declares('files')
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
  run(['codesign', '--force', '--sign', '-', APP])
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

if (import.meta.main) {
  await buildHello()
  await buildIosApp()
  const udid = simulator()
  run(['open', '-a', 'Simulator'])
  run(['xcrun', 'simctl', 'install', udid, APP])
  run([
    'xcrun',
    'simctl',
    'launch',
    '--terminate-running-process',
    udid,
    BUNDLE_ID,
  ])
  console.log(`launched ${BUNDLE_ID} on simulator ${udid}`)
}
