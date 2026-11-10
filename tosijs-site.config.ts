/*
  Site config for tosijs-native, on tosijs-ui's build/doc system.

  The library is native TJS (`src/*.tjs`), so the fixed `tsc` library build is replaced
  (`libraryBuild`): `bin/build.ts` bundles the `.tjs` graph into `dist/`. `tsc` cannot read
  `.tjs` at all.
*/
import { readFileSync } from 'node:fs'
import { defineSiteConfig } from 'tosijs-ui/site'
import { buildLibrary } from './bin/build'

export default defineSiteConfig({
  name: 'tosijs-native',
  description:
    'One API, one config and one contract suite for shipping a tosijs web build to the App Store, Steam and direct download.',
  // static/favicon.svg (rounded) is the site's favicon and header logo. The logo is
  // inlined: a relative path (`favicon.svg`) is an <img> resolved against each page, so
  // it 404s on every nested page (/PLAN/, /swift/, ...). App icons come from shells/icon/
  // (`bun run icons`, see bin/icons.ts).
  logo: readFileSync('static/favicon.svg', 'utf8').replace(/<\?xml[^>]*>\s*/, ''),
  projectLinks: {
    tosijs: 'https://tosijs.net',
  },
  docPaths: ['README.md', 'PLAN.md', 'SHELLS.md', 'DOWNLOADS.md', 'TJS-FINDINGS.md', 'src'],
  libraryBuild: async ({ dist }) => {
    await buildLibrary(dist)
  },
  generateCssPreload: 'tjs-lang/bun-plugin',
  port: 8046,
})
