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
import StoreKit
import TosijsNativeCore
import WebKit

final class AppDelegate: NSObject, NSApplicationDelegate {
    var bridge: Bridge?

    func applicationShouldTerminateAfterLastWindowClosed(_ app: NSApplication) -> Bool { true }

    // Quitting: the page pauses first (its listeners run and its saves are written), and
    // the app quits when it answers. The page's half gives up after ten seconds.
    func applicationShouldTerminate(_ app: NSApplication) -> NSApplication.TerminateReply {
        guard let bridge else { return .terminateNow }
        bridge.pause { app.reply(toApplicationShouldTerminate: true) }
        return .terminateLater
    }

    // A Universal Link (appLinks), which reaches a Mac app only when its signature carries the
    // Associated Domains entitlement (a build with a provisioning profile; bin/mac.ts does not
    // write it). The shell takes it only if the config's appLinks claim it (Bridge.appLink).
    func application(
        _ application: NSApplication, continue userActivity: NSUserActivity,
        restorationHandler: @escaping ([any NSUserActivityRestoring]) -> Void
    ) -> Bool {
        guard userActivity.activityType == NSUserActivityTypeBrowsingWeb, let url = userActivity.webpageURL,
              let bridge
        else { return false }
        return bridge.appLink(url)
    }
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

    // The Mac has no sheet for them: the Apple Account's own page, in the App Store app.
    func manageSubscriptions() async throws -> Bool {
        NSWorkspace.shared.open(URL(string: "https://apps.apple.com/account/subscriptions")!)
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
        // Keeps App Nap and sudden termination off while the page pauses. What keeps the
        // page itself running is the shell's pending call to it (Bridge.pause).
        let activity = ProcessInfo.processInfo.beginActivity(
            options: [.userInitiated, .suddenTerminationDisabled, .automaticTerminationDisabled],
            reason: "tosijs-native: finishing a save")
        return { ProcessInfo.processInfo.endActivity(activity) }
    }

    func purchase(_ product: Product, options: Set<Product.PurchaseOption>) async throws -> Product.PurchaseResult {
        // The payment sheet goes over the app's window where the system can put it there.
        if #available(macOS 15.2, *), let window = view?.window {
            return try await product.purchase(confirmIn: window, options: options)
        }
        return try await product.purchase(options: options)
    }

    // Only an app from the Mac App Store has anywhere to be reviewed: one sold directly has
    // no store page, and its prompt would never show. The Mac App Store puts a receipt in
    // every app it installs.
    var reviewable: Bool {
        FileManager.default.fileExists(
            atPath: Bundle.main.bundleURL.appendingPathComponent("Contents/_MASReceipt/receipt").path)
    }

    func requestReview() -> Bool {
        guard let controller = view?.window?.contentViewController else { return false }
        AppStore.requestReview(in: controller)
        return true
    }

    // The task, while the app runs (also hidden or minimised, when WebKit has suspended the
    // page: the pause hold's pending call wakes it). Nothing runs a Mac app's page when the
    // app is not running (spikes/background-apple.md).
    weak var bridge: Bridge?
    private var scheduler: NSBackgroundActivityScheduler?

    func scheduleTask(every: TimeInterval, network: Bool) -> String {
        cancelTask()
        let id = (Bundle.main.bundleIdentifier ?? "net.tosijs.native") + ".task"
        let activity = NSBackgroundActivityScheduler(identifier: id)
        activity.repeats = true
        activity.interval = every
        activity.tolerance = every / 3
        activity.qualityOfService = .utility
        activity.schedule { [weak self] completion in
            DispatchQueue.main.async {
                guard let bridge = self?.bridge, !bridge.taskRanRecently else { return completion(.finished) }
                var finished = false
                let finish = {
                    guard !finished else { return }
                    finished = true
                    bridge.abandonRun()
                    completion(.finished)
                }
                bridge.wake(deadline: Date().addingTimeInterval(60)) { _ in finish() }
                DispatchQueue.main.asyncAfter(deadline: .now() + 60) { finish() }
            }
        }
        scheduler = activity
        return "background"
    }

    func cancelTask() {
        scheduler?.invalidate()
        scheduler = nil
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)

