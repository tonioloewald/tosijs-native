import Foundation

/*
  Downloads (the `downloads` capability): files the shell fetches straight to disk, in the app's
  Application Support, marked not to be backed up (not the caches, which the system empties when
  space runs short: what was kept for offline would be gone when it was needed), and the
  file server (Files in Core.swift) serves to the page at tosijs://app/downloads/<name>, byte
  ranges and all. They exist for what a page cannot keep itself: WKWebView will not play audio
  the page stored (it refused a blob: URL of IndexedDB audio, NotSupportedError), nor hold a file
  of hundreds of megabytes.

  A download is held to the config's `network`, as net.text is: the address the page gave, and
  again where any redirect landed. Each file has a sidecar (<name>.download.json) saying its
  type, the whole file's size and whether it is a range of it. Each download's end goes to the
  page as a `downloads` event.
*/
@MainActor
final class Downloads {
    static let shared = Downloads()
    var emit: ((String, [String: Any]) -> Void)?
    private var running: [String: Task<Void, Never>] = [:]

    // The app whose downloads these are (set from the config's appId as the shell starts).
    // A Mac app is not sandboxed, so Application Support is shared by every app: each keeps its
    // downloads under its own id, as its save file is.
    nonisolated(unsafe) static var appId = Bundle.main.bundleIdentifier ?? "net.tosijs.native"

    /*
      The folder, made on first use: in Application Support, excluded from backup (iCloud and the
      computer's), which on a folder excludes all it holds. Not the caches: the system empties an
      app's caches when the device runs short of space, without a word, so an episode kept for a
      flight could be gone at the gate (the owner, 2026-12-06: "having your preload automatically
      garbage collected would suck"). Apple's storage guidelines put what people expect offline
      here, marked so; the app's own budget is what bounds it. Downloads kept in the caches
      before move here once: under the app's id (0.5), and on iOS straight in the caches (before).
    */
    nonisolated static var folder: URL {
        let files = FileManager.default
        let support = files.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        var dir = support.appendingPathComponent(appId, isDirectory: true)
            .appendingPathComponent("tosijs-downloads", isDirectory: true)
        try? files.createDirectory(at: dir, withIntermediateDirectories: true)
        var notBackedUp = URLResourceValues()
        notBackedUp.isExcludedFromBackup = true
        try? dir.setResourceValues(notBackedUp)
        let caches = files.urls(for: .cachesDirectory, in: .userDomainMask)[0]
        var before = [caches.appendingPathComponent(appId, isDirectory: true).appendingPathComponent("tosijs-downloads", isDirectory: true)]
        #if os(iOS)
        // An iOS app's caches are its own, so what is straight in them is this app's (a Mac's are
        // shared: those stay, and are fetched again).
        before.append(caches.appendingPathComponent("tosijs-downloads", isDirectory: true))
        #endif
        for old in before where files.fileExists(atPath: old.path) {
            for name in (try? files.contentsOfDirectory(atPath: old.path)) ?? [] {
                try? files.moveItem(at: old.appendingPathComponent(name), to: dir.appendingPathComponent(name))
            }
            try? files.removeItem(at: old)
        }
        return dir
    }

    nonisolated static let sidecar = ".download.json"

    // Where the page reads a download: an origin of its own (tosijs://downloads), never the
    // page's. A download is whatever its host sent: at the page's origin, one served as HTML
    // could be navigated to and then be the app, bridge and all. The navigation guard refuses
    // every navigation there, and the page's policy lists it for media, images and fetch only.
    nonisolated static func src(_ name: String) -> String {
        let path = name.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? name
        return "\(downloadsOrigin.scheme)://\(downloadsOrigin.host)/\(path)"
    }

    /// The type a download is served as: audio, video or an image (not SVG, which can hold
    /// script), as its host said or its name's extension says; anything else is opaque bytes.
    nonisolated static func servedType(_ said: String?, name: String) -> String {
        let byName = mediaTypes[(name as NSString).pathExtension.lowercased()]
        for candidate in [said, byName] {
            guard let type = candidate?.lowercased(), !type.isEmpty, !type.contains("octet-stream") else { continue }
            if type.hasPrefix("audio/") || type.hasPrefix("video/") { return type }
            if type.hasPrefix("image/"), !type.contains("svg") { return type }
        }
        return "application/octet-stream"
    }

    /// The headers every download is served with: its type (servedType), a policy that runs
    /// nothing whatever it is, no sniffing, and leave for the page (and only the page) to read
    /// it, a byte range at a time. A download that came over plain HTTP (cleartextMedia) is not
    /// `readable`: no leave to read it, so the page can play it in a media element but never
    /// read its bytes. Otherwise cleartextMedia with downloads let a page read any plain-HTTP
    /// address, loopback and the local network included (the 0.6.0 review).
    nonisolated static func servedHeaders(type: String, readable: Bool = true) -> [String: String] {
        guard readable else {
            return [
                "Content-Type": type,
                "Content-Security-Policy": "sandbox; default-src 'none'",
                "X-Content-Type-Options": "nosniff",
                "Accept-Ranges": "bytes",
            ]
        }
        return [
            "Content-Type": type,
            "Content-Security-Policy": "sandbox; default-src 'none'",
            "X-Content-Type-Options": "nosniff",
            "Accept-Ranges": "bytes",
            "Access-Control-Allow-Origin": "\(appOrigin.scheme)://\(appOrigin.host)",
            "Access-Control-Allow-Headers": "Range",
            "Access-Control-Expose-Headers": "Content-Range, Content-Length, Content-Security-Policy, X-Content-Type-Options",
        ]
    }

