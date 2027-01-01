/*
  The Swift shell on macOS as an .app: any app, from its config (bin/app.ts).

    bun run app:swift    # the hello app, into shells/hello/native/mac/

  A release build of the shell (SwiftPM, compiled into the app's work folder so the package
  itself is only read), with the web build in Contents/Resources/web. Signed ad hoc, which
  runs on this Mac. Developer ID signing and notarisation are the release pipeline's job
  (bin/release.ts; see PLAN.md and deployment.md "Tauri desktop apps"); it signs with the
  entitlements this writes beside the app, which a hardened runtime needs for the device
  permissions the config declares.
*/
import { cp, mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  PKG,
  copyFolder,
  declares,
  fileName,
  filesShown,
  run,
  stage,
  xml,
  type App,
} from './app'
import { appIcons, verifyAppIcon } from './icons'
import { macLaunch } from './launch'
import { appleLanguages, assertNoTestStore } from './ios'

const DIR = join(PKG, 'shells/swift')

// The entitlements a signed build of this app needs: written beside the .app.
export const macEntitlements = (bundle: string) =>
  bundle.replace(/\.app$/, '.entitlements')

// Builds the app and returns the .app's path.
export async function buildMacApp(app: App): Promise<string> {
  const staged = await stage(app)
  const bundle = join(app.out, 'mac', `${fileName(app.name)}.app`)
  const executable = app.name.replace(/[^A-Za-z0-9]/g, '') || 'App'
  const scratch = join(app.work, 'swift')
  const swift = [
    'swift',
    'build',
    '-c',
    'release',
    '--package-path',
    DIR,
    '--scratch-path',
    scratch,
    '--product',
    'TosijsNativeShell',
  ]
  run(swift)
  const built = join(
    run([...swift, '--show-bin-path']).trim(),
    'TosijsNativeShell'
  )

  await rm(bundle, { recursive: true, force: true })
  await mkdir(`${bundle}/Contents/MacOS`, { recursive: true })
  await mkdir(`${bundle}/Contents/Resources`, { recursive: true })
  await cp(built, `${bundle}/Contents/MacOS/${executable}`)
  await copyFolder(staged, `${bundle}/Contents/Resources/web`)

  // The icon: the .icns for macOS before 26, and the layered one beside it when the app
  // has one (CFBundleIconName, in Assets.car).
  const icons = appIcons(app)
  await cp(icons.icns, `${bundle}/Contents/Resources/icon.icns`)
  if (icons.car) await cp(icons.car, `${bundle}/Contents/Resources/Assets.car`)
  // The launch image, for the overlay the shell draws until the page is ready.
  await macLaunch(app, `${bundle}/Contents/Resources`)
  // (A Mac's file panel never offers the camera, and the Mac's shell has no Siri.)
  await appleLanguages(app, `${bundle}/Contents/Resources`, [
    'takePhoto',
    'siri',
  ])

  // A usage string for exactly the device permissions the config declares, and for a
  // hardened runtime the entitlement that goes with each.
  const devices = (
    [
      [
        'camera',
        'NSCameraUsageDescription',
        'com.apple.security.device.camera',
      ],
      [
        'microphone',
        'NSMicrophoneUsageDescription',
        'com.apple.security.device.audio-input',
      ],
    ] as const
  ).filter(([capability]) => declares(app, capability))
  // Location: its reason under both keys macOS reads, and its entitlement.
  const location = app.shell.capabilities.location
  // (NSLocationDefaultAccuracyReduced is not a macOS key: approximate is the shell's
  // reduced accuracy there.)
  const locationKeys = location
    ? `
  <key>NSLocationUsageDescription</key><string>${xml(location.reason)}</string>
  <key>NSLocationWhenInUseUsageDescription</key><string>${xml(
    location.reason
  )}</string>`
    : ''
  // cleartextMedia: plain-HTTP audio and video, for the page and the shell's own downloads. App
  // Transport Security has one key that covers both (NSAllowsArbitraryLoads; Apple ignores it
  // when the web-content or media keys are present, so those are left out). The page stays held
  // by its content policy (http: for media alone), the shell's downloads by allowedMediaLink, and
  // net.text, artwork and links by allowedLink: nothing else gains plain HTTP. App Review asks
  // why: podcast audio from publishers' own servers.
  const cleartextKeys = declares(app, 'cleartextMedia')
    ? `
  <key>NSAppTransportSecurity</key><dict><key>NSAllowsArbitraryLoads</key><true/></dict>`
    : ''
  // Files: the shell keeps them in Documents, in a folder named after the app, and macOS
  // asks the player once with this reason. Private files are in the app's own folder from the
  // start, which needs no asking.
  const filesKey = filesShown(app)
    ? `
  <key>NSDocumentsFolderUsageDescription</key><string>${xml(
    `${app.name} keeps your files in Documents, in a folder named ${app.name}.`
  )}</string>`
    : ''
  await writeFile(
    `${bundle}/Contents/Info.plist`,
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleExecutable</key><string>${executable}</string>
  <key>CFBundleIdentifier</key><string>${app.id}</string>
  <key>CFBundleName</key><string>${xml(app.name)}</string>
  <key>CFBundleDisplayName</key><string>${xml(app.name)}</string>
  <key>CFBundleIconFile</key><string>icon</string>${
    icons.car
      ? `
  <key>CFBundleIconName</key><string>${icons.name}</string>`
      : ''
  }
  <key>CFBundlePackageType</key><string>APPL</string>${
    app.languages.length > 0
      ? `
  <key>CFBundleDevelopmentRegion</key><string>${app.languages[0]}</string>`
      : ''
  }
  <key>CFBundleShortVersionString</key><string>${app.version}</string>
  <key>CFBundleVersion</key><string>${app.build}</string>
  <key>LSMinimumSystemVersion</key><string>14.0</string>
  <key>NSHighResolutionCapable</key><true/>${devices
    .map(
      ([capability, key]) => `
  <key>${key}</key><string>${xml(app.shell.capabilities[capability])}</string>`
    )
    .join('')}${locationKeys}${filesKey}${cleartextKeys}
</dict>
</plist>
`
  )
  // Not appLinks: on a Mac, Associated Domains is an entitlement only a provisioning profile can
  // grant, and macOS refuses to launch an app signed with one no profile grants (this ad hoc
  // build, or Developer ID alone). A Mac App Store build, or a Developer ID one with a profile,
  // would add `com.apple.developer.associated-domains` here (associatedDomains in bin/ios.ts);
  // the shell already takes a link that reaches it, and reports appLinks only when signed so.
  await writeFile(
    macEntitlements(bundle),
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>${devices
      .map(
        ([, , entitlement]) => `
  <key>${entitlement}</key><true/>`
      )
      .join('')}${
      location
        ? `
  <key>com.apple.security.personal-information.location</key><true/>`
        : ''
    }
</dict>
</plist>
`
  )
  run(['codesign', '--force', '--sign', '-', bundle])
  if (icons.car) verifyAppIcon(bundle)
  // Nothing of the debug test store (StoreKitTest, a .storekit file) may be in here.
  assertNoTestStore(bundle, `${bundle}/Contents/MacOS/${executable}`)
  return bundle
}