// Before the app finishes launching, so a notification that started it is not lost.
installNotices()
let platform = MacPlatform()
let bridge = Bridge(platform: platform)
platform.bridge = bridge
delegate.bridge = bridge
// The menu bar. The app's menu has Settings… (⌘,) when the config declares settings, which
// asks the page to show them; Edit gives the web view's fields the usual keys for cut, copy,
// paste and undo, which a menu bar without it does not.
@MainActor
final class SettingsTarget: NSObject {
    weak var bridge: Bridge?
    @objc func show() { bridge?.showSettings() }
}
let settingsTarget = SettingsTarget()
settingsTarget.bridge = bridge

@MainActor
func makeMenu() -> NSMenu {
    let name = appName()
    let bar = NSMenu()
    func submenu(_ title: String) -> NSMenu {
        let item = NSMenuItem()
        bar.addItem(item)
        let menu = NSMenu(title: title)
        item.submenu = menu
        return menu
    }
    let appMenu = submenu(name)
    appMenu.addItem(
        withTitle: "About \(name)", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)),
        keyEquivalent: "")
    if bridge.declaresSettings {
        appMenu.addItem(.separator())
        let settings = NSMenuItem(title: "Settings…", action: #selector(SettingsTarget.show), keyEquivalent: ",")
        settings.target = settingsTarget
        appMenu.addItem(settings)
    }
    appMenu.addItem(.separator())
    appMenu.addItem(withTitle: "Hide \(name)", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
    appMenu.addItem(
        withTitle: "Hide Others", action: #selector(NSApplication.hideOtherApplications(_:)), keyEquivalent: "h"
    ).keyEquivalentModifierMask = [.command, .option]
    appMenu.addItem(withTitle: "Show All", action: #selector(NSApplication.unhideAllApplications(_:)), keyEquivalent: "")
    appMenu.addItem(.separator())
    appMenu.addItem(withTitle: "Quit \(name)", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")

    let edit = submenu("Edit")
    edit.addItem(withTitle: "Undo", action: Selector(("undo:")), keyEquivalent: "z")
    edit.addItem(withTitle: "Redo", action: Selector(("redo:")), keyEquivalent: "z").keyEquivalentModifierMask = [
        .command, .shift,
    ]
    edit.addItem(.separator())
    edit.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
    edit.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
    edit.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
    edit.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")

    let windows = submenu("Window")
    windows.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
    windows.addItem(withTitle: "Close", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
    app.windowsMenu = windows
    return bar
}
app.mainMenu = makeMenu()

let window = NSWindow(
    contentRect: NSRect(x: 0, y: 0, width: 800, height: 600),
    styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
window.title = appName()
let webView = makeWebView(bridge: bridge)
// In a view controller, because the App Store's review prompt is presented from one.
let controller = NSViewController()
controller.view = webView
window.contentViewController = controller
window.setContentSize(NSSize(width: 800, height: 600))
platform.view = webView
window.center()
window.makeKeyAndOrderFront(nil)

// Sleep and wake, which the web view does not report on its own. The system waits for
// this handler (up to 30 s) before it sleeps, so the handler stays in the run loop until
// the page has paused, or five seconds at most.
let workspace = NSWorkspace.shared.notificationCenter
let observers = [
    workspace.addObserver(forName: NSWorkspace.willSleepNotification, object: nil, queue: .main) { _ in
        MainActor.assumeIsolated {
            var paused = false
            bridge.pause { paused = true }
            let limit = Date().addingTimeInterval(5)
            while !paused, Date() < limit {
                RunLoop.current.run(mode: .default, before: Date().addingTimeInterval(0.02))
            }
        }
    },
    workspace.addObserver(forName: NSWorkspace.didWakeNotification, object: nil, queue: .main) { _ in
        MainActor.assumeIsolated { bridge.resume() }
    },
    // A Mac app behind another is not paused, but it does not hear of a refund either.
    NotificationCenter.default.addObserver(
        forName: NSApplication.didBecomeActiveNotification, object: nil, queue: .main
    ) { _ in
        MainActor.assumeIsolated { bridge.activated() }
    },
]
_ = observers

app.activate()
app.run()
