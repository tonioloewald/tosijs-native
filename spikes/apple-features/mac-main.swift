// The macOS app: a small window that never activates (the owner is working on this Mac),
// and the AppKit half of each feature (MacPlatform).

import AppKit
import IOKit.pwr_mgt
import SpikeCore
import WebKit

@MainActor
final class MacPlatform: NSObject, Platform, @preconcurrency NSSharingServicePickerDelegate,
    @preconcurrency NSSharingServiceDelegate
{
    var pending: CheckedContinuation<ShareResult, Never>?
    var picker: NSSharingServicePicker?
    var activity: NSObjectProtocol?
    var assertion: IOPMAssertionID = 0
    var mark: Set<Int> = []

    // MARK: share

    func finish(_ result: ShareResult) {
        guard let pending else { return }
        self.pending = nil
        picker = nil
        pending.resume(returning: result)
    }

    func share(items: [Any], anchor: CGRect?, from webView: WKWebView, options: [String: Any]) async
        -> ShareResult
    {
        guard pending == nil else { return ShareResult("unknown", why: "a share is already open") }
        // Deprecated in macOS 13 but still answers: which services would take these items.
        let services = NSSharingService.sharingServices(forItems: items).map(\.title)
        spikeLog("NATIVE sharingServices(forItems:) \(services)")
        return await withCheckedContinuation { continuation in
            pending = continuation
            let picker = NSSharingServicePicker(items: items)
            picker.delegate = self
            self.picker = picker
            // WKWebView is flipped on macOS, so CSS px map straight to view coordinates.
            let rect = anchor ?? CGRect(x: webView.bounds.midX, y: webView.bounds.midY, width: 1, height: 1)
            let before = Set(windows().map { $0["number"] as? Int ?? 0 })
            if let seconds = options["debugAutoClose"] as? Double {
                Task { @MainActor in
                    try? await Task.sleep(nanoseconds: UInt64(seconds * 1e9))
                    let new = self.windows().filter { !before.contains($0["number"] as? Int ?? 0) }
                    spikeLog("NATIVE new on-screen windows while the picker is up: \(new)")
                    spikeLog("NATIVE NSApp.windows: \(NSApp.windows.map { "\(type(of: $0)) visible=\($0.isVisible)" })")
                    picker.close()
                    spikeLog("NATIVE picker.close() called")
                    try? await Task.sleep(nanoseconds: 3_000_000_000)
                    if self.pending != nil {
                        spikeLog("NATIVE no delegate callback 3 s after close()")
                        self.finish(ShareResult("cancelled", why: "closed by the app; no delegate callback"))
                    }
                }
            }
            spikeLog("NATIVE picker.show flipped=\(webView.isFlipped) rect=\(rect) appActive=\(NSApp.isActive)")
            picker.show(relativeTo: rect, of: webView, preferredEdge: .minY)
            spikeLog("NATIVE picker.show returned")
        }
    }

    func sharingServicePicker(_ picker: NSSharingServicePicker, didChoose service: NSSharingService?) {
        spikeLog("NATIVE picker didChoose \(service?.title ?? "nil")")
        // nil: the player dismissed the menu. Otherwise the outcome comes from the service.
        if service == nil { finish(ShareResult("cancelled")) }
    }

    func sharingServicePicker(
        _ picker: NSSharingServicePicker, delegateFor sharingService: NSSharingService
    ) -> (any NSSharingServiceDelegate)? { self }

    func sharingService(_ service: NSSharingService, didShareItems items: [Any]) {
        spikeLog("NATIVE service didShareItems \(service.title)")
        finish(ShareResult("completed", activity: service.title))
    }

    func sharingService(_ service: NSSharingService, didFailToShareItems items: [Any], error: any Error) {
        spikeLog("NATIVE service didFailToShareItems \(service.title) \(error)")
        finish(ShareResult((error as NSError).code == NSUserCancelledError ? "cancelled" : "unknown", activity: service.title))
    }

    // MARK: open

    func open(_ url: URL) async -> Bool {
        NSWorkspace.shared.open(url)
    }

    // MARK: keep awake

    func setKeepAwake(_ on: Bool, mode: String) -> Bool {
        if mode == "iopm" {
            if on, assertion == 0 {
                var id: IOPMAssertionID = 0
                let result = IOPMAssertionCreateWithName(
                    kIOPMAssertionTypePreventUserIdleDisplaySleep as CFString,
                    IOPMAssertionLevel(kIOPMAssertionLevelOn), "tosijs-native keepAwake (iopm)" as CFString, &id)
                if result == kIOReturnSuccess { assertion = id }
            } else if !on, assertion != 0 {
                IOPMAssertionRelease(assertion)
                assertion = 0
            }
        } else {
            if on, activity == nil {
                activity = ProcessInfo.processInfo.beginActivity(
                    options: [.idleDisplaySleepDisabled], reason: "tosijs-native keepAwake (activity)")
            } else if !on, let token = activity {
                ProcessInfo.processInfo.endActivity(token)
                activity = nil
            }
        }
        return keepAwake()
    }

    // The real state: what the power manager holds for this process, not our own flag.
    func keepAwake() -> Bool {
        !ownAssertions().filter { ($0["AssertionTrueType"] as? String ?? $0["AssertType"] as? String) == "PreventUserIdleDisplaySleep" }.isEmpty
    }

    func ownAssertions() -> [[String: Any]] {
        var out: Unmanaged<CFDictionary>?
        guard IOPMCopyAssertionsByProcess(&out) == kIOReturnSuccess,
            let all = out?.takeRetainedValue() as? [NSNumber: [[String: Any]]]
        else { return [] }
        return all[NSNumber(value: getpid())] ?? []
    }

    func haptic(_ style: String) -> Bool {
        NSHapticFeedbackManager.defaultPerformer.perform(.generic, performanceTime: .now)
        return true
    }

    // MARK: spike hooks

    func windows() -> [[String: Any]] {
        let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID)
            as? [[String: Any]] ?? []
        return list.map {
            let bounds = $0[kCGWindowBounds as String] as? [String: Any] ?? [:]
            return [
                "number": $0[kCGWindowNumber as String] as? Int ?? 0,
                "owner": $0[kCGWindowOwnerName as String] as? String ?? "?",
                "ours": ($0[kCGWindowOwnerPID as String] as? Int32 ?? 0) == getpid(),
                "layer": $0[kCGWindowLayer as String] as? Int ?? 0,
                "size": "\(bounds["Width"] ?? 0)x\(bounds["Height"] ?? 0)",
            ]
        }
    }

    func debug(_ what: String, _ args: [String: Any]) async -> [String: Any] {
        switch what {
        case "pmset":
            let process = Process()
            process.executableURL = URL(fileURLWithPath: "/usr/bin/pmset")
            process.arguments = ["-g", "assertions"]
            let pipe = Pipe()
            process.standardOutput = pipe
            try? process.run()
            let text = String(data: pipe.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? ""
            let pid = "pid \(getpid())("
            var keep: [String] = []
            var lines = text.split(separator: "\n").map(String.init)[...]
            while let line = lines.popFirst() {
                // our own assertions (and their detail lines), plus any held by a WebKit process
                if line.contains(pid) || line.contains("WebKit") || line.contains("SpikeMac") {
                    keep.append(line.trimmingCharacters(in: .whitespaces))
                }
            }
            return ["pid": Int(getpid()), "lines": keep, "ownAssertions": ownAssertions().map {
                "\($0["AssertionTrueType"] ?? $0["AssertType"] ?? "?"): \($0["AssertName"] ?? "?")"
            }]
        case "windows":
            let now = windows()
            if args["mark"] as? Bool == true {
                mark = Set(now.map { $0["number"] as? Int ?? 0 })
                return ["marked": mark.count]
            }
            let new = now.filter { !mark.contains($0["number"] as? Int ?? 0) }
            if let delay = args["delay"] as? Double {
                Task { @MainActor in
                    try? await Task.sleep(nanoseconds: UInt64(delay * 1e9))
                    let later = self.windows().filter { !self.mark.contains($0["number"] as? Int ?? 0) }
                    spikeLog("NATIVE new on-screen windows after \(delay) s: \(later)")
                    spikeLog("NATIVE NSApp.windows: \(NSApp.windows.map { "\(type(of: $0)) visible=\($0.isVisible)" })")
                    if args["exit"] as? Bool == true {
                        spikeLog("DONE")
                        exit(0)
                    }
                }
                return [:]
            }
            return ["new": new, "appWindows": NSApp.windows.map { "\(type(of: $0)) visible=\($0.isVisible)" }]
        case "handler":
            let url = URL(string: args["url"] as? String ?? "")
            return ["app": url.flatMap { NSWorkspace.shared.urlForApplication(toOpen: $0) }?.lastPathComponent ?? NSNull()]
        case "state":
            let window = NSApp.windows.first
            return [
                "active": NSApp.isActive,
                "windowVisible": window?.isVisible ?? false,
                "occlusionVisible": window?.occlusionState.contains(.visible) ?? false,
                "onActiveSpace": window?.isOnActiveSpace ?? false,
                "displayAsleep": CGDisplayIsAsleep(CGMainDisplayID()) != 0,
                "screens": NSScreen.screens.count,
            ]
        default:
            return ["unknown": what]
        }
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate {
    func applicationWillFinishLaunching(_ notification: Notification) {
        // Before launch finishes, so a click that launched the app reaches didReceive.
        Notifications.shared.install()
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        // A launch from a notification click also says so here.
        let response = notification.userInfo?[NSApplication.launchUserNotificationUserInfoKey]
        spikeLog("NATIVE didFinishLaunching launchUserNotification=\(response == nil ? "nil" : "set")")
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
// .accessory: no Dock icon, and the app never takes focus by itself.
app.setActivationPolicy(.accessory)

let platform = MacPlatform()
let bridge = Bridge(platform: platform)
let window = NSWindow(
    contentRect: NSRect(x: 20, y: 80, width: 440, height: 340),
    styleMask: [.titled, .closable], backing: .buffered, defer: false)
window.title = "apple-features spike"
let webView = makeWebView(bridge: bridge)
webView.frame = window.contentView!.bounds
webView.autoresizingMask = [.width, .height]
window.contentView = webView
// Visible (so the page is not `hidden`) without activating the app or taking key focus.
window.orderFrontRegardless()
// A fully covered window, or a sleeping display, makes the page `hidden` (timers throttle,
// wakeLock refuses). SPIKE_NO_OCCLUSION turns WebKit's occlusion detection off through SPI,
// for measuring only: the display was asleep while this spike ran.
if ProcessInfo.processInfo.environment["SPIKE_NO_OCCLUSION"] != nil {
    let selector = Selector(("_setWindowOcclusionDetectionEnabled:"))
    if webView.responds(to: selector) {
        webView.perform(selector, with: nil)  // nil is NO
        spikeLog("NATIVE window occlusion detection off (SPI, test only)")
    } else {
        spikeLog("NATIVE no _setWindowOcclusionDetectionEnabled:")
    }
}

// Nothing this spike launches may outlive its test.
let watchdog = Double(ProcessInfo.processInfo.environment["SPIKE_WATCHDOG"] ?? "") ?? 30
Task { @MainActor in
    try? await Task.sleep(nanoseconds: UInt64(watchdog * 1e9))
    spikeLog("NATIVE watchdog: exiting after \(watchdog) s")
    exit(2)
}

app.run()
