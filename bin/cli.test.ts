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

test('Google Play’s upload and status take their own flags', () => {
  expect(
    parse([
      'upload',
      '--target',
      'android',
      '--keystore',
      'k.p12',
      '--key-alias',
      'a',
      '--api-key',
      'sa.json',
      '--track',
      'closed',
      '--notes',
      'notes.txt',
    ]).flags
  ).toEqual({
    target: 'android',
    keystore: 'k.p12',
    'key-alias': 'a',
    'api-key': 'sa.json',
    track: 'closed',
    notes: 'notes.txt',
  })
  expect(
    parse(['status', '--target', 'android', '--api-key', 'sa.json']).flags
  ).toEqual({ target: 'android', 'api-key': 'sa.json' })
  expect(() => parse(['status', '--track', 'internal'])).toThrow(
    /status has no flag --track/
  )
})

// Each refused before a key is read or anything is built.
test('upload refuses production, and the other store’s flags, naming them', () => {
  const upload = (...args: string[]) => {
    const run = Bun.spawnSync(
      ['bun', 'bin/cli.ts', 'upload', '--dir', 'examples/notes', ...args],
      { stdout: 'pipe', stderr: 'pipe' }
    )
    return { code: run.exitCode, said: run.stderr.toString() }
  }
  const production = upload('--target', 'android', '--track', 'production')
  expect(production.code).toBe(1)
  expect(production.said).toContain(
    'production is released by the account holder'
  )
  const internal = upload('--target', 'android', '--internal')
  expect(internal.code).toBe(1)
  expect(internal.said).toContain('--internal: not for android')
  const track = upload('--target', 'ios', '--team', 'T', '--track', 'internal')
  expect(track.code).toBe(1)
  expect(track.said).toContain('--track: not for ios')
  const unknown = upload('--target', 'android', '--track', 'staging')
  expect(unknown.code).toBe(1)
  expect(unknown.said).toContain('internal, closed and open')
}) // refused before the app is loaded: no library build, no web build needed (#5365)

test('a verb named like an Object.prototype member is unknown, not a crash', () => {
  // The 0.7.0 review: the command's tables were plain objects, so `constructor` was found in
  // them and crashed parse (`known.switches` of a function); they hold no prototype now.
  for (const verb of ['constructor', 'toString', '__proto__', 'hasOwnProperty'])
    expect(() => parse([verb, '--target', 'ios'])).not.toThrow(TypeError)
})
