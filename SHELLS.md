<!--{ "pin": "top", "order": 4 }-->

# Shells

Three shells implement the bridge protocol: **Swift** (macOS, iOS, iPadOS), **Kotlin**
(Android) and **Tauri** (the desktop: macOS, Linux, Windows to come). Each passes the same
contract suite in its own web view, and each is also checked for being closed in: a frame
inside the page gets no bridge, the page cannot reach the network, and the window cannot be
sent to another site. `CAPABILITIES.md` has the table of what each can do.

| | Swift | Kotlin | Tauri |
|---|---|---|---|
| contract in its web view | macOS and iOS, see `CAPABILITIES.md` | Android 16 emulator, and a Samsung Galaxy A17 | macOS, and Linux in a container |
| release build of the hello app | 336 KB plus icons | 367 KB | 5.4 MB plus icons (macOS), 7.9 MB (Android) |
| clean debug build | 3.6 s | 6 s | about 34 s |
| native code, ours | Swift, shared by both Apple apps | Kotlin | Rust |
| JS half | `src/swift.tjs` | the same file, unchanged | `src/tauri.tjs` |

The first comparison, Tauri against Swift on the Mac, is below as it was measured; the
sections after it say what each later platform taught.

## Tauri and Swift, compared on macOS

Both shells load the same hello page (`shells/hello`), answer the same bridge protocol
natively, and pass the same contract suite *inside their own web view*. Both run the same
system WKWebView on macOS. Measured 2026-10-31 on an arm64 Mac (macOS 26.5, Xcode 26.6,
Rust 1.93, Tauri 2.12).

| | Tauri (`shells/tauri`) | Swift (`shells/swift`) |
|---|---|---|
| contract in its web view | 12 passed, 5 skipped, 0 failed | 12 passed, 5 skipped, 0 failed |
| contract has teeth | breaking `store.keys` fails that case | the same |
| release `.app` | 5.4 MB (8.0 MB with the icons) | **336 KB** (2.9 MB with the icons) |
| first build, from clean | ~34 s (debug), longer for release | **3.6 s** (release) |
| no-op rebuild | 0.55 s | 0.61 s |
| launch to contract report | 0.35 s | 0.33 s |
| shell code | 150 lines of Rust, plus 55 of config | 196 lines of Swift, plus 11 of package |
| JS half | `src/tauri.tjs`, 35 lines | `src/swift.tjs`, 42 lines |
| `.app` bundling, signing, notarisation, DMG, updater | built in (`tauri build`) | ours to write (`bin/mac.ts` does bundle + ad hoc sign only) |
| reaches | macOS, Windows, Linux, iOS, Android | macOS, iOS, iPadOS, visionOS |

Commands: `bun run contract:tauri`, `bun run contract:swift`, `bun run app:swift`.

## Surprises

- **The Swift shell needed a custom URL scheme.** ES modules don't load from `file://`, so
  it serves the page at `tosijs://app/` (a `WKURLSchemeHandler`, about 30 lines). Tauri
  does this for free.
- **Swift 6's strict concurrency was no trouble.** Marking the bridge `@MainActor` was
  enough, with no warnings. `WKScriptMessageHandlerWithReply` gives each call a
  promise-shaped reply, so the JS half is as thin as Tauri's `invoke`.
- **Minimum macOS 14** for the Swift shell, because of `NSApplication.activate()` and
  `isInspectable`. `#available` checks would lower it if that ever matters. Tauri's
  default is 10.13.
- **Both shells share one save file**, the same JSON at the same path under
  `~/Library/Application Support/net.tosijs.native-hello/`. Swapping shells keeps a
  player's saves, which is what "a shell is a config change" should mean.
- **The layered macOS 26 icon costs 2.2 MB** (`Assets.car`, mostly pre-rendered fallback
  images `actool` always includes), plus 0.4 MB of legacy `.icns`, in either shell. For
  the Swift shell that is most of the app.
- **Size is the big difference.** Tauri's 5.4 MB is mostly the Rust runtime and Tauri
  itself. Neither shell bundles a browser.

## iOS and iPadOS

The Swift shell runs on iOS with the same core (`TosijsNativeCore`): its own code is a
33-line scene delegate (`shells/swift/ios/main.swift`). One universal build passes the
contract on the iPhone 17 and iPad (A16) Simulators, 12 passed, 5 skipped, 0 failed, and
the layered icon shows on the home screen. Tauri's iOS target hasn't been tried; spike 3
compares the two on a StoreKit purchase. Device builds are signed with a team development
profile (`tosijs-native build --target ios --device`, BUILDING.md); the examples run on two
iPhones.

## Android: Kotlin

