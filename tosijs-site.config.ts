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
  // The live workspace over the tunnel (`bunx tosijs-tunnel`; a session is required even to
  // view it, from `bunx tosijs-tunnel --link`). Its local port defaults to port + 1, which is
  // another project's dev port on this machine (pod-3d on 8047), so ours never bound and the
  // tunnel had nothing to forward: away from the run of 80xx dev ports.
  preview: {
    tunnel: { url: 'https://native.edit.dev.tosijs.net', localPort: 8146 },
  },
})
