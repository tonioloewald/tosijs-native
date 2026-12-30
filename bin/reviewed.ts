/*
  The review record: which commit of an app a pre-release review covered, and at which tier, so
  `upload` refuses a tree no review covers (board #5682). An app has no npm version to key a
  review on: it uploads build numbers several times a day, so the review is keyed on the upload
  (tosijs-coding-practices, practices/review.md and the pre-release-review skill, 2026-12-21).
  One app's TestFlight build went up with a day of unreviewed work in it that morning.

    tosijs-native reviewed --tier <always-on|pre-minor|store> --report <file> [--dir <folder>]

  records HEAD as reviewed, in `review-record.json` beside the config: commit it. Run it once the
  review's verified majors are fixed (each cleared by a named check, as the skill says), so the
  record names the tree that is ready, not the one the lenses read.

  What an upload needs:
    a tester upload (iOS --internal, any Google Play testing track): always-on or pre-minor;
    a store build (iOS without --internal: it can go to App Review): pre-minor, or always-on and
    store at the same commit.
  Covered means HEAD is the recorded commit or follows it with nothing that ships changed since:
  review reports, checklists and their answers, and the repository's root Markdown don't ship. Uncommitted changes to
  anything that ships are refused too: an upload builds the working tree, not HEAD.

  `upload --unreviewed "<reason>"` sends anyway and appends the reason to
  reviews/unreviewed-uploads.md, for the record. Whether apps keep that way out is the owner's call.

  HONEST LIMIT (as practices' attest.ts): a record, not a proof. What it buys is that "a review
  covered what went to testers" is written down and checked, and can't silently go stale.
*/
import {
  existsSync,
  readFileSync,
  writeFileSync,
  appendFileSync,
  mkdirSync,
  readdirSync,
  statSync,
} from 'node:fs'
import { dirname, join, relative } from 'node:path'

export const RECORD_FILE = 'review-record.json'
export const UNREVIEWED_LOG = 'reviews/unreviewed-uploads.md'
export const TIERS = ['always-on', 'pre-minor', 'store'] as const
export type Tier = (typeof TIERS)[number]
export type Upload = 'tester' | 'store'

export type ReviewRecord = {
  /** the commit recorded as reviewed (HEAD when `reviewed` ran) */
  commit: string
  /** the tiers reviewed at that commit: a second review at the same commit adds its tier */
  tiers: Tier[]
  /** each tier's report, as a path from the app's folder */
  reports: Partial<Record<Tier, string>>
  /** when it was recorded (ISO) */
  recorded: string
}

// Always the repository `dir` is in, whatever a hook's environment names (GIT_DIR and the rest
// are set in a hook, and would send this to another repository). The output is as git wrote it:
// trimming it ate the first line's leading space, so ` M review-record.json` read as
// `eview-record.json`, a file that ships (the 0.10.0 review).
function git(dir: string, ...args: string[]): { ok: boolean; out: string } {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))
  )
  const result = Bun.spawnSync(['git', ...args], {
    cwd: dir,
    env,
    stdout: 'pipe',
    stderr: 'pipe',
  })
  return { ok: result.exitCode === 0, out: result.stdout.toString() }
}

// git's list of paths (`-z`: separated by NUL, no quoting), or a refusal: a question git could
// not answer is never read as "nothing changed".
function paths(dir: string, what: string, ...args: string[]): string[] {
  const { ok, out } = git(dir, ...args)
  if (!ok) throw new Error(`git could not say ${what} in ${dir}`)
  return out.split('\0').filter(Boolean)
}

// What never ships in a store build: the review's own record and reports, the device checklists
// and their answers, tests, and the repository's own Markdown at its root (README, CHANGELOG, notes).
// Markdown further in may be content an app bundles (its support pages), so it counts; and so does a
// folder further in called reviews or checks, which may be source (the 0.13.0 review). `folder` is the
// app's own, from the repository's root ('' or `apps/one/`): paths here are git's, from the root.
export function ships(path: string, folder = ''): boolean {
  if (path.endsWith('.md') && !path.includes('/')) return false
  // Tests never ship: a test added after the review (one that pins a fix) doesn't make it stale.
  if (/\.(test|spec)\.[a-z]+$/.test(path)) return false
  if (path === RECORD_FILE || path.endsWith(`/${RECORD_FILE}`)) return false
  return !['', folder].some((from) =>
    ['reviews/', 'checks/'].some((kept) => path.startsWith(from + kept))
  )
}

