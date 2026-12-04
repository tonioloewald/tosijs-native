#!/usr/bin/env bun
/*
  Records the shipped-size baseline, dist-sizes.json, at a release: each bundle's gzip size and
  the version it was taken at (release-doctor warns when it is older than the last tag). Run it
  after the build, as part of cutting the tag. The shared chunk's name is a hash, so it is
  recorded as shared.js. Measured with zlib's default level, as tosijs-ui's build measures.
*/
import { gzipSync } from 'node:zlib'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'

const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
const gzip: Record<string, number> = {}
for (const name of readdirSync('dist')
  .filter((file) => file.endsWith('.js'))
  .sort()) {
  const key = name.startsWith('shared-') ? 'shared.js' : name
  gzip[key] = gzipSync(readFileSync(`dist/${name}`)).length
}
writeFileSync(
  'dist-sizes.json',
  JSON.stringify({ version, gzip }, null, 2) + '\n'
)
console.log(
  `dist-sizes.json: ${version}, ${Object.entries(gzip)
    .map(([name, bytes]) => `${name} ${(bytes / 1024).toFixed(1)}kb gzip`)
    .join(', ')}`
)
