// Spike: the files adapter, shared by the iOS and macOS test apps. Nothing here may depend
// on AppKit or UIKit (the same rule as shells/swift/Sources/TosijsNativeCore/Core.swift).
//
// - Bridge: one script message handler with a reply (`spike`), methods `files.*`, probes
//   and `debug.*`.
// - Scheme: spike://app/ serves the page; /__files/<name> is GET (read) and PUT/POST
//   (write) on the app's folder; /__echo reports how a request body arrived.
// - FilesAdapter: the folder (the fallback one here), coordinated reads and writes, and a
//   watcher for `files.changed`.

import Foundation
import WebKit

public let appId = "net.tosijs.spike.files"

func env(_ key: String) -> String? { ProcessInfo.processInfo.environment[key] }
func nowMs() -> Double { Double(DispatchTime.now().uptimeNanoseconds) / 1e6 }
func round1(_ x: Double) -> Double { (x * 10).rounded() / 10 }

struct BridgeError: Error { let message: String }

// MARK: memory sampling (this process and the WebContent process)

@_silgen_name("proc_pid_rusage")
func spike_proc_pid_rusage(_ pid: Int32, _ flavor: Int32, _ buffer: UnsafeMutableRawPointer) -> Int32

func footprintMB(_ pid: Int32) -> Double {
    var info = rusage_info_v2()
    let r = withUnsafeMutableBytes(of: &info) { spike_proc_pid_rusage(pid, 2, $0.baseAddress!) }
    return r == 0 ? round1(Double(info.ri_phys_footprint) / 1_048_576) : -1
}

final class MemSampler: @unchecked Sendable {
    private let lock = NSLock()
    private var running = false
    private var base = (app: 0.0, web: 0.0)
    private var peak = (app: 0.0, web: 0.0)
    var webPid: Int32 = 0

    func start() {
        lock.lock()
        running = true
        base = (footprintMB(getpid()), webPid > 0 ? footprintMB(webPid) : -1)
        peak = base
        lock.unlock()
        Thread.detachNewThread { [self] in
            while true {
                lock.lock()
                let go = running
                lock.unlock()
                if !go { break }
                let a = footprintMB(getpid())
                let w = webPid > 0 ? footprintMB(webPid) : -1
                lock.lock()
                peak = (max(peak.app, a), max(peak.web, w))
                lock.unlock()
                usleep(2000)
            }
        }
    }

    func stop() -> [String: Any] {
        lock.lock()
        running = false
        let result: [String: Any] = [
            "appBaseMB": base.app, "appPeakMB": peak.app, "appSpikeMB": round1(peak.app - base.app),
            "webBaseMB": base.web, "webPeakMB": peak.web, "webSpikeMB": round1(peak.web - base.web),
        ]
        lock.unlock()
        return result
    }
}

// MARK: the folder

final class FilesAdapter: NSObject, NSFilePresenter, @unchecked Sendable {
    let root: URL
    let kind: String
    var onChange: (([String: Any]) -> Void)?
    private var source: DispatchSourceFileSystemObject?
    private var ownWrites: [String: Double] = [:]

    // NSFilePresenter
    var presentedItemURL: URL? { root }
    let presentedItemOperationQueue: OperationQueue = .main

    init(appName: String) {
        if let dir = env("SPIKE_FILES_DIR") {
            root = URL(fileURLWithPath: dir).standardizedFileURL
            kind = "override"
        } else {
            let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
            #if os(iOS)
            root = docs.standardizedFileURL
            #else
            root = docs.appendingPathComponent(appName).standardizedFileURL
            #endif
            kind = "documents"
        }
        super.init()
        try? FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    }

    // A name is one path component: no separators, no leading dot, not empty.
    func url(_ name: String) throws -> URL {
        let bad = name.isEmpty || name.hasPrefix(".") || name.contains("/") || name.contains("\\")
            || name.contains("\0") || name.utf8.count > 255
        if bad { throw BridgeError(message: "invalid file name \"\(name)\"") }
        return root.appendingPathComponent(name.precomposedStringWithCanonicalMapping)
    }

