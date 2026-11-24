// Spike core, shaped like the real shell's TosijsNativeCore: shared by the iOS app
// (ios/main.swift, UIKit) and the macOS app (Sources/SpikeMac/main.swift, AppKit), so it
// imports neither. What needs UIKit or AppKit is behind `Platform`, which each app supplies.
//
// Lives here, with no platform code: the bridge, the external-URL policy, the navigation
// rules (WKUIDelegate / WKNavigationDelegate are WebKit), and local notifications
// (UserNotifications is the same framework on iOS, macOS and visionOS).

import Foundation
import UserNotifications
import WebKit

public let appId = "net.tosijs.spike.features"
public let scheme = "spike"

// MARK: log (stdout, and a file the host scripts read)

let logURL: URL = {
    if let path = ProcessInfo.processInfo.environment["SPIKE_LOG"] { return URL(fileURLWithPath: path) }
    return FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        .appendingPathComponent("spike.log")
}()

public func spikeLog(_ line: String) {
    print(line)
    fflush(stdout)
    let data = Data((line + "\n").utf8)
    if let handle = try? FileHandle(forWritingTo: logURL) {
        handle.seekToEndOfFile()
        handle.write(data)
        try? handle.close()
    } else {
        try? FileManager.default.createDirectory(
            at: logURL.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? data.write(to: logURL)
    }
}

func json(_ value: Any) -> String {
    (try? JSONSerialization.data(withJSONObject: value, options: [.fragmentsAllowed, .sortedKeys]))
        .flatMap { String(data: $0, encoding: .utf8) } ?? "null"
}

struct BridgeError: Error {
    let message: String
}

// MARK: what each app supplies

/// Sendable, so a platform can resume a continuation with it from a delegate callback.
public struct ShareResult: Sendable {
    /// `completed`, `cancelled`, or `unknown` (the system did not say).
    public var status: String
    /// What the player picked, when the system says (an activity type or a service title).
    public var activity: String?
    public var why: String?

    public init(_ status: String, activity: String? = nil, why: String? = nil) {
        self.status = status
        self.activity = activity
        self.why = why
    }

    var dictionary: [String: Any] {
        var result: [String: Any] = ["status": status, "activity": activity ?? NSNull()]
        if let why { result["why"] = why }
        return result
    }
}

@MainActor
public protocol Platform: AnyObject {
    /// Present the system share UI for `items` (String, web URL, file URL). `anchor` is in
    /// the web view's coordinates (CSS px), nil when the page gave none. Resolves when the
    /// UI is gone.
    func share(items: [Any], anchor: CGRect?, from webView: WKWebView, options: [String: Any]) async
        -> ShareResult
    /// Hand a URL (already checked by ExternalPolicy) to the system.
    func open(_ url: URL) async -> Bool
    /// Returns the real state after the change, read back from the system.
    func setKeepAwake(_ on: Bool, mode: String) -> Bool
    func keepAwake() -> Bool
    func haptic(_ style: String) -> Bool
    /// Spike-only hooks (dismiss the share UI, list windows, run pmset).
    func debug(_ what: String, _ args: [String: Any]) async -> [String: Any]
}

// MARK: which URLs may leave the app

/// Enforced natively: the page is on the other side of the trust boundary, so a check in
/// JS would be no check. Schemes outside `safeSchemes` are refused whatever the config says.
public struct ExternalPolicy: Sendable {
    public static let safeSchemes: Set<String> = ["https", "mailto"]
    /// From the app's config, e.g. "https://example.com/*", "https://*.example.org/*",
    /// "mailto:*". A `*` is only allowed as the whole host, a leading "*." label, or the
    /// end of the path.
    public var patterns: [String]

    public init(patterns: [String]) {
        self.patterns = patterns
    }

    /// The URL to open (the one that was checked, re-serialised by Foundation), or why not.
    public func check(_ raw: String) -> Result<URL, BridgeErrorMessage> {
        guard let parts = URLComponents(string: raw), let scheme = parts.scheme?.lowercased(),
            let url = parts.url
        else { return .failure(.init("not a URL")) }
        guard Self.safeSchemes.contains(scheme) else {
            return .failure(.init("scheme \"\(scheme)\" may not be opened"))
        }
        if scheme == "https" {
            guard let host = parts.host, !host.isEmpty else { return .failure(.init("no host")) }
            guard parts.user == nil, parts.password == nil else {
                return .failure(.init("a URL with credentials may not be opened"))
            }
        }
        guard patterns.contains(where: { Self.matches($0, parts) }) else {
            return .failure(.init("not in the config's allowlist"))
        }
        return .success(url)
    }

    static func matches(_ pattern: String, _ url: URLComponents) -> Bool {
        let scheme = url.scheme?.lowercased() ?? ""
        if pattern.lowercased().hasPrefix("mailto:") {
            guard scheme == "mailto" else { return false }
            let want = pattern.dropFirst("mailto:".count).lowercased()
            return want == "*" || want == url.path.lowercased()
        }
        guard let split = pattern.range(of: "://") else { return false }
        guard pattern[..<split.lowerBound].lowercased() == scheme else { return false }
        let rest = pattern[split.upperBound...]
        let slash = rest.firstIndex(of: "/") ?? rest.endIndex
        let wantHost = rest[..<slash].lowercased()
        let wantPath = String(rest[slash...])
        let host = (url.host ?? "").lowercased()
        let hostOK: Bool
        if wantHost == "*" {
            hostOK = true
        } else if wantHost.hasPrefix("*.") {
            let base = String(wantHost.dropFirst(2))
            hostOK = host == base || host.hasSuffix("." + base)
        } else {
            hostOK = host == wantHost
        }
        guard hostOK else { return false }
        if wantPath.isEmpty || wantPath == "/*" { return true }
        let path = url.path.isEmpty ? "/" : url.path
        if wantPath.hasSuffix("*") { return path.hasPrefix(String(wantPath.dropLast())) }
        return path == wantPath
    }
}

public struct BridgeErrorMessage: Error, Sendable {
    public let message: String
    init(_ message: String) { self.message = message }
}

// MARK: local notifications (no UIKit, no AppKit)

@MainActor
public final class Notifications: NSObject, UNUserNotificationCenterDelegate {
    public static let shared = Notifications()
    /// Taps wait here until the page asks (`notifications.taps`): a tap can launch the app,
    /// long before any page script is listening.
    var taps: [[String: Any]] = []
    var foreground: [String] = []
    var emit: ((String, [String: Any]) -> Void)?

    /// UNUserNotificationCenter.current() raises an Objective-C exception in a process with
    /// no bundle id (a bare SwiftPM binary), so everything goes through this.
    var center: UNUserNotificationCenter? {
        Bundle.main.bundleIdentifier == nil ? nil : UNUserNotificationCenter.current()
    }

    /// Call before the app finishes launching, or a tap that launched the app is lost.
    public func install() {
        center?.delegate = self
        spikeLog("NATIVE notifications delegate installed: \(center != nil)")
    }

    nonisolated public func userNotificationCenter(
        _ center: UNUserNotificationCenter, willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        let id = notification.request.identifier
        spikeLog("NATIVE willPresent \(id) mainThread=\(Thread.isMainThread)")
        Task { @MainActor in
            self.foreground.append(id)
            self.emit?("notification", ["id": id, "kind": "foreground"])
        }
        completionHandler([.banner, .list, .sound])
    }

    nonisolated public func userNotificationCenter(
        _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        let id = response.notification.request.identifier
        let action = response.actionIdentifier == UNNotificationDefaultActionIdentifier
            ? "tap" : response.actionIdentifier == UNNotificationDismissActionIdentifier ? "dismiss" : "action"
        spikeLog("NATIVE didReceive \(id) \(action) mainThread=\(Thread.isMainThread)")
        Task { @MainActor in
            self.taps.append(["id": id, "action": action])
            self.emit?("notification", ["id": id, "kind": action])
        }
        completionHandler()
    }

    static func raw(_ status: UNAuthorizationStatus) -> String {
        switch status {
        case .notDetermined: return "notDetermined"
        case .denied: return "denied"
        case .authorized: return "authorized"
        case .provisional: return "provisional"
        #if os(iOS)
        case .ephemeral: return "ephemeral"
        #endif
        @unknown default: return "unknown(\(status.rawValue))"
        }
    }

    /// The contract's four states. Provisional and ephemeral can deliver, so they are
    /// `granted`; `provisional: true` tells the game it may still ask for the real thing.
    static func permission(_ status: UNAuthorizationStatus) -> String {
        switch status {
        case .notDetermined: return "prompt"
        case .denied: return "denied"
        case .authorized, .provisional: return "granted"
        #if os(iOS)
        case .ephemeral: return "granted"
        #endif
        @unknown default: return "unavailable"
        }
    }

    func status() async -> [String: Any] {
        guard let center else { return ["status": "unavailable", "raw": "no bundle id"] }
        let settings = await center.notificationSettings()
        return [
            "status": Self.permission(settings.authorizationStatus),
            "provisional": settings.authorizationStatus == .provisional,
            "raw": Self.raw(settings.authorizationStatus),
            "alert": settings.alertSetting == .enabled,
            "lockScreen": settings.lockScreenSetting == .enabled,
            "center": settings.notificationCenterSetting == .enabled,
            "sound": settings.soundSetting == .enabled,
        ]
    }

    func request(provisional: Bool) async throws -> [String: Any] {
        guard let center else { return ["status": "unavailable"] }
        var options: UNAuthorizationOptions = [.alert, .sound]
        if provisional { options.insert(.provisional) }
        let granted = try await center.requestAuthorization(options: options)
        var result = await status()
        result["requestReturned"] = granted
        return result
    }

    func schedule(id: String, title: String, body: String, seconds: Double) async throws {
        guard let center else { throw BridgeError(message: "notifications are unavailable") }
        // A zero or negative interval raises an Objective-C exception (a crash), so refuse.
        guard seconds > 0 else { throw BridgeError(message: "a notification must be in the future") }
        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        content.sound = .default
        let trigger = UNTimeIntervalNotificationTrigger(timeInterval: seconds, repeats: false)
        try await center.add(UNNotificationRequest(identifier: id, content: content, trigger: trigger))
    }

    func pending() async -> [String] {
        guard let center else { return [] }
        return await center.pendingNotificationRequests().map(\.identifier).sorted()
    }

    func delivered() async -> [String] {
        guard let center else { return [] }
        return await center.deliveredNotifications().map(\.request.identifier).sorted()
    }

    func cancel(_ id: String) {
        center?.removePendingNotificationRequests(withIdentifiers: [id])
        center?.removeDeliveredNotifications(withIdentifiers: [id])
    }

    func cancelAll() {
        center?.removeAllPendingNotificationRequests()
        center?.removeAllDeliveredNotifications()
    }
}

// MARK: the bridge

@MainActor
public final class Bridge: NSObject, WKScriptMessageHandlerWithReply, WKUIDelegate, WKNavigationDelegate {
    public weak var webView: WKWebView?
    let platform: Platform
    let notifications = Notifications.shared
    var policy = ExternalPolicy(patterns: [
        "https://example.com/*", "https://*.example.org/*", "https://www.apple.com/*", "mailto:*",
    ])
    var delegateLog: [String] = []
    let env = ProcessInfo.processInfo.environment

    public init(platform: Platform) {
        self.platform = platform
        super.init()
        notifications.emit = { [weak self] event, payload in self?.emit(event, payload) }
    }

    func emit(_ event: String, _ payload: [String: Any]) {
        webView?.evaluateJavaScript(
            "window.dispatchEvent(new CustomEvent('tosijs-native:\(event)', { detail: \(json(payload)) }))")
    }

    public func userContentController(
        _ controller: WKUserContentController, didReceive message: WKScriptMessage,
        replyHandler: @escaping @MainActor @Sendable (Any?, String?) -> Void
    ) {
        // The handler is reachable from any page the web view ends up on, so check who asks.
        let origin = message.frameInfo.securityOrigin
        // (SPIKE_ANY_ORIGIN turns the check off, to show what it prevents.)
        guard env["SPIKE_ANY_ORIGIN"] != nil
            || (message.frameInfo.isMainFrame && origin.protocol == scheme && origin.host == "app")
        else {
            spikeLog("NATIVE refused a call from \(origin.protocol)://\(origin.host)")
            replyHandler(nil, "the bridge only answers \(scheme)://app")
            return
        }
        guard let body = message.body as? [String: Any], let method = body["method"] as? String else {
            replyHandler(nil, "a bridge call is { method, args }")
            return
        }
        let args = body["args"] as? [String: Any] ?? [:]
        // Some methods wait for the player (share), so every call is a task; the reply
        // handler must be called exactly once or WebKit raises.
        Task { @MainActor in
            do {
                replyHandler(try await self.call(method, args), nil)
            } catch let error as BridgeError {
                replyHandler(nil, error.message)
            } catch {
                replyHandler(nil, "\(error)")
            }
        }
    }

    func call(_ method: String, _ args: [String: Any]) async throws -> [String: Any] {
        func arg(_ name: String) throws -> String {
            guard let value = args[name] as? String else {
                throw BridgeError(message: "missing string argument \"\(name)\"")
            }
            return value
        }
        switch method {
        case "info":
            #if os(iOS)
            let target = "ios"
            #else
            let target = "mac-direct"
            #endif
            return ["target": target, "shell": "swift"]

        // share { text?, url?, files?: [{ name, base64 }], anchor?: { x, y, width, height } }
        case "share":
            var items: [Any] = []
            var temporary: URL?
            if let text = args["text"] as? String, !text.isEmpty { items.append(text) }
            if let raw = args["url"] as? String {
                guard let url = URL(string: raw), ["https", "http"].contains(url.scheme?.lowercased() ?? "")
                else { throw BridgeError(message: "share: url must be http(s)") }
                items.append(url)
            }
            if let files = args["files"] as? [[String: Any]], !files.isEmpty {
                let dir = FileManager.default.temporaryDirectory
                    .appendingPathComponent("share-\(UUID().uuidString)")
                try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
                temporary = dir
                for file in files {
                    guard let name = file["name"] as? String, let base64 = file["base64"] as? String,
                        let data = Data(base64Encoded: base64)
                    else { throw BridgeError(message: "share: a file is { name, base64 }") }
                    // lastPathComponent, so a name cannot climb out of the directory.
                    let safe = URL(fileURLWithPath: name).lastPathComponent
                    let url = dir.appendingPathComponent(safe.isEmpty ? "file" : safe)
                    try data.write(to: url)
                    items.append(url)
                }
            }
            guard !items.isEmpty else { throw BridgeError(message: "share: nothing to share") }
            guard let webView else { throw BridgeError(message: "share: no web view") }
            var anchor: CGRect?
            if let a = args["anchor"] as? [String: Any], let x = a["x"] as? Double, let y = a["y"] as? Double {
                anchor = CGRect(
                    x: x, y: y, width: a["width"] as? Double ?? 1, height: a["height"] as? Double ?? 1)
            }
            let result = await platform.share(items: items, anchor: anchor, from: webView, options: args)
            if let temporary { try? FileManager.default.removeItem(at: temporary) }
            return result.dictionary

        // url.open { url } -> { opened }
        case "url.open":
            let raw = try arg("url")
            switch policy.check(raw) {
            case .failure(let why):
                throw BridgeError(message: "url.open: \(why.message)")
            case .success(let url):
                if env["SPIKE_DRYOPEN"] != nil {
                    spikeLog("NATIVE would open \(url.absoluteString)")
                    return ["opened": false, "dry": true]
                }
                return ["opened": await platform.open(url)]
            }
        case "url.check":  // spike only: the policy without the opening
            switch policy.check(try arg("url")) {
            case .failure(let why): return ["allowed": false, "why": why.message]
            case .success(let url): return ["allowed": true, "url": url.absoluteString]
            }

        // keepAwake.set { on } -> { on }, keepAwake.get {} -> { on }: always the real state
        case "keepAwake.set":
            guard let on = args["on"] as? Bool else { throw BridgeError(message: "keepAwake.set: on is a boolean") }
            return ["on": platform.setKeepAwake(on, mode: args["mode"] as? String ?? "activity")]
        case "keepAwake.get":
            return ["on": platform.keepAwake()]

        case "notifications.permission":
            return await notifications.status()
        case "notifications.request":
            return try await notifications.request(provisional: args["provisional"] as? Bool ?? false)
        case "notifications.schedule":
            let id = try arg("id")
            let seconds: Double
            if let at = args["at"] as? Double {
                seconds = at / 1000 - Date().timeIntervalSince1970
            } else if let after = args["after"] as? Double {
                seconds = after
            } else {
                throw BridgeError(message: "notifications.schedule: at (epoch ms) is required")
            }
            try await notifications.schedule(
                id: id, title: try arg("title"), body: args["body"] as? String ?? "", seconds: seconds)
            return ["id": id]
        case "notifications.pending":
            return ["ids": await notifications.pending()]
        case "notifications.delivered":
            return ["ids": await notifications.delivered()]
        case "notifications.cancel":
            notifications.cancel(try arg("id"))
            return [:]
        case "notifications.cancelAll":
            notifications.cancelAll()
            return [:]
        case "notifications.taps":
            defer { notifications.taps = [] }
            return ["taps": notifications.taps, "foreground": notifications.foreground]

        case "haptics.impact":
            return ["ok": platform.haptic(args["style"] as? String ?? "medium")]

        // debug.*: spike plumbing
        case "debug.scenario":
            return ["name": env["SPIKE_SCENARIO"] ?? "launched", "env": env.filter { $0.key.hasPrefix("SPIKE_") }]
        case "debug.log":
            spikeLog(try arg("line"))
            return [:]
        case "debug.delegateLog":
            defer { delegateLog = [] }
            return ["log": delegateLog]
        case "debug.gesture":
            // Script run by evaluateJavaScript / callAsyncJavaScript: does it count as a gesture?
            guard let webView else { throw BridgeError(message: "no web view") }
            let js = try arg("js")
            if args["via"] as? String == "evaluate" {
                return ["value": try await webView.evaluateJavaScript(js) ?? NSNull()]
            }
            if args["detached"] as? Bool == true {
                let label = args["label"] as? String ?? "gesture"
                Task { @MainActor in
                    do {
                        let value = try await webView.callAsyncJavaScript(js, arguments: [:], in: nil, contentWorld: .page)
                        spikeLog("NATIVE \(label) resolved \(json(value ?? NSNull()))")
                    } catch {
                        spikeLog("NATIVE \(label) threw \(error)")
                    }
                }
                return [:]
            }
            let value = try await webView.callAsyncJavaScript(js, arguments: [:], in: nil, contentWorld: .page)
            return ["value": value ?? NSNull()]
        case "debug.later":
            // Evaluate after a delay, whatever page is loaded by then, and log the answer.
            guard let webView else { throw BridgeError(message: "no web view") }
            let js = try arg("js")
            let label = args["label"] as? String ?? "later"
            let delay = args["delay"] as? Double ?? 3
            Task { @MainActor in
                try? await Task.sleep(nanoseconds: UInt64(delay * 1e9))
                do {
                    let value = try await webView.evaluateJavaScript(js)
                    spikeLog("NATIVE \(label) \(json(value ?? NSNull()))")
                } catch {
                    spikeLog("NATIVE \(label) threw \(error)")
                }
                if args["exit"] as? Bool == true {
                    spikeLog("DONE")
                    exit(0)
                }
            }
            return [:]
        case "debug.exit":
            spikeLog("DONE")
            exit(0)
        default:
            if method.hasPrefix("debug.") {
                return await platform.debug(String(method.dropFirst("debug.".count)), args)
            }
            throw BridgeError(message: "unknown method \"\(method)\"")
        }
    }

    // MARK: links that try to leave the page

    func external(_ url: URL?, from source: String) {
        guard let url else { return }
        switch policy.check(url.absoluteString) {
        case .failure(let why):
            delegateLog.append("\(source): refused \(url.absoluteString) (\(why.message))")
        case .success(let url):
            delegateLog.append("\(source): hand to system \(url.absoluteString)")
            if env["SPIKE_DRYOPEN"] == nil { Task { _ = await platform.open(url) } }
        }
    }

    // target=_blank and window.open land here. Returning nil means no new web view.
    public func webView(
        _ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        delegateLog.append(
            "createWebViewWith url=\(navigationAction.request.url?.absoluteString ?? "nil") "
                + "type=\(navigationAction.navigationType.rawValue) targetFrame=\(navigationAction.targetFrame == nil ? "nil" : "set")")
        external(navigationAction.request.url, from: "createWebViewWith")
        return nil
    }

    // Every navigation. The main frame may only ever show the app's own scheme.
    public func webView(
        _ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void
    ) {
        let url = navigationAction.request.url
        let main = navigationAction.targetFrame?.isMainFrame ?? true
        delegateLog.append(
            "decidePolicyFor url=\(url?.absoluteString ?? "nil") type=\(navigationAction.navigationType.rawValue) "
                + "mainFrame=\(main) targetFrame=\(navigationAction.targetFrame == nil ? "nil" : "set")")
        if url?.scheme == scheme || url?.scheme == "about" || !main {
            decisionHandler(.allow)
            return
        }
        decisionHandler(.cancel)
        if navigationAction.navigationType == .linkActivated {
            external(url, from: "decidePolicyFor")
        } else {
            delegateLog.append("decidePolicyFor: cancelled, not a link the player followed")
        }
    }
}

// MARK: the page, served from spike://app/

final class Files: NSObject, WKURLSchemeHandler {
    let root: URL

    init(root: URL) {
        self.root = root.standardizedFileURL
    }

    func webView(_ webView: WKWebView, start task: any WKURLSchemeTask) {
        let path = task.request.url?.path ?? "/"
        let file = root.appendingPathComponent(path == "/" ? "index.html" : path).standardizedFileURL
        guard file.path.hasPrefix(root.path + "/"), let body = try? Data(contentsOf: file) else {
            task.didFailWithError(URLError(.fileDoesNotExist))
            return
        }
        let types = ["html": "text/html", "js": "text/javascript", "css": "text/css", "png": "image/png"]
        let response = HTTPURLResponse(
            url: task.request.url!, statusCode: 200, httpVersion: nil,
            headerFields: ["Content-Type": types[file.pathExtension] ?? "application/octet-stream"])!
        task.didReceive(response)
        task.didReceive(body)
        task.didFinish()
    }

    func webView(_ webView: WKWebView, stop task: any WKURLSchemeTask) {}
}

@MainActor
final class NavigationLogger: NSObject, WKNavigationDelegate {
    static let shared = NavigationLogger()
    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        spikeLog("NATIVE nav didStartProvisional \(webView.url?.absoluteString ?? "nil")")
    }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: any Error) {
        spikeLog("NATIVE nav didFailProvisional \((error as NSError).domain) \((error as NSError).code) \(error.localizedDescription)")
    }
    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        spikeLog("NATIVE nav didCommit \(webView.url?.absoluteString ?? "nil")")
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        spikeLog("NATIVE nav didFinish \(webView.url?.absoluteString ?? "nil")")
    }
}

