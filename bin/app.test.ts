// The build refuses to run from a copy of a folder the app installs this package from; a store
// build's number is new on every build.
import { expect, test } from 'bun:test'
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  orientationOf,
  staleCopy,
  storeBuildNumber,
  storeVersionCode,
} from './app'

const scene = (spec: string | null) => {
  const root = mkdtempSync(join(tmpdir(), 'tosijs-native-stale-'))
  const source = join(root, 'tosijs-native')
  const app = join(root, 'app')
  const copy = join(app, 'node_modules', 'tosijs-native')
  mkdirSync(source, { recursive: true })
  mkdirSync(copy, { recursive: true })
  const dependencies = spec == null ? {} : { 'tosijs-native': spec }
  writeFileSync(join(app, 'package.json'), JSON.stringify({ dependencies }))
  return { root, source, app, copy }
}

test('a build run from the copy of a file: dependency is refused, saying how to link it', () => {
  const { root, app, copy } = scene('file:../tosijs-native')
  const problem = staleCopy(app, copy)
  expect(problem).toContain('copied at each bun install')
  expect(problem).toContain('bun link')
  rmSync(root, { recursive: true })
})

test('a build run from the folder itself, or through a link to it, is not', () => {
  const { root, source, app } = scene('file:../tosijs-native')
  expect(staleCopy(app, source)).toBeNull()
  const linked = join(root, 'linked')
  symlinkSync(source, linked)
  expect(staleCopy(app, linked)).toBeNull()
  rmSync(root, { recursive: true })
})

test('an app that installs it any other way, or not at all, is not checked', () => {
  for (const spec of ['link:tosijs-native', '^0.5.0', null]) {
    const { root, app, copy } = scene(spec)
    expect(staleCopy(app, copy)).toBeNull()
    rmSync(root, { recursive: true })
  }
})

test("a store build's number is the moment, in UTC, as two numbers with no leading zeros", () => {
  expect(storeBuildNumber(new Date('2026-12-05T09:53:00Z'))).toBe(
    '261205.95300'
  )
  expect(storeBuildNumber(new Date('2027-01-02T00:00:07Z'))).toBe('270102.7')
  expect(storeBuildNumber(new Date('2026-12-05T23:59:59Z'))).toBe(
    '261205.235959'
  )
})

test('it only goes up: a later build is a higher number, as App Store Connect compares them', () => {
  const parts = (n: string) => n.split('.').map(Number)
  const later = (a: string, b: string) => {
    const [x, y] = [parts(a), parts(b)]
    return x[0] > y[0] || (x[0] === y[0] && x[1] > y[1])
  }
  const times = [
    '2026-12-05T09:53:00Z',
    '2026-12-05T09:53:01Z',
    '2026-12-05T10:00:00Z',
    '2026-12-31T23:59:59Z',
    '2027-01-01T00:00:00Z',
  ].map((t) => storeBuildNumber(new Date(t)))
  for (let i = 1; i < times.length; i++)
    expect(later(times[i], times[i - 1])).toBe(true)
})

test("an Android store build's version code is the minutes since 2024 began, and only goes up", () => {
  expect(storeVersionCode(new Date('2024-01-01T00:01:00Z'))).toBe(1)
  expect(storeVersionCode(new Date('2026-12-08T09:00:00Z'))).toBe(1_544_220)
  expect(storeVersionCode(new Date('2026-12-08T09:01:00Z'))).toBeGreaterThan(
    storeVersionCode(new Date('2026-12-08T09:00:00Z'))
  )
  // Above the version's own number (1.0.0 is 1000000), and under Play's limit for millennia.
  expect(storeVersionCode(new Date('2026-12-08T09:00:00Z'))).toBeGreaterThan(
    1_000_000
  )
  expect(storeVersionCode(new Date('6000-01-01T00:00:00Z'))).toBeLessThan(
    2_100_000_000
  )
})

test("an Android store build's version code is above what 0.5.0 sent for the same version, and each version's above the last's", () => {
  const at = new Date('2026-12-11T09:00:00Z')
  // 0.5.0 sent the version's own number: an app at 2.0.0 sent 2000000, more than the minutes.
  expect(storeVersionCode(at, 2_000_000)).toBeGreaterThan(2_000_000)
  expect(storeVersionCode(at, 2_000_000)).toBe(2_000_000 + storeVersionCode(at))
  expect(
    storeVersionCode(new Date('2026-12-11T09:01:00Z'), 2_000_000)
  ).toBeGreaterThan(storeVersionCode(at, 2_000_000))
  // A new version, built a minute later, is above the old version's last build.
  expect(
    storeVersionCode(new Date('2026-12-11T09:01:00Z'), 2_001_000)
  ).toBeGreaterThan(storeVersionCode(at, 2_000_000))
  expect(
    storeVersionCode(new Date('5000-01-01T00:00:00Z'), 99_999_999)
  ).toBeLessThan(2_100_000_000)
})

test('orientation: one value holds a phone and a tablet both, and a side left out turns', () => {
  expect(orientationOf(undefined)).toEqual({ phone: 'any', tablet: 'any' })
  expect(orientationOf('portrait')).toEqual({
    phone: 'portrait',
    tablet: 'portrait',
  })
  expect(orientationOf({ phone: 'portrait' })).toEqual({
    phone: 'portrait',
    tablet: 'any',
  })
  expect(orientationOf({ phone: 'portrait', tablet: 'landscape' })).toEqual({
    phone: 'portrait',
    tablet: 'landscape',
  })
})
