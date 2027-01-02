// Google Play's API helpers that need no network: the key, the token request, release notes.
import { expect, test, afterAll } from 'bun:test'
import { createVerify, generateKeyPairSync } from 'node:crypto'
import {
  mkdtempSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  describeTrack,
  PlayEdit,
  playAssertion,
  readPlayKey,
  releaseNotes,
} from './play'

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
})
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
const folder = mkdtempSync(join(tmpdir(), 'play-key-'))
// The generated keys go with the folder (each run left one behind: the 0.7.0 review).
afterAll(() => rmSync(folder, { recursive: true, force: true }))
const keyFile = (contents: unknown, mode = 0o600) => {
  const file = join(folder, `${Math.random().toString(36).slice(2)}.json`)
  writeFileSync(
    file,
    typeof contents === 'string' ? contents : JSON.stringify(contents),
    { mode }
  )
  return file
}
const account = {
  type: 'service_account',
  client_email: 'uploads@project.iam.gserviceaccount.com',
  private_key: pem,
  private_key_id: 'abc123',
  token_uri: 'https://oauth2.googleapis.com/token',
}

test('a service account’s key is read for what signing needs, and nothing else is named', () => {
  const key = readPlayKey(keyFile(account))
  expect(key.clientEmail).toBe(account.client_email)
  expect(key.keyId).toBe('abc123')
  expect(() => readPlayKey(join(folder, 'none.json'))).toThrow(
    /no Google Play API key file/
  )
  expect(() => readPlayKey(keyFile(pem))).toThrow(/is not JSON/)
  const missing = { ...account, private_key: '' }
  let said = ''
  try {
    readPlayKey(keyFile(missing))
  } catch (error) {
    said = (error as Error).message
  }
  expect(said).toContain('it has no private_key')
  expect(said).not.toContain(account.client_email)
  expect(() =>
    readPlayKey(keyFile({ ...account, type: 'authorized_user' }))
  ).toThrow(/not a service account's key/)
})

test('a key other users can read is made readable by its owner only', () => {
  const file = keyFile(account, 0o644)
  readPlayKey(file)
  expect(statSync(file).mode & 0o777).toBe(0o600)
})

test('a key reached through a link is read, and its target left as it is', () => {
  // The 0.7.0 review: chmod followed links, onto a file the user may not own.
  const target = keyFile(account, 0o644)
  const link = join(folder, 'linked.json')
  symlinkSync(target, link)
  expect(readPlayKey(link).clientEmail).toBe(account.client_email)
  expect(statSync(target).mode & 0o777).toBe(0o644)
})

test('a key whose token_uri is not Google’s is refused, so nothing is signed for another host', () => {
  expect(() =>
    readPlayKey(keyFile({ ...account, token_uri: 'https://example.com/token' }))
  ).toThrow(/not Google's \(https:\/\/oauth2\.googleapis\.com\/token\)/)
})

test('the token request is signed with the key (RS256), for Play’s scope, for an hour', () => {
  const key = readPlayKey(keyFile(account))
  const jwt = playAssertion(key, 1_700_000_000)
  const [header, claims, signature] = jwt.split('.')
  expect(JSON.parse(Buffer.from(header, 'base64url').toString())).toEqual({
    alg: 'RS256',
    typ: 'JWT',
    kid: 'abc123',
  })
  expect(JSON.parse(Buffer.from(claims, 'base64url').toString())).toEqual({
    iss: account.client_email,
    scope: 'https://www.googleapis.com/auth/androidpublisher',
    aud: account.token_uri,
    iat: 1_700_000_000,
    exp: 1_700_003_600,
  })
  const verified = createVerify('RSA-SHA256')
    .update(`${header}.${claims}`)
    .verify(publicKey, Buffer.from(signature, 'base64url'))
  expect(verified).toBe(true)
})

test('release notes as the Play Console takes them pasted, or plain', () => {
  expect(
    releaseNotes(
      '<en-US>\nFirst build.\n</en-US>\n<de-DE>Erster Build.</de-DE>'
    )
  ).toEqual([
    { language: 'en-US', text: 'First build.' },
    { language: 'de-DE', text: 'Erster Build.' },
  ])
  expect(releaseNotes('  Just this.\n')).toEqual([
    { language: 'en-US', text: 'Just this.' },
  ])
  expect(releaseNotes('')).toEqual([])
  expect(() => releaseNotes(`<en-US>${'x'.repeat(501)}</en-US>`)).toThrow(
    /at most 500 characters a language: en-US has 501/
  )
  // Characters, not UTF-16 units: an emoji is one.
  expect(releaseNotes('😀'.repeat(500))).toHaveLength(1)
})

test('a track’s releases, one line each, by the Play Console’s names', () => {
  expect(describeTrack({ track: 'alpha' })).toEqual([
    'Closed testing: no release',
  ])
  expect(
    describeTrack({
      track: 'internal',
      releases: [
        {
          name: '1.0.0 (2548937)',
          versionCodes: ['2548937'],
          status: 'completed',
        },
      ],
    })
  ).toEqual([
    'Internal testing: 1.0.0 (2548937), version code 2548937, completed',
  ])
  expect(
    describeTrack({
      track: 'production',
      releases: [
        {
          name: '1.0.1',
          versionCodes: ['3'],
          status: 'inProgress',
          userFraction: 0.2,
        },
      ],
    })
  ).toEqual(['Production: 1.0.1, version code 3, inProgress to 20%'])
})

test('Google Play down for a moment is asked again, where asking twice is safe', async () => {
  const was = { fetch: globalThis.fetch, waits: PlayEdit.waits }
  const asked: string[] = []
  // What each call is answered with, in turn; then 200.
  let answers: (number | 'nothing')[] = []
  PlayEdit.waits = [1, 1, 1]
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    const { pathname } = new URL(url)
    if (pathname == '/token')
      return Response.json({ access_token: 'not-a-real-token' })
    asked.push(`${init.method} ${pathname.replace(/.*\/net\.example/, '')}`)
    const answer = answers.shift() ?? 200
    if (answer == 'nothing') throw new TypeError('fetch failed')
    return Response.json(
      answer == 200 ? { id: 'e1' } : { error: { message: 'unavailable' } },
      { status: answer }
    )
  }) as unknown as typeof fetch
  try {
    answers = [503]
    const edit = await PlayEdit.open(
      readPlayKey(keyFile(account)),
      'net.example'
    )
    expect(asked.splice(0)).toEqual(['POST /edits', 'POST /edits'])
    // The release on its track: a 503, no answer, then taken.
    answers = [503, 'nothing']
    await edit.setTrack('internal', { status: 'completed' })
    expect(asked.splice(0)).toEqual(
      Array(3).fill('PUT /edits/e1/tracks/internal')
    )
    // Down for good: four asks in all, and what it said.
    answers = [503, 503, 500, 503]
    await expect(edit.tracks()).rejects.toThrow(/answered 503, "unavailable"/)
    expect(asked.splice(0)).toHaveLength(4)
    // Refused is refused at once.
    answers = [403]
    await expect(edit.tracks()).rejects.toThrow(/answered 403/)
    expect(asked.splice(0)).toHaveLength(1)
    // The bundle and the commit are asked once: the first ask may have been taken.
    answers = [503]
    await expect(edit.uploadBundle(new Uint8Array(1))).rejects.toThrow(/503/)
    answers = [503]
    await expect(edit.commit()).rejects.toThrow(/503/)
    expect(asked.splice(0)).toEqual([
      'POST /edits/e1/bundles',
      'POST /edits/e1:commit',
    ])
  } finally {
    globalThis.fetch = was.fetch
    PlayEdit.waits = was.waits
  }
})
