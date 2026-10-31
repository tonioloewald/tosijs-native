/*
  A Bun.build plugin for `.tjs` sources. tjs-lang ships a RUNTIME plugin
  (`tjs-lang/bun-plugin`, preloaded in bunfig.toml for `bun test` and the dev server), but
  Bun.build takes plugin objects, not runtime registrations, so the bundler needs its own.
  Same transpile call as the runtime plugin.
*/
import type { BunPlugin } from 'bun'
import { basename } from 'path'

export const tjsBuildPlugin: BunPlugin = {
  name: 'tjs-build',
  setup(build) {
    build.onLoad({ filter: /\.tjs$/ }, async (args) => {
      const { tjs } = await import('tjs-lang/lang')
      const source = await Bun.file(args.path).text()
      const result = tjs(source, {
        filename: basename(args.path),
        runTests: false,
      })
      return { contents: result.code, loader: 'js' }
    })
  },
}
