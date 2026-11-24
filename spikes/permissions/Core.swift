// Spike: the tosijs-native Swift shell's core with a permission gate and a hardened bridge.
// Foundation + WebKit only (as shells/swift/Sources/TosijsNativeCore/Core.swift), so the
// same file compiles into the macOS app (SwiftPM) and the iOS app (swiftc). The system
// permission APIs are in Permissions.swift. Everything named SPIKE_* or debug.* is test
// scaffolding, not part of the design.

import Foundation
import WebKit

public let appScheme = "tosijs"
public let appHost = "app"

let environment = ProcessInfo.processInfo.environment
func flag(_ name: String) -> String? { environment[name] }

struct BridgeError: Error {
    let message: String
    init(_ message: String) { self.message = message }
}

// What the native side saw, handed back in the report.
@MainActor
public final class Recorder {
    public static let shared = Recorder()
    let start = Date()
    var events: [String] = []
    var calls: [[String: Any]] = []

    public func note(_ text: String) {
        events.append(String(format: "[%.2fs] ", Date().timeIntervalSince(start)) + text)
        NSLog("SPIKE %@", text)
    }
}

// The app's declared permissions: name -> reason. The build writes them into Info.plist
// (TosijsPermissions) from the config, next to the usage-description keys they imply.
public struct ShellConfig: Sendable {
    public let permissions: [String: String]
    public let openExternal: Bool

    public static func fromBundle() -> ShellConfig {
        ShellConfig(
            permissions: Bundle.main.object(forInfoDictionaryKey: "TosijsPermissions") as? [String: String] ?? [:],
            openExternal: flag("SPIKE_OPEN_EXTERNAL") == "1")
    }

    func declared(_ name: String) -> Bool { permissions[name] != nil }
    var declaredList: String { permissions.isEmpty ? "none" : permissions.keys.sorted().joined(separator: ", ") }
}

// THE CHECK (question 6a): only the main frame of tosijs://app is the app.
@MainActor
func isAppFrame(_ frame: WKFrameInfo) -> Bool {
    let origin = frame.securityOrigin
    return frame.isMainFrame && origin.protocol == appScheme && origin.host == appHost && origin.port == 0
}

@MainActor
public final class Bridge: NSObject, WKScriptMessageHandlerWithReply {
    public let config = ShellConfig.fromBundle()
    let permissions: Permissions
    public weak var webView: WKWebView?
    // The platform file supplies what needs UIKit / AppKit.
    public var uiProbe: @MainActor () -> [String: Any] = { [:] }
    public var openExternal: @MainActor (URL) -> Void = { _ in }
    var delegates: [AnyObject] = []
    var defaults: [String: Any] = [:]
    var reported = false
    let harden = flag("SPIKE_HARDEN") != "0"

    public override init() {
        permissions = Permissions(config: config)
        super.init()
        let seconds = Double(flag("SPIKE_WATCHDOG") ?? "") ?? 30
        DispatchQueue.main.asyncAfter(deadline: .now() + seconds) { [weak self] in
            self?.report(page: NSNull(), why: "watchdog: the page never reported")
        }
    }

    public func userContentController(
        _ controller: WKUserContentController, didReceive message: WKScriptMessage,
        replyHandler: @escaping @MainActor @Sendable (Any?, String?) -> Void
    ) {
        let frame = message.frameInfo
        let origin = frame.securityOrigin
        // The frame must be the app's, and the message must come from the web view this
        // bridge was made for (a second web view sharing the content controller is not it).
        let trusted = isAppFrame(frame) && message.webView === webView
        guard let body = message.body as? [String: Any], let method = body["method"] as? String else {
            replyHandler(nil, "a bridge call is { method, args }")
            return
        }
        let args = body["args"] as? [String: Any] ?? [:]
        if !trusted || method == "info" {
            Recorder.shared.calls.append([
                "method": method, "isMainFrame": frame.isMainFrame, "protocol": origin.protocol,
                "host": origin.host, "port": origin.port,
                "frameURL": frame.request.url?.absoluteString ?? "nil", "trusted": trusted,
                "answered": trusted || !harden,
            ])
        }
        if harden && !trusted {
            replyHandler(nil, "tosijs-native: the bridge answers only the main frame of \(appScheme)://\(appHost)")
            return
        }
        Task { @MainActor in
            do {
                replyHandler(try await self.call(method, args), nil)
            } catch let error as BridgeError {
                replyHandler(nil, error.message)
            } catch {
                replyHandler(nil, error.localizedDescription)
            }
        }
    }