    func list() throws -> [[String: Any]] {
        let keys: [URLResourceKey] = [.fileSizeKey, .contentModificationDateKey, .isRegularFileKey,
                                      .ubiquitousItemDownloadingStatusKey]
        let items = try FileManager.default.contentsOfDirectory(
            at: root, includingPropertiesForKeys: keys, options: [.skipsHiddenFiles])
        return items.compactMap { item in
            guard let v = try? item.resourceValues(forKeys: Set(keys)), v.isRegularFile == true else { return nil }
            // Outside iCloud the status is nil: the file is simply here.
            let status = v.ubiquitousItemDownloadingStatus
            return [
                "name": item.lastPathComponent,
                "size": v.fileSize ?? 0,
                "modified": Int((v.contentModificationDate?.timeIntervalSince1970 ?? 0) * 1000),
                "downloaded": status == nil || status == .current || status == .downloaded,
            ]
        }.sorted { ($0["name"] as! String) < ($1["name"] as! String) }
    }

    func read(_ name: String) throws -> Data {
        let file = try url(name)
        var coordinationError: NSError?
        var result: Result<Data, Error> = .failure(BridgeError(message: "not read"))
        NSFileCoordinator(filePresenter: self).coordinate(readingItemAt: file, options: [], error: &coordinationError) { u in
            result = Result { try Data(contentsOf: u) }
        }
        if let coordinationError { throw coordinationError }
        do { return try result.get() } catch {
            throw BridgeError(message: "no file \"\(name)\"")
        }
    }

    func write(_ name: String, _ data: Data) throws {
        let file = try url(name)
        ownWrites[file.lastPathComponent] = nowMs()
        var coordinationError: NSError?
        var inner: Error?
        NSFileCoordinator(filePresenter: self).coordinate(writingItemAt: file, options: .forReplacing, error: &coordinationError) { u in
            do { try data.write(to: u, options: .atomic) } catch { inner = error }
        }
        if let e = coordinationError ?? inner { throw e }
    }

    func remove(_ name: String) throws {
        let file = try url(name)
        ownWrites[file.lastPathComponent] = nowMs()
        var coordinationError: NSError?
        var inner: Error?
        NSFileCoordinator(filePresenter: self).coordinate(writingItemAt: file, options: .forDeleting, error: &coordinationError) { u in
            do { try FileManager.default.removeItem(at: u) } catch { inner = error }
        }
        if let coordinationError { throw coordinationError }
        if let inner, (inner as NSError).code != NSFileNoSuchFileError { throw inner }
    }

    // Two sources, to measure which one sees what: a file presenter (coordinated changes by
    // other processes; iCloud's daemon is one) and a vnode source on the directory (any
    // entry added, removed or renamed).
    func watch() {
        NSFileCoordinator.addFilePresenter(self)
        let fd = open(root.path, O_EVTONLY)
        guard fd >= 0 else { return }
        let source = DispatchSource.makeFileSystemObjectSource(fileDescriptor: fd, eventMask: [.write, .rename, .delete], queue: .main)
        source.setEventHandler { [weak self] in self?.changed(via: "vnode", name: nil) }
        source.setCancelHandler { close(fd) }
        source.resume()
        self.source = source
    }

    private func changed(via: String, name: String?) {
        let recentOwn = ownWrites.values.contains { nowMs() - $0 < 300 }
        onChange?(["via": via, "name": name ?? NSNull(), "own": recentOwn])
    }

    func presentedSubitemDidChange(at url: URL) { changed(via: "presenter.didChange", name: url.lastPathComponent) }
    func presentedSubitemDidAppear(at url: URL) { changed(via: "presenter.didAppear", name: url.lastPathComponent) }
    func presentedItemDidChange() { changed(via: "presenter.itemDidChange", name: nil) }
}

// MARK: the platform half (pickers), implemented by ios/main.swift and mac/main.swift

