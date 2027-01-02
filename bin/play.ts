/*
  Google Play, through its Developer API (androidpublisher v3), with a service account's key:
  what `tosijs-native upload --target android` and `status --target android` use.

  The key is the JSON file Google Cloud gives for a service account. It is read here, in this
  process, only to sign the request for an access token (a JWT, RS256): neither the key nor a
  token is ever printed, written or passed to another program. The account has no Google Cloud
  roles; what it may do is what the Play Console's Users and permissions grant it for the app
  (for uploads: "Release apps to testing tracks"). Production is the account holder's step in
  the Play Console, so `upload` refuses that track whatever the account may do.

  Play takes a new app's first bundle only through the Play Console's website: the API works
  from the second on.
*/
import { createSign } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  lstatSync,
  readFileSync,
  statSync,
} from 'node:fs'

const API =
  'https://androidpublisher.googleapis.com/androidpublisher/v3/applications'
const UPLOAD =
  'https://androidpublisher.googleapis.com/upload/androidpublisher/v3/applications'
const SCOPE = 'https://www.googleapis.com/auth/androidpublisher'

/** The testing tracks upload sends to: Play's names, and what the Play Console calls them. */
export const PLAY_TRACKS: Record<string, string> = Object.assign(
  Object.create(null),
  {
    internal: 'Internal testing',
    alpha: 'Closed testing',
    beta: 'Open testing',
  }
)

export type PlayKey = {
  clientEmail: string
  privateKey: string
  keyId: string
  tokenUri: string
}

// The service account's key, checked for what signing needs. Nothing from it reaches an error
// message but the field names it lacks. A key other users on the machine can read (a browser
// saves downloads that way) is made readable by its owner only, and that is said.
const GOOGLE_TOKEN_URI = 'https://oauth2.googleapis.com/token'

export function readPlayKey(file: string): PlayKey {
  if (!existsSync(file))
    throw new Error(`no Google Play API key file at ${file}`)
  // Readable by others: made yours alone, but only a regular file you own (never through a link,
  // nor one on a read-only mount), and a refusal is said, not thrown (the 0.7.0 review).
  const link = lstatSync(file)
  if ((statSync(file).mode & 0o077) !== 0) {
    const yours =
      !link.isSymbolicLink() && link.isFile() && link.uid === process.getuid?.()
    try {
      if (!yours) throw new Error('not a file of yours')
      chmodSync(file, 0o600)
      console.log(
        `  ${file} was readable by other users of this computer: now by you only`
      )
    } catch {
      console.error(
        `  ${file} is readable by other users of this computer: make it yours alone (chmod 600)`
      )
    }
  }
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch (error) {
    throw new Error(`${file} can't be read: ${(error as Error).message}`)
  }
  let json: Record<string, unknown>
  try {
    json = JSON.parse(text)
  } catch {
    throw new Error(
      `${file} is not JSON: Google Play's API key is the JSON file Google Cloud makes for a service account`
    )
  }
  const field = (name: string) =>
    typeof json[name] === 'string' && json[name] !== ''
      ? (json[name] as string)
      : ''
  const missing = ['client_email', 'private_key', 'token_uri'].filter(
    (name) => field(name) === ''
  )
  if (json.type !== 'service_account' || missing.length > 0)
    throw new Error(
      `${file} is not a service account's key` +
        (missing.length > 0 ? ` (it has no ${missing.join(', ')})` : '') +
        ': make one in Google Cloud (IAM and admin › Service accounts › the account › Keys › Add key › JSON)'
    )
  // The signed request goes to Google's token endpoint, never where a file says (the 0.7.0 review).
  if (field('token_uri') !== GOOGLE_TOKEN_URI)
    throw new Error(
      `${file}'s token_uri is ${field(
        'token_uri'
      )}, not Google's (${GOOGLE_TOKEN_URI}): is it a Google Cloud key?`
    )
  return {
    clientEmail: field('client_email'),
    privateKey: field('private_key'),
    keyId: field('private_key_id'),
    tokenUri: field('token_uri'),
  }
}