    func call(_ method: String, _ args: [String: Any]) async throws -> [String: Any] {
        func arg(_ name: String) throws -> String {
            guard let value = args[name] as? String else {
                throw BridgeError("missing string argument \"\(name)\"")
            }
            return value
        }
        switch method {
        case "info":
            #if os(iOS)
            return ["target": "ios", "shell": "swift", "durability": "device"]
            #else
            return ["target": "mac-direct", "shell": "swift", "durability": "device"]
            #endif
        // The two new bridge methods (question 4).
        case "permissions.query":
            return ["state": try await permissions.query(try arg("name")).rawValue]
        case "permissions.request":
            return ["state": try await permissions.request(try arg("name")).rawValue]

        case "debug.mode":
            return [
                "scenario": flag("SPIKE_SCENARIO") ?? "features",
                "env": environment.filter { $0.key.hasPrefix("SPIKE_") },
            ]
        case "debug.ui":
            return uiProbe()
        case "debug.gesture":
            // evaluateJavaScript runs with a user gesture, which the page cannot fake.
            let name = try arg("name")
            webView?.evaluateJavaScript("window.__g[\"\(name)\"]();0", completionHandler: nil)
            return [:]
        case "debug.note":
            Recorder.shared.note("page: " + (try arg("text")))
            return [:]
        case "debug.unsafe":
            return try await permissions.unsafe(try arg("what"))
        case "debug.report":
            report(page: args["report"] ?? NSNull(), why: "page reported")
            return [:]
        default:
            throw BridgeError("unknown method \"\(method)\"")
        }
    }

    func report(page: Any, why: String) {
        guard !reported else { return }
        reported = true
        let plist = Bundle.main.infoDictionary ?? [:]
        let native: [String: Any] = [
            "why": why,
            "declared": config.permissions,
            "usageKeys": plist.filter { $0.key.hasSuffix("UsageDescription") },
            "events": Recorder.shared.events,
            "bridgeCalls": Recorder.shared.calls,
            "webViewDefaults": defaults,
            "ui": uiProbe(),
            "url": webView?.url?.absoluteString ?? "nil",
        ]
        let data = (try? JSONSerialization.data(
            withJSONObject: ["page": page, "native": native], options: [.prettyPrinted, .sortedKeys, .fragmentsAllowed]))
            ?? Data("{\"error\":\"unserialisable report\"}".utf8)
        let out = flag("SPIKE_OUT").map { URL(fileURLWithPath: $0) }
            ?? FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("report.json")
        try? FileManager.default.createDirectory(at: out.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? data.write(to: out, options: .atomic)
        #if os(macOS)
        exit(0)
        #endif
    }
}

// Serves web/app at tosijs://app/ and web/other at tosijs://other/ (a second origin, for
// the iframe test), and nothing outside them. The response headers are where the app's
// policy goes: Content-Security-Policy and Permissions-Policy.
@MainActor
final class Files: NSObject, WKURLSchemeHandler {
    let root: URL

    init(root: URL) {
        self.root = root.standardizedFileURL
    }

    func webView(_ webView: WKWebView, start task: any WKURLSchemeTask) {
        guard let url = task.request.url, let host = url.host, host == appHost || host == "other" else {
            task.didFailWithError(URLError(.badURL))
            return
        }
        let base = root.appendingPathComponent(host).standardizedFileURL
        let file = base.appendingPathComponent(url.path == "/" ? "index.html" : url.path).standardizedFileURL
        guard file.path.hasPrefix(base.path + "/"), let body = try? Data(contentsOf: file) else {
            task.didFailWithError(URLError(.fileDoesNotExist))
            return
        }
        let types = ["html": "text/html", "js": "text/javascript", "css": "text/css",
                     "json": "application/json", "svg": "image/svg+xml", "png": "image/png",
                     "wasm": "application/wasm"]
        var headers = ["Content-Type": types[file.pathExtension] ?? "application/octet-stream",
                       "Cache-Control": "no-store"]
        if host == appHost, let csp = flag("SPIKE_CSP") { headers["Content-Security-Policy"] = csp }
        if host == appHost, let policy = flag("SPIKE_PP") { headers["Permissions-Policy"] = policy }
        let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: headers)!
        task.didReceive(response)
        task.didReceive(body)
        task.didFinish()
    }

