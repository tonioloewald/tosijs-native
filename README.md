# tosijs-native

Ship a tosijs web build to the App Store, Steam and direct download from one package and one config. See [PLAN.md](PLAN.md).

Status: the contract (`createNative`, the bridge protocol, `defineConfig`) and the web fallback exist and pass the contract suite. Hello world runs natively on macOS (Tauri and Swift), iOS and iPadOS (Swift, in the Simulator) and Linux arm64 (Tauri), passing the contract in each shell's own web view; [SHELLS.md](SHELLS.md) compares them. The JS side is written in native TJS as an experiment; [TJS-FINDINGS.md](TJS-FINDINGS.md) records how that is going.
