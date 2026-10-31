/*
  Builds the library: `src/index.tjs` and everything it imports, bundled into one
  `dist/index.js` by Bun.build with the tjs plugin.

  One bundle rather than per-file `tjs emit` output, because `tjs emit` leaves relative
  `./x.tjs` import specifiers as they are, so per-file output only loads where the tjs
  loader is installed.
*/
import { copyFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tjsBuildPlugin } from './tjs-build-plugin'

export async function buildLibrary(dist: string) {
  const result = await Bun.build({
    entrypoints: ['src/index.tjs'],
    outdir: dist,
    format: 'esm',
    target: 'browser',
    plugins: [tjsBuildPlugin],
  })
  if (!result.success) {
    for (const log of result.logs) console.error(log)
    throw new Error('tosijs-native: library build failed')
  }
  // Hand-written until tjs emits it (see the header of src/index.d.ts).
  await copyFile('src/index.d.ts', join(dist, 'index.d.ts'))
}

if (import.meta.main) await buildLibrary('dist')
