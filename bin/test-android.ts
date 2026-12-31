/*
  The Kotlin shell's own tests, on this machine with no device: `bun run test:android`. The hello
  app's config names products, so its build has the purchase rules (src/billing) they test. And that a
  changed config reaches the next build's manifest (#6198). On
  macOS, as every Android build is for now (the icons use its tools): a release attests this
  lane (releaseDoctor.attestedLanes) because GitHub's Linux runner can't run it.
*/
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildKotlinApk } from './android-kotlin'
import { helloApp } from './hello'

const results = await buildKotlinApk(await helloApp(), { test: true })
let ran = 0
for (const file of readdirSync(results).filter((name) => name.endsWith('.xml')))
  ran += Number(
    /tests="(\d+)"/.exec(readFileSync(join(results, file), 'utf8'))?.[1] ?? 0
  )
if (ran === 0) throw new Error('no tests ran')
console.log(`${ran} passed`)

// A capability taken out of a config is gone from the next build's manifest, and one put back is there,
// in the same work folder: Gradle once kept what the first build of that version and number had (#6198).
const app = await helloApp()
const asks = async (capabilities: Record<string, unknown>) => {
  const changed = { ...app, shell: { ...app.shell, capabilities } }
  const manifest = readFileSync(
    await buildKotlinApk(changed, { manifest: true }),
    'utf8'
  )
  return [
    manifest.includes('android.permission.CAMERA'),
    manifest.includes('usesCleartextTraffic="true"'),
  ].join()
}
const without: Record<string, unknown> = { ...app.shell.capabilities }
delete without.camera
delete without.cleartextMedia
const both = { ...without, camera: true, cleartextMedia: true }
for (const [capabilities, expected] of [
  [both, 'true,true'],
  [without, 'false,false'],
  [both, 'true,true'],
] as const) {
  const asked = await asks(capabilities)
  if (asked !== expected)
    throw new Error(
      `the manifest does not follow the config: camera and plain HTTP are ${asked}, not ${expected}`
    )
}
console.log('the manifest follows the config, in the same work folder')
