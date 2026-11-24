// Lifecycle spike, macOS: a small floating window around a WKWebView that drives itself
// through visible -> covered -> miniaturized -> hidden -> ordered out, logging the
// NSApplication / NSWindow / NSWorkspace notifications beside what the page sees.
// It never activates itself (the owner is using the Mac), so "visible" here is always
// "deactivated but visible".
//
// Arguments (open -g -n -W build/mac/Lifecycle.app --args -key value ...):
//   -log PATH                 the JSON-lines log (required)
//   -phases a,b,c             of visible,covered,miniaturized,hidden,orderedOut, and
//                             active,deactivated (these two take keyboard focus)
//   -phase N                  seconds per phase (30)
//   -activity none|userInitiated|background|latencyCritical   ProcessInfo.beginActivity
//   -flushOn none|visibility|native  and  -flushSteps N,  -pauseOn NAME (see web/index.html)
//   -holdOn LABEL             on that notification (e.g. win.didMiniaturize), callAsyncJavaScript
//                             the page's flush and keep it pending until the page is done
//   -inactivePolicy suspend|throttle|none   WKPreferences.inactiveSchedulingPolicy (public)
//   -syncHold 1               before the phases, block as a willSleep observer would (see below)
//   -DebugWebProcessSuspensionDelay N   WebKit's own debug default: seconds a hidden page
//                             keeps running before its process is suspended (4 minutes)
//   -occlusion off            PRIVATE API: the web view ignores window occlusion
//   -quit exit|plain|hold     how the run ends: exit(0); NSApp.terminate with no hold;
//                             or terminate held (.terminateLater) until the page's flush replies

import AppKit
import LifecycleCore
import WebKit

let phaseSeconds = Double(option("phase") ?? "30") ?? 30
let phases = (option("phases") ?? "visible,covered,miniaturized,hidden,orderedOut")
    .split(separator: ",").map(String.init)
let activityKind = option("activity") ?? "none"
let quitMode = option("quit") ?? "exit"
let holdOn = option("holdOn") ?? ""

Log.shared.open(option("log") ?? NSTemporaryDirectory() + "lifecycle-mac.log")

let app = NSApplication.shared
let resources = Bundle.main.resourceURL!.appendingPathComponent("web")
let spike = Spike(root: resources)

var window: NSWindow!
var cover: NSWindow!

func status() -> [String: Any] {
    [
        "active": app.isActive, "hidden": app.isHidden, "mini": window?.isMiniaturized ?? false,
        "winVisible": window?.occlusionState.contains(.visible) ?? false,
        "appVisible": app.occlusionState.contains(.visible),
        "onScreen": window?.isVisible ?? false,
    ]
}

final class AppDelegate: NSObject, NSApplicationDelegate {
    func applicationShouldTerminateAfterLastWindowClosed(_ app: NSApplication) -> Bool { false }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        Log.shared.write("applicationShouldTerminate", status())
        spike.push("shouldTerminate")
        guard quitMode == "hold" else { return .terminateNow }
        // The hold: don't quit until the page's flush promise has settled (or 5 s pass).
        var replied = false
        let reply = { (why: String) in
            guard !replied else { return }
            replied = true
            Log.shared.write("terminate:reply", ["why": why])
            NSApp.reply(toApplicationShouldTerminate: true)
        }
        spike.asyncFlush { ok in reply(ok ? "flushed" : "flush failed") }
        // .terminateLater runs the run loop in NSModalPanelRunLoopMode: use a common-modes timer.
        let timer = Timer(timeInterval: 5, repeats: false) { _ in reply("timeout") }
        RunLoop.main.add(timer, forMode: .common)
        return .terminateLater
    }

    func applicationWillTerminate(_ notification: Notification) {
        Log.shared.write("applicationWillTerminate", status())
    }
}

let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)

