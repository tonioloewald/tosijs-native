/*
  Site config for tosijs-native, on tosijs-ui's build/doc system.

  The library is native TJS (`src/*.tjs`), so the fixed `tsc` library build is replaced
  (`libraryBuild`): `bin/build.ts` bundles the `.tjs` graph into `dist/`. `tsc` cannot read
  `.tjs` at all.
*/
import { defineSiteConfig } from 'tosijs-ui/site'
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { buildLibrary } from './bin/build'

const SITE_STATIC = '.site-static'

export default defineSiteConfig({
  name: 'tosijs-native',
  description:
    'iOS, iPadOS, macOS and Android apps from one web app: one API, one config and one contract suite, over native shells in Swift and Kotlin.',
  // static/favicon.svg (rounded) is the site's favicon and header logo. App icons come
  // from shells/icon/ (`bun run icons`, see bin/icons.ts).
  logo: 'favicon.svg',
  // A static dir's contents land at the web root, so README's `static/favicon.svg` (right on
  // GitHub) is staged at that path too, as tjs-lang stages its README's images. Only when it
  // differs: the dev server watches the static dirs, and a write on every build is a rebuild
  // on every build, forever.
  staticDirs: ['static', SITE_STATIC],
  // Every file under static/ is staged so (README's screenshots as well as the favicon).
  prebuild() {
    for (const name of readdirSync('static', { recursive: true }) as string[]) {
      const from = join('static', name)
      if (!statSync(from).isFile()) continue
      const to = join(SITE_STATIC, from)
      if (existsSync(to) && readFileSync(to).equals(readFileSync(from)))
        continue
      mkdirSync(dirname(to), { recursive: true })
      cpSync(from, to)
    }
  },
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
    // The look and the controls (tosijs-native/look, /controls): their /*# headers are pages.
    'ui',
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
