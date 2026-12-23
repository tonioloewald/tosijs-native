/*
  Dev server and site build, on tosijs-ui's doc system.

    bun bin/site.ts            # dev server
    bun bin/site.ts --build    # build and exit (0/1)
*/
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { buildSite, devServer } from 'tosijs-ui/site'
import config from '../tosijs-site.config'

/*
  The site's source map carries the text of this repository's files only. The packages the page is
  built from bring theirs, comments and all, and this site is public: what another package's
  comments say (one named an app that isn't) is not for it to publish.
*/
function ownSourcesOnly(docs: string): void {
  const file = join(docs, 'iife.js.map')
  if (!existsSync(file)) return
  const map = JSON.parse(readFileSync(file, 'utf8'))
  const ours = (source: string) =>
    !source.includes('node_modules') && existsSync(resolve(docs, source))
  map.sourcesContent = (map.sourcesContent ?? []).map(
    (text: string | null, index: number) =>
      ours(map.sources[index]) ? text : null
  )
  writeFileSync(file, JSON.stringify(map))
}

if (process.argv.includes('--build')) {
  // buildSite answers false for a failed build and leaves exiting to its caller.
  if (!(await buildSite(config))) process.exit(1)
  ownSourcesOnly(join(import.meta.dir, '..', 'docs'))
} else {
  await devServer(config)
}