// Whether the tiers recorded cover an upload of this kind.
export function tiersCover(tiers: Tier[], upload: Upload): boolean {
  if (upload === 'tester')
    return tiers.includes('always-on') || tiers.includes('pre-minor')
  return (
    tiers.includes('pre-minor') ||
    (tiers.includes('always-on') && tiers.includes('store'))
  )
}

export const needed = (upload: Upload): string =>
  upload === 'tester'
    ? 'always-on (or pre-minor)'
    : 'pre-minor (or always-on and store at one commit)'

export function readRecord(dir: string): ReviewRecord | null {
  const file = join(dir, RECORD_FILE)
  if (!existsSync(file)) return null
  try {
    const data = JSON.parse(readFileSync(file, 'utf8'))
    if (typeof data?.commit !== 'string' || !Array.isArray(data.tiers))
      return null
    return {
      commit: data.commit,
      tiers: data.tiers.filter((tier: unknown) => TIERS.includes(tier as Tier)),
      reports:
        typeof data.reports === 'object' && data.reports != null
          ? data.reports
          : {},
      recorded: typeof data.recorded === 'string' ? data.recorded : '',
    }
  } catch {
    return null
  }
}

// The app's folder from the repository's root, with its slash; '' at the root.
const folderOf = (dir: string): string =>
  git(dir, 'rev-parse', '--show-prefix').out.replace(/\n$/, '')

// The files that ship and differ from HEAD in the working tree (staged, unstaged or untracked),
// as paths from the repository's root.
// A rename counts as both its names, or moving a file into checks/ would hide it.
function uncommitted(dir: string): string[] {
  const folder = folderOf(dir)
  return paths(
    dir,
    'what is uncommitted',
    'status',
    '--porcelain',
    '-z',
    '--no-renames',
    '--untracked-files=all',
    '--',
    '.'
  )
    .map((line) => line.slice(3))
    .filter((path) => ships(path, folder))
}

// The files that ship and differ between a commit and HEAD.
const changedSince = (dir: string, commit: string): string[] => {
  const folder = folderOf(dir)
  return paths(
    dir,
    `what changed since ${commit.slice(0, 7)}`,
    'diff',
    '--name-only',
    '-z',
    '--no-renames',
    commit,
    'HEAD',
    '--',
    '.'
  ).filter((path) => ships(path, folder))
}

const follows = (dir: string, commit: string): boolean =>
  git(dir, 'merge-base', '--is-ancestor', commit, 'HEAD').ok

// When the newest file under a folder was written (ms), 0 for none.
function newest(folder: string): number {
  if (!existsSync(folder)) return 0
  let latest = 0
  for (const entry of readdirSync(folder, {
    recursive: true,
    withFileTypes: true,
  }))
    if (entry.isFile())
      latest = Math.max(
        latest,
        statSync(join(entry.parentPath, entry.name)).mtimeMs
      )
  return latest
}

/*
  A web build git ignores, as most are, is in no commit, so no review can be held against it. What
  can be told is that it is older than what was reviewed, and that is refused. One made since,
  from other source, can't be: `upload` says the build isn't checked (WEB_BUILD_NOTE).
*/
function staleWebBuild(dir: string, web: string, commit: string): boolean {
  if (!git(dir, 'check-ignore', '-q', web).ok) return false
  const reviewed = Number(git(dir, 'log', '-1', '--format=%ct', commit).out)
  return newest(web) < reviewed * 1000
}
export const WEB_BUILD_NOTE =
  "the review covers the source; the web build is ignored by git, so it isn't checked: build it from this tree just before you upload"

const listed = (files: string[]) =>
  files.slice(0, 5).join(', ') +
  (files.length > 5 ? ` and ${files.length - 5} more` : '')

