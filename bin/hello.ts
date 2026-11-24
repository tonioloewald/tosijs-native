/*
  Builds the hello-world page (shells/hello) that every shell loads, into shells/hello/dist.
*/
import { copyFile, mkdir, writeFile } from 'node:fs/promises'
import { tjsBuildPlugin } from './tjs-build-plugin'

// The shell's copy of the app's config: a file in the bundle that the page cannot change,
// and the only place a shell reads what it may do.
export const SHELL_CONFIG = 'tosijs-native.config.json'

export async function buildHello() {
  await mkdir('shells/hello/dist', { recursive: true })
  const result = await Bun.build({
    entrypoints: ['shells/hello/hello.ts'],
    outdir: 'shells/hello/dist',
    format: 'esm',
    target: 'browser',
    plugins: [tjsBuildPlugin],
  })
  if (!result.success) {
    for (const log of result.logs) console.error(log)
    throw new Error('tosijs-native: hello build failed')
  }
  await copyFile('shells/hello/index.html', 'shells/hello/dist/index.html')
  // A frame the page loads to check the shell refuses it the bridge.
  for (const file of ['frame.html', 'frame.js'])
    await copyFile(`shells/hello/${file}`, `shells/hello/dist/${file}`)
  // The hello app is the contract's app, so it is built with the contract's config.
  const { shellConfig, CONTRACT_CONFIG } = await import('../src/index.tjs')
  await writeFile(
    `shells/hello/dist/${SHELL_CONFIG}`,
    JSON.stringify(shellConfig(CONTRACT_CONFIG), null, 2) + '\n'
  )
}

if (import.meta.main) await buildHello()