    func webView(_ webView: WKWebView, stop task: any WKURLSchemeTask) {}
}

// Navigation (question 6b): the main frame stays on tosijs://app; nothing opens a window.
@MainActor
final class Nav: NSObject, WKNavigationDelegate {
    unowned let bridge: Bridge
    let closed = flag("SPIKE_NAV") != "open"

    init(bridge: Bridge) { self.bridge = bridge }

    func webView(
        _ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
        decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void
    ) {
        let url = action.request.url
        let isApp = url?.scheme == appScheme && url?.host == appHost
        let target = action.targetFrame.map { $0.isMainFrame ? "main" : "subframe" } ?? "new-window"
        var policy = WKNavigationActionPolicy.allow
        var handoff = false
        if closed {
            switch target {
            case "main": policy = isApp ? .allow : .cancel
            // A subframe may show the app's own pages (and about:blank / srcdoc), nothing remote.
            case "subframe": policy = isApp || url?.scheme == "about" || flag("SPIKE_FRAMES") == "open" ? .allow : .cancel
            default: policy = .cancel
            }
            // Refused web links go to the system browser only if the config says so, and
            // only when a person activated the link.
            if policy == .cancel, bridge.config.openExternal, action.navigationType == .linkActivated,
               let url, url.scheme == "https" {
                handoff = true
                bridge.openExternal(url)
            }
        }
        Recorder.shared.note(
            "nav decidePolicy target=\(target) type=\(action.navigationType.rawValue) url=\(url?.absoluteString ?? "nil") -> "
                + (policy == .allow ? "allow" : "cancel") + (handoff ? " + openExternal" : ""))
        decisionHandler(policy)
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        Recorder.shared.note("nav didCommit \(webView.url?.absoluteString ?? "nil")")
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: any Error) {
        Recorder.shared.note("nav didFailProvisional \((error as NSError).code) \(error.localizedDescription)")
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        Recorder.shared.note("web content process terminated")
    }
}

// The UI delegate without permission methods: what WebKit does when the shell says nothing.
@MainActor
class BaseUI: NSObject, WKUIDelegate {
    let config: ShellConfig
    let mode: String

    init(config: ShellConfig, mode: String) {
        self.config = config
        self.mode = mode
    }

    // target=_blank and window.open land here once decidePolicyFor allows them. nil = no window.
    func webView(
        _ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
        for action: WKNavigationAction, windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        Recorder.shared.note("ui createWebViewWith url=\(action.request.url?.absoluteString ?? "nil") -> nil")
        return nil
    }

    // <input type=file>. Not implemented: macOS cancels, iOS shows Safari's picker (photo
    // library, camera, files). nil = cancelled, so file inputs are closed by default.
    @available(iOS 18.4, macOS 10.12, *)
    func webView(
        _ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
        initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor @Sendable ([URL]?) -> Void
    ) {
        Recorder.shared.note("ui runOpenPanel -> nil (cancelled)")
        completionHandler(nil)
    }

    // Test scaffolding: SPIKE_OPENPANEL=0 pretends the method above is not implemented.
    override func responds(to selector: Selector!) -> Bool {
        if flag("SPIKE_OPENPANEL") == "0", selector.map(NSStringFromSelector)?.contains("runOpenPanel") == true {
            return false
        }
        return super.responds(to: selector)
    }

    func decide(_ what: String, _ names: [String], _ origin: WKSecurityOrigin, _ frame: WKFrameInfo) -> WKPermissionDecision {
        let decision: WKPermissionDecision
        switch mode {
        case "deny": decision = .deny
        case "grant": decision = .grant
        case "prompt": decision = .prompt
        // THE GATE (question 5): declared in config, and asked by the app's own main frame.
        default: decision = isAppFrame(frame) && names.allSatisfy(config.declared) ? .grant : .deny
        }
        let text = decision == .grant ? "grant" : decision == .deny ? "deny" : "prompt"
        Recorder.shared.note(
            "ui \(what) \(names.joined(separator: "+")) topOrigin=\(origin.protocol)://\(origin.host) "
                + "frame.isMainFrame=\(frame.isMainFrame) mode=\(mode) -> \(text)")
        return decision
    }
}

