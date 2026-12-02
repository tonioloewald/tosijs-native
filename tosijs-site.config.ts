/*
  Site config for tosijs-native, on tosijs-ui's build/doc system.

  The library is native TJS (`src/*.tjs`), so the fixed `tsc` library build is replaced
  (`libraryBuild`): `bin/build.ts` bundles the `.tjs` graph into `dist/`. `tsc` cannot read
  `.tjs` at all.
*/
import { defineSiteConfig } from 'tosijs-ui/site'
import { buildLibrary } from './bin/build'

export default defineSiteConfig({
  name: 'tosijs-native',
  description:
    'One API, one config and one contract suite for shipping a tosijs web build to the App Store, Steam and direct download.',
  // static/favicon.svg (rounded) is the site's favicon and header logo. App icons come
  // from shells/icon/ (`bun run icons`, see bin/icons.ts).
  logo: 'favicon.svg',
  projectLinks: {
    tosijs: 'https://tosijs.net',
  },
  docPaths: [
    'README.md',
    'PLAN.md',
    'BUILDING.md',
    'SHELLS.md',
    'CAPABILITIES.md',
    'DOWNLOADS.md',
    'TJS-FINDINGS.md',
    'src',
  ],
  libraryBuild: async ({ dist }) => {
    await buildLibrary(dist)
  },
  generateCssPreload: 'tjs-lang/bun-plugin',
  port: 8046,
  // Until tosijs-ui #4544 is fixed: the dev server says it serves a test checklist only at
  // the end of <body>, after the doc site's script has already looked, so the checklist's
  // badge and menu item never appear. Its own marker (`__tosiDevServer`) comes first in
  // <head> on every page it serves, so this says the same thing early enough. A deployed
  // page has neither, and this does nothing there. Delete it when #4544 ships.
  headExtra:
    '<script>if (window.__tosiDevServer) window.__tosiChecklist = true</script>',
})
