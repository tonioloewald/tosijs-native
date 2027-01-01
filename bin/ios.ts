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

  A store build (`store`) is a release device build wrapped in an Xcode archive
  (native/ios-store/<Name>.xcarchive), which `uploadIosArchive` hands to Xcode to sign for
  the App Store and upload. Its app is signed ad hoc: Xcode signs it again with the team's
  distribution certificate as it exports, so the build needs only the team's id. What App
  Store Connect checks of an upload, every build here has: the toolchain's DT* keys (without
  them Xcode takes the archive for a Mac app), a privacy manifest, no request for a
  permission the config does not declare, and a build number of its own.
*/
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  PKG,
  copyFolder,
  declares,
  fileName,
  filesShown,
  run,
  stage,
  storeBuildNumber,
  xml,
  type App,
} from './app'
import { simulatorTarget } from './simulator'

export { testStoreEnvironment } from './simulator'
import { appIcons } from './icons'
import { iosLaunch, launchColours } from './launch'
import { iosSettingsBundle } from './settings-bundle'

const DIR = join(PKG, 'shells/swift')

export type IosOptions = {
  /** the bridge's debug.* methods, and the test store where there are products */
  debug?: boolean
  /** for a device, not the Simulator */
  device?: boolean
  /** a device build is signed with these, when all three are given */
  /** legacyPrefix: sign under a profile whose App ID prefix is not the team's (prefixProblem) */
  sign?: {
    identity: string
    profile: string
    team: string
    legacyPrefix?: boolean
  }
  /** an archive for App Store Connect, for this team: a release device build, signed ad hoc */
  store?: { team: string }
  /** what the test store of a debug Simulator build says, for a picture of the app's prices */
  testStore?: TestStore
}

/**
 * The debug test store as it should look: each product's price, 0.99 where none is given, in the
 * store of a country (`FIN`, three letters) and its language (`fi_FI`), the US's otherwise.
 */
export type TestStore = {
  prices?: Record<string, string>
  storefront?: string
  locale?: string
}

// What Xcode writes into every app's Info.plist about the tools that built it. App Store
// Connect checks the SDK against its minimum, and without DTPlatformName Xcode's export takes
// an archive for a Mac app ("Failed Platform Validation" once it knows better).
const toolchains = new Map<string, string>()
function toolchainKeys(sdk: string): string {
  const known = toolchains.get(sdk)
  if (known) return known
  const sdkVersion = run(['xcrun', '--sdk', sdk, '--show-sdk-version']).trim()
  const sdkBuild = run([
    'xcrun',
    '--sdk',
    sdk,
    '--show-sdk-build-version',
  ]).trim()
  const xcode = run(['xcodebuild', '-version'])
  const [major = 0, minor = 0, patch = 0] = (
    /Xcode (\S+)/.exec(xcode)?.[1] ?? ''
  )
    .split('.')
    .map(Number)
  const keys = Object.entries({
    BuildMachineOSBuild: run(['sw_vers', '-buildVersion']).trim(),
    DTCompiler: 'com.apple.compilers.llvm.clang.1_0',
    DTPlatformBuild: sdkBuild,
    DTPlatformName: sdk,
    DTPlatformVersion: sdkVersion,
    DTSDKBuild: sdkBuild,
    DTSDKName: `${sdk}${sdkVersion}`,
    // 26.6 is 2660, as Xcode writes it.
    DTXcode: `${String(major).padStart(2, '0')}${minor}${patch}`,
    DTXcodeBuild: /Build version (\S+)/.exec(xcode)?.[1] ?? '',
  })
    .map(([key, value]) => `<key>${key}</key><string>${xml(value)}</string>`)
    .join('\n  ')
  toolchains.set(sdk, keys)
  return keys
}

// The privacy manifest: why the shell uses the APIs Apple asks a reason for, which App Store
// Connect requires of an upload. UserDefaults holds the app's own settings (CA92.1: only this
// app's); the files' modification dates are of files in the app's own container (C617.1).
// What the app itself collects is declared in App Store Connect (App Privacy), not here.
// Check again whenever the shell's Swift starts using another API on Apple's list.
const PRIVACY_MANIFEST = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>NSPrivacyAccessedAPITypes</key>
  <array>
    <dict>
      <key>NSPrivacyAccessedAPIType</key><string>NSPrivacyAccessedAPICategoryUserDefaults</string>
      <key>NSPrivacyAccessedAPITypeReasons</key><array><string>CA92.1</string></array>
    </dict>
    <dict>
      <key>NSPrivacyAccessedAPIType</key><string>NSPrivacyAccessedAPICategoryFileTimestamp</string>
      <key>NSPrivacyAccessedAPITypeReasons</key><array><string>C617.1</string></array>
    </dict>
  </array>
