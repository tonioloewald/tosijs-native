# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

tosijs-native: one contract (JS API + config + contract tests) for shipping tosijs-ecosystem
web builds to the App Store, Steam and direct download, with per-target shells generated
behind it. **Read `PLAN.md` first**, then `CAPABILITIES.md` for what the contract covers
and where each shell stands, and `BUILDING.md` for the `tosijs-native build` command. The contract and its web fallback exist, and hello world runs
natively on macOS (Swift and Tauri), iOS/iPadOS (Swift), Android (Kotlin) and Linux
(Tauri), passing the contract in each shell's web view (`SHELLS.md`).

This project follows the shared practices in
[tosijs-coding-practices](../tosijs-coding-practices/README.md). Read its README first and
honour the assumed stack. Work is tracked on the virta board (project `tosijs-native`).
Name a card to a person as a link, `[#n](https://virta.tosijs.net/?n)`; commit subjects keep `(#n)`.

## Written in native TJS (an experiment)

The JS side is `.tjs` (tjs-lang), not TypeScript: the first project to do this from
scratch. Native shells will be Swift (WKWebView) and Rust (Tauri) where those fit.
**Read `../tjs-lang/TJS-SYNTAX.md` before editing a `.tjs` file.** A colon value is an
example, not a type, and `:` on a return is a worked example that `tjs check` runs (use `:!`
for a type-only return).

Whether TJS is viable here is answered by evidence in **`TJS-FINDINGS.md`** (viable, as of
tjs-lang 0.14.5; only the generated `.d.ts` is still short). This project is part of
tjs-lang's test suite. When TJS gets in the way, add a finding there (reproduced, with the
exact error) and file it on tjs-lang, rather than working around it silently. Don't fix
tjs-lang or tosijs-ui from here.

## Commands

```bash
bun test                       # contract suite (web fallback) + config + contract-teeth
bun test src/config.test.ts    # one file
bun run check                  # tjs check src --max-warnings 0: parses, lints, and runs the
                               #   signature/return examples, which bun test does NOT run
                               #   (a false positive: `// tjs-ignore <rule>: <reason>`)
bun run typecheck              # build dist/, then tsc a TS consumer (types/consumer.ts)
                               #   against it: the hand-written src/index.d.ts is checked
bun run make                   # site build (tosijs-ui buildSite) + dist/index.js bundle
bun run start                  # dev server, https on port 8046; needs tls/ (git-ignored),
                               #   made by the owner with `bunx tosijs-dev-certs`. On the owner's Mac
                               #   it opens a tunnel too (pages there need a session);
                               #   DEV_NO_TUNNEL=1 starts it with none
bun run format                 # prettier on .ts only (prettier can't parse .tjs; never .md)
bun run contract:tauri         # the contract suite inside the Tauri shell's own web view
bun run contract:swift         # ... inside the Swift WKWebView shell's
bun run contract:ios           # ... inside the Swift shell on the iOS Simulator, purchases
                               #   included (a local StoreKit test store, debug builds only)
                               #   (SIMULATOR=iPad for an iPad; SIMULATOR_UDID for one exactly)
bun run ios                    # build, install and open the iOS app in the Simulator
bun run contract:android       # ... inside the Kotlin shell on Android: an emulator (started if
                               #   none is attached), never a phone unless ANDROID_SERIAL names
                               #   it (emulatorTarget, #5271); the same for every repo script that
                               #   installs or writes on a device
bun run test:android           # the Kotlin shell's own tests, no device, and that a changed config reaches the
                               #   manifest (attested for a release)
bun run android                # build, install and open the Android app
bun run contract:android:tauri # ... inside the superseded Tauri Android app (it fails two
                               #   of the window checks: SHELLS.md)
bun run test:swift             # the Swift shell's own tests, on the Mac (attested for a release)
bun run app:swift              # release .app of the hello app in the Swift shell (ad hoc
                               #   signed), into shells/hello/native/mac/
