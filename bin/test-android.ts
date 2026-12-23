/*
  The Kotlin shell's own tests, on this machine with no device: `bun run test:android`. The hello
  app's config names products, so its build has the purchase rules (src/billing) they test. On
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