</dict>
</plist>
`

// TEST STORE (debug only). Purchases in the Simulator are answered by StoreKitTest's
// SKTestSession, from a StoreKit configuration file: no App Store Connect, no account, no
// person. Four things make that work, each found by a failure (spikes/storekit.md):
//   1. `-D STOREKIT_TEST` and StoreKitTest on the framework path, which compile and link
//      shells/swift/Sources/TosijsNativeCore/StoreTest.swift (nothing without the flag);
//   2. `Products.storekit` in the bundle, written here from the config's products;
//   3. `get-task-allow` in the app's entitlements, or the system refuses the session;
//   4. XCTest loadable when the app starts, which is the launch's job: see
//      `testStoreEnvironment`, used by bin/contract-ios.ts.

// A StoreKit configuration: each product a non-consumable, or, when the config says it is a
// subscription, an auto-renewable one in its group, renewing at its period. Only the ids,
// groups and periods matter: the shell asks the store about ids and maps nothing.
type TestProduct = {
  id: string
  subscription?: { group: string; period: string }
}
const PERIODS: Record<string, string> = {
  week: 'P1W',
  month: 'P1M',
  year: 'P1Y',
}
export const storeKitConfiguration = (
  products: TestProduct[],
  { prices = {}, storefront, locale }: TestStore = {}
) => {
  const unknown = Object.keys(prices).filter(
    (id) => !products.some((product) => product.id === id)
  )
  if (unknown.length > 0)
    throw new Error(`testStore.prices: no product is ${unknown.join(' or ')}`)
  // StoreKit reads a number here, and writes it as the storefront does: "14.99" is 14,99 € in Finland.
  for (const [id, price] of Object.entries(prices))
    if (!/^\d+(\.\d+)?$/.test(price))
      throw new Error(
        `testStore.prices.${id} is "${price}": a number, as 14.99, without its currency`
      )
  if (storefront != null && !/^[A-Z]{3}$/.test(storefront))
    throw new Error(
      `testStore.storefront is "${storefront}": a country's three letters, as FIN`
    )
  const priceOf = (id: string) => prices[id] ?? '0.99'
  const internalID = (index: number) =>
    `TOSIJS${String(index + 1).padStart(2, '0')}`
  const localizations = (id: string) => [
    { description: id, displayName: id, locale: 'en_US' },
  ]
  const groups = [
    ...new Set(
      products.flatMap((p) => (p.subscription ? [p.subscription.group] : []))
    ),
  ]
  return (
    JSON.stringify(
      {
        identifier: 'TOSIJS00',
        nonRenewingSubscriptions: [],
        products: products.flatMap((product, index) =>
          product.subscription
            ? []
            : [
                {
                  displayPrice: priceOf(product.id),
                  familyShareable: false,
                  internalID: internalID(index),
                  localizations: localizations(product.id),
                  productID: product.id,
                  referenceName: product.id,
                  type: 'NonConsumable',
                },
              ]
        ),
        settings: {
          ...(storefront ? { _storefront: storefront } : {}),
          ...(locale ? { _locale: locale } : {}),
        },
        subscriptionGroups: groups.map((group, g) => ({
          id: `TOSIJSG${g + 1}`,
          localizations: [],
          name: group,
          subscriptions: products.flatMap((product, index) =>
            product.subscription?.group == group
              ? [
                  {
                    adHocOffers: [],
                    codeOffers: [],
                    displayPrice: priceOf(product.id),
                    familyShareable: false,
                    groupNumber: 1,
                    internalID: internalID(index),
                    introductoryOffer: null,
                    localizations: localizations(product.id),
                    productID: product.id,
                    recurringSubscriptionPeriod:
                      PERIODS[product.subscription.period],
                    referenceName: product.id,
                    subscriptionGroupID: `TOSIJSG${g + 1}`,
                    type: 'RecurringSubscription',
                    winbackOffers: [],
                  },
                ]
              : []
          ),
        })),
        version: { major: 4, minor: 0 },
      },
      null,
      2
    ) + '\n'
  )
}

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

