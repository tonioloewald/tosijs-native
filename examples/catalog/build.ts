// Builds the catalog example's web app into dist/, as any web app's own build would.
import { copyFile, mkdir } from 'node:fs/promises'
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
