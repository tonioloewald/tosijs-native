// The iOS build's rules that need no Xcode.
import { expect, test } from 'bun:test'
import {
  askable,
  askableHint,
  askableProblem,
  storeKitConfiguration,
  associatedDomains,
  cloudFilesEntitlements,
  exportOptions,
  filesPlist,
  orientationPlist,
  prefixProblem,
  ubiquitousContainers,
} from './ios'

test('a phone build under the team prefix is fine; another prefix would trap the store build', () => {
  expect(
    prefixProblem('TSAD7CQ4HH', 'TSAD7CQ4HH', 'com.example.app')
  ).toBeNull()
  const problem = prefixProblem('E5ZY5BQFN8', 'TSAD7CQ4HH', 'com.example.app')
  expect(problem).toContain('E5ZY5BQFN8')
  expect(problem).toContain('iOS Team Provisioning Profile: com.example.app')
  expect(problem).toContain('--legacy-prefix')
})

test("an app's links are its Associated Domains, one applinks: entry a domain; none without appLinks", () => {
  expect(associatedDomains(undefined)).toBeNull()
  expect(
    associatedDomains({ domains: ['example.com', 'www.example.com'] })
  ).toBe(
    '<key>com.apple.developer.associated-domains</key><array><string>applinks:example.com</string><string>applinks:www.example.com</string></array>'
  )
})

test("cloudFiles: the app's one iCloud container, for iCloud Drive, shown under the app's name", () => {
  const entitlements = cloudFilesEntitlements('net.example.app')
  expect(entitlements).toContain(
    '<key>com.apple.developer.icloud-container-identifiers</key><array><string>iCloud.net.example.app</string></array>'
  )
  expect(entitlements).toContain(
    '<key>com.apple.developer.icloud-services</key><array><string>CloudDocuments</string></array>'
  )
  expect(entitlements).toContain(
    '<key>com.apple.developer.ubiquity-container-identifiers</key><array><string>iCloud.net.example.app</string></array>'
  )
  const plist = ubiquitousContainers('net.example.app', 'Tom & Jerry')
  expect(plist).toContain('<key>iCloud.net.example.app</key>')
  expect(plist).toContain('<string>Tom &amp; Jerry</string>')
  expect(plist).toContain(
    '<key>NSUbiquitousContainerIsDocumentScopePublic</key><true/>'
  )
})

test("the player's files show in the Files app and iCloud Drive; private files in neither", () => {
  const app = (capabilities: Record<string, unknown>) =>
    ({ id: 'net.example.app', name: 'Example', shell: { capabilities } } as any)
  const shown = filesPlist(app({ files: true }))
  expect(shown).toContain('<key>UIFileSharingEnabled</key><true/>')
  expect(shown).toContain('<key>LSSupportsOpeningDocumentsInPlace</key><true/>')
  expect(shown).not.toContain('NSUbiquitousContainers')
  const inICloud = filesPlist(app({ files: true, cloudFiles: true }))
  expect(inICloud).toContain('<key>UIFileSharingEnabled</key><true/>')
  expect(inICloud).toContain('<key>NSUbiquitousContainers</key>')
  // Private: no key that shows the folder anywhere, in iCloud or not.
  expect(filesPlist(app({ files: 'private' }))).toBe('')
  expect(filesPlist(app({ files: 'private', cloudFiles: true }))).toBe('')
  expect(filesPlist(app({}))).toBe('')
})

test('an upload for internal testing only says so to App Store Connect; one that is not, does not', () => {
  expect(exportOptions('TEAM000000', true)).toContain(
    '<key>testFlightInternalTestingOnly</key><true/>'
  )
  expect(exportOptions('TEAM000000', false)).toContain(
    '<key>testFlightInternalTestingOnly</key><false/>'
  )
  expect(exportOptions('TEAM000000', true)).toContain(
    '<key>teamID</key><string>TEAM000000</string>'
  )
})

test('an iPad app takes all four orientations, or runs full screen: never a locked one that multitasks (ITMS-90474, #5419)', () => {
  const ipad = (plist: string) =>
    plist.match(
      /UISupportedInterfaceOrientations~ipad<\/key><array>(.*?)<\/array>/
    )![1]
  const all = [
    'UIInterfaceOrientationPortrait',
    'UIInterfaceOrientationPortraitUpsideDown',
    'UIInterfaceOrientationLandscapeLeft',
    'UIInterfaceOrientationLandscapeRight',
  ]
  for (const orientation of ['any', 'portrait', 'landscape'] as const) {
    const plist = orientationPlist({ phone: orientation, tablet: orientation })
    const takesAll = all.every((name) =>
      ipad(plist).includes(`<string>${name}</string>`)
    )
    const fullScreen = plist.includes('<key>UIRequiresFullScreen</key><true/>')
    // Apple's rule: multitasking needs all four; a full-screen app may lock.
    expect(takesAll || fullScreen).toBe(true)
    // Full screen only when locked: an app that turns keeps iPad multitasking.
    expect(fullScreen).toBe(orientation !== 'any')
  }
  expect(orientationPlist({ phone: 'portrait', tablet: 'portrait' })).toContain(
    '<key>UISupportedInterfaceOrientations</key><array><string>UIInterfaceOrientationPortrait</string></array>'
  )
})

