// The Swift shells' shared core: the bridge protocol (src/bridge.tjs) in Swift, the save
// file, and the tosijs:// scheme the page is served from. The macOS app
// (Sources/TosijsNativeShell) and the iOS app (ios/) are each a window around
// `makeWebView()`. The iOS build compiles this file into the app directly (bin/ios.ts),
// so nothing here may depend on AppKit or UIKit: what only the app around the web view can
// do (the share sheet, the idle timer) reaches this file through `Platform`.
//
// The shell is built with the app's config (`tosijs-native.config.json` in the web root,
// written at build time). It reads what it may do from that file and never from the page:
// the page is on the other side of a trust boundary.

import Foundation
import WebKit

public let appId = "net.tosijs.native-hello"

// What only the app around the web view can do. Each app supplies one.
@MainActor
public protocol Platform: AnyObject {
    /// Keeps the screen awake, or lets it sleep again. Returns the state now in force.
    func keepAwake(_ on: Bool) -> Bool
    /// Hands a link to the system browser or mail app.
    func open(_ url: URL) async -> Bool
    /// Presents the share sheet. Answers "shared", "cancelled" or "unavailable".
    func share(title: String?, items: [Any]) async -> String
    /// Buys time while the page finishes its pause work. Returns what ends the hold, or nil
    /// where the platform sells no time.
    func holdAwake() -> (@MainActor () -> Void)?
}

struct Persisted: Codable {
    var saves: [String: String] = [:]
    var owned: [String] = []
    var achievements: [String] = []
}

struct BridgeError: Error {
    let message: String
}

// The capability each gated method belongs to: METHOD_CAPABILITY in src/bridge.tjs.
let methodCapability = [
    "awake.set": "keepAwake",
    "links.open": "openExternal",
    "share.open": "share",
]

// The link if the config's openExternal entries allow it. The page sends a link as a
// browser writes it, so anything that would resolve somewhere other than it reads is
// refused rather than normalised: a backslash, a user name, a `.` or `..` segment
// (percent-encoded or not), anything outside printable ASCII. Only https and mailto.
func allowedLink(_ link: String, entries: [String]) -> URL? {
    guard link.unicodeScalars.allSatisfy({ $0.value > 0x20 && $0.value < 0x7f }), !link.contains("\\") else {
        return nil
    }
    if link.hasPrefix("mailto:") {
        return entries.contains("mailto:") ? URL(string: link) : nil
    }
    guard link.hasPrefix("https://") else { return nil }
    let end = link.firstIndex(where: { $0 == "?" || $0 == "#" }) ?? link.endIndex
    let rest = link[link.index(link.startIndex, offsetBy: "https://".count)..<end]
    guard let slash = rest.firstIndex(of: "/"), slash > rest.startIndex else { return nil }
    if rest[..<slash].contains("@") { return nil }
    for segment in rest[slash...].split(separator: "/", omittingEmptySubsequences: false) {
        let plain = segment.lowercased().replacingOccurrences(of: "%2e", with: ".")
        if plain == "." || plain == ".." { return nil }
    }
    guard entries.contains(where: { $0 != "mailto:" && link.hasPrefix($0) }) else { return nil }
    return URL(string: link)
}

@MainActor
final class Shell {
    let url: URL
    var data: Persisted
    // What the app's config declares, from the bundle. Debug builds may swap it per
    // contract case (`debug.reset`); nothing else can change it.
    let bundled: [String: Any]
    var capabilities: [String: Any]
    weak var platform: Platform?
    var emit: (String, [String: Any]) -> Void = { _, _ in }
    private var hold: (@MainActor () -> Void)?

    init(root: URL) {
        let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        url = support.appendingPathComponent(appId).appendingPathComponent("tosijs-native.json")
        data = (try? Data(contentsOf: url)).flatMap { try? JSONDecoder().decode(Persisted.self, from: $0) }
            ?? Persisted()
        // No config in the bundle means nothing is declared: closed by default.
        let config = (try? Data(contentsOf: root.appendingPathComponent("tosijs-native.config.json")))
            .flatMap { try? JSONSerialization.jsonObject(with: $0) } as? [String: Any]
        bundled = config?["capabilities"] as? [String: Any] ?? [:]
        capabilities = bundled
    }

    // True when nobody is there to answer a sheet: a contract run (debug builds only).
    var unattended: Bool {
        #if DEBUG
        return ProcessInfo.processInfo.environment["TOSIJS_NATIVE_CONTRACT"] != nil
        #else
        return false
        #endif
    }

