<!--{ "title": "Overview", "pin": "top", "order": 1 }-->

# tosijs-native

<p align="center"><img alt="The tosijs-native icon: an owl on a chip" src="static/favicon.svg" width="160" height="160"></p>

Ship a tosijs web build to the App Store, Steam and direct download from one package and one config. See [PLAN.md](PLAN.md).

Status: the contract (`createNative`, the bridge protocol, `defineConfig`) and the web fallback exist and pass the contract suite. Hello world runs natively on macOS (Swift and Tauri), iOS and iPadOS (Swift, in the Simulator), Android (Kotlin, in the emulator) and Linux arm64 (Tauri), passing the contract in each shell's own web view; [SHELLS.md](SHELLS.md) compares them. Beyond purchases, achievements and saves, the contract covers cloud saves, a files folder, sharing, opening links, keeping the screen awake, notifications, device permissions, the network, reviews, a background task, background audio, location (in use, and a route recorded in the background), the app's settings (declared as a schema, shown in the iOS Settings app, behind Android's App info gear and the Mac's Settings…), and a pause that holds the app until the game has saved: [CAPABILITIES.md](CAPABILITIES.md) says how each is designed and where each stands. `tosijs-native build` makes the iOS, macOS and Android apps from an app's own config, orientation and launch screen included: [BUILDING.md](BUILDING.md). On a real device so far: the contract passes in the Kotlin shell on a Samsung Galaxy A17 (62 passed, 7 skipped, as on the emulator), and the examples install and open there and on two iPhones (14 Pro and 17 Pro Max); the contract has not yet run on an iPhone. The JS side is written in native TJS as an experiment; [TJS-FINDINGS.md](TJS-FINDINGS.md) records how that is going.

## Licence

Code is [Apache-2.0](LICENSE). Documentation, images, icons, models and other content,
including the code samples in the docs, are [CC0 1.0](LICENSE-CONTENT): public domain,
no attribution needed. Third-party material keeps its own licence (see the
acknowledgements). What you make with it is yours.