test('an iPhone held upright beside an iPad that turns: the iPad takes all four and keeps multitasking', () => {
  const plist = orientationPlist({ phone: 'portrait', tablet: 'any' })
  expect(plist).toContain(
    '<key>UISupportedInterfaceOrientations</key><array><string>UIInterfaceOrientationPortrait</string></array>'
  )
  expect(plist).toContain(
    '<key>UISupportedInterfaceOrientations~ipad</key><array><string>UIInterfaceOrientationPortrait</string><string>UIInterfaceOrientationPortraitUpsideDown</string><string>UIInterfaceOrientationLandscapeLeft</string><string>UIInterfaceOrientationLandscapeRight</string></array>'
  )
  expect(plist).not.toContain('UIRequiresFullScreen')
})

const RADIO = { backgroundAudio: true, library: 'podcasts' }

test('Siri and the car: the entitlement, the source and Info.plist together, or none of them', () => {
  const both = askable(
    { ...RADIO, siri: 'Ask for a show & more', car: true },
    true
  )
  expect(both.entitlements).toEqual([
    '<key>com.apple.developer.siri</key><true/>',
    '<key>com.apple.developer.carplay-audio</key><true/>',
  ])
  expect(both.sources).toEqual(['Siri.swift', 'Car.swift'])
  expect(both.plist).toContain('<string>Ask for a show &amp; more</string>')
  expect(both.plist).toContain('INPlayMediaIntent')
  expect(both.plist).toContain('INMediaCategoryPodcasts')
  expect(both.scene).toContain('CarSceneDelegate')
  // A build that carries no entitlements (a release one for the Simulator) has none of it: SiriKit
  // ends an app that asks it anything without its own.
  const nothing = {
    names: [],
    entitlements: [],
    sources: [],
    plist: '',
    scene: '',
  }
  expect(askable({ ...RADIO, siri: 'x', car: true }, false)).toEqual(nothing)
  expect(askable(RADIO, true)).toEqual(nothing)
  const siri = askable({ ...RADIO, siri: 'x' }, true)
  expect([siri.sources, siri.scene]).toEqual([['Siri.swift'], ''])
  // In the Simulator CarPlay draws nothing for an app with no application-identifier.
  const identifier =
    '<key>application-identifier</key><string>SIMULATOR0.net.example.radio</string>'
  const inSimulator = (capabilities: object) =>
    askable({ ...RADIO, ...capabilities }, true, 'net.example.radio')
      .entitlements
  expect(inSimulator({ car: true })).toContain(identifier)
  expect(identifier).toMatch(/<string>[A-Z0-9]{10}\./)
  expect(inSimulator({ siri: 'x' })).not.toContain(identifier)
  expect(both.entitlements.join()).not.toContain('application-identifier')
})

test('a profile that grants neither Siri nor CarPlay is refused, saying how to get each', () => {
  const declares = { ...RADIO, siri: 'x', car: true }
  const none = askableProblem(declares, () => false, 'app.mobileprovision')
  expect(none).toContain('Turn on Siri for the App ID')
  const siri = (entitlement: string) => entitlement.endsWith('.siri')
  expect(askableProblem(declares, siri, 'app.mobileprovision')).toContain(
    'developer.apple.com/contact/carplay'
  )
  expect(askableProblem(declares, () => true, 'app.mobileprovision')).toBe(null)
  expect(askableProblem(RADIO, () => false, 'app.mobileprovision')).toBe(null)
  // The same where only Xcode, signing for the store, can say it.
  const hint = askableHint(declares)
  for (const each of ['siri', 'car', 'com.apple.developer.carplay-audio'])
    expect(hint).toContain(each)
  expect(askableHint(RADIO)).toBe('')
})

test("the test store's prices, country and language, and 0.99 in the US where none is given", () => {
  const products = [
    { id: 'unlimited' },
    { id: 'pro_yearly', subscription: { group: 'Pro', period: 'year' } },
  ]
  const plain = JSON.parse(storeKitConfiguration(products))
  expect(plain.settings).toEqual({})
  expect(plain.products[0].displayPrice).toBe('0.99')
  const finnish = JSON.parse(
    storeKitConfiguration(products, {
      prices: { pro_yearly: '14.99' },
      storefront: 'FIN',
      locale: 'fi_FI',
    })
  )
  expect(finnish.settings).toEqual({ _storefront: 'FIN', _locale: 'fi_FI' })
  expect(finnish.products[0].displayPrice).toBe('0.99')
  expect(finnish.subscriptionGroups[0].subscriptions[0].displayPrice).toBe(
    '14.99'
  )
  for (const wrong of [
    { prices: { pro: '14.99' } },
    { prices: { pro_yearly: '14,99 €' } },
    { storefront: 'FI' },
  ])
    expect(() => storeKitConfiguration(products, wrong)).toThrow('testStore')
})
