// The review record and upload's gate (./reviewed.ts, board #5682), each case in a throwaway git
// repository: an unreviewed tree is refused, a reviewed one goes, and what doesn't ship never
// makes a review stale.
import { afterEach, describe, expect, test } from 'bun:test'
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  RECORD_FILE,
  UNREVIEWED_LOG,
  logUnreviewed,
  recordReview,
  reviewProblem,
  ships,
  tiersCover,
} from './reviewed'

const made: string[] = []
afterEach(() => {
  for (const dir of made.splice(0))
    rmSync(dir, { recursive: true, force: true })
})

// Never the repository a hook's environment names (GIT_DIR): these tests write.
const env = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))
)
const git = (dir: string, ...args: string[]) => {
  const result = Bun.spawnSync(['git', ...args], {
    cwd: dir,
    env,
    stdout: 'pipe',
    stderr: 'pipe',
  })
  if (result.exitCode !== 0)
    throw new Error(`git ${args.join(' ')}: ${result.stderr}`)
}
const write = (dir: string, path: string, text: string) => {
  mkdirSync(join(dir, path, '..'), { recursive: true })
  writeFileSync(join(dir, path), text)
}
const commit = (dir: string, message = 'change') => {
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', message)
}
// An app in a repository of its own, committed, with a report that says GO.
function app(verdict = 'GO_WITH_FOLLOWUPS') {
  const dir = mkdtempSync(join(tmpdir(), 'reviewed-'))
  made.push(dir)
  git(dir, 'init', '-q')
  git(dir, 'config', 'user.email', 'test@example.invalid')
  git(dir, 'config', 'user.name', 'test')
  write(dir, 'tosijs-native.config.ts', 'export default {}\n')
  write(dir, 'src/main.js', 'console.log(1)\n')
  write(dir, 'reviews/1.0.md', `# Review\n\n**Verdict: ${verdict}.**\n`)
  commit(dir, 'first')
  return dir
}