// A provisioning profile's entitlements, one (`raw`) or all of them (`xml1`), with nothing of it left
// in the temporary folder.
function entitlementsIn(
  profile: string,
  key: string,
  as: 'raw' | 'xml1'
): string {
  const folder = mkdtempSync(join(tmpdir(), 'tosijs-profile-'))
  try {
    const plist = join(folder, 'p.plist')
    run(['security', 'cms', '-D', '-i', profile, '-o', plist])
    return run(['plutil', '-extract', key, as, '-o', '-', plist])
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

// The App ID prefix the named profile grants this app. The app's application-identifier
// must carry it or a phone refuses the install, and it is not always the team's id: a
// team's wildcard profile can carry an older prefix (`E5ZY5BQFN8.*` on a team whose id is
// TSAD7CQ4HH). Read from the profile the caller named, never looked for.
export function profilePrefix(profile: string, id: string): string {
  const granted = entitlementsIn(
    profile,
    'Entitlements.application-identifier',
    'raw'
  ).trim()
  const prefix = granted.slice(0, granted.indexOf('.'))
  const pattern = granted.slice(prefix.length + 1)
  const covers = pattern.endsWith('*')
    ? id.startsWith(pattern.slice(0, -1))
    : pattern === id
  if (!prefix || !covers)
    throw new Error(`the profile ${profile} is for ${pattern}, not ${id}`)
  return prefix
}

// Whether the named profile grants an entitlement. A phone refuses to install an app signed
// with one its profile lacks ("invalid entitlements"), so a build checks before it signs.
export function profileGrants(profile: string, entitlement: string): boolean {
  return entitlementsIn(profile, 'Entitlements', 'xml1').includes(
    `<key>${entitlement}</key>`
  )
}

// The Associated Domains entitlement for the config's appLinks, `applinks:<domain>` for each:
// what makes iOS open the app for a link to its site, once the site serves the file that names
// the app (appSiteAssociation in src/config.tjs). null for an app that declares none.
export const ASSOCIATED_DOMAINS = 'com.apple.developer.associated-domains'

// Siri, which the App ID turns on for itself, and CarPlay's audio apps, which Apple grants on
// request (developer.apple.com/contact/carplay) and is then turned on for the App ID. A
// capability declared before its profile grants it can't be signed for a phone.
const LIBRARY_ENTITLEMENTS: [string, string, string][] = [
  [
    'siri',
    'com.apple.developer.siri',
    "Turn on Siri for the App ID (Xcode's Signing & Capabilities, or the developer account's Identifiers)",
  ],
  [
    'car',
    'com.apple.developer.carplay-audio',
    'Apple grants it on request (developer.apple.com/contact/carplay); then turn on CarPlay audio for the App ID, and declare `car` only from then',
  ],
]

// What Siri is told the app plays (INSupportedMediaCategories), by the config's `library`.
const MEDIA_CATEGORIES: Record<string, string> = {
  podcasts: 'INMediaCategoryPodcasts',
  music: 'INMediaCategoryMusic',
  audiobooks: 'INMediaCategoryAudiobooks',
  radio: 'INMediaCategoryRadio',
}

/*
  What a build for `siri` and `car` carries: the entitlement, the source that uses it, and what
  Info.plist says of it, all of them or none. `signed`: whether this build carries entitlements at
  all (a phone or store build, or a debug Simulator one). A release Simulator build can't
  (assertNoTestStore), and SiriKit ends an app that asks it anything without its entitlement (the
  0.10.0 review, item 5), so there the app is built without either, and can('siri') is false.
  `simulated`: the app's id, in a Simulator build. CarPlay's template host turns away an app with no
  application-identifier, and the car's screen stays empty with nothing said (its log has "Unable to
  locate an application-identifier for the client app"); its prefix must be a team's 10 characters.
  A phone build has its own from its profile.
*/
export function askable(
  capabilities: Record<string, any>,
  signed: boolean,
  simulated = ''
): {
  names: string[]
  entitlements: string[]
  sources: string[]
  plist: string
  scene: string
} {
  const granted = LIBRARY_ENTITLEMENTS.filter(
    ([name]) => signed && capabilities[name]
  )
  const names = granted.map(([name]) => name)
  const siri = names.includes('siri')
  const car = names.includes('car')
  return {
    names,
    entitlements: [
      ...(car && simulated
        ? [
            `<key>application-identifier</key><string>SIMULATOR0.${simulated}</string>`,
          ]
        : []),
      ...granted.map(([, key]) => `<key>${key}</key><true/>`),
    ],
    sources: [...(siri ? ['Siri.swift'] : []), ...(car ? ['Car.swift'] : [])],
    plist: siri
      ? `
  <key>NSSiriUsageDescription</key><string>${xml(capabilities.siri)}</string>
  <key>INIntentsSupported</key><array><string>INPlayMediaIntent</string></array>
  <key>INSupportedMediaCategories</key><array><string>${
    MEDIA_CATEGORIES[capabilities.library]
  }</string></array>`
      : '',
    // One window on the phone still (UIApplicationSupportsMultipleScenes is false): the car's
    // scene has a role of its own, and two phone windows would be two pages over one player.
    scene: car
      ? `
      <key>CPTemplateApplicationSceneSessionRoleApplication</key>
      <array>
        <dict>
          <key>UISceneClassName</key><string>CPTemplateApplicationScene</string>
          <key>UISceneConfigurationName</key><string>Car</string>
          <key>UISceneDelegateClassName</key><string>CarSceneDelegate</string>
        </dict>
      </array>`
      : '',
  }
}

// Why a profile can't sign what the app declares, or null: a phone refuses to install an app
// signed with an entitlement its profile lacks.
export function askableProblem(
  capabilities: Record<string, any>,
  grants: (entitlement: string) => boolean,
  profile: string
): string | null {
  for (const [name, entitlement, how] of LIBRARY_ENTITLEMENTS)
    if (capabilities[name] && !grants(entitlement))
      return (
        `the app declares ${name}, but the profile ${profile} does not grant ${entitlement}, ` +
        `so a phone would refuse to install it. ${how}, and make the profile again.`
      )
  return null
}

// What to do where Xcode wouldn't sign a store build for one of them: '' for an app that declares
// neither.
export const askableHint = (capabilities: Record<string, any>): string =>
  LIBRARY_ENTITLEMENTS.filter(([name]) => capabilities[name])
    .map(
      ([name, entitlement, how]) =>
        `. The app declares ${name}: if Xcode said the profile lacks ${entitlement}: ${how}, and upload again`
    )
    .join('')

export function associatedDomains(
  appLinks: { domains: string[] } | null | undefined
): string | null {
  if (!appLinks) return null
  return `<key>${ASSOCIATED_DOMAINS}</key><array>${appLinks.domains
    .map((domain) => `<string>applinks:${xml(domain)}</string>`)
    .join('')}</array>`
}

// cloudFiles: the app's iCloud container, which holds its iCloud Drive folder. One container,
// named after the app's id, as Xcode names one. Signing can't make it (an API key's export was
// refused for want of it, 2026-12-07): the account holder makes it once (BUILDING.md).
export const ICLOUD_CONTAINERS =
  'com.apple.developer.icloud-container-identifiers'
export function iCloudContainer(appId: string): string {
  return `iCloud.${appId}`
}
export function cloudFilesEntitlements(appId: string): string {
  const container = `<array><string>${xml(
    iCloudContainer(appId)
  )}</string></array>`
  return [
    `<key>${ICLOUD_CONTAINERS}</key>${container}`,
    '<key>com.apple.developer.icloud-services</key><array><string>CloudDocuments</string></array>',
    `<key>com.apple.developer.ubiquity-container-identifiers</key>${container}`,
  ].join('\n  ')
}
// The container's folder in iCloud Drive, shown under the app's name, holding files only (the
// app's folder is one flat folder). Only for files: true. With files: 'private' there is no
// entry: NSUbiquitousContainers only says how iCloud Drive shows a container (its absence, or
// NSUbiquitousContainerIsDocumentScopePublic left NO, Apple's default, shows nothing) and is
// not needed for the files to sync, which the entitlements do; and the shell keeps private files
// outside the container's Documents anyway (Files.swift), in what Apple calls its data scope,
// which iCloud Drive never lists, so a build that once said public can't show them either.
export function ubiquitousContainers(appId: string, name: string): string {
  return `
  <key>NSUbiquitousContainers</key><dict><key>${xml(
    iCloudContainer(appId)
  )}</key><dict>
    <key>NSUbiquitousContainerIsDocumentScopePublic</key><true/>
    <key>NSUbiquitousContainerName</key><string>${xml(name)}</string>
    <key>NSUbiquitousContainerSupportedFolderLevels</key><string>None</string>
  </dict></dict>`
}

// Why a phone build under `prefix` would trap its users, or null. A store build is always
// under the team's prefix, and a phone refuses to install over an app whose
// application-identifier differs ("rejecting upgrade"): a build from TestFlight or the App
// Store downloads, fails to install, and leaves the old one, until the app and everything it
// keeps are deleted. An app's iPhone build did, 2026-12-05.
// Files' Info.plist keys: the player's folder (files: true) shows in the Files app, under On My
// iPhone, and with cloudFiles under iCloud Drive; the app's private files (files: 'private')
// show in neither, and sync all the same with cloudFiles (the entitlements do that).
export function filesPlist(app: Pick<App, 'id' | 'name' | 'shell'>): string {
  if (!filesShown(app as App)) return ''
  return `
  <key>UIFileSharingEnabled</key><true/>
  <key>LSSupportsOpeningDocumentsInPlace</key><true/>${
    declares(app as App, 'cloudFiles')
      ? ubiquitousContainers(app.id, app.name)
      : ''
  }`
}

/*
  How the device may be held, phone and tablet apart (an iPad app may be upside down; the config
  may hold an iPhone upright and let an iPad turn). An iPad app that may be resized beside another
  (multitasking) must take all four orientations, or App Store Connect refuses the upload
  (ITMS-90474), so an app whose iPad orientation is locked runs full screen there:
  UIRequiresFullScreen (#5419), which iPadOS reads only on an iPad.
*/
export function orientationPlist(orientation: App['orientation']): string {
  const held = (ipad: boolean) =>
    ipad ? orientation.tablet : orientation.phone
  const names = (ipad: boolean) =>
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
    }[held(ipad)]
      .map((name) => `<string>${name}</string>`)
      .join(''))
  return [
    `<key>UISupportedInterfaceOrientations</key><array>${names(false)}</array>`,
    `<key>UISupportedInterfaceOrientations~ipad</key><array>${names(
      true
    )}</array>`,
    ...(orientation.tablet === 'any'
      ? []
      : ['<key>UIRequiresFullScreen</key><true/>']),
  ].join('\n  ')
}

