import Foundation

/*
  Downloads (the `downloads` capability): files the shell fetches straight to disk, in the app's
  caches folder (the system may clear it when space runs short; the app fetches again), and the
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

    // The folder, in the caches, made on first use.
    nonisolated static var folder: URL {
        let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
        let dir = caches.appendingPathComponent("tosijs-downloads", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }

    nonisolated static let sidecar = ".download.json"

    // Where the page reads a download: the app's own scheme, so the policy's 'self' covers it.
    nonisolated static func src(_ name: String) -> String {
        let path = name.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? name
        return "\(appOrigin.scheme)://\(appOrigin.host)/downloads/\(path)"
    }

    // The file a name stands for, if it is a plain name (no path, no leading dot).
    nonisolated static func file(_ name: String) -> URL? {
        guard AppFolder.plain(name), !name.hasSuffix(sidecar) else { return nil }
        return folder.appendingPathComponent(name)
    }

    func start(_ link: String, _ name: String, bytes: [Int]?, entries: [String]) -> String {
        if running[name] != nil { return "started" }
        running[name] = Task { [weak self] in
            let result = await Downloads.fetch(link, name, bytes: bytes, entries: entries)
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

    nonisolated static func type(of name: String) -> String? {
        (try? Data(contentsOf: folder.appendingPathComponent(name + sidecar)))
            .flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }?["type"] as? String
    }

    // The whole size from a Content-Range ("bytes 0-99/1234"), if it says.
    nonisolated static func total(_ range: String?) -> Int? {
        guard let range, let slash = range.lastIndex(of: "/") else { return nil }
        return Int(range[range.index(after: slash)...].trimmingCharacters(in: .whitespaces))
    }

    nonisolated static func fetch(_ link: String, _ name: String, bytes: [Int]?, entries: [String]) async -> [String: Any] {
        func failed(_ reason: String) -> [String: Any] { ["name": name, "status": "failed", "reason": reason] }
        guard link.hasPrefix("https://"), let url = allowedLink(link, entries: entries), let dest = file(name) else {
            return failed("\(link) is not an https address the config's network allows")
        }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 60)
        if let bytes, bytes.count == 2 {
            request.setValue("bytes=\(bytes[0])-\(bytes[1])", forHTTPHeaderField: "Range")
        }
        do {
            let (temp, response) = try await URLSession.shared.download(for: request)
            defer { try? FileManager.default.removeItem(at: temp) }
            guard let http = response as? HTTPURLResponse else { return failed("the server sent no HTTP answer") }
            guard (200...299).contains(http.statusCode) else { return failed("its host answered \(http.statusCode)") }
            let landed = http.url?.absoluteString ?? link
            guard landed.hasPrefix("https://"), allowedLink(landed, entries: entries) != nil else {
                return failed("it redirected to \(landed), which the network does not allow")
            }
            let ranged = http.statusCode == 206
            try? FileManager.default.removeItem(at: dest)
            try FileManager.default.moveItem(at: temp, to: dest)
            let size = (try? FileManager.default.attributesOfItem(atPath: dest.path))?[.size] as? Int ?? 0
            let total = ranged ? (Downloads.total(http.value(forHTTPHeaderField: "Content-Range")) ?? size) : size
            let type = http.mimeType ?? ""
            let meta: [String: Any] = ["type": type, "total": total, "ranged": ranged, "url": link]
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
