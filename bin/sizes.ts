/*
  The shipped bundles' sizes: each of dist/'s files gzipped (zlib's default level, as tosijs-ui
  measures), the shared chunk (its name a hash) as shared.js, against the baseline recorded at
  the last release (dist-sizes.json). The build prints them every time (bin/build.ts), so growth
  is seen as it happens: 0.5.0 to 0.6.0 grew 19% before anyone looked (the 0.6.0 review), and
  bin/record-sizes.ts records a new baseline at a release.
*/
import { gzipSync } from 'node:zlib'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export function measureDist(dist = 'dist'): Record<string, number> {
  const gzip: Record<string, number> = {}
  for (const name of readdirSync(dist)
    .filter((file) => file.endsWith('.js'))
    .sort()) {
    // A chunk's name carries its content's hash: each is keyed by its kind, so deltas compare.
    const key = name.startsWith('shared-')
      ? 'shared.js'
      : name.startsWith('ui-')
      ? 'ui.js'
      : name
    gzip[key] = gzipSync(readFileSync(join(dist, name))).length
  }
  return gzip
}

export function baseline(): {
  version: string
  gzip: Record<string, number>
} | null {
  if (!existsSync('dist-sizes.json')) return null
  return JSON.parse(readFileSync('dist-sizes.json', 'utf8'))
}

const kb = (bytes: number) => (bytes / 1024).toFixed(1)

// One line a bundle: "index.js: 13.2 kb gzip, +1.8 kb since 0.5.0".
export function sizeLines(
  gzip: Record<string, number>,
  since = baseline()
): string[] {
  return Object.entries(gzip).map(([name, bytes]) => {
    const before = since?.gzip[name]
    if (since == null || before == null) return `${name}: ${kb(bytes)} kb gzip`
    const delta = bytes - before
    const sign = delta >= 0 ? '+' : '-'
    return `${name}: ${kb(bytes)} kb gzip, ${sign}${kb(
      Math.abs(delta)
    )} kb since ${since.version}`
  })
}