export function prefixProblem(
  prefix: string,
  team: string,
  id: string
): string | null {
  if (prefix === team) return null
  return (
    `the profile gives ${id} the App ID prefix ${prefix}, not the team's (${team}). ` +
    `A TestFlight or App Store build, always under ${team}, would not install over this one: ` +
    `the phone would have to delete the app and what it keeps first. Sign with a profile for ` +
    `${id} under ${team} (Xcode makes "iOS Team Provisioning Profile: ${id}" once the App ID ` +
    `is registered), or, for an app that will never come from a store, add --legacy-prefix.`
  )
}

// What each permission's reason is called in an Apple app. Every capability with a reason is here:
// one left out would build with its translations dropped, so the build refuses it.
const USAGE_KEYS: Record<string, string[]> = {
  camera: ['NSCameraUsageDescription'],
  takePhoto: ['NSCameraUsageDescription'],
  microphone: ['NSMicrophoneUsageDescription'],
  siri: ['NSSiriUsageDescription'],
  location: [
    'NSLocationUsageDescription',
    'NSLocationWhenInUseUsageDescription',
  ],
  // No system asks for it with a sentence: WebKit has its own, and the shell answers that.
  motion: [],
}

// The config's languages: a folder each, `<language>.lproj`, in the app's resources. They are what
// the App Store's page and the system (its menus inside the app) take the app's languages from
// (board #5900). In each, the reasons that are said in more than one language; the Info.plist has
// the app's own, for a device in none of them. `unasked`: what this platform never asks for.
export async function appleLanguages(
  app: Pick<App, 'languages' | 'reasons'>,
  resources: string,
  unasked: string[] = []
) {
  const [own] = app.languages
  for (const language of app.languages) {
    const folder = join(resources, `${language}.lproj`)
    await mkdir(folder, { recursive: true })
    const asked = Object.entries(app.reasons).filter(
      ([capability]) => !unasked.includes(capability)
    )
    const said = asked.flatMap(([capability, reasons]) => {
      const keys = USAGE_KEYS[capability]
      if (!keys)
        throw new Error(
          `bin/ios.ts USAGE_KEYS does not say what "${capability}" is asked for with`
        )
      return keys.map(
        (key) =>
          `\n  <key>${key}</key><string>${xml(
            reasons[language] ?? reasons[own]
          )}</string>`
      )
    })
    const strings = join(folder, 'InfoPlist.strings')
    await writeFile(
      strings,
      `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>${said.join('')}
</dict>
</plist>
`
    )
    // As Xcode leaves them in an app.
    run(['plutil', '-convert', 'binary1', strings])
  }
}

