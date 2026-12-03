// Builds the radio example's web app into dist/, as any web app's own build would, with a
// minute of silence as its track (generated, so the example carries no audio file).
import { copyFile, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const dir = import.meta.dir
await mkdir(join(dir, 'dist'), { recursive: true })
const result = await Bun.build({
  entrypoints: [join(dir, 'src/main.ts')],
  outdir: join(dir, 'dist'),
  format: 'esm',
  target: 'browser',
  minify: true,
})
if (!result.success) {
  for (const log of result.logs) console.error(log)
  process.exit(1)
}
await copyFile(join(dir, 'index.html'), join(dir, 'dist/index.html'))

// A WAV of silence: 8 kHz, mono, 8 bits, 60 seconds.
const samples = 8000 * 60
const wav = new DataView(new ArrayBuffer(44 + samples))
const ascii = (at: number, s: string) =>
  [...s].forEach((c, i) => wav.setUint8(at + i, c.charCodeAt(0)))
ascii(0, 'RIFF')
wav.setUint32(4, 36 + samples, true)
ascii(8, 'WAVEfmt ')
wav.setUint32(16, 16, true)
wav.setUint16(20, 1, true)
wav.setUint16(22, 1, true)
wav.setUint32(24, 8000, true)
wav.setUint32(28, 8000, true)
wav.setUint16(32, 1, true)
wav.setUint16(34, 8, true)
ascii(36, 'data')
wav.setUint32(40, samples, true)
for (let i = 0; i < samples; i++) wav.setUint8(44 + i, 128)
await writeFile(join(dir, 'dist/track.wav'), new Uint8Array(wav.buffer))