let screen = NSScreen.main!.visibleFrame
let frame = NSRect(x: screen.minX + 40, y: screen.minY + 40, width: 300, height: 180)
window = NSWindow(
    contentRect: frame, styleMask: [.titled, .miniaturizable], backing: .buffered, defer: false)
window.title = "lifecycle spike"
window.level = .floating
window.isReleasedWhenClosed = false
let webView = spike.makeWebView()
webView.frame = window.contentView!.bounds
webView.autoresizingMask = [.width, .height]
window.contentView = webView
if option("occlusion") == "off" {
    // PRIVATE (spike only): the web view then ignores window occlusion, so it counts as
    // visible whenever its window is on screen. Used because the Mac's display was asleep
    // (everything occluded) while this spike ran.
    let sel = NSSelectorFromString("_setWindowOcclusionDetectionEnabled:")
    if webView.responds(to: sel) {
        typealias Setter = @convention(c) (AnyObject, Selector, Bool) -> Void
        unsafeBitCast(webView.method(for: sel), to: Setter.self)(webView, sel, false)
    }
}
// Never activate: shown above other windows without taking key focus.
window.orderFrontRegardless()

cover = NSWindow(
    contentRect: frame.insetBy(dx: -30, dy: -40), styleMask: [.borderless], backing: .buffered,
    defer: false)
cover.isOpaque = true
cover.backgroundColor = .darkGray
cover.level = .floating
cover.isReleasedWhenClosed = false

Log.shared.write("launch", [
    "displayAsleep": CGDisplayIsAsleep(CGMainDisplayID()) != 0,
    "screenLocked": (CGSessionCopyCurrentDictionary() as? [String: Any])?["CGSSessionScreenIsLocked"] != nil,
    "args": Array(ProcessInfo.processInfo.arguments.dropFirst()),
    "pid": ProcessInfo.processInfo.processIdentifier,
    "os": ProcessInfo.processInfo.operatingSystemVersionString,
])

func observe(_ center: NotificationCenter, _ name: Notification.Name, _ label: String, object: Any? = nil) {
    center.addObserver(forName: name, object: object, queue: nil) { _ in
        Log.shared.write(label, status())
        spike.push(label)
        // The hold under test: a pending callAsyncJavaScript while the page flushes.
        if label == holdOn { spike.asyncFlush { _ in } }
    }
}
let nc = NotificationCenter.default
observe(nc, NSApplication.didHideNotification, "app.didHide")
observe(nc, NSApplication.didUnhideNotification, "app.didUnhide")
observe(nc, NSApplication.willHideNotification, "app.willHide")
observe(nc, NSApplication.willUnhideNotification, "app.willUnhide")
observe(nc, NSApplication.didResignActiveNotification, "app.didResignActive")
observe(nc, NSApplication.didBecomeActiveNotification, "app.didBecomeActive")
observe(nc, NSApplication.didChangeOcclusionStateNotification, "app.didChangeOcclusionState")
observe(nc, NSWindow.didMiniaturizeNotification, "win.didMiniaturize", object: window)
observe(nc, NSWindow.willMiniaturizeNotification, "win.willMiniaturize", object: window)
observe(nc, NSWindow.didDeminiaturizeNotification, "win.didDeminiaturize", object: window)
observe(nc, NSWindow.didChangeOcclusionStateNotification, "win.didChangeOcclusionState", object: window)
observe(nc, NSWindow.didBecomeKeyNotification, "win.didBecomeKey", object: window)
observe(nc, NSWindow.didResignKeyNotification, "win.didResignKey", object: window)
let ws = NSWorkspace.shared.notificationCenter
observe(ws, NSWorkspace.willSleepNotification, "workspace.willSleep")
observe(ws, NSWorkspace.didWakeNotification, "workspace.didWake")
observe(ws, NSWorkspace.screensDidSleepNotification, "workspace.screensDidSleep")
observe(ws, NSWorkspace.screensDidWakeNotification, "workspace.screensDidWake")
observe(ws, NSWorkspace.sessionDidResignActiveNotification, "workspace.sessionDidResignActive")
observe(ws, NSWorkspace.sessionDidBecomeActiveNotification, "workspace.sessionDidBecomeActive")

