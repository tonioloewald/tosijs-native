/*
  `bun run check`: `tjs check src` (parses every file and runs its signature examples), failing
  on any warning, as `--max-warnings 0` did, except the linter's known false positives in
  tjs-lang 0.14.0. Each is matched narrowly, by the evidence that it is false, and names the
  tjs-lang card it waits on (TJS-FINDINGS.md, 17 and 22–25). When a card is fixed, delete its
  rule here; when they all are, this goes back to `tjs check src --max-warnings 0`.

    bun bin/check.ts            # what `bun run check` runs
    bun bin/check.ts --verbose  # also lists each warning it set aside, and why
*/
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const PKG = join(import.meta.dir, '..')
const verbose = process.argv.includes('--verbose')

const run = Bun.spawnSync(
  [join(PKG, 'node_modules/.bin/tjs'), 'check', 'src'],
  {
    cwd: PKG,
  }
)
const output = run.stdout.toString() + run.stderr.toString()
if (run.exitCode !== 0) {
  process.stdout.write(output)
  process.exit(run.exitCode ?? 1)
}

const sources = new Map<string, string>()
const source = (file: string) => {
  if (!sources.has(file))
    sources.set(file, readFileSync(join(PKG, file), 'utf8'))
  return sources.get(file)!
}
const escaped = (name: string) => name.replace(/[$]/g, '\\$')
const occurrences = (file: string, name: string) =>
  source(file).match(new RegExp(`(?<![\\w$])${escaped(name)}(?![\\w$])`, 'g'))
    ?.length ?? 0

// Classes declared in src: the only callees whose `new` TJS makes redundant (and a local one
// is a compile error, so in practice an imported one).
const tjsClasses = new Set(
  readdirSync(join(PKG, 'src'))
    .filter((f) => f.endsWith('.tjs'))
    .flatMap((f) => [
      ...source(`src/${f}`).matchAll(/^\s*(?:export\s+)?class\s+(\w+)/gm),
    ])
    .map((m) => m[1])
)

type Warning = { file: string; line: string; message: string; rule: string }
type Verdict = { card: string; why: string } | null

// Every card a rule below can cite. One that sets nothing aside has probably been fixed in
// tjs-lang: the summary says so, and its rule (and its finding) can go. A notice, not a
// failure, so a fix upstream never fails a run of this check.
const CARDS = ['#4233', '#4562', '#4563', '#4565']

function falsePositive({ file, message, rule }: Warning): Verdict {
  const named = message.match(/'(?:let )?([\w$]+)'/)?.[1] ?? ''
  if (named.startsWith('__'))
    return {
      card: '#4233',
      why: 'a compiler temporary from a Type block, not source',
    }
  if (rule === 'no-explicit-new') {
    const callee = message.match(/: ([\w$]+)\(\.\.\.\) instead of/)?.[1] ?? ''
    if (!tjsClasses.has(callee))
      return {
        card: '#4562',
        why: `${callee} is not a TJS class: new is required`,
      }
  }
  if (rule === 'no-unused-vars') {
    const exported = new RegExp(
      `export\\s+(?:const|let|function|async function|Type)\\s+${escaped(
        named
      )}\\b`
    ).test(source(file))
    if (exported) return { card: '#4233', why: `${named} is exported` }
    // Used somewhere in the file: the rule resolves a use against every scope in the file,
    // so a name declared in two functions reads as unused in the first. (A name that is
    // really unused here but appears elsewhere in the file, a comment included, is missed.)
    if (occurrences(file, named) >= 2)
      return { card: '#4563', why: `${named} is used in the file` }
  }
  if (rule === 'safe-assign-no-nullish') {
    // The annotation is what sits between `let name:` and the line's last ` = `.
    const declaration = source(file).match(
      new RegExp(`^\\s*let ${escaped(named)}:(.*)$`, 'm')
    )?.[1]
    const annotation =
      declaration?.slice(0, declaration.lastIndexOf(' = ')) ?? ''
    const nullable = /\|\s*(?:null|undefined)\s*$/.test(annotation)
    if (nullable)
      return { card: '#4565', why: `${named} is declared as allowing null` }
  }
  return null
}

const warningLines = output.split('\n').filter((line) => line.startsWith('⚠'))
const parsed = warningLines.map((line) =>
  line.match(/^⚠ (\S+): (?:(line \d+): )?(.*) \(([\w-]+)\)$/)
)
const warnings: Warning[] = parsed
  .filter((m): m is RegExpMatchArray => m != null)
  .map(([, file, line = '', message, rule]) => ({ file, line, message, rule }))
// A warning in a shape this does not read (a new tjs-lang's format) is kept as it is: never
// skipped because it could not be parsed.
const unread = warningLines.filter((_, i) => parsed[i] == null)

const kept: Warning[] = []
const setAside = new Map<string, number>()
for (const warning of warnings) {
  const verdict = falsePositive(warning)
  if (verdict == null) {
    kept.push(warning)
    continue
  }
  setAside.set(verdict.card, (setAside.get(verdict.card) ?? 0) + 1)
  if (verbose)
    console.log(
      `  set aside ${warning.file}: ${warning.line} ${warning.rule}: ${verdict.why} (${verdict.card})`
    )
}

for (const { file, line, message, rule } of kept)
  console.log(`⚠ ${file}: ${line ? `${line}: ` : ''}${message} (${rule})`)
for (const line of unread) console.log(line)
const failing = kept.length + unread.length
const version = Bun.spawnSync([join(PKG, 'node_modules/.bin/tjs'), '--version'])
  .stdout.toString()
  .trim()
const aside = [...setAside].map(([card, n]) => `${card}: ${n}`).join(', ')
const files = (output.match(/^✓ /gm) ?? []).length
console.log(
  `${
    failing ? '✗' : '✓'
  } ${version} check: ${files} files, ${failing} warnings` +
    (aside
      ? `; ${
          warnings.length - kept.length
        } known false positives set aside (${aside})`
      : '')
)
const idle = CARDS.filter((card) => !setAside.has(card))
if (idle.length)
  console.log(
    `  note: nothing set aside for ${idle.join(
      ', '
    )}: fixed in tjs-lang? Delete its rule in bin/check.ts and update TJS-FINDINGS.md.`
  )
process.exit(failing ? 1 : 0)
