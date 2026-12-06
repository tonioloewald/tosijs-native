/*
  Posts a test checklist without losing the answers to the one it replaces.

    bun bin/checklist-post.ts checks/<list>.json

  `tosijs-checklist post` replaces the current list and its answers (tosijs-ui #4853). Twice the
  owner's answers were lost that way, the second time (2026-12-06) because the status read before
  posting was cut short on screen. So this saves the whole status, every answer and note, to
  checks/answers/<time>.txt first, refuses to post if it can't, and only then posts. The answers
  are the cards' acceptance records: commit them with the list.
*/
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const file = process.argv[2]
if (!file) {
  console.error('usage: bun bin/checklist-post.ts checks/<list>.json')
  process.exit(2)
}
const root = join(import.meta.dir, '..')
const run = (args: string[]) => Bun.spawnSync(['bunx', 'tosijs-checklist', ...args], { cwd: root, stdout: 'pipe', stderr: 'pipe' })

const status = run(['status'])
const text = status.stdout.toString() + status.stderr.toString()
// No list yet is fine; anything else unreadable stops here, before anything is replaced.
const answered = /\b[1-9]\d* passed|\b[1-9]\d* failed|^\s*>/m.test(text)
if (status.exitCode !== 0 && !/no list/i.test(text)) {
  console.error(`tosijs-checklist status failed, so nothing is posted:\n${text}`)
  process.exit(1)
}
if (answered) {
  const dir = join(root, 'checks/answers')
  mkdirSync(dir, { recursive: true })
  const saved = join(dir, `${new Date().toISOString().replace(/[:.]/g, '-')}.txt`)
  writeFileSync(saved, text)
  console.log(`the answers so far are saved in ${saved.slice(root.length + 1)}:\n`)
  console.log(text)
}
const posted = run(['post', file])
process.stdout.write(posted.stdout.toString())
process.stderr.write(posted.stderr.toString())
process.exit(posted.exitCode ?? 1)