// Builds the app and returns the .app's path, or for a store build the archive's.
export async function buildIosApp(
  app: App,
  {
    debug = false,
    device: forDevice = false,
    sign,
    store,
    testStore,
  }: IosOptions = {}
): Promise<string> {
  if (store && (debug || sign))
    throw new Error(
      'a store build is a release build, signed by Xcode as it uploads: leave out --debug and the signing identity'
    )
  const device = forDevice || store != null
  if (testStore && (!debug || device))
    throw new Error(
      'testStore is for a debug build for the Simulator: nowhere else has a test store'
    )
  const staged = await stage(app)
  const archive = join(app.out, 'ios-store', `${fileName(app.name)}.xcarchive`)
  const bundle = store
    ? join(archive, 'Products', 'Applications', `${fileName(app.name)}.app`)
    : join(
        app.out,
        device ? 'ios' : 'ios-simulator',
        `${fileName(app.name)}.app`
      )
  // A new number for every upload (App Store Connect refuses one it has had); otherwise the
  // one that goes up with the version.
  const buildNumber = store ? storeBuildNumber() : String(app.build)
  if (store) await rm(archive, { recursive: true, force: true })
  // The executable's name is the process's: the app's name, as far as a file name allows.
  const executable = app.name.replace(/[^A-Za-z0-9]/g, '') || 'App'
  const sdk = device ? 'iphoneos' : 'iphonesimulator'
  await rm(bundle, { recursive: true, force: true })
  await mkdir(bundle, { recursive: true })

  // The app is built for its config: what the config declares decides the entitlements and
  // Info.plist keys, and nothing else gets in.
  const entitlements: string[] = []
  const team = sign?.team ?? store?.team
  // iCloud's key-value store only works with its entitlement, under the team's prefix.
  if (declares(app, 'cloudSaves') && (!device || team))
    entitlements.push(
      `<key>com.apple.developer.ubiquity-kvstore-identifier</key><string>${
        team ?? 'SIMULATOR00'
      }.${app.id}</string>`
    )
  // The App ID's prefix: the named profile's, or for a store build the team's, which is every
  // App ID's prefix now (Xcode's export refuses an archive whose prefix its profile lacks).
  // A phone build under another prefix is refused unless asked for (prefixProblem).
  const prefix = sign ? profilePrefix(sign.profile, app.id) : team
  const trap = sign ? prefixProblem(prefix!, sign.team, app.id) : null
  if (trap && !sign?.legacyPrefix) throw new Error(trap)
  if (sign || store)
    entitlements.push(
      `<key>application-identifier</key><string>${prefix}.${app.id}</string>`,
      `<key>com.apple.developer.team-identifier</key><string>${team}</string>`
    )
  // Universal Links (appLinks): the domains whose links open the app. A device build signs them
  // in (the App ID needs Associated Domains: Xcode's automatic signing turns it on as it makes
  // the profile; a profile named here must already grant it, or the phone refuses the install).
  // A debug Simulator build carries them in its binary, as the others; a release Simulator
  // build carries no entitlements at all (assertNoTestStore).
  const domains = associatedDomains(app.shell.capabilities.appLinks)
  if (domains && (device ? team != null : debug)) {
    if (sign && !profileGrants(sign.profile, ASSOCIATED_DOMAINS))
      throw new Error(
        `the app declares appLinks, but the profile ${sign.profile} does not grant Associated Domains, ` +
          `so a phone would refuse to install it. Turn on Associated Domains for ${app.id} ` +
          `(Xcode's Signing & Capabilities, or the developer account's Identifiers) and make the profile again.`
      )
    entitlements.push(domains)
  }
  // cloudFiles: the files folder in the app's iCloud container. Signed in as appLinks is (a
  // store build's profile is made with it; a profile named here must grant it); a debug
  // Simulator build carries it in its binary (iCloud Drive there needs an Apple Account signed in
  // in the Simulator's Settings); a release Simulator build carries no entitlements at all.
  const cloudFiles =
    declares(app, 'cloudFiles') &&
    declares(app, 'files') &&
    (device ? team != null : debug)
  if (cloudFiles) {
    if (sign && !profileGrants(sign.profile, ICLOUD_CONTAINERS))
      throw new Error(
        `the app declares cloudFiles, but the profile ${sign.profile} does not grant iCloud containers, ` +
          `so a phone would refuse to install it. Turn on iCloud (CloudKit or iCloud Documents) with the container ` +
          `${iCloudContainer(app.id)} for ${
            app.id
          } (Xcode's Signing & Capabilities, or the developer account's Identifiers) ` +
          `and make the profile again.`
      )
    entitlements.push(cloudFilesEntitlements(app.id))
  }
  // Siri and the car's screen: signed in as appLinks is, or carried in a debug Simulator build.
  const asked = askable(
    app.shell.capabilities,
    device ? team != null : debug,
    device ? '' : app.id
  )
  const ungranted = sign
    ? askableProblem(
        app.shell.capabilities,
        (entitlement) => profileGrants(sign.profile, entitlement),
        sign.profile
      )
    : null
  if (ungranted) throw new Error(ungranted)
  entitlements.push(...asked.entitlements)
  // The test store (see TEST STORE above): only a debug Simulator build of an app with
  // products. StoreKitTest does not exist on a device.
  const storeFlags: string[] = []
  if (debug && !device && app.shell.products.length > 0) {
    const sdkPath = run(['xcrun', '--sdk', sdk, '--show-sdk-path'])
    storeFlags.push(
      '-D',
      'STOREKIT_TEST',
      '-F',
      `${sdkPath.trim()}/Developer/Library/Frameworks`
    )
    await writeFile(
      `${bundle}/Products.storekit`,
      storeKitConfiguration(app.config.products, testStore)
    )
  }
  // A debug Simulator build of an app with a task takes a silent push as a run, because the
  // Simulator cannot run a refresh task (bin/tasks-ios.ts); the push needs this entitlement.
  // An ask with no screen is sent the same way (bin/library-ios.ts).
  const pushRuns =
    debug && !device && (declares(app, 'tasks') || declares(app, 'library'))
  if (pushRuns)
    entitlements.push('<key>aps-environment</key><string>development</string>')
  // A debugger may attach to a debug build; the test store needs that too.
  if (debug && (storeFlags.length > 0 || sign))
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
  // What the config does not declare is left out of the binary, not only refused: App Store
  // Connect reads the binary, and asks for a reason to use location or the camera from an app
  // that has the request in it, even one that never makes it.
  const without = [
    ...(declares(app, 'location') ? [] : ['TOSIJS_WITHOUT_LOCATION']),
    ...(declares(app, 'camera') || declares(app, 'microphone')
      ? []
      : ['TOSIJS_WITHOUT_CAPTURE']),
    ...(asked.names.includes('siri') ? ['TOSIJS_SIRI'] : []),
  ].flatMap((flag) => ['-D', flag])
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
    ...without,
    ...storeFlags,
    '-module-name',
    'TosijsNativeApp',
    ...readdirSync(`${DIR}/Sources/TosijsNativeCore`)
      .filter((file) => file.endsWith('.swift'))
      .map((file) => `${DIR}/Sources/TosijsNativeCore/${file}`),
    `${DIR}/ios/main.swift`,
    ...asked.sources.map((file) => `${DIR}/ios/${file}`),
    ...inBinary,
    '-o',
    `${bundle}/${executable}`,
  ])
  await copyFolder(staged, `${bundle}/web`)
  await writeFile(`${bundle}/PrivacyInfo.xcprivacy`, PRIVACY_MANIFEST)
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
  // And the launch screen's colours, light and dark, which its storyboard names.
  const colours = await launchColours(app, tmp)
  run([
    'xcrun',
    'actool',
    catalog,
    colours,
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
      // The camera's own usage string, and nothing else of the camera's: what Take Photo in a
      // file input's menu asks with (and what ends an app that has none).
      ['takePhoto', 'NSCameraUsageDescription'],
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
  // What the app may do in the background: fetch for its task, audio for background audio,
  // location for a route the player started.
  const backgroundModes = [
    // (The Simulator delivers a silent push as a background fetch: a debug build takes both.)
    ...(declares(app, 'tasks') || pushRuns ? ['fetch'] : []),
    ...(pushRuns ? ['remote-notification'] : []),
    ...(declares(app, 'backgroundAudio') ? ['audio'] : []),
    ...(location?.background ? ['location'] : []),
  ]
  await iosLaunch(app, bundle)
  await appleLanguages(app, bundle)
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
  <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
  <key>CFBundleDevelopmentRegion</key><string>${
    app.languages[0] ?? 'en'
  }</string>
  <key>CFBundleShortVersionString</key><string>${app.version}</string>
  <key>CFBundleVersion</key><string>${buildNumber}</string>
  <key>CFBundleSupportedPlatforms</key><array><string>${
    device ? 'iPhoneOS' : 'iPhoneSimulator'
  }</string></array>
  ${toolchainKeys(sdk)}
  <key>MinimumOSVersion</key><string>17.0</string>
  <key>UIRequiredDeviceCapabilities</key><array><string>arm64</string></array>
  <key>LSRequiresIPhoneOS</key><true/>
  <key>UIDeviceFamily</key><array><integer>1</integer><integer>2</integer></array>
  <key>UILaunchStoryboardName</key><string>LaunchScreen</string>
  ${orientationPlist(
    app.orientation
  )}${usageStrings}${locationKeys}${cleartextKeys}${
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
    }${filesPlist(app)}${
      app.usesNonExemptEncryption == null
        ? ''
        : `
  <key>ITSAppUsesNonExemptEncryption</key><${app.usesNonExemptEncryption}/>`
    }
${asked.plist}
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
      </array>${asked.scene}
    </dict>
  </dict>
</dict>
</plist>
`
  )
  run(['/usr/libexec/PlistBuddy', '-c', `Merge ${partial}`, plist])
  if (!device) {
    run(['codesign', '--force', '--sign', '-', bundle])
  } else if (store) {
    // Ad hoc, with the entitlements Xcode's export reads to choose the profile.
    run([
      'codesign',
      '--force',
      '--sign',
      '-',
      '--entitlements',
      entitlementsFile,
      bundle,
    ])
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
  if (!store) return bundle
  await mkdir(join(archive, 'dSYMs'), { recursive: true })
  await writeFile(
    join(archive, 'Info.plist'),
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>ApplicationProperties</key>
  <dict>
    <key>ApplicationPath</key><string>Applications/${xml(
      fileName(app.name)
    )}.app</string>
    <key>Architectures</key><array><string>arm64</string></array>
    <key>CFBundleIdentifier</key><string>${app.id}</string>
    <key>CFBundleShortVersionString</key><string>${app.version}</string>
    <key>CFBundleVersion</key><string>${buildNumber}</string>
    <key>SigningIdentity</key><string>-</string>
    <key>Team</key><string>${store.team}</string>
  </dict>
  <key>ArchiveVersion</key><integer>2</integer>
  <key>CreationDate</key><date>${new Date()
    .toISOString()
    .replace(/\.\d+Z$/, 'Z')}</date>
  <key>Name</key><string>${xml(app.name)}</string>
  <key>SchemeName</key><string>${xml(app.name)}</string>
</dict>
</plist>
`
  )
  return archive
}

