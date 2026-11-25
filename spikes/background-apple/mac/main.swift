// Background spike, macOS: a small window around the same page, driven through window states
// with nobody touching it, to measure what a page that is not on screen still does: timers,
// audio, and work started by NSBackgroundActivityScheduler.
// It never activates itself (the owner is using the Mac).
//
// Arguments (open -g -n -W build/mac/Background.app --args -key value ...):
//   -log PATH                 the JSON-lines log (required)
//   -phases a:10,b:30,...     of visible, covered, miniaturized, hidden, orderedOut, with seconds
//   -autoplay none|audio|webaudio    what the page plays by itself
//   -scheduler N              NSBackgroundActivityScheduler every N seconds: each firing runs
//                             the page's task behind a pending callAsyncJavaScript
//   -taskMode hold|eval       how that task is started (see ios-main.swift)
//   -inactivePolicy suspend|throttle|none   WKPreferences.inactiveSchedulingPolicy
//   -DebugWebProcessSuspensionDelay N   WebKit's own debug default: seconds a hidden page
//                             keeps running before its process is suspended (default 4 minutes)

import AppKit
import WebKit

let phases: [(String, Double)] = (option("phases") ?? "visible:8,miniaturized:30,visible:5")
    .split(separator: ",").map { part in
        let bits = part.split(separator: ":")
        return (String(bits[0]), Double(bits.count > 1 ? bits[1] : "10") ?? 10)
    }

Log.shared.open(option("log") ?? NSTemporaryDirectory() + "background-mac.log")

let app = NSApplication.shared
let spike = Spike(root: Bundle.main.resourceURL!.appendingPathComponent("web"))
var window: NSWindow!
var cover: NSWindow!
var evalDone: [String: (Bool) -> Void] = [:]

func status() -> [String: Any] {
    [
        "active": app.isActive, "hidden": app.isHidden, "mini": window?.isMiniaturized ?? false,
        "winVisible": window?.occlusionState.contains(.visible) ?? false,
        "onScreen": window?.isVisible ?? false, "webPid": spike.webPid,
    ]
}

spike.onCall = { body, reply in
    let cmd = body["cmd"] as? String ?? ""
    if cmd == "notify" {
        // No notification on the owner's Mac (the first one would raise a permission prompt).
        Log.shared.write("notify:skipped", ["title": body["title"] ?? ""])
        reply(["status": "skipped", "pending": 0])
    } else if cmd == "taskDone" {
        let id = body["id"] as? String ?? ""
        Log.shared.write("taskDone", ["id": id])
        evalDone[id]?(true)
        evalDone[id] = nil
        reply([:])
    } else { reply([:]) }
}

final class AppDelegate: NSObject, NSApplicationDelegate {
    func applicationShouldTerminateAfterLastWindowClosed(_ app: NSApplication) -> Bool { false }
}

let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)

let screen = NSScreen.main!.visibleFrame
let frame = NSRect(x: screen.minX + 20, y: screen.minY + 20, width: 260, height: 120)
window = NSWindow(contentRect: frame, styleMask: [.titled, .miniaturizable], backing: .buffered, defer: false)
window.title = "background spike"
window.isReleasedWhenClosed = false
let webView = spike.makeWebView(frame: window.contentView!.bounds, extra: ["mac": true])
webView.autoresizingMask = [.width, .height]
window.contentView = webView
// Never activate: shown without taking key focus.
window.orderFrontRegardless()

cover = NSWindow(contentRect: frame.insetBy(dx: -20, dy: -30), styleMask: [.borderless], backing: .buffered, defer: false)
cover.isOpaque = true
cover.backgroundColor = .darkGray
cover.isReleasedWhenClosed = false

Log.shared.write("launch", [
    "displayAsleep": CGDisplayIsAsleep(CGMainDisplayID()) != 0,
    "args": Array(ProcessInfo.processInfo.arguments.dropFirst()),
    "os": ProcessInfo.processInfo.operatingSystemVersionString,
])

func observe(_ center: NotificationCenter, _ name: Notification.Name, _ label: String, object: Any? = nil) {
    center.addObserver(forName: name, object: object, queue: nil) { _ in Log.shared.write(label, status()) }
}
let nc = NotificationCenter.default
observe(nc, NSApplication.didHideNotification, "app.didHide")
observe(nc, NSApplication.didUnhideNotification, "app.didUnhide")
observe(nc, NSApplication.didResignActiveNotification, "app.didResignActive")
observe(nc, NSApplication.didBecomeActiveNotification, "app.didBecomeActive")
observe(nc, NSApplication.didChangeOcclusionStateNotification, "app.didChangeOcclusionState")
observe(nc, NSWindow.didMiniaturizeNotification, "win.didMiniaturize", object: window)
observe(nc, NSWindow.didDeminiaturizeNotification, "win.didDeminiaturize", object: window)
observe(nc, NSWindow.didChangeOcclusionStateNotification, "win.didChangeOcclusionState", object: window)

// An ordinary timer, so App Nap shows as gaps in the native log too.
var lastTick = nowMs()
Timer.scheduledTimer(withTimeInterval: 0.5, repeats: true) { _ in
    let now = nowMs()
    Log.shared.write("ntick", status().merging(["dWall": now - lastTick]) { a, _ in a })
    lastTick = now
}

// Periodic work while the app runs: NSBackgroundActivityScheduler (BGTaskScheduler does not
// exist on macOS). Each firing runs the page's task.
var scheduler: NSBackgroundActivityScheduler?
var fired = 0
if let seconds = Double(option("scheduler") ?? "") {
    let activity = NSBackgroundActivityScheduler(identifier: "net.tosijs.spike.background.refresh")
    activity.repeats = true
    activity.interval = seconds
    activity.tolerance = 1
    activity.qualityOfService = .utility
    let scheduled = nowMs()
    activity.schedule { completion in
        DispatchQueue.main.async {
            fired += 1
            let name = "sched-\(fired)"
            let began = nowMs()
            Log.shared.write("scheduler:fired", status().merging(["name": name, "sinceScheduled": began - scheduled]) { a, _ in a })
            let done = { (ok: Bool) in
                Log.shared.write("scheduler:complete", ["name": name, "ok": ok, "ms": nowMs() - began])
                completion(.finished)
            }
            if option("taskMode") == "eval" {
                evalDone[name] = done
                spike.run("window.__task('\(name)').then((r) => window.webkit.messageHandlers.call.postMessage({ cmd: 'taskDone', id: '\(name)', r })); 0")
            } else {
                spike.hold("task", "return await window.__task('\(name)')") { value, _ in
                    done((value as? String)?.contains("\"ok\":true") ?? false)
                }
            }
        }
    }
    scheduler = activity
    Log.shared.write("scheduler:scheduled", ["interval": seconds])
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
        after(0.5) { exit(0) }
        return
    }
    let (name, seconds) = phases[index]
    Log.shared.write("phase:begin", ["phase": name].merging(status()) { a, _ in a })
    enter[name]?()
    after(seconds) {
        Log.shared.write("phase:end", ["phase": name].merging(status()) { a, _ in a })
        leave[name]?()
        after(name == "visible" ? 0 : 1.5) { run(index + 1) }
    }
}
spike.ready { after(1) { run(0) } }
app.run()
