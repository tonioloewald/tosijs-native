// Lifecycle spike, the part shared by the iOS and macOS apps: a JSON-lines log, the
// spike:// scheme the page is served from (as shells/swift Core.swift serves tosijs://),
// and the message handlers the page logs through. No AppKit or UIKit here.

import Foundation
import WebKit

public func nowMs() -> Double { (Date().timeIntervalSince1970 * 1000).rounded() }

/// `-key value` launch arguments (the UserDefaults argument domain).
public func option(_ key: String) -> String? { UserDefaults.standard.string(forKey: key) }

public final class Log {
    public static let shared = Log()
    private var handle: FileHandle?
    private let lock = NSLock()
    public private(set) var path = ""

    public func open(_ path: String) {
        self.path = path
        FileManager.default.createFile(atPath: path, contents: nil)
        handle = FileHandle(forWritingAtPath: path)
    }

    /// One line: the fields, plus the native wall clock (`nwall`, ms) and uptime (`nup`, ms).
    public func write(_ ev: String?, _ fields: [String: Any] = [:], src: String = "native") {
        var entry = fields
        entry["src"] = src
        if let ev { entry["ev"] = ev }
        entry["nwall"] = nowMs()
        entry["nup"] = (ProcessInfo.processInfo.systemUptime * 1000).rounded()
        guard let data = try? JSONSerialization.data(withJSONObject: entry, options: [.sortedKeys]) else { return }
        lock.lock()
        handle?.write(data)
        handle?.write(Data([0x0A]))
        lock.unlock()
    }
}

