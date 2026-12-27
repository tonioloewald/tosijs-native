// Pictures the shell fetches for the system to draw: Now Playing's artwork (Media.swift) and the
// car's rows (ios/Car.swift). One place, so each is held to the same rules: an https address the
// config's network allows and every redirect on the way (Hops), at most 10 MB read as it arrives and
// 5000 by 5000 pixels once open, 20 seconds in all, and one request however many ask for it. One that fails isn't asked for
// again for a while. A copy of this in Media.swift followed any redirect (#5153, the 0.10.0
// review's item 6).
//
// Each is fetched once and kept on disk, made small first: a car asked for every cover again on
// each connection, on the phone's own data (#5954). 45 podcasts' covers were 37 MB as published
// (the largest 7 MB) and 8 MB kept (2026-12-27).

import CryptoKit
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

/// The longest side a picture is kept at: a phone's lock screen, the largest thing that draws one.
let keptSide = 1024

/// A picture at most this many pixels on its longer side, opened no larger than that needs.
func smallPicture(_ data: Data, side: Int) -> CGImage? {
    guard let source = CGImageSourceCreateWithData(data as CFData, [kCGImageSourceShouldCache: false] as CFDictionary) else { return nil }
    return CGImageSourceCreateThumbnailAtIndex(source, 0, [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceShouldCacheImmediately: true,
        kCGImageSourceThumbnailMaxPixelSize: side,
    ] as CFDictionary)
}

/// A picture as it is kept: small, a JPEG, or a PNG where it can be seen through. Nil for what is no
/// picture.
func keptPicture(_ data: Data) -> Data? {
    guard let image = smallPicture(data, side: keptSide) else { return nil }
    let solid = [.none, .noneSkipFirst, .noneSkipLast].contains(image.alphaInfo)
    let made = NSMutableData()
    guard let file = CGImageDestinationCreateWithData(made, (solid ? "public.jpeg" : "public.png") as CFString, 1, nil) else { return nil }
    CGImageDestinationAddImage(file, image, [kCGImageDestinationLossyCompressionQuality: 0.8] as CFDictionary)
    return CGImageDestinationFinalize(file) ? made as Data : nil
}

/// Makes them small one at a time: opened together, four of the largest allowed could take 400 MB.
private actor Shrinker {
    static let shared = Shrinker()
    func keep(_ data: Data) -> Data? { autoreleasepool { keptPicture(data) } }
}

/// Pictures on disk, in the system's caches (it may take them back when the device is full), each in a
/// file named by its address.
struct PictureFolder: Sendable {
    let folder: URL
    var limit = 60 * 1024 * 1024

    static let standard = PictureFolder(folder: FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
        .appendingPathComponent(Bundle.main.bundleIdentifier ?? "tosijs-native", isDirectory: true)
        .appendingPathComponent("pictures", isDirectory: true))

    private func file(_ link: String) -> URL {
        folder.appendingPathComponent(SHA256.hash(data: Data(link.utf8)).map { String(format: "%02x", $0) }.joined())
    }

    func read(_ link: String) -> (data: Data, age: TimeInterval)? {
        let file = file(link)
        guard let data = try? Data(contentsOf: file), !data.isEmpty else { return nil }
        let made = (try? FileManager.default.attributesOfItem(atPath: file.path))?[.modificationDate] as? Date
        return (data, made.map { Date().timeIntervalSince($0) } ?? .infinity)
    }

    /// Kept, and the longest kept let go once there is more than the limit.
    func write(_ link: String, _ data: Data) {
        let files = FileManager.default
        try? files.createDirectory(at: folder, withIntermediateDirectories: true)
        try? data.write(to: file(link), options: .atomic)
        let keys: Set<URLResourceKey> = [.fileSizeKey, .contentModificationDateKey]
        let all = ((try? files.contentsOfDirectory(at: folder, includingPropertiesForKeys: Array(keys))) ?? []).compactMap { url in
            (try? url.resourceValues(forKeys: keys)).map { (url: url, size: $0.fileSize ?? 0, made: $0.contentModificationDate ?? .distantPast) }
        }
        var total = all.reduce(0) { $0 + $1.size }
        for old in all.sorted(by: { $0.made < $1.made }) where total > limit {
            try? files.removeItem(at: old.url)
            total -= old.size
        }
    }
}