describe('upload refuses a tree no review covers', () => {
  test('with no record', () => {
    expect(reviewProblem(app(), 'tester')).toContain(
      'no review covers this tree'
    )
  })

  test('recorded, it goes; a later change to what ships makes it stale, naming the file', () => {
    const dir = app()
    recordReview(dir, 'always-on', 'reviews/1.0.md')
    commit(dir, 'record')
    expect(reviewProblem(dir, 'tester')).toBe(null)
    write(dir, 'src/main.js', 'console.log(2)\n')
    commit(dir)
    expect(reviewProblem(dir, 'tester')).toContain('changed since the review')
    expect(reviewProblem(dir, 'tester')).toContain('src/main.js')
  })

  test("what doesn't ship never makes it stale: reports, checklists and their answers, root Markdown", () => {
    const dir = app()
    recordReview(dir, 'always-on', 'reviews/1.0.md')
    commit(dir, 'record')
    write(dir, 'reviews/1.0-notes.md', 'more\n')
    write(dir, 'checks/answers/today.txt', 'PASS\n')
    write(dir, 'checks/list.json', '{}\n')
    write(dir, 'CHANGELOG.md', '# Changelog\n')
    commit(dir)
    expect(reviewProblem(dir, 'tester')).toBe(null)
  })

  test('Markdown inside the app counts: it may be content the app bundles', () => {
    expect(ships('CHANGELOG.md')).toBe(false)
    expect(ships('support/fi.md')).toBe(true)
    expect(ships('reviews/x.md')).toBe(false)
    // An app in a folder of its own has its reports and lists there; one further in is source.
    expect(ships('apps/one/reviews/x.md', 'apps/one/')).toBe(false)
    expect(ships('apps/one/checks/answers/a.json', 'apps/one/')).toBe(false)
    expect(ships('src/reviews/prompt.ts')).toBe(true)
    expect(ships('apps/one/src/checks/rules.ts', 'apps/one/')).toBe(true)
    expect(ships(RECORD_FILE)).toBe(false)
    expect(ships('src/review.test.ts')).toBe(false)
    expect(ships('src/player.test.tjs')).toBe(false)
    expect(ships('src/player.tjs')).toBe(true)
  })

  test('uncommitted changes to what ships are refused: an upload builds the working tree', () => {
    const dir = app()
    recordReview(dir, 'always-on', 'reviews/1.0.md')
    commit(dir, 'record')
    write(dir, 'src/new.js', 'new\n')
    expect(reviewProblem(dir, 'tester')).toContain('uncommitted changes')
    expect(reviewProblem(dir, 'tester')).toContain('src/new.js')
  })

  test('a store build needs pre-minor, or always-on and store at one commit', () => {
    const dir = app()
    recordReview(dir, 'always-on', 'reviews/1.0.md')
    commit(dir, 'record')
    expect(reviewProblem(dir, 'store')).toContain('needs pre-minor')
    expect(tiersCover(['always-on', 'store'], 'store')).toBe(true)
    expect(tiersCover(['pre-minor'], 'store')).toBe(true)
    expect(tiersCover(['store'], 'tester')).toBe(false)
  })

  test('a second review at the same commit adds its tier; at a new commit it starts afresh', () => {
    const dir = app()
    recordReview(dir, 'always-on', 'reviews/1.0.md')
    write(dir, 'reviews/1.0-store.md', '**Verdict: GO.**\n')
    expect(recordReview(dir, 'store', 'reviews/1.0-store.md').tiers).toEqual([
      'always-on',
      'store',
    ])
    commit(dir, 'record')
    expect(reviewProblem(dir, 'store')).toBe(null)
    write(dir, 'src/main.js', 'console.log(3)\n')
    commit(dir)
    expect(recordReview(dir, 'always-on', 'reviews/1.0.md').tiers).toEqual([
      'always-on',
    ])
  })

  test('a tracked record or checklist that changed is no change to what ships', () => {
    const dir = app()
    write(dir, 'checks/1.0.json', '{}\n')
    write(dir, 'checks/käynti.json', '{}\n')
    commit(dir)
    recordReview(dir, 'always-on', 'reviews/1.0.md')
    commit(dir, 'record')
    // Tracked now, and modified: git writes ` M …`, whose leading space must survive.
    write(dir, 'checks/1.0.json', '{ "a": 1 }\n')
    write(dir, 'checks/käynti.json', '{ "a": 1 }\n')
    expect(reviewProblem(dir, 'tester')).toBe(null)
    // The other tier, with the first one's record committed: both cover one tree.
    const record = recordReview(dir, 'store', 'reviews/1.0.md')
    expect(record.tiers).toEqual(['always-on', 'store'])
    expect(reviewProblem(dir, 'store')).toBe(null)
    // A second cycle, the record tracked and modified throughout.
    commit(dir, 'both')
    write(dir, 'src/main.js', 'console.log(2)\n')
    commit(dir)
    expect(recordReview(dir, 'always-on', 'reviews/1.0.md').tiers).toEqual([
      'always-on',
    ])
    expect(recordReview(dir, 'store', 'reviews/1.0.md').tiers).toEqual([
      'always-on',
      'store',
    ])
  })

  test('an app in a folder of a repository has its own reviews and checks; source called that ships', () => {
    const root = app()
    write(root, 'apps/one/src/reviews/prompt.js', '1\n')
    write(root, 'apps/one/reviews/1.0.md', '**Verdict: GO.**\n')
    commit(root)
    const one = join(root, 'apps/one')
    recordReview(one, 'pre-minor', 'reviews/1.0.md')
    write(root, 'apps/one/checks/a.json', '{}\n')
    expect(reviewProblem(one, 'tester')).toBe(null)
    write(root, 'apps/one/src/reviews/prompt.js', '2\n')
    expect(reviewProblem(one, 'tester')).toContain('src/reviews/prompt.js')
    commit(root)
    expect(reviewProblem(one, 'tester')).toContain('src/reviews/prompt.js')
  })

  test('a folder whose name only ends like reviews still ships', () => {
    const dir = app()
    write(dir, 'previews/x.js', '1\n')
    commit(dir)
    recordReview(dir, 'pre-minor', 'reviews/1.0.md')
    write(dir, 'previews/x.js', '2\n')
    expect(reviewProblem(dir, 'tester')).toContain('previews/x.js')
  })

  test('renaming what ships to a name that does not is seen, committed or staged', () => {
    for (const to of ['src/main.test.js', 'checks/main.js']) {
      const dir = app()
      recordReview(dir, 'pre-minor', 'reviews/1.0.md')
      commit(dir, 'record')
      mkdirSync(join(dir, to, '..'), { recursive: true })
      renameSync(join(dir, 'src/main.js'), join(dir, to))
      git(dir, 'add', '-A')
      expect(reviewProblem(dir, 'tester')).toContain('src/main.js')
      commit(dir)
      expect(reviewProblem(dir, 'tester')).toContain('src/main.js')
    }
  })

  test('a question git cannot answer is a refusal, not a clean tree', () => {
    const dir = app()
    recordReview(dir, 'pre-minor', 'reviews/1.0.md')
    writeFileSync(join(dir, '.git/index'), 'not an index')
    expect(() => reviewProblem(dir, 'tester')).toThrow('git could not say')
  })

  test('a web build git ignores is refused when it is older than what was reviewed', () => {
    const dir = app()
    write(dir, '.gitignore', 'dist/\n')
    write(dir, 'dist/index.html', '<p>old</p>\n')
    commit(dir)
    recordReview(dir, 'pre-minor', 'reviews/1.0.md')
    commit(dir, 'record')
    const dist = join(dir, 'dist')
    const old = new Date(Date.now() - 3600_000)
    utimesSync(join(dist, 'index.html'), old, old)
    expect(reviewProblem(dir, 'store', dist)).toContain('build it again')
    write(dir, 'dist/index.html', '<p>new</p>\n')
    expect(reviewProblem(dir, 'store', dist)).toBe(null)
  })

  test("a hook's GIT_DIR doesn't send the question to another repository", () => {
    const dir = app()
    recordReview(dir, 'pre-minor', 'reviews/1.0.md')
    commit(dir, 'record')
    // A repository that differs: two made alike in one second would share their commits' ids.
    const other = app()
    write(other, 'src/other.js', 'console.log(3)\n')
    commit(other)
    // In a process of its own, started as a hook starts one.
    const asked = Bun.spawnSync(
      [
        process.execPath,
        '-e',
        `const { reviewProblem } = await import(${JSON.stringify(
          join(import.meta.dir, 'reviewed.ts')
        )}); console.log(reviewProblem(${JSON.stringify(dir)}, 'store'))`,
      ],
      { env: { ...env, GIT_DIR: join(other, '.git') } }
    )
    expect(asked.stdout.toString().trim()).toBe('null')
  })

  test('a report that says BLOCK, or states no verdict, is not recorded', () => {
    expect(() =>
      recordReview(app('BLOCK'), 'pre-minor', 'reviews/1.0.md')
    ).toThrow('says BLOCK')
    const dir = app()
    write(dir, 'reviews/none.md', '# Notes\n')
    commit(dir)
    expect(() => recordReview(dir, 'pre-minor', 'reviews/none.md')).toThrow(
      'states no verdict'
    )
    expect(() => recordReview(dir, 'thorough', 'reviews/1.0.md')).toThrow(
      '--tier thorough'
    )
  })

  test('an upload sent anyway is logged with its reason', () => {
    const dir = app()
    const file = logUnreviewed(
      dir,
      'tester',
      'a fix the owner is waiting on',
      'no review covers this tree',
      new Date(),
      // What it was built from, though HEAD has moved on since.
      'abc1234'
    )
    expect(file).toBe(join(dir, UNREVIEWED_LOG))
    expect(readFileSync(file, 'utf8')).toContain('tester upload at abc1234')
    expect(readFileSync(file, 'utf8')).toContain(
      'a fix the owner is waiting on'
    )
  })
})
