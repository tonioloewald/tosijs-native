/*
  The Kotlin shell's own tests, on this machine with no device: `bun run test:android`. The hello
  app's config names products, so its build has the purchase rules (src/billing) they test.
*/
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { loadApp } from './app'
import { buildKotlinApk } from './android-kotlin'

const app = await loadApp(join(import.meta.dir, '..', 'shells', 'hello'))
const results = await buildKotlinApk(app, { test: true })
let ran = 0
for (const file of readdirSync(results).filter((name) => name.endsWith('.xml')))
  ran += Number(
    /tests="(\d+)"/.exec(readFileSync(join(results, file), 'utf8'))?.[1] ?? 0
  )
if (ran === 0) throw new Error('no tests ran')
console.log(`${ran} passed`)