@MainActor
class GateUI: BaseUI {
    func webView(
        _ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
        initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
        decisionHandler: @escaping @MainActor @Sendable (WKPermissionDecision) -> Void
    ) {
        let names = type == .camera ? ["camera"] : type == .microphone ? ["microphone"] : ["camera", "microphone"]
        decisionHandler(decide("requestMediaCapturePermission", names, origin, frame))
    }

    #if os(iOS)
    func webView(
        _ webView: WKWebView, requestDeviceOrientationAndMotionPermissionFor origin: WKSecurityOrigin,
        initiatedByFrame frame: WKFrameInfo,
        decisionHandler: @escaping @MainActor @Sendable (WKPermissionDecision) -> Void
    ) {
        decisionHandler(decide("requestDeviceOrientationAndMotionPermission", ["motion"], origin, frame))
    }
    #endif
}

// Geolocation has no public per-request delegate in the 26.5 SDKs. This is the SPI one.
@MainActor
final class GateUIGeoSPI: GateUI {
    @objc(_webView:requestGeolocationPermissionForOrigin:initiatedByFrame:decisionHandler:)
    func geolocationSPI(
        _ webView: WKWebView, origin: WKSecurityOrigin, frame: WKFrameInfo,
        decisionHandler: @escaping (WKPermissionDecision) -> Void
    ) {
        decisionHandler(decide("_requestGeolocationPermission(SPI)", ["geolocation"], origin, frame))
    }
}

// The selector WebKit's main branch declares public from OS 27; is it honoured on 26.5?
@MainActor
final class GateUIGeo27: GateUI {
    @objc(webView:requestGeolocationPermissionForOrigin:initiatedByFrame:decisionHandler:)
    func geolocation27(
        _ webView: WKWebView, origin: WKSecurityOrigin, frame: WKFrameInfo,
        decisionHandler: @escaping (WKPermissionDecision) -> Void
    ) {
        decisionHandler(decide("requestGeolocationPermission(public in 27)", ["geolocation"], origin, frame))
    }
}

func webRoot() -> URL {
    if let dir = flag("SPIKE_WEB") { return URL(fileURLWithPath: dir) }
    return Bundle.main.resourceURL!.appendingPathComponent("web")
}

