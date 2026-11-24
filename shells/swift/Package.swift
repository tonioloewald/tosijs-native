// swift-tools-version: 6.0
// The Swift WKWebView shells: the bridge protocol (src/bridge.tjs) implemented in Swift.
// TosijsNativeCore is shared; the macOS app is TosijsNativeShell. The iOS app (ios/) is
// built by bin/ios.ts, because SwiftPM cannot make an iOS .app.
import PackageDescription

let package = Package(
    name: "tosijs-native-shell",
    platforms: [.macOS(.v14), .iOS(.v17)],
    targets: [
        .target(name: "TosijsNativeCore", path: "Sources/TosijsNativeCore"),
        .executableTarget(
            name: "TosijsNativeShell", dependencies: ["TosijsNativeCore"],
            path: "Sources/TosijsNativeShell"),
        // `swift test`: the cloud save store against a stand-in for iCloud's key-value store.
        .testTarget(
            name: "TosijsNativeCoreTests", dependencies: ["TosijsNativeCore"],
            path: "Tests/TosijsNativeCoreTests"),
    ]
)
