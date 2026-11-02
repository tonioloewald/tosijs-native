# Shells: Tauri and Swift, compared on macOS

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
| `.app` bundling, signing, notarisation, DMG, updater | built in (`tauri build`) | ours to write (`bin/swift-app.ts` does bundle + ad hoc sign only) |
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
compares the two on a StoreKit purchase. A device build waits on the Apple Developer
account (signing and a provisioning profile).

## Recommendation

The contract suite makes this a per-target choice rather than a project-wide one.

- **Mac direct, Windows, Linux: Tauri stays the default.** It does signing, notarisation,
  installers and updates already, kith-email and lukko are prior art, and one Rust shell
  covers all three OSs.
- **Mac direct: Swift is an option.** Offer it when size matters: it is about 16× smaller,
  for the cost of owning the bundle, sign and notarise steps (`bin/swift-app.ts` is the
  start of that).
- **App Store targets (iOS, Mac App Store, visionOS): Swift is the stronger candidate.**
  StoreKit 2 is a Swift API, so purchases need no plugin layer, and the same message
  handler and scheme handler run unchanged on iOS. Spike 3 (one sandbox purchase and one
  restore, in each shell) decides it. visionOS can show this web view in a window. An
  immersive space is native RealityKit, which only the Swift shell could add beside it.
