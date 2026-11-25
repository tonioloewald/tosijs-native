/*
  Builds the hello-world page (shells/hello) that every shell loads, into shells/hello/dist,
  and stages it as an app (shells/hello/native/work/web): the hello app is described by
  shells/hello/tosijs-native.config.ts and built from it like any other app.
*/
import { copyFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { PKG, loadApp, stage, type App } from './app'
import { tjsBuildPlugin } from './tjs-build-plugin'

const HELLO = join(PKG, 'shells/hello')

export async function buildHello() {
  await mkdir(join(HELLO, 'dist'), { recursive: true })
  const result = await Bun.build({
    entrypoints: [join(HELLO, 'hello.ts')],
    outdir: join(HELLO, 'dist'),
    format: 'esm',
    target: 'browser',
    plugins: [tjsBuildPlugin],
  })
  if (!result.success) {
    for (const log of result.logs) console.error(log)
    throw new Error('tosijs-native: hello build failed')
  }
  // frame.html and frame.js: a frame the page loads to check the shell refuses it the bridge.
  for (const file of ['index.html', 'frame.html', 'frame.js'])
    await copyFile(join(HELLO, file), join(HELLO, 'dist', file))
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