@MainActor
final class Pictures {
    static let shared = Pictures()
    /// Fetched at the same time, at most.
    static let together = 4
    /// Older than this, a kept picture is drawn, and fetched again behind it: a show may change its
    /// cover and keep the address.
    static let fresh: TimeInterval = 30 * 24 * 60 * 60

    private let session: URLSession
    private let folder: PictureFolder
    private let kept = NSCache<NSString, NSData>()
    private var asking: [String: Task<Data?, Never>] = [:]
    private var refusedUntil: [String: Date] = [:]
    private var fetching = 0
    private var waiting: [(link: String, go: CheckedContinuation<Void, Never>)] = []
    /// How soon each is wanted: by whoever asked for it that wants it soonest, whenever they asked.
    private var orders: [String: Int] = [:]
    /// Requests really made (the tests').
    private(set) var requests = 0

    init(session: URLSession? = nil, folder: PictureFolder = .standard) {
        // Nothing kept as it came (it is kept small, in `folder`), and no cookies.
        let configuration = URLSessionConfiguration.default
        configuration.httpCookieStorage = nil
        configuration.urlCache = nil
        configuration.timeoutIntervalForRequest = 20
        configuration.timeoutIntervalForResource = 20
        self.session = session ?? URLSession(configuration: configuration)
        self.folder = folder
        kept.totalCostLimit = 20 * 1024 * 1024
    }

    /// The picture's bytes, small (`keptSide`), or nil where it may not be fetched or didn't come.
    /// `order`: who goes first when many wait, the least first (0: what is playing).
    func data(_ link: String, entries: [String], order: Int = 0) async -> Data? {
        // First, whatever is kept: what the config no longer allows isn't drawn either.
        guard let url = URL(string: link), Hops.allowed(url, entries: entries) else { return nil }
        if let data = kept.object(forKey: link as NSString) { return data as Data }
        orders[link] = min(orders[link] ?? .max, order)
        if let task = asking[link] { return await task.value }
        let task = Task<Data?, Never> { await self.find(url, link, entries: entries) }
        asking[link] = task
        let data = await task.value
        asking[link] = nil
        orders[link] = nil
        return data
    }

    private func find(_ url: URL, _ link: String, entries: [String]) async -> Data? {
        let folder = folder
        if let found = await Task.detached(operation: { folder.read(link) }).value {
            remember(link, found.data)
            if found.age > Self.fresh { Task { await self.fetched(url, link, entries: entries) } }
            return found.data
        }
        return await fetched(url, link, entries: entries)
    }

    private func remember(_ link: String, _ data: Data) {
        kept.setObject(data as NSData, forKey: link as NSString, cost: data.count)
    }

    @discardableResult
    private func fetched(_ url: URL, _ link: String, entries: [String]) async -> Data? {
        if let until = refusedUntil[link], until > Date() { return nil }
        await turn(link)
        requests += 1
        let session = session, folder = folder
        // Made small here, off the main actor.
        let data = await Task.detached { () -> Data? in
            guard let data = await Pictures.fetch(url, entries: entries, session: session), let small = await Shrinker.shared.keep(data) else { return nil }
            folder.write(link, small)
            return small
        }.value
        next()
        if let data { remember(link, data) } else { refusedUntil[link] = Date().addingTimeInterval(5 * 60) }
        return data
    }

    // A few at a time, so a car's hundred rows don't share a phone's connection with its sound.
    private func turn(_ link: String) async {
        if fetching < Self.together { fetching += 1; return }
        await withCheckedContinuation { waiting.append((link, $0)) }
    }

    private func next() {
        // The first of the least: those of one order go as they came. One nobody waits for (an old
        // picture fetched again) goes last.
        func order(_ place: Int) -> Int { orders[waiting[place].link] ?? .max }
        guard let first = waiting.indices.min(by: { order($0) < order($1) }) else { fetching -= 1; return }
        waiting.remove(at: first).go.resume()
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
