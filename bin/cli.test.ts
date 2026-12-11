// The command's flags: each verb takes only its own, and a switch takes no value.
import { expect, test } from 'bun:test'
import { parse } from './cli'

test('a misspelled or unknown flag is refused, naming the verb’s flags', () => {
  // `upload --interal` sent a build meant for internal testing only towards the store.
  expect(() => parse(['upload', '--interal'])).toThrow(
    /no flag --interal.*--internal/
  )
  expect(() => parse(['build', '--release'])).toThrow(
    /build has no flag --release/
  )
  expect(() => parse(['doctor', '--target', 'ios'])).toThrow(
    /doctor has no flag --target/
  )
})

test('a switch given a value is refused, not read as off', () => {
  expect(() => parse(['upload', '--internal=true'])).toThrow(
    /--internal takes no value/
  )
  expect(() => parse(['upload', '--internal', 'yes'])).toThrow(
    /--internal takes no value/
  )
  expect(() => parse(['build', '--store=1'])).toThrow(/--store takes no value/)
})

test('a flag that takes a value must have one', () => {
  expect(() => parse(['build', '--target'])).toThrow(/--target needs a value/)
  expect(() => parse(['upload', '--team', '--internal'])).toThrow(
    /--team needs a value/
  )
})

test('the flags as the docs and scripts give them', () => {
  expect(
    parse([
      'upload',
      '--target',
      'ios',
      '--team',
      'T',
      '--internal',
      '--dir',
      '.',
    ]).flags
  ).toEqual({
    target: 'ios',
    team: 'T',
    internal: true,
    dir: '.',
  })
  expect(
    parse([
      'build',
      '--target=android',
      '--keystore',
      'k.p12',
      '--key-alias',
      'a',
    ]).flags
  ).toEqual({
    target: 'android',
    keystore: 'k.p12',
    'key-alias': 'a',
  })
  expect(
    parse(['build', '--target', 'ios', '--store', '--team', 'T', '--debug'])
      .flags
  ).toEqual({
    target: 'ios',
    store: true,
    team: 'T',
    debug: true,
  })
  expect(parse(['help']).flags).toEqual({})
})

test('the command exits non-zero on a refused flag, before it builds or sends anything', () => {
  const run = Bun.spawnSync(['bun', 'bin/cli.ts', 'upload', '--interal'], {
    stdout: 'pipe',
    stderr: 'pipe',
  })
  expect(run.exitCode).toBe(1)
  expect(run.stderr.toString()).toContain('--internal')
})
