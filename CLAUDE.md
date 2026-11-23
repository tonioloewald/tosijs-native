# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

tosijs-native: one contract (JS API + config + contract tests) for shipping tosijs-ecosystem
web builds to the App Store, Steam and direct download, with per-target shells generated
behind it. **Read `PLAN.md` first.** The contract and its web fallback exist, and hello
world runs natively on macOS (Tauri and Swift, compared in `SHELLS.md`), iOS/iPadOS
(Swift), Android and Linux (Tauri), passing the contract in each shell's web view.

This project follows the shared practices in
[tosijs-coding-practices](../tosijs-coding-practices/README.md). Read its README first and
honour the assumed stack. Work is tracked on the virta board (project `tosijs-native`).

## Written in native TJS (an experiment)

The JS side is `.tjs` (tjs-lang), not TypeScript: the first project to do this from
scratch. Native shells will be Swift (WKWebView) and Rust (Tauri) where those fit.
**Read `../tjs-lang/TJS-SYNTAX.md` before editing a `.tjs` file.** A colon value is an
example, not a type, and `:` on a return is a worked example that `tjs check` runs (use `:!`
for a type-only return).

Whether TJS is viable here is an open question, answered by evidence in
**`TJS-FINDINGS.md`**. When TJS gets in the way, add a finding there (reproduced, with the
exact error) rather than working around it silently. If it proves unviable, the plan is to
switch to Bun + TypeScript and file the findings on tjs-lang. Don't fix tjs-lang or
tosijs-ui from here.

## Commands

```bash
bun test                       # contract suite (web fallback) + config + contract-teeth
bun test src/config.test.ts    # one file
bun run check                  # tjs check src --max-warnings 0: parses, and runs the
                               #   signature/return examples, which bun test does NOT run
bun run typecheck              # build dist/, then tsc a TS consumer (types/consumer.ts)
                               #   against it: the hand-written src/index.d.ts is checked
bun run make                   # site build (tosijs-ui buildSite) + dist/index.js bundle
bun run start                  # dev server, port 8046
bun run format                 # prettier on .ts only (prettier can't parse .tjs; never .md)
bun run contract:tauri         # the contract suite inside the Tauri shell's own web view
bun run contract:swift         # ... inside the Swift WKWebView shell's
bun run contract:ios           # ... inside the Swift shell on the iOS Simulator
                               #   (SIMULATOR=iPad for an iPad)
bun run ios                    # build, install and open the iOS app in the Simulator
bun run contract:android       # ... inside the Tauri shell on Android (emulator or device)
bun run android                # build, install and open the Android app (boots the
                               #   tosijs-android AVD if nothing is connected)
bun run app:swift              # release .app of the Swift shell (ad hoc signed)
bun run release [--unsigned]   # demo binaries into release/<version>/ + DOWNLOADS.md; runs
                               #   every shell's contract first. Builds only, never publishes
bun run linux contract         # Tauri contract in Linux WebKitGTK (Debian container, arm64)
bun run icons                  # app icons: layered macOS 26 Assets.car from shells/icon/AppIcon.icon
                               #   (Icon Composer), the rest from the square app-icon.svg
bun run linux deb              # arm64 .deb into shells/linux/out/ (needs `container system start`)
```

`check`, `test` and `typecheck` must all pass: they cover different things.

**What only a person can check** (feel on a real device, the app on the Pi, how an icon
reads): don't ask in chat and don't call it verified. Post a test checklist on the dev site
(`tosijs-checklist post checks.json`, then `tosijs-checklist wait --timeout=3600`; see
tosijs-ui's test-checklists docs) and wait on it like CI.

**`src/index.d.ts` is hand-written** (tjs emit can't generate it yet, see TJS-FINDINGS.md).
Change it with the API: `exports.test.ts` fails on a missing or extra export, and
`typecheck` fails when a consumer would notice the drift.

## Architecture

- **`src/bridge.tjs`**: the protocol every shell implements, as data (`BRIDGE_METHODS`,
  `BRIDGE_EVENTS`). A bridge is `call(method, args)` + `on(event, listener)` and moves only
  product ids, achievement ids and strings.
- **`src/native.tjs`**: `createNative(config, bridge)`, the one game-facing API, the same
  over every bridge. Products-to-entitlements mapping, id checks and the synchronous
  entitlement cache live here once, so no shell re-implements them.
- **`src/web.tjs`**: the web fallback bridge. A first-class implementation that must pass
  the same suite as every native shell.
- **Shells** (`shells/tauri` in Rust, `shells/swift` in Swift) implement the protocol method
  for method, with the same save file, and both load `shells/hello`. The Swift bridge lives
  in `TosijsNativeCore`, shared by the macOS app and the iOS app (`shells/swift/ios`, built
  by `bin/ios.ts` with swiftc, since SwiftPM can't make an iOS .app). The Tauri shell is a
  library (`src/lib.rs`) so the desktop binary and the Android app share it; its
  `gen/android` is generated by `tauri android init` and git-ignored (`bin/android.ts`).
  Android has no environment or stdout for the app, so contract mode is a marker file set
  with `adb run-as` and the report comes back through logcat. Each has a JS half
  (`src/tauri.tjs`, `src/swift.tjs`). `nativeBridge()` (`src/shells.tjs`) picks the one the
  page runs in. `debug.*` methods exist only in debug builds; `bin/contract-shell.ts`
  launches a debug shell and reads the report the page hands back via `debug.report`.
- **`src/contract.tjs`**: the contract suite, with **no test-runner dependency**, so it can
  run inside a shell's web view. Cases return `SKIP` when the harness can't support them,
  and are never counted as passed. `contract.test.ts` runs it on the web harness;
  `contract-teeth.test.ts` proves it fails on broken bridges. A new contract case should
  get a teeth test.
- **Build**: `tjs emit` output can't be shipped per-file (it keeps `./x.tjs` imports), so
  `bin/build.ts` bundles `src/index.tjs` with `bin/tjs-build-plugin.ts`. tosijs-ui's
  `libraryBuild` hook calls it. `bunfig.toml` preloads `tjs-lang/bun-plugin` for tests
  and the dev server.
- **Docs**: `/*# … */` blocks in `.tjs` become site pages. TJS's own `/# … #/` blocks are
  not scraped by tosijs-ui. Code fences in doc blocks are `typescript` (display-only),
  because `ts` fences run live and are checked at build.

## Invariants (from PLAN.md)

- **The contract is the product.** A change that only works in one shell is a contract
  change and needs a contract case.
- **Shells are generated from config and owned by this package**, with one escape hatch
  for extra entitlements or custom plugins. Don't add a second.
- **The native bridge is a trust boundary.** Declare it in `releaseDoctor.securityEntries`
  and keep shell permissions closed by default.
- **Per-target shell choices are decided by the spikes in PLAN.md**, not by preference.
- **manta-recon is the first adopter, not the design.** Keep its internals out of the
  contract's shape. Problems in manta-recon get an issue filed there, not a fix from here.
- Prior art for Tauri signing, notarisation and version sync: kith-email and lukko, and
  `../tosijs-coding-practices/practices/deployment.md` "Tauri desktop apps".
