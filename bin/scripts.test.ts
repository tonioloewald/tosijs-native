/*
  What the repo's scripts must do the same way. Every example web build goes through
  buildExample (bin/app.ts), which makes dist/ current first: the examples import
  tosijs-native/controls and /look from dist/, and a script that ran an example's build.ts
  directly checked stale controls (the 0.7.0 review).
*/
import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const bin = import.meta.dir

test('every example web build goes through buildExample, which makes dist/ current first', () => {
  const direct = readdirSync(bin)
    .filter(
      (file) =>
        file.endsWith('.ts') && !file.endsWith('.test.ts') && file !== 'app.ts'
    )
    .filter((file) =>
      /['"]build\.ts['"]\s*\)/.test(readFileSync(join(bin, file), 'utf8'))
    )
  expect(direct).toEqual([])
})