protocol Platform: AnyObject {
    func pick(_ kind: String, args: [String: Any], reply: @escaping ([String: Any]?, String?) -> Void)
}

// MARK: the bridge

public final class Bridge: NSObject, WKScriptMessageHandlerWithReply {
    let files: FilesAdapter
    let mem = MemSampler()
    weak var webView: WKWebView?
    weak var platform: Platform?
    var events: [[String: Any]] = []

    public init(appName: String) {
        files = FilesAdapter(appName: appName)
        super.init()
        files.onChange = { [weak self] detail in self?.emit("files.changed", detail) }
        files.watch()
    }

    func log(_ text: String) {
        print(text)
        fflush(stdout)
    }

    func emit(_ event: String, _ detail: [String: Any]) {
        let json = (try? JSONSerialization.data(withJSONObject: detail)).flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
        webView?.evaluateJavaScript(
            "window.dispatchEvent(new CustomEvent('tosijs-native:\(event)', { detail: \(json) }))", completionHandler: nil)
    }

    public func userContentController(
        _ controller: WKUserContentController, didReceive message: WKScriptMessage,
        replyHandler: @escaping (Any?, String?) -> Void
    ) {
        guard let body = message.body as? [String: Any], let method = body["method"] as? String else {
            replyHandler(nil, "a bridge call is { method, args }")
            return
        }
        do {
            try call(method, body["args"] as? [String: Any] ?? [:]) { result, error in replyHandler(result, error) }
        } catch let error as BridgeError {
            replyHandler(nil, error.message)
        } catch {
            replyHandler(nil, error.localizedDescription)
        }
    }

