# tosijs-native

Ship a tosijs web build to the App Store, Steam and direct download from one package and one config. See [PLAN.md](PLAN.md).

Status: the contract (`createNative`, the bridge protocol, `defineConfig`) and the web fallback exist and pass the contract suite. Hello world runs natively on macOS (Tauri and Swift), iOS and iPadOS (Swift, in the Simulator), Android (Tauri, in the emulator) and Linux arm64 (Tauri), passing the contract in each shell's own web view; [SHELLS.md](SHELLS.md) compares them. The JS side is written in native TJS as an experiment; [TJS-FINDINGS.md](TJS-FINDINGS.md) records how that is going.

## Licence

Code is [Apache-2.0](LICENSE). Documentation, images, icons, models and other content,
including the code samples in the docs, are [CC0 1.0](LICENSE-CONTENT): public domain,
no attribution needed. Third-party material keeps its own licence (see the
acknowledgements). What you make with it is yours.
