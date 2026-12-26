// Pictures the shell fetches for the system to draw: Now Playing's artwork (Media.swift) and the
// car's rows (ios/Car.swift). One place, so each is held to the same rules: an https address the
// config's network allows and every redirect on the way (Hops), at most 10 MB read as it arrives and
// 5000 by 5000 pixels once open, 20 seconds in all, and one request however many ask for it. One that fails isn't asked for
// again for a while. A copy of this in Media.swift followed any redirect (#5153, the 0.10.0
// review's item 6).

import Foundation
import ImageIO

let pictureLimit = 10 * 1024 * 1024
// A few hundred kilobytes can say they are 12000 pixels square, and take 700 MB to open: a podcast's
// cover could end the app that plays it. Covers are 3000 at most.
let pixelLimit = 5000 * 5000

/// Whether a picture is too big to open, by what its header says, before it is opened.
func tooManyPixels(_ data: Data) -> Bool {
    guard let source = CGImageSourceCreateWithData(data as CFData, [kCGImageSourceShouldCache: false] as CFDictionary),
          let said = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
          let width = said[kCGImagePropertyPixelWidth] as? Double, let height = said[kCGImagePropertyPixelHeight] as? Double
    else { return false }
    return width * height > Double(pixelLimit)
}

@MainActor
final class Pictures {
    static let shared = Pictures()

    private let session: URLSession
    private let kept = NSCache<NSString, NSData>()
    private var asking: [String: Task<Data?, Never>] = [:]
    private var refusedUntil: [String: Date] = [:]
    /// Requests really made (the tests').
    private(set) var requests = 0

    init(session: URLSession? = nil) {
        // The app's own cache on disk, so a picture seen before is there offline; no cookies.
        let configuration = URLSessionConfiguration.default
        configuration.httpCookieStorage = nil
        configuration.timeoutIntervalForRequest = 20
        configuration.timeoutIntervalForResource = 20
        self.session = session ?? URLSession(configuration: configuration)
        kept.totalCostLimit = 40 * 1024 * 1024
    }

    /// The picture's bytes, or nil where it may not be fetched or didn't come.
    func data(_ link: String, entries: [String]) async -> Data? {
        guard let url = URL(string: link), Hops.allowed(url, entries: entries) else { return nil }
        if let data = kept.object(forKey: link as NSString) { return data as Data }
        if let task = asking[link] { return await task.value }
        if let until = refusedUntil[link], until > Date() { return nil }
        requests += 1
        let session = session
        let task = Task<Data?, Never> { await Pictures.fetch(url, entries: entries, session: session) }
        asking[link] = task
        let data = await task.value
        asking[link] = nil
        if let data { kept.setObject(data as NSData, forKey: link as NSString, cost: data.count) } else {
            refusedUntil[link] = Date().addingTimeInterval(5 * 60)
        }
        return data
    }

    private nonisolated static func fetch(_ url: URL, entries: [String], session: URLSession) async -> Data? {
        let hops = Hops(entries: entries)
        guard let (bytes, response) = try? await session.bytes(for: URLRequest(url: url), delegate: hops),
              hops.refused == nil, let http = response as? HTTPURLResponse, http.statusCode == 200,
              http.expectedContentLength <= Int64(pictureLimit)
        else { return nil }
        guard let data = (try? await readCapped(bytes, limit: pictureLimit)) ?? nil, !tooManyPixels(data) else { return nil }
        return data
    }
}