    func call(_ method: String, _ args: [String: Any], reply: @escaping ([String: Any]?, String?) -> Void) throws {
        func arg(_ name: String) throws -> String {
            guard let value = args[name] as? String else { throw BridgeError(message: "missing string argument \"\(name)\"") }
            return value
        }
        switch method {
        case "files.info":
            reply(["kind": files.kind, "path": files.root.path], nil)
        case "files.list":
            reply(["files": try files.list()], nil)
        case "files.read":
            let t0 = nowMs()
            let data = try files.read(try arg("name"))
            let t1 = nowMs()
            let base64 = data.base64EncodedString()
            reply(["base64": base64, "size": data.count, "readMs": round1(t1 - t0), "encodeMs": round1(nowMs() - t1)], nil)
        case "files.write":
            let t0 = nowMs()
            guard let data = Data(base64Encoded: try arg("base64")) else { throw BridgeError(message: "base64 is not base64") }
            let t1 = nowMs()
            try files.write(try arg("name"), data)
            reply(["size": data.count, "decodeMs": round1(t1 - t0), "writeMs": round1(nowMs() - t1)], nil)
        case "files.remove":
            try files.remove(try arg("name"))
            reply([:], nil)

        case "icloud.probe":
            // Off the main thread, as the documentation requires; timed per call.
            let named = args["id"] as? String ?? "iCloud.\(appId)"
            DispatchQueue.global(qos: .userInitiated).async {
                let t0 = nowMs()
                let first = FileManager.default.url(forUbiquityContainerIdentifier: nil)
                let t1 = nowMs()
                let second = FileManager.default.url(forUbiquityContainerIdentifier: named)
                let t2 = nowMs()
                _ = FileManager.default.url(forUbiquityContainerIdentifier: nil)
                let t3 = nowMs()
                let token = FileManager.default.ubiquityIdentityToken != nil
                let t4 = nowMs()
                // Read-only facts about what came back; nothing is ever written into it.
                var extra: [String: Any] = [:]
                if let first {
                    let docs = first.appendingPathComponent("Documents")
                    let values = try? docs.resourceValues(forKeys: [.isUbiquitousItemKey])
                    extra["documentsIsUbiquitousItem"] = values?.isUbiquitousItem ?? NSNull()
                    extra["documentsExists"] = FileManager.default.fileExists(atPath: docs.path)
                }
                #if os(macOS)
                // What the signature really grants (SecTask is public API on macOS only).
                if let task = SecTaskCreateFromSelf(nil) {
                    let key = "com.apple.developer.icloud-container-identifiers" as CFString
                    let value = SecTaskCopyValueForEntitlement(task, key, nil)
                    extra["entitlementInSignature"] = value.map { String(describing: $0) } ?? NSNull()
                }
                #endif
                var result: [String: Any] = [
                    "defaultContainer": first?.path ?? NSNull(), "defaultMs": round1(t1 - t0),
                    "namedContainer": second?.path ?? NSNull(), "namedId": named, "namedMs": round1(t2 - t1),
                    "repeatMs": round1(t3 - t2),
                    "hasIdentityToken": token, "tokenMs": round1(t4 - t3),
                ]
                result.merge(extra) { a, _ in a }
                DispatchQueue.main.async { reply(result, nil) }
            }
        case "native.facts":
            let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
            reply([
                "documents": docs.path,
                "home": NSHomeDirectory(),
                "handlesHttps": WKWebView.handlesURLScheme("https"),
                "handlesSpike": WKWebView.handlesURLScheme("spike"),
                "sandboxed": env("APP_SANDBOX_CONTAINER_ID") != nil,
                "os": ProcessInfo.processInfo.operatingSystemVersionString,
            ], nil)

        case "mem.start":
            if let pid = webView?.value(forKey: "_webProcessIdentifier") as? Int32 { mem.webPid = pid }
            mem.start()
            reply([:], nil)
        case "mem.stop":
            reply(mem.stop(), nil)

        case "picker.open", "picker.save", "picker.folder":
            guard let platform else { throw BridgeError(message: "no platform") }
            platform.pick(String(method.dropFirst("picker.".count)), args: args, reply: reply)

        case "bookmark.make":
            let target = URL(fileURLWithPath: try arg("path"))
            #if os(macOS)
            let options: URL.BookmarkCreationOptions = (args["scoped"] as? Bool ?? false) ? [.withSecurityScope] : []
            #else
            let options: URL.BookmarkCreationOptions = []
            #endif
            let data = try target.bookmarkData(options: options, includingResourceValuesForKeys: nil, relativeTo: nil)
            try data.write(to: bookmarkFile())
            reply(["bytes": data.count], nil)
        case "bookmark.resolve":
            let data = try Data(contentsOf: bookmarkFile())
            var stale = false
            #if os(macOS)
            let options: URL.BookmarkResolutionOptions = (args["scoped"] as? Bool ?? false) ? [.withSecurityScope] : []
            #else
            let options: URL.BookmarkResolutionOptions = []
            #endif
            let resolved = try URL(resolvingBookmarkData: data, options: options, relativeTo: nil, bookmarkDataIsStale: &stale)
            let started = resolved.startAccessingSecurityScopedResource()
            defer { if started { resolved.stopAccessingSecurityScopedResource() } }
            let probe = resolved.appendingPathComponent("written-through-bookmark.txt")
            let wrote = (try? Data("ok".utf8).write(to: probe)) != nil
            reply(["path": resolved.path, "stale": stale, "startAccessing": started, "wrote": wrote], nil)

        case "debug.mode":
            reply(["mode": env("SPIKE_MODE") ?? "probe", "cdn": env("SPIKE_CDN") ?? "none",
                   "download": env("SPIKE_DOWNLOAD") ?? "none", "openPanel": env("SPIKE_OPENPANEL") ?? "none",
                   "pickerMs": Double(env("SPIKE_PICKER_MS") ?? "") ?? 3500,
                   "megabytes": Double(env("SPIKE_BYTES_MB") ?? "") ?? 13], nil)
        case "debug.log":
            log(try arg("text"))
            reply([:], nil)
        case "debug.describe":
            let value = args["value"] ?? NSNull()
            reply(["type": String(describing: type(of: value)), "value": String(String(describing: value).prefix(120))], nil)
        case "debug.click":
            // evaluateJavaScript runs with a user gesture, so this stands in for a tap.
            let selector = try arg("selector")
            webView?.evaluateJavaScript("document.querySelector('\(selector)').click()") { _, error in
                reply(["error": error?.localizedDescription ?? NSNull()], nil)
            }
        case "debug.events":
            reply(["events": events], nil)
        case "debug.report":
            let report = args["report"] ?? NSNull()
            let json = (try? JSONSerialization.data(withJSONObject: report, options: [.fragmentsAllowed, .sortedKeys]))
                .flatMap { String(data: $0, encoding: .utf8) } ?? "null"
            if let path = env("SPIKE_REPORT_FILE") {
                try? json.write(toFile: path, atomically: true, encoding: .utf8)
            } else {
                try? json.write(toFile: NSTemporaryDirectory() + "report.json", atomically: true, encoding: .utf8)
            }
            log("SPIKE_REPORT_DONE")
            exit(0)
        default:
            throw BridgeError(message: "unknown method \"\(method)\"")
        }
    }

