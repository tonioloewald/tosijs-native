# Changelog

All notable changes to tosijs-native. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[semantic versioning](https://semver.org/) (before 1.0, a minor version may change the API).

## [0.5.0-rc.0] - 2026-12-04

A release candidate, published under npm's `next` tag while its pre-release review is dealt
with; 0.5.0 follows it. The first release on npm: one API, one config and one contract suite for shipping a tosijs web
build as an iOS, iPadOS, macOS and Android app (and to the web, where the same API falls back to
the browser). Verified on real devices: two iPhones, a Samsung Galaxy A17 and a Mac, with a real
app (a podcast player) built on it.

### Added

- **The API** (`createNative(config, bridge)`, `nativeBridge()`), the same over every shell and
  the web fallback: purchases with entitlements, achievements, saves with a synchronous cache
  and a stated durability, and a pause/resume pair that strictly alternates. On iOS and macOS
  the shell holds the app awake after a pause until the page has saved; elsewhere, save as you
  go.
- **Capabilities, declared in the config or absent**: cloud saves, files (the app's own
  folder), sharing, opening links, keeping the screen awake, local notifications, permissions
  (with `permissions.settings` to open the system's page for one), reviews, one background
  task, background audio (Now Playing, the lock screen, media keys, audio interruptions),
  location (in use, and a route recorded in the background; `off` while the device's location
  is switched off), the app's settings as a schema (shown in the iOS Settings app, behind
  Android's App info gear and the Mac's Settings…), `net.text` (text a page may not read
  itself), and downloads (files fetched to disk and served back with byte ranges).
- **One Content-Security-Policy** made from the config's `network` and served by every shell;
  what a hostile page could abuse (links, file names, download addresses) is checked again
  natively.
- **Events**: `native.on('pause' | 'resume' | 'scrollToTop')`; `scrollToTop` is an iPhone's
  status-bar tap, which the web view cannot deliver to a page that scrolls itself.
- **Shells**: Swift (WKWebView) for iOS, iPadOS and macOS; Kotlin for Android; Tauri for Linux
  and as a comparison on macOS. Each passes the contract suite in its own web view.
- **The contract suite** (`tosijs-native/contract`), with no test-runner dependency so it runs
  inside a shell, and teeth tests proving it fails on broken bridges.
- **The `tosijs-native` command**: `build`, `run` and `doctor` for `--target ios | mac |
  android`, from an app's own `tosijs-native.config.ts`: icons (macOS 26 layered icons and
  Android adaptive ones), orientation, the launch screen and the settings bundle included.
  It refuses to build from a stale copy of a `file:` dependency and says how to link it.
- **Docs**: PLAN.md, CAPABILITIES.md, BUILDING.md, SHELLS.md, and TJS-FINDINGS.md (the JS side
  is written in TJS, tjs-lang's typed JavaScript; this package is part of tjs-lang's tests).

### Not fixed in this release

Decided, with where each is tracked (numbers are this project's task board):

- Not built yet: anything a store takes (App Store and Mac App Store builds, an Android App
  Bundle), Steam, Windows and Linux builds of an app, and Mac builds signed and notarised for
  other people. The command builds for the Simulator, your own devices and your own Mac.
- Android: the shell does not hold the app while the page saves after a pause (#4765); save
  as you go there.

- Android: every app's manifest declares the location service, even an app that does not
  declare location (#4743). Deferred to 0.5.x: harmless at run time, but Google Play may ask
  about it; fix before a Play submission of an app without location.
- `<input type=file>` does nothing in the Kotlin shell and cancels at once in the Mac shell
  (#4513). Deferred: use the `files` capability or `share` meanwhile.
- The Kotlin shell logs a script error at page load (#4730); nothing fails because of it.
- Tauri: `net.text` answers `unavailable` (#4727); the Tauri shell is not one the command builds.
- A looping sound's contract case is flaky on the Mac and Tauri, and skipped on Android
  (#4731, #4570, #4304).

## [0.1.0] - 2026-11

Demo binaries only, not published to npm: hello world in the Tauri and Swift shells, signed
and notarised for the Mac, and an arm64 `.deb` for Linux (`release/0.1.0/`).