const base64url = (value: string | Buffer) =>
  Buffer.from(value).toString('base64url')

// The signed request for a token (RFC 7523), valid for an hour from `now` (seconds).
export function playAssertion(
  key: PlayKey,
  now = Math.floor(Date.now() / 1000)
) {
  const header = {
    alg: 'RS256',
    typ: 'JWT',
    ...(key.keyId ? { kid: key.keyId } : {}),
  }
  const claims = {
    iss: key.clientEmail,
    scope: SCOPE,
    aud: key.tokenUri,
    iat: now,
    exp: now + 3600,
  }
  const unsigned = `${base64url(JSON.stringify(header))}.${base64url(
    JSON.stringify(claims)
  )}`
  const signature = createSign('RSA-SHA256')
    .update(unsigned)
    .sign(key.privateKey)
  return `${unsigned}.${base64url(signature)}`
}

async function accessToken(key: PlayKey): Promise<string> {
  const response = await fetch(key.tokenUri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: playAssertion(key),
    }),
  })
  const body = (await response.json().catch(() => ({}))) as Record<
    string,
    string
  >
  if (!response.ok || typeof body.access_token !== 'string')
    throw new Error(
      `Google refused the service account's key (${response.status}${
        body.error
          ? `: ${body.error}${
              body.error_description ? `, ${body.error_description}` : ''
            }`
          : ''
      }). Was the key deleted, or the account disabled, in Google Cloud?`
    )
  return body.access_token
}

/** A Play API error, with Google's own message (never the request's headers). */
export class PlayError extends Error {
  constructor(readonly status: number, readonly reason: string, what: string) {
    super(
      `${what}: Google Play answered ${status}${reason ? `, "${reason}"` : ''}`
    )
  }
}

// What Google's error says, and what it means here when it is one of the usual ones.
function explain(error: PlayError, app: string): string {
  if (error.status === 401 || error.status === 403)
    return (
      `${error.message}. The service account needs the Play Console's permissions for ${app} ` +
      '(Users and permissions › the account › App permissions: "View app information" to read, ' +
      '"Release apps to testing tracks" to upload), and Google Cloud\'s "Google Play Android Developer API" ' +
      'turned on in the project the account belongs to. A permission just granted can take a few minutes to apply.'
    )
  if (error.status === 404)
    return `${error.message}. Is ${app} in this Play Console account? Play takes a new app's first bundle only through the Play Console's website.`
  return error.message
}

/** One edit session on an app: Play's unit of change, committed or thrown away whole. */
export class PlayEdit {
  private constructor(
    private readonly token: string,
    readonly app: string,
    readonly id: string
  ) {}

  static async open(key: PlayKey, app: string): Promise<PlayEdit> {
    const token = await accessToken(key)
    const edit = new PlayEdit(token, app, '')
    const { id } = await edit.call<{ id: string }>(
      'POST',
      '/edits',
      'opening an edit'
    )
    return new PlayEdit(token, app, id)
  }

  /**
   * How long to wait before asking again, in milliseconds, when Google is down or gives no answer (a 503
   * as the release was put on its track threw away a whole build and upload, #6476).
   */
  static waits = [2000, 8000, 30000]

  // Asked again only where a second ask changes nothing more than the first: not the bundle (Play
  // refuses a version code it took before the answer was lost) nor the commit.
  async call<T>(
    method: string,
    path: string,
    what: string,
    body?: unknown,
    base = API,
    repeatable = true
  ): Promise<T> {
    for (const wait of repeatable ? PlayEdit.waits : []) {
      try {
        return await this.ask<T>(method, path, what, body, base)
      } catch (error) {
        // No status: no answer at all.
        const status = (error as { status?: number }).status ?? 503
        if (status < 500 && status !== 429) throw error
        console.warn(
          `${(error as Error).message} Trying again in ${wait / 1000} s…`
        )
        await new Promise((done) => setTimeout(done, wait))
      }
    }
    return this.ask<T>(method, path, what, body, base)
  }

