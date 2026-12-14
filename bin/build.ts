/*
  Builds the library into dist/. Four entry points:

  - `src/index.tjs`, the API (`tosijs-native`), and `src/contract.tjs`, the contract suite
    (`tosijs-native/contract`), bundled by Bun.build with the tjs plugin, with what they share in
    one chunk. An app imports only the first, so it never carries the suite.
  - `ui/controls.ts` (`tosijs-native/controls`: the native controls, tosijs-ui components) and
    `ui/look.ts` (`tosijs-native/look`: each platform's look), plain TypeScript, bundled with tosijs
    and tosijs-ui left out: they are the app's own (peer dependencies), so an app holds one tosijs
    whatever imports it. Their types are emitted by tsc into dist/ui/.

  The tjs plugin is tjs-lang's own (`tjs-lang/bun-build-plugin`), with the shared prelude: each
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

// What the controls and the look leave to the app: one copy of each, wherever it is imported,
// this package's API among them (settings.ts takes its types), so an app never holds two.
export const UI_PEERS = ['tosijs', 'tosijs-ui', 'tosijs-ui/*', 'tosijs-native']

export async function buildLibrary(dist: string) {
  const api = await Bun.build({
    entrypoints: ['src/index.tjs', 'src/contract.tjs'],
    outdir: dist,
    splitting: true,
    naming: { chunk: 'shared-[hash].[ext]' },
    format: 'esm',
    target: 'browser',
    plugins: [tjsBundler],
  })
  const ui = await Bun.build({
    entrypoints: ['ui/controls.ts', 'ui/look.ts'],
    outdir: dist,
    splitting: true,
    naming: { chunk: 'ui-[hash].[ext]' },
    format: 'esm',
    target: 'browser',
    external: UI_PEERS,
  })
  for (const result of [api, ui])
    if (!result.success) {
      for (const log of result.logs) console.error(log)
      throw new Error('tosijs-native: library build failed')
    }
  // dist/ holds what this build wrote and nothing older: the shared chunk's name changes with
  // its content, so each build used to leave the last one behind (33 of them once), and npm
  // packs dist/ as it stands.
  const written = new Set(
    [...api.outputs, ...ui.outputs].map((output) => basename(output.path))
  )
  for (const name of await readdir(dist))
    if (name.endsWith('.js') && !written.has(name)) await rm(join(dist, name))
  // Hand-written until tjs emits them (see the header of src/index.d.ts).
  await copyFile('src/index.d.ts', join(dist, 'index.d.ts'))
  await copyFile('src/contract.d.ts', join(dist, 'contract.d.ts'))
  // The controls' and the look's, from their TypeScript.
  await rm(join(dist, 'ui'), { recursive: true, force: true })
  const tsc = Bun.spawnSync(
    // This package's own TypeScript (bunx tsc could take npm's unrelated `tsc` package).
    [
      join('node_modules', '.bin', 'tsc'),
      '-p',
      'ui/tsconfig.json',
      '--outDir',
      join(dist, 'ui'),
    ],
    { stdout: 'inherit', stderr: 'inherit' }
  )
  if (tsc.exitCode !== 0)
    throw new Error('tosijs-native: the controls’ types did not build')
  // What it weighs, against the last release's (bin/sizes.ts): every build says.
  for (const line of sizeLines(measureDist(dist))) console.log(line)
}

if (import.meta.main) await buildLibrary('dist')
