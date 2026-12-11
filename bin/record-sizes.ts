#!/usr/bin/env bun
/*
  Records the shipped-size baseline, dist-sizes.json, at a release: each bundle's gzip size and
  the version it was taken at (release-doctor warns when it is older than the last tag). Run it
  after the build, as part of cutting the tag. The shared chunk's name is a hash, so it is
  recorded as shared.js. Measured with zlib's default level, as tosijs-ui's build measures.
*/
import { readFileSync, writeFileSync } from 'node:fs'
import { measureDist } from './sizes'

const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
// The same measurement the build prints (bin/sizes.ts).
const gzip = measureDist('dist')
writeFileSync(
  'dist-sizes.json',
  JSON.stringify({ version, gzip }, null, 2) + '\n'
)
console.log(
  `dist-sizes.json: ${version}, ${Object.entries(gzip)
    .map(([name, bytes]) => `${name} ${(bytes / 1024).toFixed(1)}kb gzip`)
    .join(', ')}`
)
