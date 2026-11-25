// Background spike, the part shared by the iOS and macOS apps: options, a JSON-lines log,
// the tosijs://app/ scheme the page is served from (as shells/swift Core.swift serves it,
// with byte ranges added so an <audio> element can load from it), and the two message
// handlers the page talks through. No AppKit or UIKit here.
//
// Built on spikes/lifecycle-apple/Core.swift.

import Foundation
import WebKit

public func nowMs() -> Double { (Date().timeIntervalSince1970 * 1000).rounded() }

/// Options: `-key value` launch arguments first, then `config.json` beside the log. The
/// file matters because a launch by the system (a background task, a silent push) carries
/// no arguments.
public enum Options {
    public static var file: [String: Any] = [:]
    public static func load(_ url: URL) {
        guard let data = try? Data(contentsOf: url),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        else { return }
        file = json
    }
}

public func option(_ key: String) -> String? {
    if let arg = UserDefaults.standard.volatileDomain(forName: UserDefaults.argumentDomain)[key] {
        return "\(arg)"
    }
    if let value = Options.file[key] { return "\(value)" }
    return nil
}

public final class Log {
    public static let shared = Log()
    private var handle: FileHandle?
    private let lock = NSLock()
    public private(set) var path = ""

    /// Appends: one run can span several processes (the system relaunches the app).
    public func open(_ path: String) {
        self.path = path
        if !FileManager.default.fileExists(atPath: path) {
            FileManager.default.createFile(atPath: path, contents: nil)
        }
        handle = FileHandle(forWritingAtPath: path)
        handle?.seekToEndOfFile()
    }

    /// One line: the fields, plus the native wall clock (`nwall`, ms) and the pid.
    public func write(_ ev: String?, _ fields: [String: Any] = [:], src: String = "native") {
        var entry = fields
        entry["src"] = src
        if let ev { entry["ev"] = ev }
        entry["nwall"] = nowMs()
        entry["pid"] = ProcessInfo.processInfo.processIdentifier
        guard let data = try? JSONSerialization.data(withJSONObject: entry, options: [.sortedKeys]) else { return }
        lock.lock()
        handle?.write(data)
        handle?.write(Data([0x0A]))
        lock.unlock()
    }
}

public let appScheme = "tosijs"
public let startURL = URL(string: "tosijs://app/index.html")!

