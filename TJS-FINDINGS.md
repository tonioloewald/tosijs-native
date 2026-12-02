# TJS findings

tosijs-native is the first project written natively in `.tjs` from scratch (tjs-lang 0.14.0
since 2026-12-02, rc.9 before; tosijs-ui 1.19.2, Bun 1.4.2). The owner's question is whether
that is viable, or whether to switch to Bun + TypeScript and file the issues. This file is the
evidence. Each finding was reproduced in isolation and is filed on the virta board (task
numbers in brackets). Dogfooding tjs-lang as it approaches 1.0 is worth doing for its own sake,
so the aim is to overcome these, not just record them: when one is fixed upstream, retire its
workaround here and strike the finding.

## Verdict so far

**Viable, and better on 0.14.0.** Authoring, running, testing and documenting `.tjs` all work.
tjs-lang fixed 14 of the first 16 findings within hours of their filing (2026-10-31), and
adopting 0.14.0 retired this project's own build plugin (6), its per-module runtime copies (7)
and the `undefined` stand-ins for functions in examples (8). What remains:

- **The linter that 0.14.0 turned on is not ready to gate on.** It gave 205 warnings on
  unchanged code. 66 were real and fixed (`new Error`, untyped `let x = null`); 132 are false
  positives with no way to suppress them (17, 22–25). `bun run check` filters exactly those, by
  evidence, in `bin/check.ts`, and still fails on any other warning.
