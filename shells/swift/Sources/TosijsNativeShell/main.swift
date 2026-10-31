// The Swift shell: the bridge protocol (src/bridge.tjs) implemented in Swift, over a
// WKWebView. It is the Tauri shell (shells/tauri/src/main.rs) method for method, so the two
// can be compared and swapped.
//
// One script message handler with a reply, `tosijsNative`, carries every call; src/swift.tjs
// is its JS half. The page is served from a custom scheme (tosijs://app/) rather than
// file://, so ES modules load with a real origin. State is the same JSON file, in the same
// place, as the Tauri shell's, so swapping shells keeps the player's saves.
//
// `debug.*` methods exist only in debug builds, as in the Tauri shell.

import AppKit
import WebKit

let appId = "net.tosijs.native-hello"

struct Persisted: Codable {
    var saves: [String: String] = [:]
    var owned: [String] = []
    var achievements: [String] = []
}

struct BridgeError: Error {
    let message: String
}

@MainActor
final class Shell {
    let url: URL
    var data: Persisted

    init() {
        let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        url = support.appendingPathComponent(appId).appendingPathComponent("tosijs-native.json")
        data = (try? Data(contentsOf: url)).flatMap { try? JSONDecoder().decode(Persisted.self, from: $0) }
            ?? Persisted()
    }

    func persist() throws {
        try FileManager.default.createDirectory(
            at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        // .atomic writes then renames, so a crash mid-write cannot leave a truncated save.
        try JSONEncoder().encode(data).write(to: url, options: .atomic)
    }

    func call(_ method: String, _ args: [String: Any]) throws -> [String: Any] {
        func arg(_ name: String) throws -> String {
            guard let value = args[name] as? String else {
                throw BridgeError(message: "missing string argument \"\(name)\"")
            }
            return value
        }
        switch method {
        case "info":
            return ["target": "mac-direct", "shell": "swift", "durability": "device"]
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
        #if DEBUG
        case "debug.mode":
            return ["contract": ProcessInfo.processInfo.environment["TOSIJS_NATIVE_CONTRACT"] != nil]
        case "debug.reset":
            data = Persisted()
            try persist()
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
}

@MainActor
final class Bridge: NSObject, WKScriptMessageHandlerWithReply {
    let shell = Shell()

    func userContentController(
        _ controller: WKUserContentController, didReceive message: WKScriptMessage,
        replyHandler: @escaping @MainActor @Sendable (Any?, String?) -> Void
    ) {
        guard let body = message.body as? [String: Any], let method = body["method"] as? String else {
            replyHandler(nil, "a bridge call is { method, args }")
            return
        }
        do {
            replyHandler(try shell.call(method, body["args"] as? [String: Any] ?? [:]), nil)
        } catch let error as BridgeError {
            replyHandler(nil, error.message)
        } catch {
            replyHandler(nil, error.localizedDescription)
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

final class AppDelegate: NSObject, NSApplicationDelegate {
    func applicationShouldTerminateAfterLastWindowClosed(_ app: NSApplication) -> Bool { true }
}

// The web build: Contents/Resources/web inside a .app; debug builds may point elsewhere.
func webRoot() -> URL {
    #if DEBUG
    if let dir = ProcessInfo.processInfo.environment["TOSIJS_NATIVE_WEB"] {
        return URL(fileURLWithPath: dir)
    }
    #endif
    return Bundle.main.resourceURL!.appendingPathComponent("web")
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)

let bridge = Bridge()
let config = WKWebViewConfiguration()
config.userContentController.addScriptMessageHandler(bridge, contentWorld: .page, name: "tosijsNative")
config.setURLSchemeHandler(Files(root: webRoot()), forURLScheme: "tosijs")

let window = NSWindow(
    contentRect: NSRect(x: 0, y: 0, width: 800, height: 600),
    styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
window.title = "tosijs-native hello"
let webView = WKWebView(frame: window.contentView!.bounds, configuration: config)
webView.autoresizingMask = [.width, .height]
#if DEBUG
webView.isInspectable = true
#endif
window.contentView = webView
window.center()
window.makeKeyAndOrderFront(nil)
webView.load(URLRequest(url: URL(string: "tosijs://app/index.html")!))

app.activate()
app.run()