public final class Spike: NSObject, WKScriptMessageHandler, WKScriptMessageHandlerWithReply,
    WKURLSchemeHandler, WKNavigationDelegate
{
    public var webView: WKWebView!
    public var onFlushDone: ((String) -> Void)?
    /// What to do when the web content process dies: "none" (default) or "reload".
    public var recover = option("recover") ?? "none"
    let root: URL

    public init(root: URL) {
        self.root = root.standardizedFileURL
    }

    public var webPid: Int {
        // Private, spike only: identifies OUR web content process so the host kills the right one.
        (webView?.value(forKey: "_webProcessIdentifier") as? NSNumber)?.intValue ?? 0
    }

    public func makeWebView() -> WKWebView {
        let config = WKWebViewConfiguration()
        let pageConfig: [String: Any] = [
            "flushOn": option("flushOn") ?? "none",
            "flushMs": Int(option("flushMs") ?? "2000") ?? 2000,
            "flushDelay": Int(option("flushDelay") ?? "0") ?? 0,
            "pauseOn": option("pauseOn") ?? "didEnterBackground",
            "recommended": option("mode") == "recommended",
        ]
        let json = String(data: try! JSONSerialization.data(withJSONObject: pageConfig), encoding: .utf8)!
        config.userContentController.addUserScript(WKUserScript(
            source: "window.__config = \(json)", injectionTime: .atDocumentStart, forMainFrameOnly: true))
        config.userContentController.add(self, name: "log")
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "rt")
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "ctl")
        config.setURLSchemeHandler(self, forURLScheme: "spike")
        if let policy = option("inactivePolicy") {
            // .suspend / .throttle / .none: applies to a web view that is not in a window.
            config.preferences.inactiveSchedulingPolicy =
                policy == "none" ? .none : policy == "suspend" ? .suspend : .throttle
        }
        webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = self
        webView.isInspectable = true
        webView.load(URLRequest(url: URL(string: "spike://app/index.html")!))
        return webView
    }

    /// Push a native event into the page, and log when (and whether) the page answered.
    public func push(_ name: String) {
        let sent = nowMs()
        webView.evaluateJavaScript("window.__native ? window.__native('\(name)', \(sent)) : 'no page'") { result, error in
            Log.shared.write("push:reply", [
                "name": name, "sent": sent, "ms": nowMs() - sent,
                "result": (result as? String) ?? NSNull(),
                "error": error.map { "\($0.localizedDescription)" } ?? NSNull(),
            ])
        }
    }

    /// Ask the page to flush and wait for its promise: callAsyncJavaScript resolves when the
    /// page's async function returns.
    public func asyncFlush(_ done: @escaping (Bool) -> Void) {
        let sent = nowMs()
        Log.shared.write("asyncjs:call")
        webView.callAsyncJavaScript(
            "return await window.__flush('asyncjs')", arguments: [:], in: nil, in: .page
        ) { result in
            var fields: [String: Any] = ["ms": nowMs() - sent]
            var ok = false
            switch result {
            case .success(let value):
                fields["result"] = "\(value)"
                ok = true
            case .failure(let error):
                fields["error"] = error.localizedDescription
            }
            Log.shared.write("asyncjs:reply", fields)
            done(ok)
        }
    }

    /// THE HOLD (recommended design): tell the page it is paused and keep the call pending
    /// until its pause listeners and save flush have settled. While it is pending WebKit
    /// itself keeps the web content process running (a foreground activity on its process
    /// throttler) and, on iOS, a background task for the app.
    public func pause(_ done: @escaping (Bool) -> Void) {
        let sent = nowMs()
        Log.shared.write("pause:call")
        webView.callAsyncJavaScript(
            "return await window.__tosijsPause()", arguments: [:], in: nil, in: .page
        ) { result in
            var ok = false
            if case .success = result { ok = true }
            Log.shared.write("pause:settled", ["ok": ok, "ms": nowMs() - sent])
            done(ok)
        }
    }

    public func resume() {
        webView.evaluateJavaScript("window.__tosijsResume()") { _, _ in }
    }

    // log: no reply
    public func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any] else { return }
        Log.shared.write(nil, body, src: "js")
    }

    // rt, ctl: with a reply
    public func userContentController(
        _ controller: WKUserContentController, didReceive message: WKScriptMessage,
        replyHandler: @escaping (Any?, String?) -> Void
    ) {
        let body = message.body as? [String: Any] ?? [:]
        if message.name == "rt" {
            if let i = body["i"] as? Int, i % 100 == 0 {
                Log.shared.write("rt", ["i": i, "reason": body["reason"] ?? NSNull()])
            }
            replyHandler(["nwall": nowMs()], nil)
            return
        }
        let cmd = body["cmd"] as? String ?? ""
        Log.shared.write("ctl:" + cmd, ["reason": body["reason"] ?? NSNull()])
        if cmd == "flushDone" { onFlushDone?(body["reason"] as? String ?? "") }
        replyHandler([:], nil)
    }

    public func webView(_ webView: WKWebView, start task: any WKURLSchemeTask) {
        let url = task.request.url!
        var body: Data
        var type = "text/html"
        if url.path == "/ping.json" {
            if let i = Int((url.query ?? "").dropFirst(2)), i % 100 == 0 {
                Log.shared.write("fetch", ["query": url.query ?? ""])
            }
            body = Data("{\"nwall\":\(nowMs())}".utf8)
            type = "application/json"
        } else {
            let file = root.appendingPathComponent(url.path == "/" ? "index.html" : url.path).standardizedFileURL
            guard file.path.hasPrefix(root.path + "/"), let data = try? Data(contentsOf: file) else {
                task.didFailWithError(URLError(.fileDoesNotExist))
                return
            }
            body = data
        }
        let response = HTTPURLResponse(
            url: url, statusCode: 200, httpVersion: nil,
            headerFields: ["Content-Type": type, "Cache-Control": "no-store"])!
        task.didReceive(response)
        task.didReceive(body)
        task.didFinish()
    }

    public func webView(_ webView: WKWebView, stop task: any WKURLSchemeTask) {}

    public func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        Log.shared.write("didFinish", ["webPid": webPid])
    }

    public func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        Log.shared.write("webContentProcessDidTerminate", [
            "recover": recover, "url": webView.url?.absoluteString ?? NSNull(), "webPid": webPid,
        ])
        if recover == "reload" {
            // After a crash `url` can be nil, and reload() then does nothing: load explicitly.
            if webView.url != nil { webView.reload() } else {
                webView.load(URLRequest(url: URL(string: "spike://app/index.html")!))
            }
            Log.shared.write("reload:called")
        }
    }
}
