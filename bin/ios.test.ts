// The iOS build's rules that need no Xcode.
import { expect, test } from 'bun:test'
import {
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
