# TJS findings

tosijs-native is the first project written natively in `.tjs` from scratch (tjs-lang
0.14.0-rc.9, tosijs-ui 1.19.2, Bun 1.4.2). The owner's question is whether that is viable,
or whether to switch to Bun + TypeScript and file the issues. This file is the evidence.
Each finding was reproduced in isolation and is filed on the virta board (task numbers in
brackets). Dogfooding tjs-lang as it approaches 1.0 is worth doing for its own sake, so the
aim is to overcome these, not just record them: when one is fixed upstream, retire its
workaround here and strike the finding.

## Verdict so far

**Viable, with workarounds.** Authoring, running, testing and documenting `.tjs` all work.
Shipping JS to a plain consumer works, through a bundle. Generated `.d.ts` does not (1–3),
so the published types are hand-written in `src/index.d.ts`, and two lanes stop that file
from drifting: `src/exports.test.ts` (export names match the runtime's) and `bun run
typecheck` (a TypeScript consumer, `types/consumer.ts`, compiles against `dist/`).

**Fixed upstream, not yet adopted (checked 2026-12-02).** tjs-lang closed findings 1–13 and 16
as fixed on 2026-10-31, within hours of their filing, and 7 shipped in 0.14.0. This project is
still on rc.9 because 0.14.0's linter fails `check` (17, #4233, open), so every workaround
below is still in place. Upgrading is what would show which of them 0.14.0 retires. Still open
upstream: 17, 19 (#4237) and 20 (#4238).

## What worked

- `bun test` imports `.tjs` through the `tjs-lang/bun-plugin` preload (`bunfig.toml`) with
  no further setup. Tests stay `.test.ts`, because `bun test` does not discover `.test.tjs`.
- Validation at the boundaries came free and is the right shape: a bad config or bridge
  is refused at the call (`defineConfig`, `createNative`) with a `MonadicError`, which
  `extends Error`. The internals are unvalidated closures.
- `Is` / `IsNot` replaced a hand-written deep-equal in the contract suite.
- `/*# … */` blocks in `.tjs` become tosijs-ui doc pages, and `tjs emit` writes `.md` from
  the same blocks.
- `Bun.build` with a 15-line plugin (`bin/tjs-build-plugin.ts`) bundles the graph into one
  `dist/index.js`, and plain Node imports it with no TJS installed.

## Generated types (worked around by `src/index.d.ts`)

1. **`tjs emit --dts` drops re-exports.** [#3587] `src/index.tjs` is only `export { … } from
   './x.tjs'`, and its `index.d.ts` is **empty**. The package's entry point has no types.
2. **Types imported from another file become `any` in `.d.ts`.** [#3588] `createNative(config:
   NativeConfig, bridge: Bridge)`, with both types imported, emits as
   `createNative(config: any, bridge: any)`. Within one file the same types resolve.
3. **A `Type` used inside another `Type`'s example becomes `any[]`.** [#3589] `products: [Product]`
   emits `products: any[]`, though `Product` is declared in the same file.
4. **A `null` dictionary-default member is typed `null` in `.d.ts`.** [#3590] At runtime `null`
   accepts any value (it is the only way to say "default to a global", because `undefined`
   is refused, see 9). `.d.ts` says `storage?: null`, so a TS caller passing a real storage
   object fails to compile.

## Workarounds in place

5. **`tjs emit` leaves `./x.tjs` import specifiers unrewritten** [#3592], so per-file `dist/*.js`
   loads only where the tjs loader is installed. Worked around by bundling (`bin/build.ts`).
6. **No `Bun.build` plugin ships.** [#3593] `tjs-lang/bun-plugin` is a runtime registration (Bun's
   `plugin()`), which `Bun.build` ignores. We wrote our own (`bin/tjs-build-plugin.ts`).
7. **The runtime prelude is inlined once per module** [#3594], so 5 modules carry 5 copies
   (`__tjs_rt` … `__tjs_rt5`) in one bundle: 69 KB raw / 12.5 KB gzip for ~500 lines of
   logic.

## Rough edges in the language

8. **A `Type` example with function-valued members rejects every value** [#3595], including an
   object of exactly that shape. `{ call: (a) => 1 }` as an example refuses
   `{ call: (a) => 1 }`. `Bridge` uses a `predicate` instead.
9. **A dictionary default cannot have an `undefined` member** [#3591] ("not a clonable literal
   value"), so "absent means use the global" has to be spelled `null`, which then
   validates nothing (and see 4).
10. **A typed parameter with a default is a bare parse error.** [#3596] `mode: 'grant' | 'deny' =
    'grant'` reports `Unexpected token` at the `=`, with no remedy. The docs say a default
    *is* the example, but a literal union cannot be expressed that way.
11. **Errors for a nested mismatch don't say where.** [#3597] A config type whose only bad field is
    `products[0].kind` reports `Expected Config for '…checkConfig.config', got object`.
    The same is true of finding 8. For a config type, the failing path is the whole message.
12. **Class constructor parameters are not validated.** [#3598] `class Box { constructor(v: 0) }`
    then `Box('s')` constructs a `Box` with `v = 's'`, where a function would return a
    `MonadicError`.
13. **Return examples are only tested by `tjs check`** [#3599], not under `bun test` (the plugin
    passes `runTests: false`). So both lanes are needed, which `package.json` has as `check`
    and `test`. Expected once you know, but a `:` return example that fails is invisible
    to `bun test`.

16. **A parameter defaulting to `null` accepts only `null`.** [#3609] `function f(doc = null)`
    refuses `f({})` with `Expected null for '…f.doc', got object`, while a `null` member of a
    dictionary default accepts anything (see 4 and 9). The same spelling means opposite
    things. A bare parameter (`doc`) is untyped and optional, which `bridgeEvents` uses.
17. **0.14.0's linter reports exported declarations as unused, and lints `Type` desugaring.**
    [#4233] Upgrading rc.9 → 0.14.0 takes `check` from 0 to 38 warnings with no source
    change. `export const NAMES = […]` alone gets `'NAMES' is declared but never used`, and
    a `Type` block gets `Unnecessary 'new' keyword … RangeError(...)` and `'let __sc' has no
    initializer`, neither of which is in the source. We stay on rc.9 until it's fixed. The
    new `no-explicit-new` rule is real and will want `Error(…)` for `new Error(…)` when we
    move.
19. **`Date.now()` warns while calling itself safe, and neither remedy it names fits a
    library.** [#4237] `tjs check --max-warnings 0` fails on `Date.now()` with `Date.now() is
    safe (it returns a number). Timestamp.now() is a drop-in … performance.now() is better
    for elapsed time`. `Timestamp` needs `import { Timestamp } from 'tjs-lang'`, which takes
    `dist/index.js` from 121 KB to 704 KB (`tjs-lang/runtime` does not export it). And
    `performance.now()` is the wrong clock for measuring how long the app was asleep, since a
    monotonic clock may stop while the process is frozen. There is no per-line suppression,
    so `src/native.tjs` reads the wall clock as `wallClock.now()` (`const wallClock =
    globalThis.Date`), with a comment pointing here.

20. **`await` on the right of `&&` or `||` emits JavaScript that does not parse, and `tjs
    check` passes it.** [#4238] `return (await a()) && (await b())` in an `async` function
    becomes `((__tjs__t)=>__tjs.toBool(__tjs__t)?(await b()):__tjs__t)(await a())`: the
    truthiness wrapper is a plain arrow function, so the `await` inside it is a syntax error
    (`Expected ":" but found ")"`), reported against generated code when the file is first
    imported. `tjs check` prints `✓`. The same happens in a loop condition. Workaround: take
    the awaited value into a variable first.

## Not tjs-lang (tosijs-ui)

14. **`buildSite` needs `happy-dom`, which tosijs-ui declares as an *optional* peer.** [#3600] The
    CSS step fails with `Cannot find package 'happy-dom'` and nothing pointing at the fix.
15. **tosijs-ui scrapes `/*# … */` doc blocks, not TJS's own `/# … #/`.** [#3601] A `.tjs` file
    documented the TJS way gets no doc page. We use `/*#`, which TJS reads as an ordinary
    comment.
18. ~~**A relative `logo` path breaks the header on every nested page.**~~ [#3926] Fixed in
    tosijs-ui 1.19 (the path is made root-absolute at build time); the inline-SVG
    workaround is gone.

## What would retire the workarounds

1–3 fixed: `tjs emit --dts` types the API, and `src/index.d.ts` goes (keep the consumer
typecheck; it then checks the generated file). 5–7 fixed: per-file emit instead of a bundle,
and no local build plugin. Also related upstream: tjs-lang #1795 (imported Types as
annotations), #2749 (`.d.ts` specifiers under nodenext), tosijs-ui #1549 (bundled library
emit).

## 21. The runtime is about 38 KB of every app's bundle, before minifying

**Measured 2026-11-25** (#4272), bundling `src/index.tjs` with Bun and the tjs plugin, by
module: the TJS runtime that `tjs` emits at the top (`__tjs_rt`: monadic errors, type
checks, value descriptions) is 37,991 bytes of a 200,908-byte bundle, and the `__tjs`
metadata on functions another 11,195. That is a quarter of what an app ships for this
package's API, which is itself small. Not a blocker; a cost to weigh against the checks it
buys, and worth asking tjs-lang for a production emit without the descriptive parts.