    func persist() throws {
        try FileManager.default.createDirectory(
            at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        // .atomic writes then renames, so a crash mid-write cannot leave a truncated save.
        try JSONEncoder().encode(data).write(to: url, options: .atomic)
    }

    // Saves changed from outside this run (another device, through the cloud store): take
    // them, nil meaning removed there, and tell the page which keys.
    func external(_ changes: [String: String?]) {
        for (key, value) in changes {
            data.saves[key] = value
        }
        try? persist()
        emit("store.changed", ["keys": changes.keys.sorted()])
    }

    // The app is leaving the foreground or the machine is going to sleep: buy time (where
    // the platform sells it) until the page says it has finished, then tell the page.
    func pause() {
        if hold == nil { hold = platform?.holdAwake() }
        emit("pause", [:])
    }

    func resume() {
        settled()
        emit("resume", [:])
    }

    func settled() {
        hold?()
        hold = nil
    }

    func call(_ method: String, _ args: [String: Any]) async throws -> [String: Any] {
        func arg(_ name: String) throws -> String {
            guard let value = args[name] as? String else {
                throw BridgeError(message: "missing string argument \"\(name)\"")
            }
            return value
        }
        if let capability = methodCapability[method], capabilities[capability] == nil {
            throw BridgeError(message: "\(method): \"\(capability)\" is not declared in config.capabilities")
        }
        switch method {
        case "info":
            // Only a Mac build is a direct download; every other Apple platform this core
            // could be built for (iPhone, iPad, Vision Pro) is the App Store's.
            #if os(macOS)
            let target = "mac-direct"
            #else
            let target = "ios"
            #endif
            // Every capability this shell knows is available on both platforms, so what it
            // has is what the config declares.
            let has = ["keepAwake", "openExternal", "share"].filter { capabilities[$0] != nil }
            // An uninstall deletes the app's container on both, so saves are `device`.
            return ["target": target, "shell": "swift", "durability": "device", "capabilities": has]
        case "products.owned", "products.restore":
            return ["owned": data.owned]
        case "products.purchase":
            _ = try arg("productId")
            return ["status": "failed", "owned": data.owned]
        case "achievements.unlocked":
            return ["unlocked": data.achievements]
        case "achievements.unlock":
            let id = try arg("achievementId")
            if !data.achievements.contains(id) {
                data.achievements.append(id)
                try persist()
            }
            return ["unlocked": data.achievements]
        case "store.get":
            return ["value": data.saves[try arg("key")] ?? NSNull()]
        case "store.set":
            data.saves[try arg("key")] = try arg("value")
            try persist()
            return [:]
        case "store.remove":
            data.saves.removeValue(forKey: try arg("key"))
            try persist()
            return [:]
        case "store.keys":
            return ["keys": data.saves.keys.sorted()]
        case "splash.hide":
            return [:]
        case "lifecycle.settled":
            settled()
            return [:]
        case "awake.set":
            guard let on = args["on"] as? Bool else {
                throw BridgeError(message: "awake.set: \"on\" must be true or false")
            }
            return ["on": platform?.keepAwake(on) ?? false]
        case "links.open":
            let link = try arg("url")
            guard let url = allowedLink(link, entries: capabilities["openExternal"] as? [String] ?? []) else {
                throw BridgeError(message: "links.open: \"\(link)\" is not an allowed link")
            }
            if unattended { return [:] }
            guard let platform, await platform.open(url) else {
                throw BridgeError(message: "links.open: the system would not open \"\(link)\"")
            }
            return [:]
        case "share.open":
            return ["status": try await share(args)]
        #if DEBUG
        case "debug.mode":
            // `try` names a button of the hello page to press at launch, so a capability
            // can be watched working without anyone tapping.
            return [
                "contract": unattended,
                "try": ProcessInfo.processInfo.environment["TOSIJS_NATIVE_TRY"] ?? NSNull(),
            ]
        case "debug.reset":
            data = Persisted()
            try persist()
            capabilities = args["capabilities"] as? [String: Any] ?? bundled
            _ = platform?.keepAwake(false)
            settled()
            return [:]
        case "debug.external":
            // A save arrives as the cloud store would deliver it from another device.
            external([try arg("key"): args["value"] as? String])
            return [:]
        case "debug.emit":
            // Sends an event to the page the way the shell's own lifecycle does.
            switch try arg("event") {
            case "pause": pause()
            case "resume": resume()
            case let event: emit(event, args["payload"] as? [String: Any] ?? [:])
            }
            return [:]
        case "debug.report":
            let report = args["report"] ?? NSNull()
            let json = (try? JSONSerialization.data(withJSONObject: report, options: [.fragmentsAllowed]))
                .flatMap { String(data: $0, encoding: .utf8) } ?? "null"
            print("TOSIJS_NATIVE_CONTRACT_REPORT \(json)")
            fflush(stdout)
            let failed = (report as? [[String: Any]])?.contains { ($0["outcome"] as? String) == "failed" } ?? true
            exit(failed ? 1 : 0)
        #endif
        default:
            throw BridgeError(message: "unknown method \"\(method)\"")
        }
    }

    // Checks what the page wants shared, writes its files where the sheet can read them,
    // and presents the sheet. Unattended, it stops after the checks.
    private func share(_ args: [String: Any]) async throws -> String {
        var items: [Any] = []
        if let text = args["text"] as? String, !text.isEmpty { items.append(text) }
        if let link = args["url"] as? String {
            guard link.hasPrefix("https://"), let url = URL(string: link) else {
                throw BridgeError(message: "share.open: url must be an https link (got \"\(link)\")")
            }
            items.append(url)
        }
        var files: [(name: String, data: Data)] = []
        for file in args["files"] as? [[String: Any]] ?? [] {
            guard let name = file["name"] as? String, !name.isEmpty, !name.hasPrefix("."),
                  !name.contains("/"), !name.contains("\\"),
                  name.unicodeScalars.allSatisfy({ $0.value >= 0x20 })
            else {
                throw BridgeError(message: "share.open: a file name must be a plain name, not a path")
            }
            guard let data = (file["base64"] as? String).flatMap({ Data(base64Encoded: $0) }) else {
                throw BridgeError(message: "share.open: file \"\(name)\" is not base64")
            }
            files.append((name, data))
        }
        guard !items.isEmpty || !files.isEmpty else {
            throw BridgeError(message: "share.open: nothing to share")
        }
        if unattended { return "cancelled" }
        guard let platform else { return "unavailable" }
        if !files.isEmpty {
            // A fresh folder per share, so a name cannot land on anything that exists.
            let folder = FileManager.default.temporaryDirectory
                .appendingPathComponent("share-\(UUID().uuidString)", isDirectory: true)
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            for file in files {
                let url = folder.appendingPathComponent(file.name)
                try file.data.write(to: url)
                items.append(url)
            }
        }
        return await platform.share(title: args["title"] as? String, items: items)
    }
}

@MainActor
public final class Bridge: NSObject, WKScriptMessageHandlerWithReply {
    let shell = Shell(root: webRoot())
    weak var webView: WKWebView?

