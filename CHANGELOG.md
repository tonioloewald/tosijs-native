# Changelog

All notable changes to tosijs-native. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[semantic versioning](https://semver.org/) (before 1.0, a minor version may change the API).

## [Unreleased]

### Added

- **`native.prices()`**: each of the config's products the store serves, its price in the
  store's own words (StoreKit 2's `displayPrice`, localized, with its currency) and how often a
  subscription renews (`day`, `week`, `month`, `year`; `null` for a one-time product), asked
  afresh each time, for the app to show before it sells (App Review asks a subscription's price
  and period in the app before it is bought). `{}` where there is no store (the web, Tauri,
  Android until Play Billing); a product the store doesn't know is left out, as is a subscription
  renewing at a period with no word (three or six months). Bridge method `products.prices`;
  `PRICE_PERIODS`. A contract case (a harness's `store`: the local test store prices the
  config's products) with teeth.

- **Android App Links**: with `appLinks`, the Kotlin shell's build gives its main activity a
  verified intent filter (`autoVerify`, https, each declared domain, each path and what is below
  it), the activity hands the shell the link that launched the app and each one opened while it
  runs, and the shell holds each to the config with the same `allowedAppLink` rule as the other
  shells: `appLinks.initial()` answers the launch link once, `onAppLink` hears the rest, and
  `can('appLinks')` is true where the build has the filter. `assetLinks(config, fingerprints)`
  (exported) makes the site's `/.well-known/assetlinks.json`: the app's package and each SHA-256
  certificate fingerprint (Play's app signing key for an app from Google Play). A debug-only
  `debug.appLink` in the Kotlin shell, so the app links contract cases run there.

- **`backgroundAudio: 'speech'`**, for a podcast or an audiobook: the system pauses the shell's
  player for a short spoken prompt (Siri, directions) and resumes it after, instead of playing it
  on quieter as it does music. iOS's spoken-audio session mode; on Android speech content, with
  `setWillPauseWhenDucked`, paused on a duck. Any other value of `backgroundAudio` than `true`
  or `'speech'` is a config problem.

- **The shell's own audio player** (`native.media.audio()`, with `backgroundAudio`): an object
  shaped like an audio element (`src`, `currentTime`, `duration`, `paused`, `ended`, `seeking`,
  `readyState`, `playbackRate`, `volume`, `error`, `play()`, `pause()`, `load()` and the events a
  player listens for), played by AVPlayer in the Swift shell (iPhone, iPad, Mac) and an `Audio`
  element elsewhere, so a player written for `<audio>` runs on either. Played by the shell, the
  app holds the audio session and stays the system's Now Playing app through a pause (a
  headset's play went to another app while WebKit played it); the system's play and pause act on
  it at once and still reach `onCommand`; the lock screen's position and speed come from the
  player; the volume can be faded. Sources: an address `network` allows (redirects checked
  where it allows less than all of https), the app's own files, a download's `src` (played from
  the file). An iOS page with `backgroundAudio` is throttled, not suspended, in the background,
  so it hears the player there. New bridge methods `playback.*` and event `playback`; `info`
  says `playback: 'native'`; the Tauri shell answers `unavailable` (the page plays). A contract
  case, with teeth.

- **The Kotlin shell's own audio player**: `native.media.audio()` on Android is the platform's
  MediaPlayer (no library), behind the same `playback.*` contract and events as the Swift
  shell's: the app's audio focus (another app taking it pauses the player and tells the page as
  the system's pause; given back after a transient loss it plays on; asked to duck, quieter), a
  partial wake lock and a stream's Wi-Fi lock (the manifest asks for `WAKE_LOCK` with
  `backgroundAudio`), the MediaSession's buttons acting on it at once and still reaching
  `onCommand` (one `Media.press` path, which the harness's `debug.media` goes through too), the
  session's position and speed from the player, and the mediaPlayback service kept while it
  plays. `bin/media-android.ts` now plays the radio example on it: 90 s behind the activity it
  plays a track through and starts the next, and the system's pause pauses it.

- **Downloads in the Kotlin shell** (`downloads`, `unavailable` there before): the same contract
  as the Swift shell's, files in the app's private files (never backed up), every redirect
  checked, byte ranges with the whole size from the Content-Range, a sidecar each, and served to
  the page with byte ranges at an origin of their own, `https://downloads.tosijs.invalid` (a host
  that never resolves, answered by the shell: Android's web view will not fetch from a scheme of
  the app's own), with a policy that runs nothing, unsniffed; the page's policy lists it for
  media, images and fetch beside `tosijs://downloads`.

- **Private files** (`files: 'private'`): the app's own data, never shown to the player, beside
  `files: true`, a folder they can find. On iOS no Files-app keys (the app's Documents, not
  shown); with `cloudFiles`, the files are in the iCloud container's Data folder, outside
  Documents, which iCloud Drive never lists, and the build writes no `NSUbiquitousContainers`,
  so the player's devices share them with nothing shown. On the Mac, the private folder from the
  start, with no Documents prompt. Android, Tauri and the web were private already.
  `files.info()` says so (`visible: false`). Any other value of `files` is a config problem. A
  contract case, with teeth.

- **Files in iCloud Drive** (`cloudFiles`): with `files`, the app's folder is its iCloud
  container's Documents on an iPhone or iPad signed in to iCloud, so the player's devices share
  it with nothing to sign in to, and the Files app shows it under iCloud Drive with the app's
  name. Elsewhere, or signed out, it is the device's folder, and `files.info()` says which
  (`kind: 'icloud'` and `synced`, answered for the first time). The device's files move in the
  first time; a file another device wrote is fetched, and a read waits for it rather than
  answering that it isn't there; reads and writes are coordinated with iCloud, and two devices'
  versions are settled by keeping the current one (an app keeping data there merges what it
  reads, as `files.changed` already invites). The iOS build writes the iCloud container
  entitlements (`iCloud.<app id>`, CloudDocuments) and `NSUbiquitousContainers`, refusing a
  signing profile that lacks them. The container must exist on the developer account first
  (signing cannot make it, unlike Associated Domains): `upload` says so when Xcode refuses
  for want of it. A contract case, with teeth. The Mac keeps its own folder for
  now.
- **Links that open the app** (#4935): `appLinks: { domains, paths }` in the config claims links
  to the app's own site, which open the app where it is installed (Universal Links on iOS) and
  the site where it is not. `native.appLinks.initial()` answers the link that launched the app,
  once, and `native.onAppLink(listener)` hears each one opened while it runs; only a link the
  config claims reaches the page, checked by the API and again by the shell with one plain
  string rule (`allowedAppLink`, exported). The iOS build writes the Associated Domains
  entitlement (`applinks:<domain>`) into device, store and debug Simulator builds, and refuses
  a signing profile that does not grant it; `appSiteAssociation(config, team)` makes the
  apple-app-site-association file for the site's build to serve. The Swift shell takes a link
  from the iOS scene and the Mac's app delegate (a Mac reports `appLinks` only when signed with
  the entitlement, which bin/mac.ts does not write); Kotlin and Tauri answer
  `appLinks.initial` with `{ url: null }` until Android's App Links are built; on the web the
  page's own address is the launch link. New protocol method `appLinks.initial` and event
  `appLink`, a debug-only `debug.appLink` in the Swift shell, and four contract cases, each
  with a teeth test.

- **`debug.cue`** (debug builds, Swift shell): the page prints one line to the app's stdout and
  runs on, so a script outside can act at the right moment (an app's store screenshots, staged by
  the page and taken with `simctl io screenshot`).
- **The App Store, for iOS.** `tosijs-native build --target ios --store --team <id>` makes an
  archive for App Store Connect (`native/ios-store/<Name>.xcarchive`), and `tosijs-native upload
  --target ios --team <id>` makes a new one and has Xcode sign it with the team's distribution
  certificate and upload it, in the Apple account Xcode is signed in to. `--internal` keeps the
  build to internal TestFlight testing: App Store Connect will not take it to App Review. Each
  store build's number is the moment it was built (UTC), so no upload repeats one.
- `usesNonExemptEncryption` in the config: App Store Connect's export-compliance question,
  answered once instead of for every build.
- **Subscriptions, and purchases an account carries** (#4724). A product can be an
  auto-renewing subscription (`subscription: { group, period }`), owned while it is paid for;
  its lapsing reaches the page as `owned` (StoreKit's subscription status updates).
  `purchase(id, { account })` hands the app's own account for the player (a UUID) to the store
  as `appAccountToken`, and returns `proof`, the store's signed transaction (StoreKit 2's JWS),
  for the app's server to verify. `proofs()` gives one for each product owned, and
  `entitlements.grant(ids)` adds what the app's server says the account holds, so a purchase
  made on one platform is owned on the others. Every shell checks a purchase's account by one
  rule (`products.purchase` refuses one that is not a UUID) and answers the new
  `products.proofs`; the debug test store carries subscription groups. Five contract cases,
  each with a teeth test.

### Changed

- Built with tjs-lang 0.14.4 (from 0.14.1), which fixes five of the findings this project filed
  (TJS-FINDINGS.md 32, 34 to 37): a name never declared is reported, a build-time flag folds
  away, and `tjs check --preload` runs examples whose imports need a DOM.
- Every iOS build carries what App Store Connect checks of an upload: the toolchain's keys
  (DTPlatformName and the rest, as Xcode writes them), a privacy manifest for the APIs the
  shell uses that Apple asks a reason for (UserDefaults, file dates), and
  `UIRequiredDeviceCapabilities`.
- An iOS app is built without the location code unless its config declares `location`, and
  without the camera and microphone's unless it declares one of them: App Store Connect reads
  the binary and asks a reason of an app that can make the request, even one that never does.
- A phone build refuses a profile whose App ID prefix is not the team's (as Xcode's team
  wildcard profile can be): a store build is always under the team's prefix, and a phone
  will not install it over an app whose application-identifier differs, so a tester's
  TestFlight install failed and left the old build. `--legacy-prefix` allows it, for an app
  that will never come from a store.

### Fixed

- **Downloads are no longer kept in the caches**, which iOS (and macOS) empty without a word when
  space runs short: an episode kept for offline could be gone when it was needed. The Swift shell
  keeps them in Application Support, excluded from backup (Apple's place for what people expect
  offline), and moves those already kept there once.
- **An address with no path** (`https://feed.20k.org`) is read as the same address with `/`,
  which is what HTTP sends: `net.text`, downloads, `openExternal` and media artwork used to refuse
  it as not written in full, so such a podcast feed could not be followed. The shells still get
  only addresses written in full.

- **Android:** a file input opened nothing: WebView shows no chooser unless the app supplies
  one. The shell now opens the system's document picker (filtered by the input's types only
  for images, audio and video, whose types Android knows; otherwise every file), and backing
  out of it is the input's `cancel`.
- **iOS:** a file input with no `accept`, or one naming images or video, offered Take Photo,
  which crashes an app that does not declare camera (WebKit bug 236981). Without camera, such
  an input is opened for any file, from Files, where images can still be picked.

## [0.5.0] - 2026-12-04

The first release on npm: one API, one config and one contract suite for making an iOS, iPadOS,
macOS and Android app of a web app (and for the web, where the same API falls back to the
browser). Verified on real devices: two iPhones, a Samsung Galaxy A17 and a Mac, with a real app
(a podcast player) built on it.

### Fixed since 0.5.0-rc.0

0.5.0-rc.0 is affected by every item here: upgrade.

- **Security (iOS, macOS):** downloads were served at the page's own origin with whatever type
  their host sent and no policy, so a hostile host's file could be framed, navigate the app to
  itself and reach the bridge. They are now served from an origin of their own
  (`tosijs://downloads`), never navigable, with a policy that runs nothing, no sniffing, and only
  as audio, video or an image.
- **Security (iOS, macOS, Android):** `net.text` and downloads followed redirects to hosts the
  config's `network` forbids, and only then refused them; each hop is now checked before it is
  followed. Swift's `net.text` read a whole answer before its 25 MB limit and timed out only when
  idle; it now stops at 25 MB as it reads and takes 30 s at most, as Android's now does too.
- **Security (macOS):** every tosijs-native app on a Mac shared one downloads folder; each has its
  own now.
- `tosijs-native build --target android` crashed on an Android SDK without an NDK (Android
  Studio's default), while `doctor` said the machine was ready.
- Saves: a write made while a change from another device was being read back could be lost from
  the synchronous cache.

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

## [0.5.0-rc.0] - 2026-12-04

The release candidate of 0.5.0, published to npm while its pre-release review was dealt with.
Superseded by 0.5.0, which fixes what is listed there.

## [0.1.0] - 2026-11

Demo binaries only, not published to npm: hello world in the Tauri and Swift shells, signed
and notarised for the Mac, and an arm64 `.deb` for Linux (`release/0.1.0/`).