/*
  Why an upload of this kind can't go from `dir` as it is, or null when a review covers it.
  Every reason says what to do.
*/
export function reviewProblem(
  dir: string,
  upload: Upload,
  web?: string
): string | null {
  const record = `tosijs-native reviewed --tier <tier> --report <file>`
  if (!git(dir, 'rev-parse', '--is-inside-work-tree').ok)
    return 'the app is not in a git repository, and a review is recorded against a commit'
  const dirty = uncommitted(dir)
  if (dirty.length > 0)
    return `uncommitted changes to what ships (${listed(
      dirty
    )}): an upload builds the working tree, so commit them, review, then upload`
  const found = readRecord(dir)
  if (found == null)
    return `no review covers this tree: run the pre-release review (${needed(
      upload
    )}) and record it with \`${record}\``
  if (!tiersCover(found.tiers, upload))
    return `the review recorded at ${found.commit.slice(0, 7)} is ${
      found.tiers.join(' and ') || 'no tier'
    }; ${
      upload === 'store' ? 'a store build' : 'a tester upload'
    } needs ${needed(upload)}`
  if (!follows(dir, found.commit))
    return `the review recorded at ${found.commit.slice(
      0,
      7
    )} is not in this branch's history: review this tree and record it with \`${record}\``
  const changed = changedSince(dir, found.commit)
  if (changed.length > 0)
    return `changed since the review at ${found.commit.slice(0, 7)}: ${listed(
      changed
    )}. Review what changed (${needed(
      upload
    )}) and record it with \`${record}\``
  if (web != null && staleWebBuild(dir, web, found.commit))
    return `the web build in ${
      relative(dir, web) || '.'
    } is older than the reviewed commit ${found.commit.slice(
      0,
      7
    )}: build it again, then upload`
  return null
}

/*
  Records HEAD as reviewed at `tier`, with its report. Refuses a tree with uncommitted changes to
  what ships, a report that isn't there, and one whose verdict is BLOCK or that states none
  (the workflow's report says "Verdict: GO", "GO_WITH_FOLLOWUPS" or "BLOCK").
*/
export function recordReview(
  dir: string,
  tier: string,
  report: string,
  now = new Date()
): ReviewRecord {
  if (!TIERS.includes(tier as Tier))
    throw new Error(`--tier ${tier}: one of ${TIERS.join(', ')}`)
  if (!git(dir, 'rev-parse', '--is-inside-work-tree').ok)
    throw new Error(
      'the app is not in a git repository, and a review is recorded against a commit'
    )
  const reportFile = join(dir, report)
  if (!existsSync(reportFile)) throw new Error(`no report at ${reportFile}`)
  const verdict = readFileSync(reportFile, 'utf8')
    .match(/Verdict:?\**\s*(GO_WITH_FOLLOWUPS|GO|BLOCK)\b/i)?.[1]
    ?.toUpperCase()
  if (verdict == null)
    throw new Error(
      `${report} states no verdict (Verdict: GO, GO_WITH_FOLLOWUPS or BLOCK)`
    )
  if (verdict === 'BLOCK')
    throw new Error(
      `${report} says BLOCK: clear its blockers before recording it`
    )
  const dirty = uncommitted(dir)
  if (dirty.length > 0)
    throw new Error(
      `uncommitted changes to what ships (${listed(dirty)}): commit them first`
    )
  const commit = git(dir, 'rev-parse', 'HEAD').out.trim()
  const before = readRecord(dir)
  // A second tier for the same tree: at the same commit, or at one that follows it with nothing
  // that ships changed (committing the first tier's record moves HEAD).
  const same =
    before != null &&
    (before.commit === commit ||
      (follows(dir, before.commit) &&
        changedSince(dir, before.commit).length === 0))
  const record: ReviewRecord = {
    commit,
    tiers: [...new Set([...(same ? before.tiers : []), tier as Tier])],
    reports: {
      ...(same ? before.reports : {}),
      [tier]: relative(dir, reportFile),
    },
    recorded: now.toISOString(),
  }
  writeFileSync(join(dir, RECORD_FILE), `${JSON.stringify(record, null, 2)}\n`)
  return record
}

/** The commit HEAD is at, short: what an upload that starts now is built from. */
export const headOf = (dir: string): string =>
  git(dir, 'rev-parse', '--short', 'HEAD').out.trim() || 'no commit'

// An upload sent without a review covering it, and why: appended for the record. `head`: the commit
// it was built from, which may not be where HEAD is once it goes.
export function logUnreviewed(
  dir: string,
  upload: Upload,
  reason: string,
  problem: string,
  now = new Date(),
  head = headOf(dir)
): string {
  const file = join(dir, UNREVIEWED_LOG)
  mkdirSync(dirname(file), { recursive: true })
  if (!existsSync(file))
    writeFileSync(
      file,
      '# Uploads no review covered\n\nWritten by `tosijs-native upload --unreviewed`.\n\n'
    )
  appendFileSync(
    file,
    `- ${now.toISOString()} ${upload} upload at ${head}: ${reason} (refused because ${problem})\n`
  )
  return file
}
