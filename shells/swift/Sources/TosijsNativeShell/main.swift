// The Swift shell for macOS: the bridge protocol (src/bridge.tjs) implemented in Swift, over
// a WKWebView. It is the Tauri shell (shells/tauri/src/lib.rs) method for method, so the
// two can be compared and swapped.
//
// One script message handler with a reply, `tosijsNative`, carries every call; src/swift.tjs
// is its JS half. The page is served from a custom scheme (tosijs://app/) rather than
// file://, so ES modules load with a real origin. State is the same JSON file, in the same
// place, as the Tauri shell's, so swapping shells keeps the player's saves. All of that is
// in TosijsNativeCore, shared with the iOS app; this file is the window and what only
// AppKit can do (`MacPlatform`).
//
// `debug.*` methods exist only in debug builds, as in the Tauri shell.

import AppKit
import TosijsNativeCore
import WebKit

final class AppDelegate: NSObject, NSApplicationDelegate {
    func applicationShouldTerminateAfterLastWindowClosed(_ app: NSApplication) -> Bool { true }
}

@MainActor
final class MacPlatform: NSObject, Platform, @MainActor NSSharingServicePickerDelegate {
    weak var view: NSView?
    private var awake: NSObjectProtocol?
    private var sharing: CheckedContinuation<String, Never>?

    func keepAwake(_ on: Bool) -> Bool {
        if on, awake == nil {
            // Shows in `pmset -g assertions` as PreventUserIdleDisplaySleep for this app.
            awake = ProcessInfo.processInfo.beginActivity(
                options: [.idleDisplaySleepDisabled, .userInitiated],
                reason: "tosijs-native: the app asked for the screen to stay on")
        } else if !on, let activity = awake {
            ProcessInfo.processInfo.endActivity(activity)
            awake = nil
        }
        return awake != nil
    }

    func open(_ url: URL) async -> Bool {
        NSWorkspace.shared.open(url)
    }

    func share(title: String?, items: [Any]) async -> String {
        guard let view, sharing == nil else { return "unavailable" }
        return await withCheckedContinuation { continuation in
            sharing = continuation
            let picker = NSSharingServicePicker(items: items)
            picker.delegate = self
            // The page has no source view, so the menu opens from the middle of the window.
            picker.show(
                relativeTo: NSRect(x: view.bounds.midX, y: view.bounds.midY, width: 1, height: 1),
                of: view, preferredEdge: .minY)
        }
    }

    // nil means the player dismissed the menu. A chosen service has been handed the items;
    // whether its own sheet is then completed is that service's business.
    func sharingServicePicker(_ picker: NSSharingServicePicker, didChoose service: NSSharingService?) {
        sharing?.resume(returning: service == nil ? "cancelled" : "shared")
        sharing = nil
    }

    func holdAwake() -> (@MainActor () -> Void)? {
        // Keeps App Nap and sudden termination off while the page saves.
        let activity = ProcessInfo.processInfo.beginActivity(
            options: [.userInitiated, .suddenTerminationDisabled, .automaticTerminationDisabled],
            reason: "tosijs-native: finishing a save")
        return { ProcessInfo.processInfo.endActivity(activity) }
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)

let platform = MacPlatform()
let bridge = Bridge(platform: platform)
let window = NSWindow(
    contentRect: NSRect(x: 0, y: 0, width: 800, height: 600),
    styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
window.title = "tosijs-native hello"
let webView = makeWebView(bridge: bridge)
webView.frame = window.contentView!.bounds
webView.autoresizingMask = [.width, .height]
window.contentView = webView
platform.view = webView
window.center()
window.makeKeyAndOrderFront(nil)

// Sleep and wake, which the web view does not report on its own.
let workspace = NSWorkspace.shared.notificationCenter
let observers = [
    workspace.addObserver(forName: NSWorkspace.willSleepNotification, object: nil, queue: .main) { _ in
        MainActor.assumeIsolated { bridge.pause() }
    },
    workspace.addObserver(forName: NSWorkspace.didWakeNotification, object: nil, queue: .main) { _ in
        MainActor.assumeIsolated { bridge.resume() }
    },
]
_ = observers

app.activate()
app.run()