@MainActor
public func makeWebView(bridge: Bridge) -> WKWebView {
    let config = WKWebViewConfiguration()
    let defaults: [String: Any] = [
        "javaScriptCanOpenWindowsAutomatically": config.preferences.javaScriptCanOpenWindowsAutomatically,
        "isElementFullscreenEnabled": config.preferences.isElementFullscreenEnabled,
        "isFraudulentWebsiteWarningEnabled": config.preferences.isFraudulentWebsiteWarningEnabled,
        "isTextInteractionEnabled": config.preferences.isTextInteractionEnabled,
        "limitsNavigationsToAppBoundDomains": config.limitsNavigationsToAppBoundDomains,
        "upgradeKnownHostsToHTTPS": config.upgradeKnownHostsToHTTPS,
        "allowsContentJavaScript": config.defaultWebpagePreferences.allowsContentJavaScript,
        "websiteDataStore.isPersistent": config.websiteDataStore.isPersistent,
        "mediaTypesRequiringUserActionForPlayback": config.mediaTypesRequiringUserActionForPlayback.rawValue,
        "allowsAirPlayForMediaPlayback": config.allowsAirPlayForMediaPlayback,
    ]
    config.userContentController.addScriptMessageHandler(bridge, contentWorld: .page, name: "tosijsNative")
    config.setURLSchemeHandler(Files(root: webRoot()), forURLScheme: appScheme)
    if flag("SPIKE_JSWIN") == "0" { config.preferences.javaScriptCanOpenWindowsAutomatically = false }
    if flag("SPIKE_MOCK") == "1" {
        // SPI, for the simulator only: fake camera and microphone, still asking the delegate.
        config.preferences.setValue(true, forKey: "mockCaptureDevicesEnabled")
        config.preferences.setValue(true, forKey: "mockCaptureDevicesPromptEnabled")
    }
    if flag("SPIKE_MOCK") == "0" {
        // The simulator's WebKit fakes capture devices and then skips the system permission.
        // Turning that off (SPI) makes it behave like a device: real AVCapture, real TCC.
        config.preferences.setValue(false, forKey: "mockCaptureDevicesEnabled")
    }
    if flag("SPIKE_GUARD") != "0" {
        // THE CAPTURE GUARD. WebKit asks the system for camera or microphone access BEFORE it
        // asks the UI delegate, and asking for a kind whose usage key is missing kills the
        // app. With neither key WebKit hides navigator.mediaDevices; with one of the two,
        // nothing native stands between the page and that crash. So an undeclared kind is
        // refused in the page, in every frame, before WebKit sees the request.
        let source = """
        (() => {
          const declared = { audio: \(bridge.config.declared("microphone")), video: \(bridge.config.declared("camera")) }
          const names = { audio: 'microphone', video: 'camera' }
          if (!navigator.mediaDevices) return
          const proto = Object.getPrototypeOf(navigator.mediaDevices)
          const getUserMedia = proto.getUserMedia
          Object.defineProperty(proto, 'getUserMedia', { configurable: false, writable: false,
            value: function (constraints) {
              for (const kind of ['audio', 'video']) {
                if (constraints && constraints[kind] && !declared[kind]) {
                  return Promise.reject(new DOMException(
                    'tosijs-native: ' + names[kind] + ' is not declared in the config', 'NotAllowedError'))
                }
              }
              return getUserMedia.call(this, constraints)
            } })
        })()
        """
        config.userContentController.addUserScript(
            WKUserScript(source: source, injectionTime: .atDocumentStart, forMainFrameOnly: false))
    }
    if flag("SPIKE_GEO") == "script", !bridge.config.declared("geolocation") {
        // Public API only: an undeclared geolocation fails at once instead of never
        // answering. A courtesy to the page, not the boundary (the missing usage key is).
        let source = """
        (() => {
          const refuse = (ok, fail) => {
            if (typeof fail == 'function') setTimeout(() => fail({ code: 1, PERMISSION_DENIED: 1,
              POSITION_UNAVAILABLE: 2, TIMEOUT: 3,
              message: 'tosijs-native: geolocation is not declared in the config' }), 0)
          }
          const proto = Object.getPrototypeOf(navigator.geolocation)
          Object.defineProperty(proto, 'getCurrentPosition', { value: refuse })
          Object.defineProperty(proto, 'watchPosition', { value: (ok, fail) => (refuse(ok, fail), 0) })
        })()
        """
        config.userContentController.addUserScript(
            WKUserScript(source: source, injectionTime: .atDocumentStart, forMainFrameOnly: false))
    }
    let webView = WKWebView(frame: .zero, configuration: config)
    bridge.defaults = defaults.merging([
        "isInspectable": webView.isInspectable,
        "allowsLinkPreview": webView.allowsLinkPreview,
        "allowsBackForwardNavigationGestures": webView.allowsBackForwardNavigationGestures,
    ]) { a, _ in a }
    if flag("SPIKE_INSPECT") == "1" { webView.isInspectable = true }

    let mode = flag("SPIKE_DELEGATE") ?? "gate"
    let ui: BaseUI
    switch (mode, flag("SPIKE_GEO") ?? "none") {
    case ("none", _): ui = BaseUI(config: bridge.config, mode: mode)
    case (_, "spi"): ui = GateUIGeoSPI(config: bridge.config, mode: mode)
    case (_, "27"): ui = GateUIGeo27(config: bridge.config, mode: mode)
    default: ui = GateUI(config: bridge.config, mode: mode)
    }
    let nav = Nav(bridge: bridge)
    bridge.delegates = [ui, nav]
    webView.uiDelegate = flag("SPIKE_DELEGATE") == "nil" ? nil : ui
    webView.navigationDelegate = nav
    bridge.webView = webView
    webView.load(URLRequest(url: URL(string: "\(appScheme)://\(appHost)/index.html")!))
    return webView
}