The Android shell is `shells/kotlin`, a plain Kotlin WebView app with no Rust and no
generated project (`bun run android`, `bun run contract:android`). A spike
built this and Tauri-with-a-Kotlin-plugin side by side with the same features: 81 KB against
7.9 MB for a bare release build, 9.6 s against 38 s to build, and every feature one hop from
JS to Kotlin instead of through Rust and back (`spikes/android.md`). It keeps the Tauri
app's package and save file, so it installs over it and keeps a player's saves.

- The page reaches it through `webkit.messageHandlers.tosijsNative`, supplied by a small
  script at document start, so the Swift shell's JS half runs unchanged.
- The manifest has no permissions unless the config declares something that needs one, and
  backup is off unless `cloudSaves` is declared (then only the save file is backed up).
- `debug.*` exists only in the debug source set; a release build has none of it.
- The contract report outgrew one logcat entry (about 4,000 bytes), so a long report is
  sent in numbered parts and joined by the runner.

## Android: Tauri (the first attempt, superseded)

Kept as the comparison (`bun run android:tauri`, `bun run contract:android:tauri`). It still
answers the whole protocol (41 cases pass), but it is **not closed in**: `window.open`
returns a window, and the frame check gets no answer. The Kotlin shell passes both. Nothing
should ship from this one.

The Tauri shell runs on Android from the same Rust (`src/lib.rs`, shared with the desktop
binary). The arm64 debug build passes the contract on an Android 16 emulator, 14 passed,
5 skipped, 0 failed (`bun run contract:android:tauri`; `contract:android` is the Kotlin
shell's). Notes from getting there:

- **The app gets no environment and no stdout.** Contract mode is a marker file in the
  app's data directory, written with `adb shell run-as` (debug builds only), and the
  report goes to logcat through `__android_log_write`.
- **Gradle calls back into the Tauri CLI** with whatever command first ran `tauri android
  init`. Run by its bin path, that became `node tauri`, which fails; run as `bun run
  tauri`, it's `bun tauri`, which works. Hence the `tauri` package script.
- **The adaptive icon is built from the layers**, not the full-bleed square: the launcher
  masks off the outer third, so the chip and owl are scaled into the safe zone over the
  background layer (`bin/icons.ts`).
- **Android 15+ draws edge to edge**, so the page pads by `env(safe-area-inset-*)`
  (`viewport-fit=cover`), or its title sits under the status bar.
- **macOS-only resources live in `tauri.macos.conf.json`.** In `tauri.conf.json`, the
  2.3 MB `Assets.car` shipped inside the APK too. Tauri copies resources into
  `gen/android/app/src/main/assets` and never removes a stale one, so after moving one,
  delete `gen/android` and let the build regenerate it.
- The debug APK's native library is 112 MB of unstripped debug symbols; a release build
  will be a fraction of that. Signing for Play is part of the billing spike.

## What the capabilities work taught

- **A background task does not keep a WKWebView page running; a pending call to the page
  does.** The Swift shell's pause hold is a `callAsyncJavaScript` awaiting the page, on
  backgrounding (iOS), on quit and before sleep (macOS). The Simulator suspends the app but
  never the page, so it cannot show the difference.
- **Each web view had to be closed in by hand.** WKWebView and Android's WebView both let a
  plain link replace the app in its own window, and Tauri allows navigation by default;
  WKWebView answers every frame's bridge call unless the shell checks the origin; wry grants
  the camera and microphone on macOS when nobody answers.
- **A synchronous bridge command stalls every other call while a system sheet is open**
  (17.5 s behind a share chooser on Android). The Swift and Kotlin bridges are asynchronous;
  the Tauri one is still synchronous, which is harmless only while it shows no sheets.
- **Tauri allows no `.` in an event name**, so `store.changed` travels as
  `tosijs-native:store-changed`, and it rejects with a bare string, which its JS half turns
  into an `Error`.
- **`SetThreadExecutionState` on Windows belongs to one thread**, which the Tauri shell's
  keep-awake will have to respect when Windows is built.

## Recommendation

The contract suite makes this a per-target choice rather than a project-wide one.

- **Mac: Swift**, which `tosijs-native build --target mac` makes: one shell with iOS, and about
  16× smaller than Tauri's. The cost is owning the bundle, sign and notarise steps:
  `bin/mac.ts` builds and ad hoc signs, and signing and notarising for other people is
  `bun run release`'s, in this repository only, for now.
- **Windows, Linux: Tauri** stays the plan. It does signing, installers and updates already,
  kith-email and lukko are prior art, and one Rust shell covers both. Neither is built for an
  app yet (#4245).
- **App Store targets (iOS, Mac App Store, visionOS): Swift.** Spike 3 decided it:
  StoreKit 2 is a Swift API, the whole integration is one file of ours, and its purchase
  path can be tested with no person (`spikes/storekit.md`).
- **Android: Kotlin**, for the same reason Swift suits Apple platforms. visionOS can show this web view in a window. An
  immersive space is native RealityKit, which only the Swift shell could add beside it.