- **Generated `.d.ts` is now correct in structure but too coarse to publish** (1–3 fixed;
  27, 28), so `src/index.d.ts` stays hand-written, guarded by `src/exports.test.ts` and
  `bun run typecheck` (a TypeScript consumer, `types/consumer.ts`, compiles against `dist/`).
  That's an accepted state for now. TJS's primary goal is to replace TypeScript with
  JavaScript as it should be; emulating TypeScript is secondary (the owner, 2026-12-02).
  The aim is the finessed types written in the TJS source, with the `.d.ts` generated from
  them: precise types the author states in TJS, not perfect inference. What's missing for
  this file is on tjs-lang #4569: `Union` not emitted (#4568), async returns without
  `Promise` (#4590), optional members (#4591), descriptions as doc comments (#4592), typed
  arrows in examples (#4586), and overloads by event name (#4593). When `types/consumer.ts`
  compiles against the generated file, `src/index.d.ts` goes, and the status lists can
  become `Union`s.
- **Two codegen and tooling bugs still bite** (20; 23 misplaces every line after a wrapped
  signature, including in runtime type errors).

## What worked

- `bun test` imports `.tjs` through the `tjs-lang/bun-plugin` preload (`bunfig.toml`) with
  no further setup. Tests stay `.test.ts`, because `bun test` does not discover `.test.tjs`.
- Validation at the boundaries came free and is the right shape: a bad config or bridge
  is refused at the call (`defineConfig`, `createNative`) with a `MonadicError`, which
  `extends Error`, and since 0.14.0 it names the failing field (`call: expected function, got
  number`). The internals are unvalidated closures.
- `Is` / `IsNot` replaced a hand-written deep-equal in the contract suite.
- `/*# … */` blocks in `.tjs` become tosijs-ui doc pages, and `tjs emit` writes `.md` from
  the same blocks.
- `Bun.build` with `tjs-lang/bun-build-plugin` (0.14.0) bundles the graph into
  `dist/index.js`, which plain Node imports with no TJS installed. With `sharedPrelude` the
  bundle carries one TJS runtime.

## Fixed in 0.14.0 (2026-10-31 upstream; adopted here 2026-12-02)

1. ~~**`tjs emit --dts` drops re-exports.**~~ [#3587] Fixed: `index.d.ts` re-exports.
2. ~~**Types imported from another file become `any` in `.d.ts`.**~~ [#3588] Fixed.
3. ~~**A `Type` used inside another `Type`'s example becomes `any[]`.**~~ [#3589] Fixed
   (`products: Product[]`). What still keeps the hand-written file is 27 and 28.
4. ~~**A `null` dictionary-default member is typed `null` in `.d.ts`.**~~ [#3590] Fixed
   (`storage?: any`).
5. ~~**`tjs emit` leaves `./x.tjs` import specifiers unrewritten.**~~ [#3592] Fixed. The
   package still ships one bundle, which is what an app wants anyway.
6. ~~**No `Bun.build` plugin ships.**~~ [#3593] `tjs-lang/bun-build-plugin`; its output was
   byte-identical to ours, and `bin/tjs-build-plugin.ts` is gone.
7. ~~**The runtime prelude is inlined once per module.**~~ [#3594] `sharedPrelude: true`
   (`tjsBundler` in `bin/build.ts`). See 21 for the numbers.
8. ~~**A `Type` example with function-valued members rejects every value.**~~ [#3595] Fixed:
   `Bridge` is now declared by example (`{ call: (method, args) => null, on: … }`), and the
   bridge constructors return `:! Bridge` instead of `{ call: undefined, … }`.
9. ~~**A dictionary default cannot have an `undefined` member.**~~ [#3591] Fixed.
10. ~~**A typed parameter with a default is a parse error.**~~ [#3596] Fixed:
    `m: 'grant' | 'deny' = 'grant'` parses and refuses `'x'`.
11. ~~**Errors for a nested mismatch don't say where.**~~ [#3597] Fixed: the message names
    the member.
12. ~~**Class constructor parameters are not validated.**~~ [#3598] Fixed.
13. ~~**Return examples are only tested by `tjs check`.**~~ [#3599] Now an opt-in
    (`TJS_RUN_TESTS=1`, or `runTests` on the plugins). This project keeps `check` as the lane
    that runs them.
16. ~~**A parameter defaulting to `null` accepts only `null`.**~~ [#3609] Fixed.

## Open: the linter (0.14.0 is the first release whose `tjs check` runs it)

Each is set aside by `bin/check.ts` only where the evidence says it is false, and its rule
there goes when the card is fixed. `bun bin/check.ts --verbose` lists every one.

17. **Exported declarations are reported unused, and `Type` desugaring is linted.** [#4233]
    `export const NAMES = […]` gets `'NAMES' is declared but never used`; a predicate-only
    `Type` gets `new RangeError` (no-explicit-new) and `'let __sc' has no initializer`, neither
    in the source. 19 warnings here.
22. **no-explicit-new tells you to drop `new` on built-ins, where doing so throws or changes
    meaning.** [#4562] `Map(…)`, `Set(…)`, `Promise(…)`, the typed arrays and `TextEncoder()`
    throw without `new` in TJS; `Date(0)` returns a string. tjs-lang's own docs call `new`
    on built-ins mandatory. `new Error(…)` was the one family where both forms agree, so those
    66 became `Error(…)`; the other 52 are set aside.
23. **no-unused-vars resolves a use against every scope in the file.** [#4563] A name
    declared in two functions (`i`, `config`, `text`) reads as unused in the first. 49 here,
    all used.
24. **safe-assign makes a nullable `let` impossible.** [#4565] `let lock = null` must be
    annotated, and an annotated `let lock: {} | null = null` may not be set back to `null`.
    The 18 such lets are annotated with an example of what they hold; the 12 places they are
    cleared are set aside. The annotation is not checked at runtime.
25. **No way to configure or suppress a rule.** [#4566] Hence the wrapper.

## Open: elsewhere

19. **`Date.now()` warns while calling itself safe, and neither remedy it names fits a
    library.** [#4237] Still in 0.14.0. `src/native.tjs` reads the wall clock as
    `wallClock.now()` (`const wallClock = globalThis.Date`).
20. **`await` on the right of `&&` or `||` emits JavaScript that does not parse, and `tjs
    check` passes it.** [#4238] Still in 0.14.0. `return (await a()) && (await b())` becomes
    a plain arrow function holding an `await`, a syntax error reported against generated
    code when the file is first imported. Workaround: take the awaited value into a variable
    first.
26. **Line numbers drift after a typed parameter list spread over several lines.** [#4564]
    Every later line in the file is reported N-1 lines early, in lint warnings and in runtime
    type errors (`createNative`'s 5-line signature puts everything after it 2 lines off).
    Prettier wraps long signatures this way. No workaround: read the reported line with
    suspicion.
27. **`tjs run` cannot import an exported `Type` from another file.** [#4567] `tjs check`
    passes and the Bun plugin runs it. This project runs `.tjs` only through the plugin.
28. **Generated `.d.ts` doesn't compile when a predicate-only `Type` is imported** [#4568],
    **and is too coarse to replace a hand-written file** [#4569]: constant lists become
    `any[]`, a union can't be derived from one, and a function returning an object of
    functions (`createNative`, the whole API) is `any`. 73 generated lines against 664
    hand-written; `types/consumer.ts` gets 17 errors against them.

29. **A test block that uses an import cannot run in the pass.** [#4583] `tjs check` reports
    it as "could not run: X is not defined", a warning, and passes the file, even when the
    test would fail; `tjs test` on such a file runs 0 tests and exits 0. This is why the
    contract suite stays in `.test.ts` under `bun test`.
30. **`Date(x)` gets past the raw-Date refusal.** [#4584] `new Date(0)` is refused in a
    `.tjs` file, but `Date(0)` passes and returns the current time as a string (JavaScript
    ignores the argument). The `new` warning (22) leads straight to it.

## Suggestions filed (2026-12-02)

What would make the toolchain one round wheel, from this project's experience: one command
for a whole project, with a table of each lane and what removes it [#4589]; JSON
diagnostics, each with a line and a rule id [#4585]; TJS-typed arrow functions in examples,
so an API object's methods can be described and reach `.d.ts` [#4586]; the shared prelude as
the Bun.build default [#4587]; deciding whether a `let`'s annotation is enforced or
documentation [#4588]; and evidence and design points for the frozen formatter cards
(#2170, #2165), gofmt's model: no options, no reflow, a before/after program comparison,
made possible by TJS's newline rule, which removes the need for semicolons.

## Not tjs-lang (tosijs-ui)

14. ~~**`buildSite` needs `happy-dom`, which tosijs-ui declares as an *optional* peer.**~~ [#3600]
    Fixed in tosijs-ui 1.17.0: the build stops before writing anything and prints the install
    command.
15. ~~**tosijs-ui scrapes `/*# … */` doc blocks, not TJS's own `/# … #/`.**~~ [#3601] Fixed in
    tosijs-ui 1.17.0, using tjs-lang's grammar to find them. That needs tjs-lang to export
    `findDocCommentSpans`, which 0.14.0 doesn't yet; until it does, tosijs-ui names each file
    whose `/#` comments it couldn't read. This project writes `/*#` blocks, which work with
    either.
18. ~~**A relative `logo` path breaks the header on every nested page.**~~ [#3926] Fixed in
    tosijs-ui 1.19 (the path is made root-absolute at build time); the inline-SVG
    workaround is gone.

## What would retire the workarounds

22–25 fixed: `bun run check` goes back to `tjs check src --max-warnings 0` and
`bin/check.ts` goes. 27 and 28 fixed: `tjs emit --dts` types the API, and `src/index.d.ts`
goes (keep the consumer typecheck; it then checks the generated file). 19 and 20 fixed:
`wallClock` and the await-into-a-variable spellings can go.

## 21. The TJS runtime's share of an app's bundle

**Measured 2026-11-25** (#4272) on rc.9: the runtime `tjs` emits at the top of each module
(`__tjs_rt`: monadic errors, type checks, value descriptions) was 37,991 bytes of a
200,908-byte bundle, and the `__tjs` metadata on functions another 11,195.

**Measured 2026-12-02** on 0.14.0, what an app ships (`index.js` and the chunks it imports,
not the contract suite):

| build | raw | minified | minified, gzip |
|---|---|---|---|
| a runtime per module (our old plugin, or theirs by default) | 207,723 | 119,948 | 33,793 |
| `sharedPrelude` (what `bin/build.ts` now does) | 174,023 | 98,153 | 28,441 |

Not a blocker; a cost to weigh against the checks it buys. tjs-lang's `docs/shared-runtime.md`
proposes one runtime shared by many published libraries, after 1.0.
