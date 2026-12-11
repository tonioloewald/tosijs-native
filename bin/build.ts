/*
  Builds the library: two entry points, `src/index.tjs` (the API, `tosijs-native`) and
  `src/contract.tjs` (the contract suite, `tosijs-native/contract`), bundled by Bun.build
  with the tjs plugin into dist/, with what they share in one chunk. An app imports only
  the first, so it never carries the suite.

  The plugin is tjs-lang's own (`tjs-lang/bun-build-plugin`), with the shared prelude: each
  module imports one copy of the TJS runtime instead of inlining its own, which made what an
  app ships about a fifth smaller when it was measured (TJS-FINDINGS.md, 7). Every bundle of `.tjs`
  here (the library, the hello page, the headless test) uses `tjsBundler`, so they are built
  the same way.
*/
import { copyFile, readdir, rm } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { tjsPlugin } from 'tjs-lang/bun-build-plugin'
import { measureDist, sizeLines } from './sizes'

export const tjsBundler = tjsPlugin({ sharedPrelude: true })

export async function buildLibrary(dist: string) {
  const result = await Bun.build({
    entrypoints: ['src/index.tjs', 'src/contract.tjs'],
    outdir: dist,
    splitting: true,
    naming: { chunk: 'shared-[hash].[ext]' },
    format: 'esm',
    target: 'browser',
    plugins: [tjsBundler],
  })
  if (!result.success) {
    for (const log of result.logs) console.error(log)
    throw new Error('tosijs-native: library build failed')
  }
  // dist/ holds what this build wrote and nothing older: the shared chunk's name changes with
  // its content, so each build used to leave the last one behind (33 of them once), and npm
  // packs dist/ as it stands.
  const written = new Set(result.outputs.map((output) => basename(output.path)))
  for (const name of await readdir(dist))
    if (name.endsWith('.js') && !written.has(name)) await rm(join(dist, name))
  // Hand-written until tjs emits them (see the header of src/index.d.ts).
  await copyFile('src/index.d.ts', join(dist, 'index.d.ts'))
  // What it weighs, against the last release's (bin/sizes.ts): every build says.
  for (const line of sizeLines(measureDist(dist))) console.log(line)
  await copyFile('src/contract.d.ts', join(dist, 'contract.d.ts'))
}

if (import.meta.main) await buildLibrary('dist')
