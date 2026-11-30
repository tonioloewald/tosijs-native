import { expect, test } from 'bun:test'
import {
  defineConfig,
  configProblems,
  entitlementsFor,
  declaredCapabilities,
  allowedLink,
  shellConfig,
  contentSecurityPolicy,
  launchScreen,
} from './index.tjs'
import { CONTRACT_CONFIG } from './contract.tjs'

const base = {
  appId: 'net.tosijs.game',
  name: 'Game',
  products: [{ id: 'full', grants: ['full_game'] }],
  achievements: [{ id: 'a', name: 'A' }],
  targets: ['web', 'ios'],
}

test('a valid config is returned as is', () => {
  expect(defineConfig(base)).toBe(base)
})

test('problems the shape cannot express are each named', () => {
  const problems = configProblems({
    ...base,
    appId: 'game',
    products: [
      { id: 'full', grants: [] },
      { id: 'full', grants: ['x'] },
    ],
    achievements: [base.achievements[0], base.achievements[0]],
    targets: [],
  })
  expect(problems).toEqual([
    'appId "game" is not reverse-DNS (e.g. net.example.game)',
    'product "full" is declared twice',
    'achievement "a" is declared twice',
    'product "full" grants no entitlements',
    'no targets',
  ])
  expect(() => defineConfig({ ...base, appId: 'game' })).toThrow(/reverse-DNS/)
})

test('a config of the wrong shape is refused at the boundary', () => {
  const result: any = defineConfig({ ...base, targets: ['xbox'] } as any)
  expect(result).toBeInstanceOf(Error)
  expect(String(result.message)).toMatch(/NativeConfig|Target/)
})

test('entitlements are the union of what owned products grant, ignoring unknown ids', () => {
  expect(
    entitlementsFor(CONTRACT_CONFIG, [
      'contract_sale',
      'contract_unlock',
      'gone',
    ])
  ).toEqual(['full_game', 'soundtrack'])
})

test('capabilities are optional, and a switched-off one is not declared', () => {
  expect(configProblems(base)).toEqual([])
  expect(declaredCapabilities(base)).toEqual({})
  const config = {
    ...base,
    capabilities: {
      keepAwake: true,
      share: false,
      openExternal: ['https://tosijs.net/', 'mailto:'],
    },
  }
  expect(configProblems(config)).toEqual([])
  expect(declaredCapabilities(config)).toEqual({
    keepAwake: true,
    openExternal: ['https://tosijs.net/', 'mailto:'],
  })
})

test('a capability the package does not know, or a wrong value, is named', () => {
  const problems = configProblems({
    ...base,
    capabilities: { teleport: true, keepAwake: 'yes', openExternal: [] },
  })
  expect(problems).toEqual([
    'capability "teleport" is not one of: backgroundAudio, camera, cloudSaves, files, keepAwake, location, microphone, motion, network, notifications, openExternal, reviews, share, tasks',
    'capability "keepAwake" is true or left out',
    'capability "openExternal" is a list of link prefixes, e.g. ["https://example.com/", "mailto:"]',
  ])
})

test('an openExternal entry that could match more than it says is refused', () => {
  const problems = (entry: unknown) =>
    configProblems({ ...base, capabilities: { openExternal: [entry] } })
  for (const entry of [
    'https://tosijs.net', // would also match https://tosijs.net.example.com
    'http://tosijs.net/',
    'https://TOSIJS.net/', // not as the browser writes it
    'https://tosijs.net/a/../b/',
    'tosijs.net',
    'javascript:',
    42,
  ]) {
    expect(problems(entry)).toHaveLength(1)
    expect(problems(entry)[0]).toMatch(/openExternal entry/)
  }
  for (const entry of [
    'https://tosijs.net/',
    'https://tosijs.net/docs/',
    'https://',
    'mailto:',
  ]) {
    expect(problems(entry)).toEqual([])
  }
})

test('allowedLink allows only what starts with an entry and means what it reads', () => {
  const entries = ['https://tosijs.net/native/', 'mailto:']
  expect(allowedLink(entries, 'https://tosijs.net/native/docs/?a=1#b')).toBe(
    'https://tosijs.net/native/docs/?a=1#b'
  )
  expect(allowedLink(entries, 'https://tosijs.net/native/?next=../x')).toBe(
    'https://tosijs.net/native/?next=../x'
  )
  expect(allowedLink(entries, 'mailto:hello@tosijs.net')).toBe(
    'mailto:hello@tosijs.net'
  )
  for (const url of [
    'HTTPS://TOSIJS.NET/native/', // not as the address bar shows it
    'https://tosijs.net/native/x/../y', // a browser would open /native/y: refused, not tidied
    'https://tosijs.net/native/a b',
    'https:///native/',
    'https://tosijs.net/native', // the entry ends with a slash
    'https://tosijs.net/native/%2e%2e/other/',
    'https://tosijs.net.example.com/native/',
    'https://user:pass@tosijs.net/native/',
    'http://tosijs.net/native/',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'nonsense',
  ]) {
    expect(allowedLink(entries, url)).toBeNull()
  }
  expect(
    allowedLink(['https://tosijs.net/'], 'mailto:hello@tosijs.net')
  ).toBeNull()
  expect(allowedLink(['https://'], 'https://anywhere.example/')).toBe(
    'https://anywhere.example/'
  )
})

