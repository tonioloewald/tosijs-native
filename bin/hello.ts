/*
  Builds the hello-world page (shells/hello) that every shell loads, into shells/hello/dist,
  and stages it as an app (shells/hello/native/work/web): the hello app is described by
  shells/hello/tosijs-native.config.ts and built from it like any other app.
*/
import { copyFile, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { PKG, loadApp, stage, type App } from './app'
import { tjsBundler } from './build'

const HELLO = join(PKG, 'shells/hello')

export async function buildHello() {
  await mkdir(join(HELLO, 'dist'), { recursive: true })
  const result = await Bun.build({
    entrypoints: [join(HELLO, 'hello.ts')],
    outdir: join(HELLO, 'dist'),
    format: 'esm',
    target: 'browser',
    plugins: [tjsBundler],
  })
  if (!result.success) {
    for (const log of result.logs) console.error(log)
    throw new Error('tosijs-native: hello build failed')
  }
  // frame.html and frame.js: a frame the page loads to check the shell refuses it the bridge.
  for (const file of ['index.html', 'frame.html', 'frame.js'])
    await copyFile(join(HELLO, file), join(HELLO, 'dist', file))
  // One file of each kind a shell must serve as what it is, for the page to ask for. In a
  // folder whose name starts with `_`, as some web builds' do: Android's packager leaves
  // such folders out unless told not to.
  await mkdir(join(HELLO, 'dist/_types'), { recursive: true })
  for (const [extension, bytes] of Object.entries(SAMPLES))
    await writeFile(
      join(HELLO, `dist/_types/sample.${extension}`),
      new Uint8Array(bytes)
    )
  // Half a second of silence, for the page to load as a sound and to ask for in pieces.
  await writeFile(join(HELLO, 'dist/_types/silence.wav'), silence(0.5))
  // Three seconds, for the shell's own player to play, seek in, speed up and play to its end.
  await writeFile(join(HELLO, 'dist/_types/silence3.wav'), silence(3))
}

// A WAV of silence: 8 kHz, mono, 8 bits.
function silence(seconds: number): Uint8Array {
  const samples = Math.round(8000 * seconds)
  const wav = new DataView(new ArrayBuffer(44 + samples))
  const ascii = (at: number, s: string) =>
    [...s].forEach((c, i) => wav.setUint8(at + i, c.charCodeAt(0)))
  ascii(0, 'RIFF')
  wav.setUint32(4, 36 + samples, true)
  ascii(8, 'WAVEfmt ')
  wav.setUint32(16, 16, true)
  wav.setUint16(20, 1, true) // PCM
  wav.setUint16(22, 1, true) // mono
  wav.setUint32(24, 8000, true)
  wav.setUint32(28, 8000, true)
  wav.setUint16(32, 1, true)
  wav.setUint16(34, 8, true)
  ascii(36, 'data')
  wav.setUint32(40, samples, true)
  for (let i = 0; i < samples; i++) wav.setUint8(44 + i, 128)
  return new Uint8Array(wav.buffer)
}

// The start of a real file of each kind (shells/hello/hello.ts has what each must be served
// as). Real starts, because the Tauri shell names a file's type from its first bytes.
const text = (s: string) => [...new TextEncoder().encode(s)]
const SAMPLES: Record<string, number[]> = {
  mp3: [0xff, 0xfb, 0x90, 0x00, ...new Array(64).fill(0)],
  jpg: [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, ...text('JFIF'), 0x00],
  woff2: [...text('wOF2'), 0x00, 0x01, 0x00, 0x00, ...new Array(40).fill(0)],
  wasm: [0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00],
  glb: [...text('glTF'), 0x02, 0x00, 0x00, 0x00, 0x0c, 0x00, 0x00, 0x00],
  json: text('{}'),
}

// The hello app, built and staged: what each shell's build is given.
export async function helloApp(): Promise<App & { staged: string }> {
  await buildHello()
  const app = await loadApp(HELLO)
  return { ...app, staged: await stage(app) }
}

if (import.meta.main) {
  const app = await helloApp()
  console.log(`hello: ${app.staged}`)
}
