/*
  Every place a shell reaches the network by itself (not the page: its Content-Security-Policy holds
  that). Each must hold the address, and every redirect, to the config's `network`. A new one fails here
  until it is read and named, with what holds it: artwork's followed any redirect and read any size for
  months, in two shells, because nothing listed it (#5153).
*/
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dir, '..')

const CALLS = {
  swift:
    /\b(?:URLSession\.shared\.\w+|(?:\w*Session|session)\.(?:bytes|data|download|upload|dataTask|webSocketTask)|AVURLAsset\(|AVPlayer(?:Item)?\(url|NWConnection|(?:Data|String)\(contentsOf: *URL\(string)/g,
  kt: /\b(?:openConnection|openStream|setDataSource|DownloadManager|OkHttpClient|HttpClient|Socket\(|WebSocket)/g,
  rs: /\b(?:reqwest|ureq|hyper|TcpStream|tungstenite)\b/g,
}

// Where and what, and what holds it to the config.
const KNOWN: Record<string, string> = {
  'swift/Sources/TosijsNativeCore/Core.swift: textSession.bytes':
    'net.text: Hops, 25 MB, 30 s',
  'swift/Sources/TosijsNativeCore/Downloads.swift: URLSession.shared.download':
    'downloads: Hops',
  'swift/Sources/TosijsNativeCore/Pictures.swift: session.bytes':
    'pictures: Hops, 10 MB, 20 s',
  'swift/Sources/TosijsNativeCore/Playback.swift: AVURLAsset(':
    'the player, for an address the config allows; and where that is less than all of https, for where landing() ended',
  'swift/Sources/TosijsNativeCore/Playback.swift: URLSession.shared.bytes':
    'landing(): Hops, and no more than the headers',
  'kotlin/app/src/main/java/net/tosijs/shell/Downloads.kt: openConnection':
    'openChecked, for downloads, the player, and pictures: each hop by allowedMediaLink',
  'kotlin/app/src/main/java/net/tosijs/shell/Playback.kt: setDataSource':
    'a file, an asset, or where openChecked landed',
  'kotlin/app/src/main/java/net/tosijs/shell/Shell.kt: openConnection':
    'net.text: allowedHop, 25 MB, 30 s',
}

test('every place a shell reaches the network is known, and says what holds it', () => {
  const found = new Set<string>()
  for (const pattern of [
    'swift/{Sources,ios,mac}/**/*.swift',
    'kotlin/app/src/{main,billing,nobilling,reviews,noreviews,release,debug}/**/*.kt',
    'tauri/src/**/*.rs',
  ])
    for (const file of new Bun.Glob(pattern).scanSync(join(root, 'shells'))) {
      const kind = file.split('.').at(-1) as keyof typeof CALLS
      const source = readFileSync(join(root, 'shells', file), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/(^|\s)\/\/.*$/gm, '')
      for (const [call] of source.matchAll(CALLS[kind]))
        found.add(`${file}: ${call}`)
    }
  expect([...found].sort()).toEqual(Object.keys(KNOWN).sort())
})
