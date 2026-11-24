import { expect, test } from 'bun:test'
import {
  defineConfig,
  configProblems,
  entitlementsFor,
  declaredCapabilities,
  allowedLink,
  shellConfig,
  CONTRACT_CONFIG,
} from './index.tjs'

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
    'capability "teleport" is not one of: camera, cloudSaves, files, keepAwake, microphone, motion, notifications, openExternal, share',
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
    appId: 'net.tosijs.native-contract',
    name: 'tosijs-native contract',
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
    },
  })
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
