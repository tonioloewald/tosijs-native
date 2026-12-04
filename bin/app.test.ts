// The build refuses to run from a copy of a folder the app installs this package from.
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
import { staleCopy } from './app'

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
