import { expect, test } from 'bun:test'
import {
  defineConfig,
  configProblems,
  entitlementsFor,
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