@MainActor
public func makeWebView(bridge: Bridge) -> WKWebView {
    let env = ProcessInfo.processInfo.environment
    let root = env["SPIKE_WEB"].map { URL(fileURLWithPath: $0) }
        ?? Bundle.main.resourceURL!.appendingPathComponent("web")
    let config = WKWebViewConfiguration()
    config.userContentController.addScriptMessageHandler(bridge, contentWorld: .page, name: "spike")
    config.setURLSchemeHandler(Files(root: root), forURLScheme: scheme)
    // The default differs: true on macOS, false on iOS. SPIKE_NOPOPUPS makes it false on both.
    spikeLog("NATIVE javaScriptCanOpenWindowsAutomatically default=\(config.preferences.javaScriptCanOpenWindowsAutomatically)")
    if env["SPIKE_NOPOPUPS"] != nil { config.preferences.javaScriptCanOpenWindowsAutomatically = false }
    let webView = WKWebView(frame: .zero, configuration: config)
    webView.isInspectable = true
    bridge.webView = webView
    // SPIKE_NODELEGATES: measure what WKWebView does with links when nobody is asked.
    if env["SPIKE_NODELEGATES"] == nil {
        webView.uiDelegate = bridge
        webView.navigationDelegate = bridge
    } else if env["SPIKE_PASSIVE"] != nil {
        // Watches navigations without deciding any (no decidePolicyFor), to see the default.
        webView.navigationDelegate = NavigationLogger.shared
    }
    webView.load(URLRequest(url: URL(string: "\(scheme)://app/index.html")!))
    return webView
}