test('the shell gets the declared capabilities and nothing it does not need', () => {
  expect(shellConfig(CONTRACT_CONFIG)).toEqual({
    appId: 'net.tosijs.native-hello',
    name: 'tosijs-native hello',
    products: ['contract_unlock', 'contract_sale'],
    achievements: ['contract_first', 'contract_second'],
    capabilities: {
      cloudSaves: true,
      files: true,
      keepAwake: true,
      microphone: 'The contract suite asks, to check what is answered.',
      motion: 'The contract suite asks, to check what is answered.',
      notifications: true,
      share: true,
      openExternal: ['https://tosijs.net/native/', 'mailto:'],
      network: ['https://allowed.invalid/'],
      reviews: true,
      tasks: true,
      backgroundAudio: true,
      location: {
        reason: 'The contract suite checks what is answered.',
        background: true,
        approximate: false,
      },
    },
    appStoreId: null,
    csp: "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://allowed.invalid/; media-src 'self' data: blob: https://allowed.invalid/; font-src 'self' data: https://allowed.invalid/; worker-src 'self' blob:; connect-src 'self' https://allowed.invalid/; frame-src 'self' blob: data:; object-src 'none'; base-uri 'self'; form-action 'self'",
    launch: null,
  })
})

test('the page may load nothing from the network unless the config says where', () => {
  const closed = contentSecurityPolicy(base)
  expect(closed).toContain("connect-src 'self';")
  expect(closed).toContain("img-src 'self' data: blob:;")
  expect(closed).not.toContain('https')
  const open = contentSecurityPolicy({
    ...base,
    capabilities: {
      network: ['https://api.example.com/', 'https://cdn.example.com/a/'],
    },
  })
  expect(open).toContain(
    "connect-src 'self' https://api.example.com/ https://cdn.example.com/a/;"
  )
  expect(open).toContain(
    "media-src 'self' data: blob: https://api.example.com/ https://cdn.example.com/a/;"
  )
  // Data, never code: scripts, styles and frames stay the app's own.
  expect(open).toContain("script-src 'self' 'wasm-unsafe-eval';")
  expect(open).toContain("style-src 'self' 'unsafe-inline';")
  expect(open).toContain("frame-src 'self' blob: data:;")
  // Any https address is written as the scheme; a shell's own bridge address is added.
  expect(
    contentSecurityPolicy(
      { ...base, capabilities: { network: ['https://'] } },
      { connect: 'ipc: http://ipc.localhost' }
    )
  ).toContain("connect-src 'self' ipc: http://ipc.localhost https:;")
  // Switched off is not declared.
  expect(
    contentSecurityPolicy({ ...base, capabilities: { network: false } })
  ).toBe(closed)
})

test('a network entry that could say more than it reads is refused', () => {
  const problem = (entry: unknown) =>
    `network entry ${JSON.stringify(
      entry
    )} must be "https://" or an https prefix that ends its host with "/" (e.g. "https://example.com/"), written as the browser would write it`
  for (const entry of [
    'https://example.com',
    'http://example.com/',
    'mailto:',
    "https://example.com/ 'unsafe-inline'",
    'https://example.com/;script-src *',
    'https://*.example.com/',
    'wss://example.com/',
    7,
  ]) {
    expect(
      configProblems({ ...base, capabilities: { network: [entry] } })
    ).toEqual([problem(entry)])
  }
  expect(configProblems({ ...base, capabilities: { network: [] } })).toEqual([
    'capability "network" is a list of https prefixes, e.g. ["https://example.com/"]',
  ])
  expect(
    configProblems({
      ...base,
      capabilities: { network: ['https://', 'https://example.com:8443/api/'] },
    })
  ).toEqual([])
})

test('a device permission is declared by its reason', () => {
  expect(
    configProblems({ ...base, capabilities: { camera: true, motion: ' ' } })
  ).toEqual([
    `capability "camera" is declared by its reason, the sentence the player is shown (e.g. camera: 'Scan a code to join a friend')`,
    `capability "motion" is declared by its reason, the sentence the player is shown (e.g. motion: 'Scan a code to join a friend')`,
  ])
  expect(
    configProblems({ ...base, capabilities: { camera: 'Scan a code.' } })
  ).toEqual([])
})