    func bookmarkFile() throws -> URL {
        let dir = env("SPIKE_STATE_DIR").map { URL(fileURLWithPath: $0) }
            ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent(appId)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appendingPathComponent("bookmark.bin")
    }
}

// MARK: the scheme

func readAll(_ stream: InputStream) -> Data {
    stream.open()
    defer { stream.close() }
    var data = Data()
    var buffer = [UInt8](repeating: 0, count: 1 << 16)
    while true {
        let n = stream.read(&buffer, maxLength: buffer.count)
        if n <= 0 { break }
        data.append(buffer, count: n)
    }
    return data
}

final class Scheme: NSObject, WKURLSchemeHandler {
    let root: URL
    let files: FilesAdapter
    let types = ["html": "text/html", "js": "text/javascript", "css": "text/css", "json": "application/json",
                 "svg": "image/svg+xml", "png": "image/png", "wasm": "application/wasm", "glb": "model/gltf-binary"]

    init(root: URL, files: FilesAdapter) {
        self.root = root.standardizedFileURL
        self.files = files
    }

    func respond(_ task: any WKURLSchemeTask, _ status: Int, _ type: String, _ body: Data) {
        let response = HTTPURLResponse(
            url: task.request.url!, statusCode: status, httpVersion: "HTTP/1.1",
            headerFields: ["Content-Type": type, "Content-Length": "\(body.count)", "Cache-Control": "no-store"])!
        task.didReceive(response)
        task.didReceive(body)
        task.didFinish()
    }

    func json(_ task: any WKURLSchemeTask, _ status: Int, _ object: [String: Any]) {
        respond(task, status, "application/json", (try? JSONSerialization.data(withJSONObject: object)) ?? Data())
    }

    func webView(_ webView: WKWebView, start task: any WKURLSchemeTask) {
        let request = task.request
        let path = request.url?.path ?? "/"
        let method = request.httpMethod ?? "GET"

        // How did the body of a POST / PUT arrive?
        var via = "none"
        var body: Data?
        let t0 = nowMs()
        if method != "GET" {
            if let data = request.httpBody {
                via = "httpBody"
                body = data
            } else if let stream = request.httpBodyStream {
                via = "httpBodyStream"
                body = readAll(stream)
            }
        }
        let bodyMs = round1(nowMs() - t0)

        if path == "/__echo" {
            json(task, 200, ["method": method, "via": via, "bytes": body?.count ?? NSNull(), "bodyMs": bodyMs,
                             "contentType": request.value(forHTTPHeaderField: "Content-Type") ?? NSNull()])
            return
        }
        if path.hasPrefix("/__files/") {
            let name = String(path.dropFirst("/__files/".count)).removingPercentEncoding ?? ""
            do {
                switch method {
                case "GET":
                    let data = try files.read(name)
                    respond(task, 200, types[(name as NSString).pathExtension] ?? "application/octet-stream", data)
                case "PUT", "POST":
                    guard let body else {
                        json(task, 400, ["error": "no body reached the scheme handler", "via": via])
                        return
                    }
                    let t1 = nowMs()
                    try files.write(name, body)
                    json(task, 200, ["size": body.count, "via": via, "bodyMs": bodyMs, "writeMs": round1(nowMs() - t1)])
                default:
                    json(task, 405, ["error": "method \(method)"])
                }
            } catch let error as BridgeError {
                json(task, 404, ["error": error.message])
            } catch {
                json(task, 500, ["error": error.localizedDescription])
            }
            return
        }

        var file = root.appendingPathComponent(path == "/" ? "index.html" : path).standardizedFileURL
        if !FileManager.default.fileExists(atPath: file.path) {
            // Content-rule redirects keep the CDN path: look under web/cdn too.
            file = root.appendingPathComponent("cdn" + path).standardizedFileURL
        }
        guard file.path.hasPrefix(root.path + "/"), let data = try? Data(contentsOf: file) else {
            task.didFailWithError(URLError(.fileDoesNotExist))
            return
        }
        respond(task, 200, types[file.pathExtension] ?? "application/octet-stream", data)
    }