/*
  Hands a store build's archive to Xcode, which signs it for the App Store with the team's
  distribution certificate and uploads it to App Store Connect. This is the one step that acts
  in the developer's Apple account: with -allowProvisioningUpdates, Xcode uses the account it is
  signed in to (Settings, Accounts), and makes the certificate and the App Store profile if the
  team has none. It never runs on its own: `tosijs-native upload` is the developer's command.

  `internal` marks the build for internal TestFlight testing only: App Store Connect will not
  take it to external testers or App Review, whatever is chosen there later. For a build that
  must never reach the store (a tester's build, with everything unlocked).

  `key` is an App Store Connect API key to use instead of Xcode's signed-in account (Users and
  Access, Integrations; an Admin key, for Xcode to make the certificate): its file's path, its
  id and its issuer's, handed to Xcode as they are. The key itself is never read here.
*/
export type ApiKey = { file: string; id: string; issuer: string }

// What Xcode is told to do with the archive: sign it for App Store Connect and send it, for
// internal TestFlight testing only when `internal` (bin/ios.test.ts holds it to that).
export function exportOptions(team: string, internal: boolean): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>upload</string>
  <key>teamID</key><string>${xml(team)}</string>
  <key>signingStyle</key><string>automatic</string>
  <key>manageAppVersionAndBuildNumber</key><false/>
  <key>uploadSymbols</key><false/>
  <key>testFlightInternalTestingOnly</key><${internal === true}/>
</dict>
</plist>
`
}

export function uploadIosArchive(
  archive: string,
  team: string,
  { internal = false, key }: { internal?: boolean; key?: ApiKey } = {}
): number {
  const work = mkdtempSync(join(tmpdir(), 'tosijs-upload-'))
  const options = join(work, 'ExportOptions.plist')
  writeFileSync(options, exportOptions(team, internal))
  return Bun.spawnSync(
    [
      'xcodebuild',
      '-exportArchive',
      '-archivePath',
      archive,
      '-exportOptionsPlist',
      options,
      '-exportPath',
      join(work, 'export'),
      '-allowProvisioningUpdates',
      ...(key
        ? [
            '-authenticationKeyPath',
            key.file,
            '-authenticationKeyID',
            key.id,
            '-authenticationKeyIssuerID',
            key.issuer,
          ]
        : []),
    ],
    { stdout: 'inherit', stderr: 'inherit' }
  ).exitCode
}

// The Simulator this repo's own checks run on, by its UDID (./simulator.ts).
export const simulator = (): string => simulatorTarget().udid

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