test('the fields the build reads are optional, and checked when given', () => {
  expect(
    configProblems({
      ...base,
      shortName: 'Game',
      version: '1.2.3',
      web: 'build',
      icon: {
        square: 'icon.svg',
        layered: 'AppIcon.icon',
        background: '#101820',
      },
    })
  ).toEqual([])
  expect(configProblems({ ...base, icon: 'icon.png' })).toEqual([])
  expect(
    configProblems({
      ...base,
      shortName: '',
      version: '1.2',
      web: 7,
      icon: {
        square: 'icon.svg',
        layered: 'icon.png',
        background: 'red',
        round: 'r.png',
      },
    })
  ).toEqual([
    'version "1.2" must be three numbers (e.g. "1.2.3"): the stores accept nothing else',
    'shortName is a string, or left out',
    'web is a string, or left out',
    'icon.round is not one of: square, layered, background',
    'icon.layered is the path of an Icon Composer bundle (.icon)',
    'icon.background "red" must be a colour written "#rrggbb"',
  ])
  expect(configProblems({ ...base, icon: {} })).toEqual([
    'icon is the path of a square image, or { square, layered, background }',
  ])
})

test('an app id Android cannot use is named, for an app that targets Android', () => {
  const config = { ...base, appId: 'net.tosijs.2048' }
  expect(configProblems(config)).toEqual([])
  expect(configProblems({ ...config, targets: ['web', 'android'] })).toEqual([
    'appId part "2048" starts with a digit, which Android does not allow',
  ])
})

test('appStoreId is the App Store number of the app, as digits', () => {
  expect(configProblems({ ...base, appStoreId: '1234567890' })).toEqual([])
  for (const id of ['id1234567890', '12', 1234567890]) {
    expect(configProblems({ ...base, appStoreId: id as any })).toEqual([
      `appStoreId ${JSON.stringify(
        id
      )} is the app's number in the App Store, written as a string of digits (e.g. "1234567890")`,
    ])
  }
  expect(shellConfig({ ...base, appStoreId: '1234567890' }).appStoreId).toBe(
    '1234567890'
  )
})

test('location is its reason, or { reason, background, approximate }, read in the long form', () => {
  const declare = (location: unknown) =>
    configProblems({ ...base, capabilities: { location } as any })
  expect(declare('to show the shops near you')).toEqual([])
  expect(declare({ reason: 'to record your route', background: true })).toEqual(
    []
  )
  const shape =
    'capability "location" is declared by its reason (location: \'to show the shops near you\'), or { reason, background, approximate }'
  for (const wrong of [true, '', { background: true }, ['x']])
    expect(declare(wrong)).toEqual([shape])
  expect(declare({ reason: 'r', always: true, approximate: 'yes' })).toEqual([
    'location.always is not one of: reason, background, approximate',
    'location.approximate is true, false or left out',
  ])
  expect(
    declaredCapabilities({ ...base, capabilities: { location: 'here' } })
  ).toEqual({
    location: { reason: 'here', background: false, approximate: false },
  })
})

test('orientation and the launch screen are checked, and the launch screen gets its defaults', () => {
  expect(configProblems({ ...base, orientation: 'portrait' } as any)).toEqual(
    []
  )
  expect(
    configProblems({ ...base, orientation: 'upside-down' } as any)
  ).toEqual(['orientation "upside-down" is one of: any, portrait, landscape'])
  const launch = (value: unknown) =>
    configProblems({ ...base, launch: value } as any)
  expect(
    launch({ background: '#101820', image: 'splash.svg', fit: 'cover' })
  ).toEqual([])
  expect(
    launch({ background: 'navy', image: 'splash.gif', fit: 'stretch', size: 3 })
  ).toEqual([
    'launch.size is not one of: background, image, fit, width',
    'launch.background "navy" must be a colour written "#rrggbb"',
    'launch.image is the path of an SVG or PNG',
    'launch.fit "stretch" is one of: center, contain, cover',
  ])
  expect(launch({ fit: 'cover' })).toEqual([
    'launch.fit and launch.width say how to draw launch.image, which is missing',
  ])
  expect(launch({ image: 'a.png', fit: 'cover', width: 100 })).toEqual([
    "launch.width is for fit 'center'; 'cover' scales the image to the screen",
  ])
  expect(launch({ image: 'a.png', width: 4000 })).toEqual([
    "launch.width 4000 is the image's width in points, 16 to 1024",
  ])
  expect(launchScreen(base)).toBe(null)
  expect(
    launchScreen({
      ...base,
      icon: { square: 'i.svg', background: '#264653' },
      launch: { image: 'logo.svg' },
    } as any)
  ).toEqual({
    background: '#264653',
    image: 'logo.svg',
    fit: 'center',
    width: 200,
  })
  expect(
    launchScreen({ ...base, launch: { image: 'a.png', fit: 'cover' } } as any)
  ).toEqual({
    background: '#ffffff',
    image: 'a.png',
    fit: 'cover',
    width: null,
  })
  expect(
    shellConfig({
      ...base,
      launch: { background: '#000000', image: 'a.svg' },
    } as any).launch
  ).toEqual({ background: '#000000', image: true, fit: 'center', width: 200 })
})
