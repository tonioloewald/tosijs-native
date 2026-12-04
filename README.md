<!--{ "title": "Overview", "pin": "top", "order": 1 }-->

# tosijs-native

<p align="center"><img alt="The tosijs-native icon: an owl on a chip" src="static/favicon.svg" width="160" height="160"></p>

Ship a tosijs web build to the App Store, Steam and direct download from one package and one config. See [PLAN.md](PLAN.md).

Status (0.5.0): the contract and its web fallback pass in every shell's own web view: Swift
on iOS, iPadOS and macOS, Kotlin on Android, and Tauri on Linux and macOS. It is verified on
real devices (two iPhones, a Samsung Galaxy A17, a Mac) and carries a real app, a podcast
player. Beyond purchases, achievements and saves, it covers cloud saves, files, sharing, links,
keeping the screen awake, notifications, permissions, reviews, a background task, background
audio, location (including a route recorded in the background), the app's settings as a schema,
reading text past CORS, and downloads: [CAPABILITIES.md](CAPABILITIES.md) says how each is
designed and where each stands. What is not fixed yet is listed in [CHANGELOG.md](CHANGELOG.md).
The JS side is written in TJS; [TJS-FINDINGS.md](TJS-FINDINGS.md) records how that is going.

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
