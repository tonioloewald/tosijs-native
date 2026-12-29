// The settings page (settings.model.ts), in a process of its own: it puts a page's globals on
// globalThis, which the other tests must not see.
import { expect, test } from 'bun:test'
import { join } from 'node:path'

test('each row of the settings page follows its own setting, and what is in use stays put', () => {
  const run = Bun.spawnSync(
    ['bun', join(import.meta.dir, 'settings.model.ts')],
    {
      stdout: 'pipe',
      stderr: 'pipe',
      timeout: 60_000,
    }
  )
  expect(`${run.stdout}${run.stderr}`).toContain(
    'each row follows its own setting'
  )
  expect(run.exitCode).toBe(0)
}, 60_000)
