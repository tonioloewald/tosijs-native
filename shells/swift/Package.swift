// swift-tools-version: 6.0
// The Swift WKWebView shell: the bridge protocol (src/bridge.tjs) implemented in Swift.
import PackageDescription

let package = Package(
    name: "tosijs-native-shell",
    platforms: [.macOS(.v14)],
    targets: [
        .executableTarget(name: "TosijsNativeShell", path: "Sources/TosijsNativeShell")
    ]
)
