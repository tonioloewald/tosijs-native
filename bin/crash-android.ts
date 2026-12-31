/*
  Checks that the Kotlin shell's player outlives Android's media server, with the radio example: the
  server is killed under it (as it is when it crashes; Android starts it again at once), and every
  player made in it is dead. Playing, it must play on from where it was; paused, it must stay where it
  was, and play on from there. A player made again while its server lives is no check of this: the
  contract's was, and passed while a real crash sent the listener back to 0 (0.14.0's re-review).

  And that it pauses when the headphones go, by the notice Android sends (which only the system, or root,
  may send, so no contract case can): it moves the sound to the speaker and leaves the pausing to the app
  (#6207). And that a call, a real one on the emulator, pauses it and lets it play on, unless the
  headphones went meanwhile.

    ANDROID_SERIAL=emulator-5554 bun bin/crash-android.ts

  An emulator whose image allows `adb root` only (not a Google Play one, and never a phone).
*/
import { join } from 'node:path'
import { adb, emulatorTarget } from './android'
import { buildKotlinApk, launch } from './android-kotlin'
import { PKG, buildExample, loadApp } from './app'

const dir = join(PKG, 'examples/radio')
await buildExample(dir)
const app = await loadApp(dir)
const apk = await buildKotlinApk(app, { debug: true })
const serial = await emulatorTarget()
if (!serial.startsWith('emulator-')) {
  console.error(
    `✗ ${serial} is no emulator: its media server is not ours to kill`
  )
  process.exit(1)
}
const s = ['-s', serial]
const CALLER = '5550100'
const id = app.androidId
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))
const finish = (code: number) => {
  try {
    // A call left ringing: refused where there is none.
    adb(...s, 'emu', 'gsm', 'cancel', CALLER)
  } catch {
    // There was none.
  }
  try {
    adb(...s, 'shell', 'run-as', id, 'rm', '-f', 'try')
    adb(...s, 'shell', 'am', 'force-stop', id)
    adb(...s, 'unroot')
  } catch {
    // Gone already.
  }
  process.exit(code)
}
const fail = (message: string) => {
  console.error(`✗ ${message}`)
  finish(1)
}
const root = adb(...s, 'root')
if (/cannot run as root/.test(root)) {
  console.error(`✗ this emulator's image allows no root (${root.trim()})`)
  process.exit(1)
}
await pause(2000)
adb(...s, 'wait-for-device')
// Where the page says its player is, once a second.
const at = () => {
  try {
    const kept = JSON.parse(
      adb(...s, 'shell', 'run-as', id, 'cat', 'tosijs-native.json')
    ).saves
    return Number(kept.position ?? NaN)
  } catch {
    return NaN
  }
}
const until = async (what: string, ready: () => boolean, seconds = 20) => {
  for (let i = 0; i < seconds * 4; i++) {
    if (ready()) return
    await pause(250)
  }
  fail(`${what}: at ${at()} s`)
}
const kill = async () => {
  const was = adb(...s, 'shell', 'pidof', 'mediaserver').trim()
  adb(...s, 'shell', 'kill', '-9', was)
  await until('Android never started its media server again', () => {
    try {
      const now = adb(...s, 'shell', 'pidof', 'mediaserver').trim()
      return now !== '' && now !== was
    } catch {
      return false
    }
  })
}

adb(...s, 'install', '-r', apk)
adb(...s, 'shell', 'am', 'force-stop', id)
adb(...s, 'shell', 'run-as', id, 'rm', '-f', 'contract', 'tosijs-native.json')
adb(...s, 'shell', `run-as ${id} sh -c 'echo play > try'`)
launch(serial, id)
await until('it never played ten seconds', () => at() > 10, 40)

let was = at()
await kill()
await pause(4000)
if (!(at() > was)) fail(`playing at ${was} s, its server killed: at ${at()} s`)
await until('it does not play on', () => at() > was + 6)
console.log(`✓ playing at ${was.toFixed(1)} s, its server killed: it plays on`)

adb(...s, 'shell', 'cmd', 'media_session', 'dispatch', 'pause')
await pause(3000)
// Once in thirty seconds: a source that kills the server each time can't be played.
await pause(30_000)
was = at()
await kill()
await pause(5000)
if (Math.abs(at() - was) > 0.5)
  fail(`paused at ${was} s, its server killed: at ${at()} s`)
console.log(
  `✓ paused at ${was.toFixed(1)} s, its server killed: it is still there`
)
adb(...s, 'shell', 'cmd', 'media_session', 'dispatch', 'play')
await until('it does not play again', () => at() > was + 2 && at() < was + 30)
console.log('✓ and plays on from there')

adb(
  ...s,
  'shell',
  'am',
  'broadcast',
  '-a',
  'android.media.AUDIO_BECOMING_NOISY'
)
await pause(2000)
was = at()
await pause(4000)
if (at() !== was)
  fail(`its headphones gone at ${was} s, it plays on aloud: at ${at()} s`)
console.log(`✓ its headphones gone at ${was.toFixed(1)} s: it pauses`)
adb(...s, 'shell', 'cmd', 'media_session', 'dispatch', 'play')
await until(
  'it does not play once the headphones are gone',
  () => at() > was + 2
)
console.log('✓ and plays when asked to')

// A call rings, which takes the audio for a while, and is over: it plays on. Then once more, and the
// headphones go meanwhile: over, it must not play on aloud (0.15.0's review).
const ring = async (what: string) => {
  adb(...s, 'emu', 'gsm', 'call', CALLER)
  await pause(3000)
  was = at()
  await pause(3000)
  if (at() !== was) fail(`${what}: it plays on, from ${was} s to ${at()} s`)
}
await ring('a call rings')
adb(...s, 'emu', 'gsm', 'cancel', CALLER)
await until('a call over, it does not play on', () => at() > was + 2)
console.log(`✓ a call at ${was.toFixed(1)} s: it pauses, and plays on after it`)
await ring('another call rings')
adb(
  ...s,
  'shell',
  'am',
  'broadcast',
  '-a',
  'android.media.AUDIO_BECOMING_NOISY'
)
await pause(1000)
adb(...s, 'emu', 'gsm', 'cancel', CALLER)
await pause(6000)
if (at() !== was)
  fail(
    `its headphones gone in a call at ${was} s, it plays on aloud: at ${at()} s`
  )
console.log(
  `✓ its headphones gone in a call at ${was.toFixed(
    1
  )} s: over, it stays paused`
)
finish(0)
