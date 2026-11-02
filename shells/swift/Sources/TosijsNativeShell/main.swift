// The Swift shell for macOS: the bridge protocol (src/bridge.tjs) implemented in Swift, over
// a WKWebView. It is the Tauri shell (shells/tauri/src/main.rs) method for method, so the
// two can be compared and swapped.
//
// One script message handler with a reply, `tosijsNative`, carries every call; src/swift.tjs
// is its JS half. The page is served from a custom scheme (tosijs://app/) rather than
// file://, so ES modules load with a real origin. State is the same JSON file, in the same
// place, as the Tauri shell's, so swapping shells keeps the player's saves. All of that is
// in TosijsNativeCore, shared with the iOS app; this file is only the window.
//
// `debug.*` methods exist only in debug builds, as in the Tauri shell.

import AppKit
import TosijsNativeCore
import WebKit

final class AppDelegate: NSObject, NSApplicationDelegate {
    func applicationShouldTerminateAfterLastWindowClosed(_ app: NSApplication) -> Bool { true }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)

let bridge = Bridge()
let window = NSWindow(
    contentRect: NSRect(x: 0, y: 0, width: 800, height: 600),
    styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
window.title = "tosijs-native hello"
let webView = makeWebView(bridge: bridge)
webView.frame = window.contentView!.bounds
webView.autoresizingMask = [.width, .height]
window.contentView = webView
window.center()
window.makeKeyAndOrderFront(nil)

app.activate()
app.run()