    public init(platform: Platform) {
        super.init()
        shell.platform = platform
        shell.emit = { [weak self] event, payload in self?.emit(event, payload) }
    }

    /// The app is leaving the foreground, or the machine is going to sleep.
    public func pause() { shell.pause() }
    /// The app is back.
    public func resume() { shell.resume() }

    // An event for the page: a CustomEvent on window named tosijs-native:<event>, which
    // src/swift.tjs listens for.
    func emit(_ event: String, _ payload: [String: Any]) {
        guard let webView, event.allSatisfy({ $0.isLetter || $0 == "." }),
              let detail = (try? JSONSerialization.data(withJSONObject: payload))
                  .flatMap({ String(data: $0, encoding: .utf8) })
        else { return }
        webView.evaluateJavaScript(
            "window.dispatchEvent(new CustomEvent('tosijs-native:\(event)', { detail: \(detail) }))")
    }

    public func userContentController(
        _ controller: WKUserContentController, didReceive message: WKScriptMessage,
        replyHandler: @escaping @MainActor @Sendable (Any?, String?) -> Void
    ) {
        guard let body = message.body as? [String: Any], let method = body["method"] as? String else {
            replyHandler(nil, "a bridge call is { method, args }")
            return
        }
        let args = body["args"] as? [String: Any] ?? [:]
        Task { @MainActor in
            do {
                replyHandler(try await shell.call(method, args), nil)
            } catch let error as BridgeError {
                replyHandler(nil, error.message)
            } catch {
                replyHandler(nil, error.localizedDescription)
            }
        }
    }
}

// Serves the web build from `root` at tosijs://app/, and nothing outside it.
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
        let types = ["html": "text/html", "js": "text/javascript", "css": "text/css",
                     "json": "application/json", "svg": "image/svg+xml", "png": "image/png",
                     "wasm": "application/wasm"]
        let response = HTTPURLResponse(
            url: task.request.url!, statusCode: 200, httpVersion: nil,
            headerFields: ["Content-Type": types[file.pathExtension] ?? "application/octet-stream"])!
        task.didReceive(response)
        task.didReceive(body)
        task.didFinish()
    }

    func webView(_ webView: WKWebView, stop task: any WKURLSchemeTask) {}
}

// The web build: `web` in the app's resources; debug builds may point elsewhere.
func webRoot() -> URL {
    #if DEBUG
    if let dir = ProcessInfo.processInfo.environment["TOSIJS_NATIVE_WEB"] {
        return URL(fileURLWithPath: dir)
    }
    #endif
    return Bundle.main.resourceURL!.appendingPathComponent("web")
}

// The configured web view both apps put in their window: the bridge handler, the scheme,
// and the page.
@MainActor
public func makeWebView(bridge: Bridge) -> WKWebView {
    let config = WKWebViewConfiguration()
    config.userContentController.addScriptMessageHandler(bridge, contentWorld: .page, name: "tosijsNative")
    config.setURLSchemeHandler(Files(root: webRoot()), forURLScheme: "tosijs")
    // Without this the page has no Fullscreen API at all, and a game wants one.
    config.preferences.isElementFullscreenEnabled = true
    let webView = WKWebView(frame: .zero, configuration: config)
    #if DEBUG
    webView.isInspectable = true
    #endif
    bridge.webView = webView
    webView.load(URLRequest(url: URL(string: "tosijs://app/index.html")!))
    return webView
}
