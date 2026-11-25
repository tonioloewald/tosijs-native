/*
  Builds the library: two entry points, `src/index.tjs` (the API, `tosijs-native`) and
  `src/contract.tjs` (the contract suite, `tosijs-native/contract`), bundled by Bun.build
  with the tjs plugin into dist/, with what they share in one chunk. An app imports only
  the first, so it never carries the suite.

  One bundle rather than per-file `tjs emit` output, because `tjs emit` leaves relative
  `./x.tjs` import specifiers as they are, so per-file output only loads where the tjs
  loader is installed.
*/
import { copyFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tjsBuildPlugin } from './tjs-build-plugin'

export async function buildLibrary(dist: string) {
  const result = await Bun.build({
    entrypoints: ['src/index.tjs', 'src/contract.tjs'],
    outdir: dist,
    splitting: true,
    naming: { chunk: 'shared-[hash].[ext]' },
    format: 'esm',
    target: 'browser',
    plugins: [tjsBuildPlugin],
  })
  if (!result.success) {
    for (const log of result.logs) console.error(log)
    throw new Error('tosijs-native: library build failed')
  }
  // Hand-written until tjs emits them (see the header of src/index.d.ts).
  await copyFile('src/index.d.ts', join(dist, 'index.d.ts'))
  await copyFile('src/contract.d.ts', join(dist, 'contract.d.ts'))
}

if (import.meta.main) await buildLibrary('dist')