    func webView(_ webView: WKWebView, stop task: any WKURLSchemeTask) {}
}

// MARK: downloads (<a download>, blob: URLs)

final class Downloads: NSObject, WKNavigationDelegate, WKDownloadDelegate {
    weak var bridge: Bridge?
    var started = 0.0
    var destination: URL?

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        bridge?.log("NAV action scheme=\(action.request.url?.scheme ?? "?") shouldPerformDownload=\(action.shouldPerformDownload)")
        let observeOnly = env("SPIKE_DOWNLOAD") == "observe"
        decisionHandler(action.shouldPerformDownload && !observeOnly ? .download : .allow)
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        started = nowMs()
        download.delegate = self
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        started = nowMs()
        download.delegate = self
    }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        guard let bridge else { return completionHandler(nil) }
        bridge.log("DOWNLOAD destination asked: suggestedFilename=\(suggestedFilename) mime=\(response.mimeType ?? "?") expected=\(response.expectedContentLength)")
        let target = bridge.files.root.appendingPathComponent(suggestedFilename)
        try? FileManager.default.removeItem(at: target)  // WKDownload refuses an existing file
        destination = target
        completionHandler(target)
    }

    func downloadDidFinish(_ download: WKDownload) {
        let size = (try? destination?.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? nil
        bridge?.emit("download", ["ok": true, "name": destination?.lastPathComponent ?? "", "size": size ?? -1,
                                  "nativeMs": round1(nowMs() - started)])
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        bridge?.emit("download", ["ok": false, "error": error.localizedDescription])
    }
}

// MARK: bundled assets at CDN URLs

let cdnMap = [["https://cdn.example.net/", "spike://app/cdn/"]]

