/*
  Every place a shell reaches the network by itself (not the page: its Content-Security-Policy holds
  that). Each must hold the address, and every redirect, to the config's `network`. A new one fails here
  until it is read and named, with what holds it: artwork's followed any redirect and read any size for
  months, in two shells, because nothing listed it (#5153). A second one of a kind in a file counts too.
*/
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dir, '..')

const CALLS = {
  swift:
    /\b(?:URLSession\.shared\.\w+|\w*[sS]ession\.(?:bytes|data|download|upload|dataTask|webSocketTask)|\w+\.data\(from:|AVURLAsset\(|AVPlayer(?:Item)?\(url|NWConnection|(?:Data|String)\(contentsOf:)/g,
  kt: /\b(?:openConnection|openStream|URL\([^()]*\)\.read(?:Bytes|Text)|setDataSource|MediaPlayer\.create|DownloadManager|OkHttpClient|HttpClient|Socket\(|WebSocket)/g,
  rs: /\b(?:reqwest|ureq|hyper|TcpStream|tungstenite)\b/g,
}

// Source with its comments taken out, and its strings left: a string of any type ("*" "/*") was read as
// the start of a comment, and hid 313 of MainActivity.kt's 584 lines (the 0.12.0 review).
const uncommented = (source: string) =>
  source.replace(
    /"""[\s\S]*?"""|"(?:\\.|[^"\\\n])*"|\/\*[\s\S]*?\*\/|\/\/.*/g,
    (part) => (part.startsWith('/') ? ' ' : part)
  )

test('comments are taken out, and nothing else', () => {
  expect(uncommented('a("*/*") // openStream\nb("https://x") /* c */ d')).toBe(
    'a("*/*")  \nb("https://x")   d'
  )
  // A quote inside a string does not end it.
  expect(uncommented(String.raw`t = "a\"/*"; open() /* x */`)).toBe(
    String.raw`t = "a\"/*"; open()  `
  )
})

// Where and what (and how many, when more than one), and what holds it to the config.
const KNOWN: Record<string, string> = {
  // These read files, and would fetch an https address given one: each is given a file of the app's own.
  'swift/Sources/TosijsNativeCore/Core.swift: Data(contentsOf: x2':
    'the save file, and the config in the bundle',
  'swift/Sources/TosijsNativeCore/Downloads.swift: Data(contentsOf: x3':
    "a download's sidecar, in its folder",
  'swift/Sources/TosijsNativeCore/Files.swift: Data(contentsOf: x2':
    "a file in the app's folder",
  'swift/Sources/TosijsNativeCore/Location.swift: String(contentsOf:':
    'the route being recorded',
  'swift/Sources/TosijsNativeCore/Pictures.swift: Data(contentsOf:':
    'a kept picture',
  'swift/Sources/TosijsNativeCore/SaveStore.swift: Data(contentsOf: x2':
    'the saves, and their shadow',
  'swift/ios/main.swift: Data(contentsOf: x2':
    'files of its own in the temporary folder, in a debug build only',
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
  'kotlin/app/src/main/java/net/tosijs/shell/Playback.kt: setDataSource x3':
    'a file, an asset, or where openChecked landed',
  'kotlin/app/src/main/java/net/tosijs/shell/Shell.kt: openConnection':
    'net.text: allowedHop, 25 MB, 30 s',
}

test('every place a shell reaches the network is known, and says what holds it', () => {
  const found = new Map<string, number>()
  for (const pattern of [
    'swift/{Sources,ios,mac}/**/*.swift',
    'kotlin/app/src/{main,billing,nobilling,reviews,noreviews,release,debug}/**/*.kt',
    'tauri/src/**/*.rs',
  ])
    for (const file of new Bun.Glob(pattern).scanSync(join(root, 'shells'))) {
      const kind = file.split('.').at(-1) as keyof typeof CALLS
      const source = uncommented(
        readFileSync(join(root, 'shells', file), 'utf8')
      )
      for (const [call] of source.matchAll(CALLS[kind])) {
        const place = `${file}: ${call}`
        found.set(place, (found.get(place) ?? 0) + 1)
      }
    }
  const places = [...found].map(([place, count]) =>
    count > 1 ? `${place} x${count}` : place
  )
  expect(places.sort()).toEqual(Object.keys(KNOWN).sort())
})
