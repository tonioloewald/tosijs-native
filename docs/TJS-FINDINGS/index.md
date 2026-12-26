<!--{ "pin": "bottom", "order": 2 }-->

# TJS findings

tosijs-native is the first project written natively in `.tjs` from scratch (tjs-lang 0.14.5
since 2026-12-08, 0.14.4, 0.14.1, 0.14.0 and rc.9 before; tosijs-ui 1.20.3, Bun 1.4.2), and an app
built on it (closed source), the second (below: [A second project](#a-second-project-an-app-2026-12-04)).
The owner's question
was whether that is viable, or whether to switch to Bun + TypeScript and file the issues. This
file is the evidence. Each finding was reproduced in isolation and is filed on the virta board
(task numbers in brackets). Dogfooding tjs-lang as it approaches 1.0 is worth doing for its own
sake, so the aim is to overcome these, not just record them: when one is fixed upstream, retire
its workaround here and strike the finding.

## Verdict

**Viable**, now for an app as well as a library. Authoring, running, testing, linting and
documenting `.tjs` all work, with no workarounds left in this project's code. Of the 50
findings (47 on tjs-lang, 3 on tosijs-ui), 35 are fixed upstream, most within a day of their filing: 0.14.0 fixed the first
sixteen, 0.14.1 (2026-12-03) the linter, codegen and test findings that 0.14.0's new linter
brought out, 0.14.3 the `mock` block (31) and a name never declared (32), and 0.14.4
(2026-12-07) the four the app found on 2026-12-06 (34 to 37). `bun run check` is plain
`tjs check src --max-warnings 0`.

Open: the published types (28); a module only a folded branch imports staying in the bundle
(the rest of 37, tjs-lang #4936); a return annotation on an object-literal method (38, found by
the app on 0.14.4, still on 0.14.5); a refused call's error passing as data (39); a function's
metadata keeping it in the bundle (40); the four the app's split into modules found on 2026-12-12
(41 to 44: [below](#splitting-the-apps-one-closure-2026-12-12)), of which the first matters most:
**only module-level functions are checked**; the three a walk through the app's web build found
the day after (45 to 47), of which the second is the worst: **in a bundle, refusals leave no
trace**; four things an app's author needs that the docs don't say (48); a dictionary default that refuses data keyed by outside text, and checks resting on a builtin a page can break (49); no way to conform a value to an example by TJS's own rules (50, a suggestion); an apostrophe in a doc block read as a quote (51); and on tosijs-ui, an icon's style fill dropped silently (33).

What remains is the published types (28): **generated `.d.ts` is still too coarse to publish**,
so `src/index.d.ts` stays hand-written, guarded by `src/exports.test.ts` and `bun run
typecheck` (a TypeScript consumer, `types/consumer.ts`, compiles against `dist/`). That's an
accepted state for now. TJS's primary goal is to replace TypeScript with JavaScript as it
should be; emulating TypeScript is secondary (the owner, 2026-12-02). The aim is the finessed
types written in the TJS source, with the `.d.ts` generated from them: precise types the author
states in TJS, not perfect inference.

## What worked

- `bun test` imports `.tjs` through the `tjs-lang/bun-plugin` preload (`bunfig.toml`) with
  no further setup. Tests stay `.test.ts`, because `bun test` does not discover `.test.tjs`.
  Since 0.14.1 a test block runs with its imports and `tjs test` runs `.test.tjs` files, so the
  contract suite could move into `.test.tjs` (not done yet: it would add a lane beside `bun
  test`).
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

## Open

28. **Generated `.d.ts` is too coarse to replace a hand-written file.** [#4569] Re-measured on
    0.14.1 (2026-12-03): `tjs emit src --dts` writes 166 lines against 664 hand-written, and
    `types/consumer.ts` gets 16 errors against them (17 on 0.14.0). The predicate-only `Type`
    import that stopped it compiling at all is fixed (#4568), as are async returns, optional
    members, descriptions and typed arrows in examples (#4590, #4591, #4592, #4586). What is
    left: `createNative` returns `Promise<Record<string, any>>`, so every call on the API is
    unchecked (the consumer's five `@ts-expect-error` lines go unused); the status lists are
    `any[]`, so no `PurchaseStatus` or `LocationStatus` union can be derived from them; and
    `NativeConfig` lacks `capabilities`. The first is this project's to state: the `Native`
    API as a TJS `Type` with typed arrow members, which 0.14.1 can now carry to the `.d.ts`. The
    others wait on #4569 (typed constants, a type derived from a list). Overloads keyed by an
    event name (`on('pause', …)`) wait on a language decision [#4593]. When `types/consumer.ts`
    compiles against the generated file, `src/index.d.ts` goes.

41. **Only module-level functions are checked.** [#5183] A function nested in another, arrow or
    declaration, gets no parameter checks, and its object-literal default is JavaScript's atomic
    one, not a dictionary: `const inner = (opts = { size: 0, label: '' }) => opts` inside a
    function answers `{ size: 2 }` for `inner({ size: 2 })` and lets `inner({ size: 'x' })`
    through, where the same arrow at module level merges and refuses. `tjs check` lists only
    top-level signatures, and neither TJS-SYNTAX.md nor a lint says so ("The internals are
    unvalidated closures", above, was this project's observation, not a documented rule). So code
    in a closure opts out of TJS while looking like it, and moving a function out of one changes
    what it does.

42. **A destructured parameter's shape annotation is dropped silently.** [#5184]
    `function f({ shelf, say }: { shelf: {}, say: (message: '') => {} })` is listed as
    `f(shelf: any, say: any)` and refuses nothing; the same shape on a named parameter, or as a
    `Type`, is checked.

43. **An escaped quote in a `Type` block's string is a syntax error.** [#5185]
    `description: 'it\'s'` is "Unterminated string constant" (0.14.5 and tjs-lang's HEAD); the
    same string outside a `Type` block is fine. Worked round with ’.

44. **Unused imports aren't linted.** [#5186] no-unused-vars warns on a local, not an import:
    the app's file had four unused imports before its split and 53 once the code had moved out,
    found by a script. With it, a small one: no-undef's suggestion can name the identifier itself
    (`'div' is not defined (did you mean 'div'?)`) when a binding of that name is in another
    function's scope.

45. **A `null` member in an example means null alone; a bare `null` default means any value.**
    [#5204] The same spelling, opposite meanings a level apart, and only the top-level rule is
    documented. The app's dialog helper had `choices = [{ label: '', value: null }]`, meant as
    "any value": once the split made it module-level (41), every answer with a value was refused
    (`Expected null for 'ask.choices[0].value', got number`), the refusal came back as
    a value (39), and every dialog with answers did nothing for a day. Written now as
    `choices = [{ label: '' }]`, which checks each label and lets the value be anything.

46. **In a bundle, refusals are neither logged nor recorded.** [#5205] The bundled prelude reports
    a refusal through `globalThis.__tjs` (`getConfig()`, `record()`), which nothing in a
    plugin-built bundle installs. So `configure({ logTypeErrors: true })` from `tjs-lang/runtime`
    runs without complaint and changes nothing, and `errors()` stays empty: a refusal whose result
    is ignored leaves no trace at all, which is how 45 went unnoticed. The app now calls
    `installRuntime()` and then `configure({ logTypeErrors: true })` in its entry module's body,
    after the imports (each module keeps the inline runtime it chose at load). The first walk
    with it on found a second refusal at once, live since 2026-12-04: a header parser with a `''`
    example given the `null` of a response without that header.

47. **A typed array parameter checks only that it is an array.** [#5206] `(choices: Choice[])`,
    with a declared `Type` that has an example and a predicate, and
    `(choices: { label: '', value: any }[])` both let `[{ label: 5 }]` through, where the example
    form `(choices = [{ label: '' }])` refuses it. The forms that read as stricter check less.

48. **What an app's author needs that the docs don't say.** [#5278] Each cost a probe or a bug:
    a parameter's shape is open (extra members pass), so a member that may hold anything is left
    out of the example; a refused call's result composes as data (`.answer`, destructuring,
    `Object.assign`, spread and `await` carry on past it), the commoner case than an ignored
    result; `tjs check` runs each module, and one whose top level touches the page is skipped
    with a warning and still shows ✓, its examples unrun; and in a bundle the flight recorder and
    `logTypeErrors` need `installRuntime()` (46). The section on which functions are checked,
    added since 41 was filed, already says what moving a function out of a closure does.

49. **A checked dictionary default refuses data keyed by outside text, and the checks rest on a
    builtin a page can break.** [#5291] `(progress = {}, id = '')` refuses any argument holding an
    own `constructor` key, an object with no prototype included, saying it "would change the
    object's prototype" (true of neither). Data keyed by a publisher's ids (an episode guid of
    `constructor`) can't cross such a parameter, nor can the prototype-free dictionaries that make
    outside keys safe. And the prelude looks up `Object.prototype.hasOwnProperty.call` as it
    checks, so one prototype-tampering bug in a page (the app had one) disables every check.

50. **No way to conform a value to an example by TJS's own rules** (a suggestion). [#5296]
    `checkType` judges a whole value and refuses it; an app reading documents it didn't write needs
    each record conformed instead (a member of the example's kind kept, any other left out). The
    app wrote its own, and had to list its integer members by hand: at runtime `{ appleId: 0 }`
    can't tell `0` from `0.0` as the source notation does, so a fraction passed its shaping and a
    checked function downstream refused it.

51. **A doc block with an odd number of ASCII apostrophes breaks parsing when anything follows
    it.** [#5793] Found 2026-12-22 on 0.14.5 in one app, bisected there to the doc's three
    possessives ("a request's payee"): `/#` The seller's name. `#/` followed by any code fails
    with `Unexpected character '`, and in a longer file as `Unterminated regular expression` at
    the next block's `/#`. Two apostrophes parse, three fail, an odd count in the last block
    parses: an apostrophe inside `/# … #/` is read as a string quote. Worked round with ’.

37 (the rest). **A module only a folded branch imports stays in the bundle.** [#4936, filed by
    tjs-lang from #4924] Every module TJS emits does work when it loads (the `__tjs` metadata
    on its functions), so a bundler keeps a module imported statically even when the only
    branch that calls it folds away, unless the app's `package.json` declares
    `"sideEffects": false`. The app keeps its dynamic import inside the folded branch until then.

## Fixed in 0.14.4 (2026-12-07)

Each verified on 0.14.4 with its original repro and a control that should still fail.

34. ~~**`tjs check` can't run the examples of a module whose imports need a DOM.**~~ [#4920]
    `tjs check --preload <module>` (and `tjs test --preload`). With a preload that installs
    happy-dom's window as globals, the repro's example runs, and a control with a wrong return
    example (`: 0`) fails with `signature-example-failed`. Without the preload the warning is as
    before, now naming the module that could not load. The app's translator can stay where it is.

35. ~~**`dict-default-excess-key` flags every key of an empty `{}` default.**~~ [#4919] No
    warning on an empty default; a default with members still flags a misspelt key (`titel`
    against `{ title: '' }`), and the message says the key is passed through unchecked and a
    misspelt member keeps its default.

36. ~~**AJS's member-assignment error stops short of its fix.**~~ [#4918] `r.b = 1` now says AJS
    does not change a member in place, and shows `r = { ...r, b: 1 }`.

37. ~~**A build-time flag isn't folded away.**~~ [#4924] For a name the file never declares,
    TJS emits `typeof SHOTS === 'boolean' ? SHOTS : __tjs.toBool(SHOTS)`, which folds: with
    `define: { SHOTS: 'false' }` and minify, the branch and its marker are gone and no `toBool`
    call is left; with `'true'` the branch stays. The app is back to `if (SHOTS)` (its store
    bundle checked: no tour, no `SHOTS`). The module half is open above (#4936).

38. **A return annotation on an object-literal method is a syntax error.** [#5015] Found
    2026-12-08 on 0.14.4 in the podcast app's account module, still on 0.14.5: `async
    deleteAccount(waits = [1000, 2000]):! '' { … }` in the object a factory returns fails `tjs
    check` with `Unexpected token` at the `:`; a sync `plain(n = 1):! 0 { … }` fails the same way.
    A function declaration takes `:` and `:!`, and TJS-SYNTAX.md doesn't say a method can't, so
    a module whose API is closures in a returned object (`openAccount()` returning `{ signedIn,
    deleteAccount, … }`) states none of its methods' returns. Nothing runs wrong at runtime, but
    to the developer it is a crash (the owner: "Ouchies are the hill I die on. It's crashing on
    the person."): reasonable code refused, and the return goes unstated and unchecked. Worked
    round by dropping the annotation.

39. **A refused call's error value passes silently as data.** [#5068] Found 2026-12-09 on 0.14.5 in
    the podcast app's preload planner: `preloadPlan(queue = [{ …, duration: 0 }], …, seconds =
    3600)`. The `0` and `3600` examples are integers, as TJS-SYNTAX.md says, but a length the
    player measured is `1834.5` and hours at 1.1x are `31680.000000000004`, so the call was
    refused. The refusal is an error value, not a throw, and its caller (an arrow in a UI handler)
    read `plan.length == 0` as false (`undefined`), went on to `plan.reduce`, and threw in an async
    listener after the dialog had closed. The listener saw nothing at all, twice, on a real iPhone,
    before it was found. The same codebase writes `0.0` for real quantities everywhere else; one
    slip was enough, because the error value behaves like data until it doesn't. To the developer
    it's a crash (the owner's rule: dev-experience ouchies are high). Suggested upstream: make the
    error value throw or `console.error` when used as data, log refusals in development, or lint
    integer examples on parameters named like real quantities. Fixed in the app with `0.0`
    examples and a test of fractional values that fails on the old ones.

40. **A function's `__tjs` metadata keeps it in the bundle when nothing uses it.** [#5165] Found
    2026-12-11 by tosijs-native 0.6.0's pre-release review, reproduced on Bun's bundler: of two
    unused exports, `export function unusedPlain() {}` is dropped by `bun build --minify`, and
    `export function unusedMeta() {}` followed by `unusedMeta.__tjs = { params: {} }` (what tjs
    emits for every function) stays, body and all, since a top-level assignment is a side effect
    a bundler must keep. So an app carries every exported function of a module it imports, used
    or not: tosijs-native's build-time helpers (`assetLinks`, `appSiteAssociation` and the rest)
    ride along into app pages. Suggested upstream: emit the metadata through a `/* @__PURE__ */`
    helper, or attach it lazily. Worked round here by moving build-only helpers to their own
    entry point (#5163, to do).
41. **A key written twice in an object literal passes silently.** [#5848] Found 2026-12-23 on 0.14.5
    in an app: `{ a: 1, a: 2 }` is `✓` to `tjs check --max-warnings 0`, and JavaScript keeps only the
    last value, at the first one's place. The app's stylesheet had its `prefers-reduced-motion` rule
    twice, 180 lines apart, and neither half worked. `tsc` refuses it (TS1117).

## Fixed in 0.14.3 (2026-12-04)

32. ~~**`tjs check` passes a name that is never declared.**~~ [#4735] `no-undef`: the repro's
    `return summ` gets "'summ' is not defined (did you mean 'sum'?)", the undefined `TESTR` is
    reported, and the declared `sum` beside it is not. A global the build supplies is declared
    in the file with `/* global NAME */`; the app's four build defines are, and its check passes.

31. ~~**A documented `mock { }` block is a parse error in `tjs check`.**~~ [#4719] Filed from
    the app at 09:37 on 2026-12-04, fixed upstream at 12:27 (one recognizer for test
    blocks in `parse()` and `tjs()`; on the way, `class Latest { }` and `class Unmock { }` had
    been losing their bodies in plain `.js` too). Verified on main with the repro and a control
    (a mock test that should fail still fails), and released in 0.14.3.

## Fixed in 0.14.1 (2026-12-03)

17. ~~**Exported declarations are reported unused, and `Type` desugaring is linted.**~~ [#4233]
22. ~~**no-explicit-new tells you to drop `new` on built-ins, where doing so throws or changes
    meaning.**~~ [#4562] The rule is retired. The 66 `new Error(…)` that became `Error(…)` stay
    as they are: both forms agree.
23. ~~**no-unused-vars resolves a use against every scope in the file.**~~ [#4563]
24. ~~**safe-assign makes a nullable `let` impossible.**~~ [#4565] A `let x: T | null` may be
    cleared, and the annotation's status is settled [#4588].
25. ~~**No way to configure or suppress a rule.**~~ [#4566] `// tjs-ignore <rule>: <reason>`,
    and `tjs check --json` gives each diagnostic a code and a line [#4585]. With 22–25 fixed
    the wrapper that filtered the linter's false positives, `bin/check.ts`, is gone.
19. ~~**`Date.now()` warns while calling itself safe.**~~ [#4237] The `wallClock` stand-in is
    gone from five files.
20. ~~**`await` on the right of `&&` or `||` emits JavaScript that does not parse.**~~ [#4238]
    `return (await a()) && (await b())` runs, and `tjs()` now parses its own output, so the
    class fails at transpile time. The await-into-a-variable notes are gone.
26. ~~**Line numbers drift after a typed parameter list spread over several lines.**~~ [#4564]
27. ~~**`tjs run` cannot import an exported `Type` from another file.**~~ [#4567]
29. ~~**A test block that uses an import cannot run in the pass.**~~ [#4583]
30. ~~**`Date(x)` gets past the raw-Date refusal.**~~ [#4584] It warns now, and names
    `LegacyDate(x)` for a real Date.

## Fixed in 0.14.0 (2026-10-31 upstream; adopted here 2026-12-02)

1. ~~**`tjs emit --dts` drops re-exports.**~~ [#3587]
2. ~~**Types imported from another file become `any` in `.d.ts`.**~~ [#3588]
3. ~~**A `Type` used inside another `Type`'s example becomes `any[]`.**~~ [#3589]
4. ~~**A `null` dictionary-default member is typed `null` in `.d.ts`.**~~ [#3590]
5. ~~**`tjs emit` leaves `./x.tjs` import specifiers unrewritten.**~~ [#3592] The package
   still ships one bundle, which is what an app wants anyway.
6. ~~**No `Bun.build` plugin ships.**~~ [#3593] `tjs-lang/bun-build-plugin`; its output was
   byte-identical to ours, and `bin/tjs-build-plugin.ts` is gone.
7. ~~**The runtime prelude is inlined once per module.**~~ [#3594] `sharedPrelude: true`
   (`tjsBundler` in `bin/build.ts`). See 21 for the numbers.
8. ~~**A `Type` example with function-valued members rejects every value.**~~ [#3595] `Bridge`
   is declared by example, and the bridge constructors return `:! Bridge`.
9. ~~**A dictionary default cannot have an `undefined` member.**~~ [#3591]
10. ~~**A typed parameter with a default is a parse error.**~~ [#3596]
11. ~~**Errors for a nested mismatch don't say where.**~~ [#3597]
12. ~~**Class constructor parameters are not validated.**~~ [#3598]
13. ~~**Return examples are only tested by `tjs check`.**~~ [#3599] Now an opt-in
    (`TJS_RUN_TESTS=1`, or `runTests` on the plugins). This project keeps `check` as the lane
    that runs them.
16. ~~**A parameter defaulting to `null` accepts only `null`.**~~ [#3609]

## Suggestions filed (2026-12-02)

What would make the toolchain one round wheel, from this project's experience:

- One command for a whole project, with a table of each lane and what removes it [#4589]:
  on 0.14.1, `check` and tests are done, types are the rest of #4569, formatting is after 0.14
  (#2170, #2165), and the bundle default waits on a tree-shakable prelude.
- JSON diagnostics, each with a line and a rule id [#4585]: shipped in 0.14.1.
- TJS-typed arrow functions in examples, so an API object's methods reach `.d.ts` [#4586]:
  shipped in 0.14.1.
- The shared prelude as the `Bun.build` default [#4587]: measured upstream, and it would
  enlarge most bundles (gzip absorbs small inline copies) until the prelude is tree-shakable
  (#3610).
- Deciding whether a `let`'s annotation is enforced or documentation [#4588]: settled in 0.14.1.
- Evidence and design points for the frozen formatter cards (#2170, #2165), gofmt's model: no
  options, no reflow, a before/after program comparison, made possible by TJS's newline rule,
  which removes the need for semicolons.

## A second project: an app (2026-12-04)

The owner's podcast player (closed source, so described here, not quoted or named) was
written in `.tjs` from an empty repo to an app on two iPhones, an Android phone and a Mac
in about three and a half hours: 15 modules, about 3,900 lines, a pure core (feed parsing, the
listening rules, the cache planner, promotion detection, the library file and its merge) under
a tosijs and tosijs-ui interface, bundled by `Bun.build` with `tjs-lang/bun-build-plugin` and
run in WKWebView, Android's WebView and Chrome. It used tjs-lang 0.14.1.

- **The lanes held.** `tjs check src --max-warnings 0` ran 28 inline `test` blocks and every
  signature example on each change; 19 `bun test` cases (the player against stand-in audio
  elements, the shelf, two devices' library files) ran through the preload. No `tjs-ignore` was
  needed.
- **Examples caught the author.** Several wrong signature examples (a cache plan's expected
  size, what is culled, a slug) failed `check` while writing, before anything ran, which is the
  point of a colon value being a worked example. A test block beside the function it tests
  (measuring what a kept part of an MP3 holds; parsing a Content-Range) kept each rule next to
  its code.
- **What got in the way:** the `mock` block (31) and an undeclared name passing check (32),
  both fixed in 0.14.3. Nothing else: no type gymnastics, no build plugin of its own, no
  `.d.ts` (an app publishes none, so 28 does not touch it).
- **Lessons that were not TJS's:** WebKit hangs a seek made before an audio element's first
  play, and draws Apple's lock screen from the page's own media session; both are written up in
  tosijs-native's media docs.

- **A failed argument check that surfaced far from its cause (2026-12-10, tjs-lang #5142).**
  A module function with `density = 2` was called with `devicePixelRatio` (2.625 on an Android
  emulator): `2` is an integer example, so the call answered a MonadicError, which the caller kept
  and later used as an object. The only error seen was `x.url is not a function` (minified),
  thrown inside a tosijs observer. `density = 2.0` fixed it. The same module's
  `url(remote = '', …)` given a tosijs binding proxy answered a MonadicError whose text became an
  image's `src` (`monadicerror: Expected string for '…url.remote', got object`, refused by the
  CSP): a good message, seen only because it reached the DOM. A value from the platform
  (devicePixelRatio, `performance.now()`) wants a float example; a parameter that may get
  anything wants `= null`.

## Splitting the app's one closure (2026-12-12)

The podcast app's interface had grown as one file, 4,906 lines, almost all of it a single
`startApp` closure of about 4,500 lines with 309 declarations sharing its scope. The owner asked
for it split up, and for what that says about TJS. It is now `app.tjs` (747 lines: the core, the
frame, notices, the starting steps), fourteen screen modules of 84 to 633 lines, each
`setUpX(app: Core)` returning its verbs, set up in order, and three they share (a kit, the
core's `Type`, formatting). Code moved verbatim, statement by
statement, a commit a step: `check` and the tests at every move, the web app at each commit, and
the five in-app checks in the Simulator at the end.

- **The closure had opted out of TJS without anyone choosing to (41).** Its ~300 inner functions
  were written with TJS examples (`(feedUrl = '', id = '') =>`) that checked nothing, and its
  object defaults weren't dictionaries. That is also why the split kept every function nested in
  its screen's setup: moving one to module level would have switched checks and dictionary
  defaults on for it, a behaviour change in a refactor meant to change none. Turning checks on is
  a separate, deliberate step, screen by screen. **The shared helpers didn't get the same care:**
  six moved from the closure to a kit module in the first step (the dialogs, the search field,
  the words that follow the language), which switched checks on for them, and one example was
  narrower than its callers (45). Every dialog with answers did nothing until a walk through the
  web build the next day found it, and nothing had logged it (46). A check after each step that
  fails on any refusal would have caught it at once; the in-app checks didn't open a dialog.
- **`tjs check`'s no-undef was the safety net.** Every name a moved block lost was an error at
  once, in about three seconds, so none reached the app. no-unused-vars caught an unused local.
- **A `Type` describes and checks a module boundary.** The app's core (40 parts: the store, the
  shelf, the player, the tab bar…) is one `Type Core` whose example has function members, and
  each screen's setup is refused, naming the part, if one is missing. A refusal is an error value,
  which `Object.assign` would have merged unseen (tjs-lang #5068), so the app throws on one.
  Writing the same shape as a destructured parameter was dropped silently (42).
- **Inside a function, TJS is JavaScript's syntax.** TypeScript's own parser and checker read
  the closure's text unchanged, so a script could move code by symbol: what each block takes,
  what it gives, what it reaches of a screen set up after it. Only the module-level signatures
  (`function clock(seconds: 3723.0): '1:02:03'`) need `tjs emit` first.
- **`tjs check` runs a module to test it,** so a module that touches tosijs's `elements` at its
  top level can't be tested without a page (said clearly: "Module could not be executed for
  testing"). Element makers are taken inside functions.
- **What wasn't TJS's:** a closure lets a function call a hoisted declaration further down as the
  page is built. Two screens did, which the split surfaced as a refusal naming the verb
  (`manageStorage is not one of the app's verbs`), from the helper that reaches screens set up
  later.

## AJS in production: stored procedures on service-compris (2026-12-06)

tosijs-platform's service-compris runs stored procedures as AJS on tjs-lang's VM. The same app's
App Store handling is two of them: a notification handler and a purchase handler, about 20
lines each. They verify a signed transaction, claim a purchase made before sign-in, then grant
or revoke an entitlement. The owner, reading the purchase handler on the approval page: it
looks almost exactly like JavaScript, and it is a few lines of readable code doing real work.

- **The security isn't in the procedure.** The atoms verify Apple's signatures and pin the app,
  the declared capabilities bound what it may touch, and the platform supplies the caller. So the
  source says only the business rule, and approving it approves everything it can do.
- **Tests in the manifest have teeth.** The platform's mocks insist on the real atoms' shapes
  and refusals: 16 tests, and with the claim removed from the source, the four claim tests fail.
- **The one friction** was not knowing the subset (36). The docs had it; the error didn't
  (it does since 0.14.4).

## Not tjs-lang (tosijs-ui)

33. **A fill or stroke given in an icon's style is dropped silently.** [#4736] Reproduced on
    1.20.1 (and the same code on main): `icons.star({ style: { fill: 'red' } })` comes back
    with `fill: var(--tosi-icon-fill, none)`, because the icon's own fill and stroke are set
    after the caller's props. The documented ways work (`--tosi-icon-fill`, or a `_FF9500F`
    suffix), and the app's favourite star uses the variable.

14. ~~**`buildSite` needs `happy-dom`, which tosijs-ui declares as an *optional* peer.**~~ [#3600]
    Fixed in tosijs-ui 1.17.0: the build stops before writing anything and prints the install
    command.
15. ~~**tosijs-ui scrapes `/*# … */` doc blocks, not TJS's own `/# … #/`.**~~ [#3601] Fixed in
    tosijs-ui 1.17.0, using tjs-lang's grammar to find them (`findDocCommentSpans`, which
    tjs-lang 0.14.0 exports). This project still writes `/*#` blocks, which also work.
18. ~~**A relative `logo` path breaks the header on every nested page.**~~ [#3926] Fixed in
    tosijs-ui 1.19 (the path is made root-absolute at build time); the inline-SVG
    workaround is gone.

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
