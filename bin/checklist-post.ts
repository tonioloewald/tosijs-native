/*
  Posts a test checklist without losing the answers to the one it replaces.

    bun bin/checklist-post.ts checks/<list>.json
    bun ~/tosijs-native/bin/checklist-post.ts ~/<app>/checks/<list>.json

  `tosijs-checklist post` replaces the current list and its answers (tosijs-ui #4853). Twice the
  owner's answers were lost that way, the second time (2026-12-06) because the status read before
  posting was cut short on screen. So this saves the whole status, every answer and note, to
  answers/<time>.txt beside the list first, refuses to post if it can't, and only then posts. The
  answers are the cards' acceptance records: commit them with the list, in the list's own repo.
  This repo is public: an app that isn't keeps its lists (and so their answers, which quote the
  owner) in its own repo, and posts them from there by path (2026-12-06: a closed-source app's
  lists and answers had been committed here).

  A list from another round (its title differs) still being answered is not replaced unless
  `--replace` says so: on 2026-12-20 a release list replaced an app's App Review list with 11 items
  still to check. Its answers then go outside any repo (the temp folder), not beside the new list,
  which may be in another repo (that day, this public one), and the script says where.

    bun bin/checklist-post.ts checks/<list>.json --replace
*/
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

const file = process.argv.slice(2).find((arg) => !arg.startsWith('--'))
const replace = process.argv.includes('--replace')
if (!file) {
  console.error(
    'usage: bun bin/checklist-post.ts checks/<list>.json [--replace]'
  )
  process.exit(2)
}
const root = join(import.meta.dir, '..')
const list = resolve(file)
const run = (args: string[]) =>
  Bun.spawnSync(['bunx', 'tosijs-checklist', ...args], {
    cwd: root,
    stdout: 'pipe',
    stderr: 'pipe',
  })

const status = run(['status'])
const text = status.stdout.toString() + status.stderr.toString()
// No list yet is fine; anything else unreadable stops here, before anything is replaced.
const answered = /\b[1-9]\d* passed|\b[1-9]\d* failed|^\s*>/m.test(text)
if (status.exitCode !== 0 && !/no list/i.test(text)) {
  console.error(
    `tosijs-checklist status failed, so nothing is posted:\n${text}`
  )
  process.exit(1)
}
// The list on the site now, from its status line: "<title> (<id>): 4 passed, 0 failed, 11 to check".
const current =
  /^(.+) \(([a-z0-9]+)\): (\d+) passed, (\d+) failed, (\d+) to check/m.exec(
    text
  )
const sameList =
  !current || current[1] === JSON.parse(readFileSync(list, 'utf8')).title
if (current && !sameList && Number(current[5]) > 0 && !replace) {
  console.error(
    `The dev site's list is "${current[1]}", with ${current[5]} still to check, so nothing is posted.\n` +
      'Once its owner is done with it, post again with --replace (its answers are saved first).'
  )
  process.exit(1)
}
if (answered) {
  const dir = sameList
    ? join(dirname(list), 'answers')
    : join(tmpdir(), 'tosijs-checklist-answers')
  mkdirSync(dir, { recursive: true })
  const saved = join(
    dir,
    `${new Date().toISOString().replace(/[:.]/g, '-')}.txt`
  )
  writeFileSync(saved, text)
  console.log(`the answers so far are saved in ${saved}:\n`)
  if (!sameList)
    console.log(
      `They are another list's ("${
        current![1]
      }"): move them to answers/ beside that list, in its own repo.\n`
    )
  console.log(text)
}
const posted = run(['post', list])
process.stdout.write(posted.stdout.toString())
process.stderr.write(posted.stderr.toString())
process.exit(posted.exitCode ?? 1)