bun bin/cli.ts build --dir examples/notes   # the `tosijs-native` command, on any app
                               #   (build | run | doctor; --target ios|mac|android)
bun run examples [mac ios android]   # builds each example with that command and checks it,
                               #   inside a debug shell and by reading the release build back
bun bin/tasks-android.ts       # the background task end to end: a forced JobScheduler job runs
                               #   the feed example's page headless, its process killed
bun bin/tasks-ios.ts           # the same in the Simulator, by a silent push (debug builds take
                               #   one as a run: the Simulator cannot run refresh tasks)
bun bin/media-android.ts       # background audio end to end: the radio example plays on the
                               #   shell's player 90 s after leaving the app (a track through,
                               #   then the next), and the system's pause pauses it
bun bin/crash-android.ts       # the shell's player outlives Android's media server, killed under it:
                               #   it plays on, or stays, where it was; and it pauses when the
                               #   headphones go (an emulator that allows root)
bun bin/location-ios.ts        # background location end to end in the Simulator: the trail
                               #   example records a route while in another app
bun bin/location-android.ts    # the same on the emulator, 90 s after HOME (needs an emulator)
bun bin/files-android.ts       # a file input end to end: a tap opens the document picker, backing
                               #   out cancels, a file picked reaches the page (emulator)
bun run release [--unsigned]   # demo binaries into release/<version>/ + DOWNLOADS.md; runs
                               #   every shell's contract first. Builds only, never publishes
bun run test-consumer          # SMOKE_TARBALL=<packed .tgz>: install it into a new app and
                               #   build its Mac, iOS and Android apps (Android on an SDK
                               #   with no NDK) with the installed command
bun run hello                  # stage the hello app's web build (shells/hello)
bun run format:check           # prettier --check, as format writes
bun run android:tauri          # the superseded Tauri Android app (its CLI is `bun run tauri`)
bun run linux contract         # Tauri contract in Linux WebKitGTK (Debian container, arm64)
bun run icons                  # app icons: layered macOS 26 Assets.car from shells/icon/AppIcon.icon
                               #   (Icon Composer), the rest from the square app-icon.svg