public final class Spike: NSObject, WKScriptMessageHandler, WKScriptMessageHandlerWithReply,
    WKURLSchemeHandler, WKNavigationDelegate
{
    public var webView: WKWebView?
    /// `call` messages from the page: (body, reply).
    public var onCall: (([String: Any], @escaping (Any?) -> Void) -> Void)?
    /// Runs once the page has said it is ready (its script ran to the end).
    private var whenReady: [() -> Void] = []
    public private(set) var isReady = false
    public var recover = option("recover") ?? "reload"
    let root: URL

    public init(root: URL) {
        self.root = root.standardizedFileURL
    }

    public var webPid: Int {
        // Private, spike only: OUR web content process, for the log.
        (webView?.value(forKey: "_webProcessIdentifier") as? NSNumber)?.intValue ?? 0
    }

    public func makeWebView(frame: CGRect = .zero, extra: [String: Any] = [:]) -> WKWebView {
        let config = WKWebViewConfiguration()
        var pageConfig: [String: Any] = [
            "server": option("server") ?? "http://127.0.0.1:8047",
            "autoplay": option("autoplay") ?? "none",
            "mediaSession": option("mediaSession") ?? "on",
            "onEnded": option("onEnded") ?? "none",
            "tickMs": Int(option("tickMs") ?? "500") ?? 500,
            "sessionType": option("sessionType") ?? "",
        ]
        for (key, value) in extra { pageConfig[key] = value }
        let json = String(data: try! JSONSerialization.data(withJSONObject: pageConfig), encoding: .utf8)!
        config.userContentController.addUserScript(WKUserScript(
            source: "window.__config = \(json)", injectionTime: .atDocumentStart, forMainFrameOnly: true))
        config.userContentController.add(self, name: "log")
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "call")
        config.setURLSchemeHandler(self, forURLScheme: appScheme)
        if let policy = option("inactivePolicy") {
            // .suspend (default) / .throttle / .none: for a web view that is not in a window.
            config.preferences.inactiveSchedulingPolicy =
                policy == "none" ? .none : policy == "suspend" ? .suspend : .throttle
        }
        // "gesture": WebKit's default (iOS: a tap is needed to start audio). The spike has no
        // finger, so by default it lets the page start audio itself.
        if option("userAction") != "gesture" {
            config.mediaTypesRequiringUserActionForPlayback = []
        }
        #if os(iOS)
        config.allowsInlineMediaPlayback = true
        #endif
        let webView = WKWebView(frame: frame, configuration: config)
        webView.navigationDelegate = self
        webView.isInspectable = true
        self.webView = webView
        isReady = false
        Log.shared.write("webview:created", ["frame": "\(frame)"])
        webView.load(URLRequest(url: startURL))
        return webView
    }

    public func ready(_ block: @escaping () -> Void) {
        if isReady { block() } else { whenReady.append(block) }
    }

    /// Fire and forget, as the shell's `emit` does.
    public func run(_ script: String) {
        webView?.evaluateJavaScript(script) { _, error in
            if let error { Log.shared.write("run:error", ["script": script, "error": "\(error.localizedDescription)"]) }
        }
    }

    /// The hold: a call the page owes an answer to. Logs how long the answer took.
    public func hold(_ name: String, _ body: String, _ done: @escaping (Any?, String?) -> Void) {
        guard let webView else { return done(nil, "no web view") }
        let sent = nowMs()
        Log.shared.write("hold:call", ["name": name])
        webView.callAsyncJavaScript(body, arguments: [:], in: nil, in: .page) { result in
            switch result {
            case .success(let value):
                Log.shared.write("hold:reply", ["name": name, "ms": nowMs() - sent, "value": "\(value)"])
                done(value, nil)
            case .failure(let error):
                Log.shared.write("hold:reply", ["name": name, "ms": nowMs() - sent, "error": "\(error)"])
                done(nil, error.localizedDescription)
            }
        }
    }

    // log: no reply
    public func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any] else { return }
        Log.shared.write(nil, body, src: "js")
    }

    // call: with a reply
    public func userContentController(
        _ controller: WKUserContentController, didReceive message: WKScriptMessage,
        replyHandler: @escaping (Any?, String?) -> Void
    ) {
        let body = message.body as? [String: Any] ?? [:]
        let cmd = body["cmd"] as? String ?? ""
        if cmd == "ping" {
            replyHandler(["nwall": nowMs()], nil)
            return
        }
        if cmd == "ready" {
            Log.shared.write("page:ready", ["webPid": webPid])
            isReady = true
            let blocks = whenReady
            whenReady = []
            replyHandler([:], nil)
            for block in blocks { block() }
            return
        }
        guard let onCall else { return replyHandler(nil, "no handler") }
        onCall(body) { reply in replyHandler(reply ?? [:], nil) }
    }

    public func webView(_ webView: WKWebView, start task: any WKURLSchemeTask) {
        let url = task.request.url!
        let file = root.appendingPathComponent(url.path == "/" ? "index.html" : url.path).standardizedFileURL
        guard url.host == "app", file.path.hasPrefix(root.path + "/"), let data = try? Data(contentsOf: file) else {
            task.didFailWithError(URLError(.fileDoesNotExist))
            return
        }
        let types = ["html": "text/html", "js": "text/javascript", "json": "application/json",
                     "wav": "audio/wav", "m4a": "audio/mp4", "mp3": "audio/mpeg"]
        var headers = [
            "Content-Type": types[file.pathExtension] ?? "application/octet-stream",
            "Cache-Control": "no-store", "Accept-Ranges": "bytes",
        ]
        if file.pathExtension == "html" {
            // The shell's policy, with the spike's test server allowed for fetch.
            let server = option("server") ?? "http://127.0.0.1:8047"
            headers["Content-Security-Policy"] = [
                "default-src 'self'", "script-src 'self' 'unsafe-inline'", "style-src 'self' 'unsafe-inline'",
                "img-src 'self' data: blob:", "media-src 'self' data: blob:",
                "connect-src 'self' \(server)", "object-src 'none'",
            ].joined(separator: "; ")
        }
        var body = data
        var status = 200
        // bytes=a-b, as a media element asks
        if let range = task.request.value(forHTTPHeaderField: "Range"), range.hasPrefix("bytes=") {
            let parts = range.dropFirst(6).split(separator: "-", omittingEmptySubsequences: false)
            let start = Int(parts.first ?? "") ?? 0
            let end = min(Int(parts.count > 1 ? parts[1] : "") ?? data.count - 1, data.count - 1)
            if start <= end, start < data.count {
                body = data.subdata(in: start..<(end + 1))
                status = 206
                headers["Content-Range"] = "bytes \(start)-\(end)/\(data.count)"
            }
            if file.pathExtension != "html" {
                Log.shared.write("scheme:range", ["path": url.path, "range": range, "bytes": body.count])
            }
        }
        headers["Content-Length"] = "\(body.count)"
        let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers)!
        task.didReceive(response)
        task.didReceive(body)
        task.didFinish()
    }

    public func webView(_ webView: WKWebView, stop task: any WKURLSchemeTask) {}

    public func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        Log.shared.write("didFinish", ["webPid": webPid])
    }

    public func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: any Error) {
        Log.shared.write("didFail", ["error": "\(error)"])
    }

    public func webView(
        _ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: any Error
    ) {
        Log.shared.write("didFailProvisional", ["error": "\(error)"])
    }

    public func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        Log.shared.write("webContentProcessDidTerminate", ["recover": recover, "webPid": webPid])
        isReady = false
        if recover == "reload" {
            if webView.url != nil { webView.reload() } else { webView.load(URLRequest(url: startURL)) }
        }
    }
}