// Injected at document start: an import map for module imports, and wrappers for fetch,
// XMLHttpRequest and the URL-taking element properties.
func cdnShim() -> String {
    let map = String(data: try! JSONSerialization.data(withJSONObject: cdnMap), encoding: .utf8)!
    return """
    (() => {
      const MAP = \(map)
      const map = (u) => {
        if (u instanceof URL) u = u.href
        if (typeof u !== 'string') return u
        for (const [from, to] of MAP) if (u.startsWith(from)) return to + u.slice(from.length)
        return u
      }
      window.__cdnShim = { map, importMap: false }
      if (window.top === window && document.documentElement) {
        const im = document.createElement('script')
        im.type = 'importmap'
        im.textContent = JSON.stringify({ imports: Object.fromEntries(MAP) })
        document.documentElement.appendChild(im)
        window.__cdnShim.importMap = true
      }
      const nativeFetch = window.fetch
      window.fetch = function (input, init) {
        if (typeof input === 'string' || input instanceof URL) return nativeFetch.call(this, map(input), init)
        if (input instanceof Request) {
          const mapped = map(input.url)
          if (mapped !== input.url) input = new Request(mapped, input)
        }
        return nativeFetch.call(this, input, init)
      }
      const open = XMLHttpRequest.prototype.open
      XMLHttpRequest.prototype.open = function (method, url, ...rest) {
        return open.call(this, method, map(url), ...rest)
      }
      const props = [[HTMLImageElement, 'src'], [HTMLScriptElement, 'src'], [HTMLLinkElement, 'href'],
                     [HTMLMediaElement, 'src'], [HTMLSourceElement, 'src']]
      for (const [ctor, prop] of props) {
        const d = Object.getOwnPropertyDescriptor(ctor.prototype, prop)
        Object.defineProperty(ctor.prototype, prop, { ...d, set(v) { d.set.call(this, map(String(v))) } })
      }
      const setAttribute = Element.prototype.setAttribute
      Element.prototype.setAttribute = function (name, value) {
        const url = (name === 'src' || name === 'href') && !(this instanceof HTMLAnchorElement)
        return setAttribute.call(this, name, url ? map(String(value)) : value)
      }
      const TAGS = 'img[src],script[src],link[href],audio[src],video[src],source[src]'
      const fix = (el) => {
        for (const a of ['src', 'href']) {
          const v = el.getAttribute(a)
          if (v && map(v) !== v) setAttribute.call(el, a, map(v))
        }
      }
      new MutationObserver((records) => {
        for (const r of records) for (const n of r.addedNodes) {
          if (n.nodeType !== 1) continue
          if (n.matches(TAGS)) fix(n)
          for (const el of n.querySelectorAll(TAGS)) fix(el)
        }
      }).observe(document, { childList: true, subtree: true })
    })()
    """
}

let cdnRules = """
[{ "trigger": { "url-filter": "^https://cdn\\\\.example\\\\.net/" },
   "action": { "type": "redirect", "redirect": { "transform": { "scheme": "spike", "host": "app" } } } }]
"""

// MARK: the web view

func webRoot() -> URL {
    if let dir = env("SPIKE_WEB") { return URL(fileURLWithPath: dir) }
    return Bundle.main.resourceURL!.appendingPathComponent("web")
}

let downloads = Downloads()

public func makeWebView(bridge: Bridge, ready: @escaping (WKWebView) -> Void) {
    let config = WKWebViewConfiguration()
    config.websiteDataStore = .nonPersistent()
    config.userContentController.addScriptMessageHandler(bridge, contentWorld: .page, name: "spike")
    config.setURLSchemeHandler(Scheme(root: webRoot(), files: bridge.files), forURLScheme: "spike")

    let cdn = env("SPIKE_CDN") ?? "none"
    if cdn == "shim" {
        config.userContentController.addUserScript(
            WKUserScript(source: cdnShim(), injectionTime: .atDocumentStart, forMainFrameOnly: false))
    }
    if cdn == "rules-spi" {
        let prefs = config.defaultWebpagePreferences!
        let setter = Selector(("_setActiveContentRuleListActionPatterns:"))
        if prefs.responds(to: setter) {
            prefs.perform(setter, with: ["cdn": Set(["*://*/*"])] as NSDictionary)
            bridge.log("RULES spi set")
        } else {
            bridge.log("RULES spi setter not found")
        }
    }

    func finish() {
        let webView = WKWebView(frame: .zero, configuration: config)
        webView.isInspectable = true
        bridge.webView = webView
        if (env("SPIKE_DOWNLOAD") ?? "none") != "none" {
            downloads.bridge = bridge
            webView.navigationDelegate = downloads
        }
        ready(webView)
        webView.load(URLRequest(url: URL(string: "spike://app/index.html")!))
    }

    if cdn.hasPrefix("rules") {
        WKContentRuleListStore.default().compileContentRuleList(forIdentifier: "cdn", encodedContentRuleList: cdnRules) { list, error in
            if let list {
                config.userContentController.add(list)
                bridge.log("RULES compiled")
            } else {
                bridge.log("RULES compile failed: \(String(describing: error))")
            }
            finish()
        }
    } else {
        finish()
    }
}