  private async ask<T>(
    method: string,
    path: string,
    what: string,
    body: unknown,
    base: string
  ): Promise<T> {
    const raw = body instanceof Uint8Array
    const response = await fetch(`${base}/${this.app}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${this.token}`,
        ...(body === undefined
          ? {}
          : {
              'Content-Type': raw
                ? 'application/octet-stream'
                : 'application/json',
            }),
      },
      body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
    })
    const text = await response.text()
    let json: any = {}
    try {
      json = text ? JSON.parse(text) : {}
    } catch {}
    if (!response.ok) {
      const error = new PlayError(
        response.status,
        json?.error?.message ?? text.slice(0, 300),
        what
      )
      throw Object.assign(new Error(explain(error, this.app)), {
        status: error.status,
        reason: error.reason,
      })
    }
    return json as T
  }

  tracks() {
    return this.call<{ tracks?: PlayTrack[] }>(
      'GET',
      `/edits/${this.id}/tracks`,
      'reading the tracks'
    ).then((r) => r.tracks ?? [])
  }

  uploadBundle(bundle: Uint8Array) {
    return this.call<{ versionCode: number; sha256: string }>(
      'POST',
      `/edits/${this.id}/bundles?uploadType=media`,
      'uploading the bundle',
      bundle,
      UPLOAD,
      false
    )
  }

  setTrack(track: string, release: PlayRelease) {
    return this.call<PlayTrack>(
      'PUT',
      `/edits/${this.id}/tracks/${track}`,
      `putting the release on ${PLAY_TRACKS[track] ?? track}`,
      { track, releases: [release] }
    )
  }

  commit(notForReview = false) {
    return this.call<{ id: string }>(
      'POST',
      `/edits/${this.id}:commit${
        notForReview ? '?changesNotSentForReview=true' : ''
      }`,
      'committing the edit',
      undefined,
      API,
      false
    )
  }

  // Thrown away, as a read leaves it: an edit not committed changes nothing.
  async discard() {
    await this.call('DELETE', `/edits/${this.id}`, 'discarding the edit').catch(
      () => {}
    )
  }
}

export type PlayRelease = {
  name?: string
  versionCodes?: string[]
  status: 'draft' | 'inProgress' | 'halted' | 'completed'
  releaseNotes?: { language: string; text: string }[]
  userFraction?: number
}
export type PlayTrack = { track: string; releases?: PlayRelease[] }

/*
  Release notes as the Play Console takes them pasted, one block a language:

      <en-US>
      What's new…
      </en-US>
      <de-DE>…</de-DE>

  Text with no such tags is the notes for `language` (the app's default). Play allows at most
  500 characters a language; longer is refused here, naming the language and its length,
  rather than by Play after the bundle is up.
*/
export function releaseNotes(text: string, language = 'en-US') {
  const tagged = [
    ...text.matchAll(/<([a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*)>([\s\S]*?)<\/\1>/g),
  ]
  const notes =
    tagged.length > 0
      ? tagged.map(([, lang, body]) => ({ language: lang, text: body.trim() }))
      : [{ language, text: text.trim() }]
  const long = notes.filter((note) => [...note.text].length > 500)
  if (long.length > 0)
    throw new Error(
      `release notes are at most 500 characters a language: ${long
        .map((note) => `${note.language} has ${[...note.text].length}`)
        .join(', ')}`
    )
  return notes.filter((note) => note.text !== '')
}

// A track, one line a release, as the Play Console lists them.
export function describeTrack(track: PlayTrack): string[] {
  const name =
    PLAY_TRACKS[track.track] ??
    (track.track === 'production' ? 'Production' : track.track)
  const releases = track.releases ?? []
  if (releases.length === 0) return [`${name}: no release`]
  return releases.map(
    (release) =>
      `${name}: ${release.name ?? '(no name)'}, version code ${
        (release.versionCodes ?? []).join(', ') || '–'
      }, ${release.status}${
        release.userFraction
          ? ` to ${Math.round(release.userFraction * 100)}%`
          : ''
      }`
  )
}
