// What the docs say about the package, held to what the package is.
import { expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, normalize } from 'node:path'

const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
const packed: string[] = JSON.parse(
  Bun.spawnSync([
    'npm',
    'pack',
    '--dry-run',
    '--json',
    '--ignore-scripts',
  ]).stdout.toString()
)[0].files.map((file: { path: string }) => file.path)

// Relative links and image sources in markdown and inline HTML; not anchors or addresses.
const relativeLinks = (text: string) =>
  [...text.matchAll(/\]\(([^)\s]+)\)|\bsrc="([^"]+)"/g)]
    .map((m) => (m[1] ?? m[2]).split('#')[0])
    .filter((link) => link !== '' && !/^[a-z][a-z0-9+.-]*:/i.test(link))

test('every relative link in a packed doc is in the package', () => {
  const broken: string[] = []
  for (const doc of packed.filter((path) => path.endsWith('.md')))
    for (const link of relativeLinks(readFileSync(doc, 'utf8'))) {
      // From the site's root ("/tosi-platform-to-native.json", what README's <tosi-lottie>
      // plays on the doc site, where static/ is served at the root): in static/, since npm and
      // GitHub drop the tag and show what it wraps.
      if (link.startsWith('/')) {
        if (!existsSync(join('static', link))) broken.push(`${doc} → ${link}`)
        continue
      }
      const target = normalize(join(dirname(doc), link)).replace(/\/$/, '')
      if (
        !packed.some((path) => path === target || path.startsWith(`${target}/`))
      )
        broken.push(`${doc} → ${link}`)
    }
  expect(broken).toEqual([])
})

test('every `bun run <script>` a doc cites is a script', () => {
  const docs = readdirSync('.').filter((name) => name.endsWith('.md'))
  const missing: string[] = []
  for (const doc of docs)
    for (const m of readFileSync(doc, 'utf8').matchAll(
      /bun run ([a-z][\w:-]*)/g
    ))
      if (!(m[1].replace(/:$/, '') in pkg.scripts))
        missing.push(`${doc}: bun run ${m[1]}`)
  expect(missing).toEqual([])
})

test("README's status names this version", () => {
  const status = readFileSync('README.md', 'utf8').match(
    /Status \(([^)]+)\)/
  )?.[1]
  expect(status).toBe(pkg.version.replace(/-.*$/, ''))
})

test('the description promises nothing the command does not build', () => {
  const notYet =
    readFileSync('bin/cli.ts', 'utf8').match(
      /const NOT_YET[^{]*\{([\s\S]*?)\n\}/
    )?.[1] ?? ''
  const targets = [...notYet.matchAll(/^\s+(\w+):/gm)].map((m) => m[1])
  expect(targets.length).toBeGreaterThan(0)
  for (const target of targets)
    expect(pkg.description.toLowerCase()).not.toContain(target)
  expect(existsSync('README.md')).toBe(true)
})

test('every entry point an app imports has a page on the site or a section in BUILDING.md', () => {
  // The 0.7.0 review: tosijs-native/controls and /look shipped with docs nobody could reach
  // (plain comments, and ui/ not among the site's paths).
  const site = readFileSync('tosijs-site.config.ts', 'utf8')
  const docPaths = [
    ...(site.match(/docPaths:\s*\[([\s\S]*?)\]/)?.[1] ?? '').matchAll(
      /'([^']+)'/g
    ),
  ].map((m) => m[1])
  const building = readFileSync('BUILDING.md', 'utf8')
  const pageIn = (file: string) => /^\/\*#/m.test(readFileSync(file, 'utf8'))
  const missing: string[] = []
  for (const subpath of Object.keys(pkg.exports)) {
    if (
      subpath === '.' &&
      !(docPaths.includes('src') && pageIn('src/index.tjs'))
    )
      missing.push(subpath)
    if (
      subpath === './contract' &&
      !(docPaths.includes('src') && pageIn('src/contract.tjs'))
    )
      missing.push(subpath)
    if (
      subpath === './controls' &&
      !(
        docPaths.includes('ui') &&
        pageIn('ui/controls/index.ts') &&
        pageIn('ui/controls/nav-stack.ts')
      )
    )
      missing.push(subpath)
    if (
      subpath === './look' &&
      !(docPaths.includes('ui') && pageIn('ui/look.ts'))
    )
      missing.push(subpath)
    if (subpath === './build' && !building.includes('tosijs-native/build'))
      missing.push(subpath)
    if (
      !['.', './contract', './controls', './look', './build'].includes(subpath)
    )
      missing.push(`${subpath} (no rule here yet)`)
  }
  expect(missing).toEqual([])
})