    // The file a name stands for, if it is a plain name (no path, no leading dot).
    nonisolated static func file(_ name: String) -> URL? {
        guard AppFolder.plain(name), !name.hasSuffix(sidecar) else { return nil }
        return folder.appendingPathComponent(name)
    }

    func start(_ link: String, _ name: String, bytes: [Int]?, entries: [String], cleartext: Bool = false) -> String {
        if running[name] != nil { return "started" }
        running[name] = Task { [weak self] in
            let result = await Downloads.fetch(link, name, bytes: bytes, entries: entries, cleartext: cleartext)
            guard let self else { return }
            self.running[name] = nil
            self.emit?("downloads", result)
        }
        return "started"
    }

    func list() -> [[String: Any]] {
        let names = (try? FileManager.default.contentsOfDirectory(atPath: Downloads.folder.path)) ?? []
        return names.sorted().compactMap { name in
            guard running[name] == nil, let url = Downloads.file(name),
                  let size = (try? FileManager.default.attributesOfItem(atPath: url.path))?[.size] as? Int
            else { return nil }
            return Downloads.describe(name, size: size)
        }
    }

    func remove(_ name: String) {
        running[name]?.cancel()
        running[name] = nil
        guard let url = Downloads.file(name) else { return }
        try? FileManager.default.removeItem(at: url)
        try? FileManager.default.removeItem(at: Downloads.folder.appendingPathComponent(name + Downloads.sidecar))
    }

    // What the page is told about a kept file, from its sidecar.
    nonisolated static func describe(_ name: String, size: Int) -> [String: Any] {
        let meta = (try? Data(contentsOf: folder.appendingPathComponent(name + sidecar)))
            .flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] } ?? [:]
        return [
            "name": name,
            "size": size,
            "total": meta["total"] as? Int ?? size,
            "ranged": meta["ranged"] as? Bool ?? false,
            "type": meta["type"] as? String ?? "",
            "src": src(name),
        ]
    }

    /// Whether a kept file came, at its address or any hop, over plain HTTP (its sidecar says).
    nonisolated static func plain(_ name: String) -> Bool {
        (try? Data(contentsOf: folder.appendingPathComponent(name + sidecar)))
            .flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }?["plain"] as? Bool ?? false
    }

    /// Whether a type is one a plain-HTTP download may be served as: audio or video, nothing else.
    nonisolated static func media(_ type: String) -> Bool {
        type.hasPrefix("audio/") || type.hasPrefix("video/")
    }

    nonisolated static func type(of name: String) -> String? {
        (try? Data(contentsOf: folder.appendingPathComponent(name + sidecar)))
            .flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }?["type"] as? String
    }

    // The whole size from a Content-Range ("bytes 0-99/1234"), if it says.
    nonisolated static func total(_ range: String?) -> Int? {
        guard let range, let slash = range.lastIndex(of: "/") else { return nil }
        return Int(range[range.index(after: slash)...].trimmingCharacters(in: .whitespaces))
    }

    nonisolated static func fetch(_ link: String, _ name: String, bytes: [Int]?, entries: [String], cleartext: Bool = false) async -> [String: Any] {
        func failed(_ reason: String) -> [String: Any] { ["name": name, "status": "failed", "reason": reason] }
        // https the network allows; plain http too with cleartextMedia (allowedMediaLink).
        func allowed(_ link: String) -> URL? {
            guard link.hasPrefix("https://") || (cleartext && link.hasPrefix("http://")) else { return nil }
            return allowedMediaLink(link, entries: entries, cleartext: cleartext)
        }
        guard let url = allowed(link), let dest = file(name) else {
            return failed("\(link) is not an address the config's network (or cleartextMedia) allows")
        }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 60)
        if let bytes, bytes.count == 2 {
            request.setValue("bytes=\(bytes[0])-\(bytes[1])", forHTTPHeaderField: "Range")
        }
        do {
            // Every redirect checked before it is followed (Hops, in Core.swift): nothing from a
            // host the network forbids is fetched, let alone written to disk.
            let hops = Hops(entries: entries, cleartext: cleartext)
            let (temp, response) = try await URLSession.shared.download(for: request, delegate: hops)
            defer { try? FileManager.default.removeItem(at: temp) }
            if let refused = hops.refused {
                return failed("it redirected to \(refused), which the network does not allow")
            }
            guard let http = response as? HTTPURLResponse else { return failed("the server sent no HTTP answer") }
            guard (200...299).contains(http.statusCode) else { return failed("its host answered \(http.statusCode)") }
            let landed = http.url?.absoluteString ?? link
            guard allowed(landed) != nil else {
                return failed("it redirected to \(landed), which the network does not allow")
            }
            let ranged = http.statusCode == 206
            let plain = link.hasPrefix("http://") || hops.plain || landed.hasPrefix("http://")
            try? FileManager.default.removeItem(at: dest)
            try FileManager.default.moveItem(at: temp, to: dest)
            let size = (try? FileManager.default.attributesOfItem(atPath: dest.path))?[.size] as? Int ?? 0
            let total = ranged ? (Downloads.total(http.value(forHTTPHeaderField: "Content-Range")) ?? size) : size
            let type = http.mimeType ?? ""
            let meta: [String: Any] = ["type": type, "total": total, "ranged": ranged, "url": link, "plain": plain]
            if let data = try? JSONSerialization.data(withJSONObject: meta) {
                try? data.write(to: folder.appendingPathComponent(name + sidecar))
            }
            var done = describe(name, size: size)
            done["status"] = "done"
            return done
        } catch {
            if Task.isCancelled || (error as? URLError)?.code == .cancelled {
                return ["name": name, "status": "cancelled"]
            }
            return failed(error.localizedDescription)
        }
    }
}
