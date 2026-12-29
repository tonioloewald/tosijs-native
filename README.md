<!--{ "title": "Overview", "pin": "top", "order": 1 }-->

# tosijs-native

<!-- The doc site plays the animation (tosijs-ui's <tosi-lottie>, which hides what it wraps);
GitHub and npm drop the unknown tag and show the static icon inside it. -->
<p align="center"><tosi-lottie src="/tosi-platform-to-native.json" role="img" aria-label="The tosijs-native owl takes off from a web page in a browser, lands on a chip and stands up, and the view pans back to the clouds it started in" style="width: 160px; height: 160px;"><img alt="The tosijs-native icon: an owl on a chip" src="https://raw.githubusercontent.com/tonioloewald/tosijs-native/main/static/favicon.svg" width="160" height="160" style="max-width: 100%; height: auto;"></tosi-lottie></p>

Build iOS, iPadOS, macOS and Android apps from one web app, one package and one config. The
aim is the App Store, Google Play, Steam and direct download ([PLAN.md](PLAN.md)); what 0.12.0
builds, and what it does not yet, is under Status below. The docs are at
[native.tosijs.net](https://native.tosijs.net/).

- **One codebase.** Your web app is the app: the same HTML, CSS and JavaScript on iOS, iPadOS,
  macOS, Android and the web.
- **Native look and feel.** Liquid Glass on Apple platforms, Material on Android, and the
  platform's own conventions: the status-bar tap, Back, the lock screen, the Settings app.
- **Native features.** Purchases, notifications, location, background audio and the rest,
  through one API that behaves the same in every shell and falls back to the browser on the web.
- **Lightweight.** No browser engine is bundled: each app uses the platform's own web view.
  Zipped (an `.ipa` and an `.apk` are zip files), the examples are 0.32 to 0.36 MB on iOS,
  0.44 to 0.47 MB on macOS and about 0.25 MB on Android (measured 2026-12-14; the radio
  example's own tracks make its Android build 0.7 MB, and an app that sells carries Google Play's
  billing library, about 0.18 MB more). Beyond that, most of an app's size is its own, and
  on Apple platforms mostly its icon: Apple's icon is drawn at every size it asks for, so a
  podcast player built on this, with detailed artwork, is 4.3 MB on iOS, 2 MB of it the icon.

## How it fits together

<p align="center">
  <img alt="How tosijs-native fits together, in three layers. Your native app, one codebase: HTML, CSS and JavaScript in any framework (ours: tjs-lang, tosijs and tosijs-ui web components, with native controls in Glass and Material), calling const native = await createNative(config, nativeBridge()) for products, saves, files, location, media and settings. One bridge, call(method, args) and events, the same in every shell, which a contract suite checks each one against. The platform's own web view: WKWebView (iOS, iPadOS, macOS), Android WebView, WebKitGTK (Linux), and on the web the browser itself (the web fallback). A thin native shell built from your config: Swift (Apple), Kotlin (Android), Tauri and Rust (Linux), closed by default, so only what the config declares exists: purchases, cloud saves, files, sharing, notifications, location (and a route in the background), background audio and the lock screen, background tasks, downloads, settings in the system's own place, reviews and permissions." src="https://raw.githubusercontent.com/tonioloewald/tosijs-native/main/static/architecture.jpg" width="600" style="max-width: 100%; height: auto;">
</p>

Any framework works: the API and the bridge are plain JavaScript, and the page is an ordinary
web app. The examples here use the toolchain we prefer, [tjs-lang](https://github.com/tonioloewald/tjs-lang),
[tosijs](https://tosijs.net) and [tosijs-ui](https://ui.tosijs.net)'s web components, with native
controls (page and top bar, navigation stack, tab bar, list rows) in each platform's look.

<p align="center">
  <img alt="A podcast player's Listen screen on an iPhone in Liquid Glass, light: the large title Listen, the show's artwork on a translucent card, the episode and show names, a Follow button, the progress bar, a round play button, the controls under it, and a floating glass tab bar" src="https://raw.githubusercontent.com/tonioloewald/tosijs-native/main/static/screens/podcast/ios-light-portrait.jpg" width="190" style="max-width: 23%; height: auto;">
  <img alt="The same screen on the iPhone in dark mode" src="https://raw.githubusercontent.com/tonioloewald/tosijs-native/main/static/screens/podcast/ios-dark-portrait.jpg" width="190" style="max-width: 23%; height: auto;">
  <img alt="The same screen on Android in Material, light: a plain title, a flat card, Material's rounded-square play button and its navigation bar" src="https://raw.githubusercontent.com/tonioloewald/tosijs-native/main/static/screens/podcast/android-light-portrait.jpg" width="186" style="max-width: 23%; height: auto;">
  <img alt="The same screen on Android in dark mode" src="https://raw.githubusercontent.com/tonioloewald/tosijs-native/main/static/screens/podcast/android-dark-portrait.jpg" width="186" style="max-width: 23%; height: auto;">
  <br>
  <img alt="The iPhone turned sideways, dark: the title runs up beside the Dynamic Island, the artwork and episode on the left, the controls on the right, the tab bar floating below" src="https://raw.githubusercontent.com/tonioloewald/tosijs-native/main/static/screens/podcast/ios-dark-landscape.jpg" width="390" style="max-width: 49%; height: auto;">
  <img alt="Android turned sideways, light: the same two columns, with the title beside them and the navigation bar along the bottom" src="https://raw.githubusercontent.com/tonioloewald/tosijs-native/main/static/screens/podcast/android-light-landscape.jpg" width="398" style="max-width: 49%; height: auto;">
  <br>
  <img alt="On an iPad upright, light: the player card, then the queue as a list of episodes with their shows and lengths" src="https://raw.githubusercontent.com/tonioloewald/tosijs-native/main/static/screens/podcast/ipad-light-portrait.jpg" width="281" style="max-width: 49%; height: auto;">
  <img alt="On an iPad sideways, dark: the player card across the top, two columns, and the queue below it" src="https://raw.githubusercontent.com/tonioloewald/tosijs-native/main/static/screens/podcast/ipad-dark-landscape.jpg" width="499" style="max-width: 49%; height: auto;">
  <br>
  <em>A podcast player built with tosijs-native: one web app, in Liquid Glass on an iPhone and an iPad and in Material on Android, following the system's light and dark and the way the device is held. Its controls are the package's own (tosijs-native/controls), which examples/catalog shows one by one.</em>
</p>

Status (0.12.0): `tosijs-native build` makes iOS and iPadOS apps (the Simulator, or a phone
with your development profile), Mac apps (ad hoc signed, so they run on your own Mac), and
Android apps (debug-signed, or with your keystore, which adds the `.aab` Google Play takes).
For the App Store, `tosijs-native upload` sends an iOS store build to App Store Connect for
TestFlight and App Review, and an Android bundle to a Google Play testing track
([BUILDING.md](BUILDING.md)); a podcast player built this way is on the App Store, and in
Google Play's internal testing. Its look and native controls are the package's own
(`tosijs-native/look`, `tosijs-native/controls`). It does not yet make Steam, Windows or Linux builds of your
app, nor Mac builds signed for other people. A page follows the system's text size
(`--tosi-text-scale`).
The contract passes in the Swift shell on the Mac and in the iOS Simulator (iPhone and iPad),
and in the Kotlin shell on the Android emulator and a Samsung Galaxy A17; this repository's
Tauri shell passes it on the Mac and on Linux. Apps built with it run on two iPhones, the A17
and the Mac, including a real one, a podcast player. Beyond purchases (the App Store's, and
Google Play's, which no app has sold through yet), achievements and saves,
it covers cloud saves, files, sharing, links, keeping the screen awake, notifications,
permissions, reviews, a background task, background audio, location (including a route recorded
in the background), the app's settings as a schema, reading text past CORS, downloads, and being
asked for something by name (Siri, on an iPhone; CarPlay, in a real car):
[CAPABILITIES.md](CAPABILITIES.md) says how each is designed and where each stands. What is not
fixed yet is listed in [CHANGELOG.md](CHANGELOG.md). The JS side is written in TJS;
[TJS-FINDINGS.md](TJS-FINDINGS.md) records how that is going.

## Starting an app

```sh
bun add tosijs-native
```

Put a `tosijs-native.config.ts` beside your web build (`defineConfig`: the app's id, name, icon
and the capabilities it uses), create the API in the page with
`createNative(config, nativeBridge({ capabilities: config.capabilities }))`, and build:

```sh
bunx tosijs-native doctor                   # what this machine still needs
bunx tosijs-native build --target ios       # or mac, android
bunx tosijs-native run --target android     # build, install and open
```

[BUILDING.md](BUILDING.md) covers the command, signing and devices; `examples/` holds small apps
built this way. The command needs [Bun](https://bun.sh), and Xcode or the Android SDK for those
targets. While working on tosijs-native itself, link it into an app (`bun link` here, then
`bun link tosijs-native` there) rather than installing it from a folder: a `file:` dependency is
a copy, and the command refuses to build from a stale one.

## Licence

Code is [Apache-2.0](LICENSE). Documentation, images, icons, models and other content,
including the code samples in the docs, are [CC0 1.0](LICENSE-CONTENT): public domain,
no attribution needed. Third-party material keeps its own licence (see the
acknowledgements). What you make with it is yours.
