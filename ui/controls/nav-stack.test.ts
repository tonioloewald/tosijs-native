/*
  The nav stack's history, as a model test (nav-stack.model.ts), in a process of its own: it puts
  a page's globals and a simulated history on globalThis, which the other tests (headless.test.ts
  among them) must not see. Seeded random sequences of pushes, pops, covers, Back, Forward and tab
  switches; after each step history's position must be the shown stack's depth plus the covers
  open. It found the cover-in-cover desync of the 0.7.0 review (Back onto a cover still open set
  the module's position from the page's depth), and fails with that fix reverted.
  A longer run: bun ui/controls/nav-stack.model.ts 1000 60 [seed]
*/
import { expect, test } from 'bun:test'
import { join } from 'node:path'

test('pushes, pops, covers, Back, Forward and tab switches keep history and the stacks in step', () => {
  const run = Bun.spawnSync(
    ['bun', join(import.meta.dir, 'nav-stack.model.ts'), '60', '40'],
    { stdout: 'pipe', stderr: 'pipe' }
  )
  const said = `${run.stdout}${run.stderr}`
  expect(said).toContain('history and the stacks agree')
  expect(run.exitCode).toBe(0)
}, 120_000)