var activity: NSObjectProtocol?
if activityKind != "none" {
    let options: ProcessInfo.ActivityOptions =
        activityKind == "background" ? .background
        : activityKind == "latencyCritical" ? [.userInitiatedAllowingIdleSystemSleep, .latencyCritical]
        : .userInitiatedAllowingIdleSystemSleep
    activity = ProcessInfo.processInfo.beginActivity(options: options, reason: "lifecycle spike")
    Log.shared.write("activity:begin", ["kind": activityKind])
}

// An ordinary timer, so App Nap shows as gaps in the native log too.
Timer.scheduledTimer(withTimeInterval: 0.5, repeats: true) { _ in
    Log.shared.write("ntick", status())
}

// The script runs on strict timers, which timer coalescing and App Nap leave alone.
var timers: [DispatchSourceTimer] = []
func after(_ seconds: Double, _ block: @escaping () -> Void) {
    let timer = DispatchSource.makeTimerSource(flags: .strict, queue: .main)
    timer.schedule(deadline: .now() + seconds, leeway: .milliseconds(1))
    timer.setEventHandler {
        timer.cancel()
        block()
    }
    timer.resume()
    timers.append(timer)
}

let enter: [String: () -> Void] = [
    "visible": {},
    // TAKES KEYBOARD FOCUS: only for a run the owner starts (bin/mac-owner.sh).
    "active": {
        app.activate(ignoringOtherApps: true)
        window.makeKeyAndOrderFront(nil)
        window.makeFirstResponder(webView)
    },
    "deactivated": { app.deactivate() },
    "covered": { cover.orderFrontRegardless() },
    "miniaturized": { window.miniaturize(nil) },
    "hidden": { app.hide(nil) },
    "orderedOut": { window.orderOut(nil) },
]
let leave: [String: () -> Void] = [
    "visible": {},
    "covered": { cover.orderOut(nil) },
    "miniaturized": { window.deminiaturize(nil) },
    "hidden": { app.unhideWithoutActivation() },
    "orderedOut": { window.orderFrontRegardless() },
]

func run(_ index: Int) {
    guard index < phases.count else {
        Log.shared.write("script:end", status())
        after(1) {
            if quitMode == "exit" { exit(0) }
            app.terminate(nil)
        }
        return
    }
    let name = phases[index]
    Log.shared.write("phase:begin", ["phase": name].merging(status()) { a, _ in a })
    enter[name]?()
    after(phaseSeconds) {
        Log.shared.write("phase:end", ["phase": name].merging(status()) { a, _ in a })
        leave[name]?()
        // settle, visible, between phases
        after(5) { run(index + 1) }
    }
}
// What a willSleep observer would do (sleep is delayed only while the handler runs, so it
// must block): start the page's flush and spin the run loop until it replies or `limit`
// seconds pass. Proves the web view's replies arrive inside a nested run loop.
func holdSynchronously(limit: Double) {
    var done = false
    let start = Date()
    Log.shared.write("syncHold:begin", status())
    spike.asyncFlush { _ in done = true }
    while !done && Date().timeIntervalSince(start) < limit {
        RunLoop.current.run(mode: .default, before: Date().addingTimeInterval(0.02))
    }
    Log.shared.write("syncHold:end", ["flushed": done, "ms": (Date().timeIntervalSince(start) * 1000).rounded()])
}

// let the page load and settle first
after(4) {
    guard option("syncHold") != nil else { return run(0) }
    // From a run loop block, as a notification is delivered: inside a main-queue (GCD)
    // block the nested run loop could not drain the main queue.
    RunLoop.main.perform {
        holdSynchronously(limit: 5)
        run(0)
    }
}

app.run()
