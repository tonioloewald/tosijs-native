/*
  Builds the hello-world page (shells/hello) that every shell loads, into shells/hello/dist.
*/
import { copyFile, mkdir } from 'node:fs/promises'
import { tjsBuildPlugin } from './tjs-build-plugin'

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
}

if (import.meta.main) await buildHello()