bun run linux deb              # arm64 .deb into shells/linux/out/ (needs `container system start`)
```

`check`, `test` and `typecheck` must all pass: they cover different things.

**Features and fixes the owner will judge, and what only a person can check** (feel on a
real device, the app on the Pi, how an icon reads): don't ask in chat and don't call it
verified. Hand them over as a test checklist on the dev site (`bun bin/checklist-post.ts
checks/<list>.json`, which saves the current answers to answers/ beside the list before it replaces
them; a closed-source app's lists and answers live in its own repo and are posted from there by
path, never committed here, since this repo is public; then
`tosijs-checklist wait --timeout=3600`; see tosijs-ui's
test-checklists docs), wait on it like CI, treat a 👎 as a failing test, and put the
answers on the card as its acceptance record. The owner answers on the real devices (two
iPhones, a Galaxy A17, this Mac), so steps say what to open on which, already installed.
Apps on a device answering in the app itself: tosijs-ui #4680.

**`src/index.d.ts` and `src/contract.d.ts` are hand-written** (tjs emit can't generate them
yet, see TJS-FINDINGS.md). Change them with the API: `exports.test.ts` fails on a missing or
extra export, and `typecheck` fails when a consumer would notice the drift. The package has
two entry points: `tosijs-native` (the API) and `tosijs-native/contract` (the suite, which
only a shell's author needs: an app must not carry it).

## Architecture

- **`src/bridge.tjs`**: the protocol every shell implements, as data (`BRIDGE_METHODS`,
  `BRIDGE_EVENTS`). A bridge is `call(method, args)` + `on(event, listener)` and moves only
  product ids, achievement ids and strings.
- **`src/native.tjs`**: `createNative(config, bridge)`, the one game-facing API, the same
  over every bridge. Products-to-entitlements mapping, id checks and the synchronous
  entitlement cache live here once, so no shell re-implements them.
- **Capabilities** (`CAPABILITIES.md`): everything beyond the basics is declared in the
  config's `capabilities` or it does not exist. A shell is built with the config as a file
  in its bundle (`tosijs-native.config.json`, from `shellConfig`), refuses the methods of an
  undeclared capability (`METHOD_CAPABILITY`), and reports what the install really has in
  `info.capabilities`. Calling an undeclared one throws; a declared one the install lacks
  answers `unavailable`. What a hostile page could abuse (links, file names) is checked
  again natively, by the same plain string rule in every language. What the page may load
  is one Content-Security-Policy, made from the config's `network` in `src/config.tjs` and
  served by every shell as the string it was built with (`csp` in the bundled config; Tauri
  through `TAURI_CONFIG`, `bin/tauri-config.ts`): never write a policy in a shell.
- **Nothing in `src/` may need a browser** (no `URL`, `btoa`, `TextEncoder`, DOM):
  `src/headless.test.ts` runs the suite in a bare context, as a host with no web view would.
- **One API per bridge.** The API answers the shell's events and empties its lists, so two
  `createNative` over one bridge compete. The hello page gives each contract case its own
  view of the bridge for that reason.
- **`src/web.tjs`**: the web fallback bridge. A first-class implementation that must pass
  the same suite as every native shell.
- **Shells** (`shells/swift` in Swift, `shells/kotlin` in Kotlin, `shells/tauri` in Rust)
  implement the protocol method for method, with the same save file, and all load
  `shells/hello`. The hello page also checks each shell's window is closed in (frames, the
  network, navigation). What only the app around the Swift web view can do reaches the
  shared core through its `Platform` protocol; the pause hold is a pending
  `callAsyncJavaScript`, because a background task alone does not keep the page running. The Swift bridge lives
  in `TosijsNativeCore`, shared by the macOS app and the iOS app (`shells/swift/ios`, built
  by `bin/ios.ts` with swiftc, since SwiftPM can't make an iOS .app). The Tauri shell is a
  library (`src/lib.rs`) so the desktop binary and the Android app share it; its
  `gen/android` is generated by `tauri android init` and git-ignored (`bin/android.ts`).
  Android has no environment or stdout for the app, so contract mode is a marker file set
  with `adb run-as` and the report comes back through logcat. Each has a JS half
  (`src/tauri.tjs`, `src/swift.tjs`). `nativeBridge()` (`src/shells.tjs`) picks the one the
  page runs in. `debug.*` methods exist only in debug builds; `bin/contract-shell.ts`
  launches a debug shell and reads the report the page hands back via `debug.report`. A
  contract run launches the app twice (`debug.mode`'s `session`: `first:<token>`, then
  `second:<token>`): the first runs the suite and leaves a save, a file and an achievement,
  the second checks they survived, which is what proves a shell writes to disk.
- **`src/contract.tjs`**: the contract suite, with **no test-runner dependency**, so it can
  run inside a shell's web view. Cases return `SKIP` when the harness can't support them,
  and are never counted as passed. `contract.test.ts` runs it on the web harness;
  `contract-teeth.test.ts` proves it fails on broken bridges. A new contract case should
  get a teeth test.
- **An app is one description** (`bin/app.ts`, `loadApp`): its config, version, icon and
  web build, read from the folder holding `tosijs-native.config.ts`. Every shell's build
  takes it (`bin/ios.ts`, `bin/mac.ts`, `bin/android-kotlin.ts`), stages the web build with
  the shell's copy of the config (`native/work/web`), and builds into `native/` beside the
  config, only reading this package. Nothing about an app is written in a shell or a build
  script: the hello app is `shells/hello/tosijs-native.config.ts` (the contract's config),
  built exactly as `examples/notes` is. The Tauri shell is the exception: it embeds the
  hello app when compiled (`tauri.conf.json`). What the CLI imports must not need the tjs
  plugin (it runs from `node_modules`, on `dist/index.js`), and the build scripts it ships
  (`bin/ios.ts`, `bin/mac.ts`, `bin/android-kotlin.ts`, `bin/android.ts`, `bin/play.ts`, and
  `bin/api.ts`, `tosijs-native/build`) are modules only:
  this repo's own runs of the hello app are `bin/hello-run.ts`, which is not shipped.
  Release-doctor's "shipped relative specifiers resolve" fails if a shipped file imports one
  the package does not carry, and `bun run test-consumer` installs a packed tarball into a new
  app and builds its Mac, iOS and Android apps with the installed command.
- **Build**: `bin/build.ts` bundles four entry points into dist/: `src/index.tjs` and
  `src/contract.tjs`, sharing one chunk, with tjs-lang's `tjs-lang/bun-build-plugin` and its
  shared prelude (one TJS runtime per bundle), and `ui/controls.ts` and `ui/look.ts` (The look
  and the controls, below); `tjsBundler` there is the one configured plugin, which the hello page and the
  headless test use too. tosijs-ui's `libraryBuild` hook calls it. `bunfig.toml` preloads
  `tjs-lang/bun-plugin` for tests and the dev server.
- **Examples** (`examples/*`): apps built with tosijs and tosijs-ui by the `tosijs-native`
  command, each with a `check.ts` its debug shell runs. They import the look and the controls
  through the package, as an app does.
- **The look and the controls** (`ui/`): `ui/look.ts` (`tosijs-native/look`, each platform's look:
  Material on Android, Glass on Apple; `?look=` on the web) and `ui/controls/`
  (`tosijs-native/controls`, native controls as tosijs-ui components: page and top bar, nav stack
  and covers, tab bar, list rows; board #4678, also offered to tosijs-ui), shown by
  `examples/catalog`. Plain TypeScript, outside `src/` (they need a page); `bin/build.ts` bundles
  them with tosijs, tosijs-ui and this package's API left to the app (peer dependencies) and tsc
  emits their types (`ui/tsconfig.json`, strict). `examples/shared/` holds only re-exports for apps
  that imported them by path; they go in a later version. An app's scripts get the build helpers
  from `tosijs-native/build` (`bin/api.ts`). Consumers use these public entry points, never the
  repo's files by path: our own apps exercising the public interface is the point (the owner).
- **Docs**: `/*# … */` blocks in `.tjs` become site pages. TJS's own `/# … #/` blocks are
  not scraped by tosijs-ui. Code fences in doc blocks are `typescript` (display-only),
  because `ts` fences run live and are checked at build.

`spikes/` holds the evidence behind these choices: what was measured, with the code.

## Invariants (from PLAN.md)

- **The contract is the product.** A change that only works in one shell is a contract
  change and needs a contract case.
- **Shells are generated from config and owned by this package**, with one escape hatch
  for extra entitlements or custom plugins. Don't add a second. A new thing an app can
  choose goes in the config and through `bin/app.ts`, and gets a check in `bin/examples.ts`.
- **The native bridge is a trust boundary.** Every file on it is in
  `releaseDoctor.securityEntries` (package.json): the protocol, API, policy and web fallback in
  `src/`, each shell's bridge, page and file server (Kotlin's `Page.kt` is its web view's entry
  point), what reaches the network or the system, and the builds that write what an app is
  allowed. A new file there goes in the list, or the security review never sees it. Keep shell
  permissions closed by default.
- **Per-target shell choices are decided by the spikes in PLAN.md**, not by preference.
- **manta-recon is the first adopter, not the design.** Keep its internals out of the
  contract's shape. Problems in manta-recon get an issue filed there, not a fix from here.
- Prior art for Tauri signing, notarisation and version sync: kith-email and lukko, and
  `../tosijs-coding-practices/practices/deployment.md` "Tauri desktop apps".
