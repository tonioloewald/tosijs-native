// `library.*` and the `library` event of src/bridge.tjs: what the page can play, by name, and
// what is asked for by voice (ios/Siri.swift) or from the car's screen (ios/Car.swift).
//
// The shell matches nothing itself: a name goes to the page as it was said, and the shared
// JavaScript works out what it means (src/library.tjs), so every platform agrees. An ask waits
// in `asked` for a page that isn't listening yet (the system started the app for it), and is
// over when the page answers it, or when its time runs out.

import Foundation

struct LibraryItem: Equatable {
    let id: String
    let title: String
    let subtitle: String?
    let artwork: URL?
    let playing: Bool
    let progress: Double?
}

struct LibraryTab: Equatable {
    let id: String
    let title: String
    let icon: String?
    /// What a car says where the rows would be, when there are none.
    let empty: String?
    let items: [LibraryItem]
}

/// How an ask ended, and for a look what it found.
struct LibraryAnswer {
    let status: String
    var id: String?
    var title: String?
    var subtitle: String?
}

@MainActor
final class Library {
    static let shared = Library()

    private(set) var tabs: [LibraryTab] = []
    /// The titles Siri is taught to hear.
    private(set) var names: [String] = []
    /// Where the config lets its pictures come from.
    private(set) var entries: [String] = []
    /// The page gave a library: the car's screen draws it, Siri learns its names.
    var changed: [() -> Void] = []
    /// Sends an ask to the page and keeps it awake to act on it (the bridge's, while there is one).
    var deliver: (([String: Any], TimeInterval) -> Void)?
    /// Siri's permission, asked for or only read. Set by ios/Siri.swift, in an app built with it.
    var siriPermission: ((Bool) async -> String)?

    private var seq = 0
    /// Whether the page has given one since the app started. Siri keeps what it was taught from one start
    /// to the next, so the first is told even when it is empty: signed out, say, and opened again.
    private(set) var given = false
    private var waiting: [String: Any]?
    private var open: [Int: (LibraryAnswer) -> Void] = [:]

    /// `library.set`. The page's own check is the friendly one; this is the one that counts.
    /// Artwork is fetched by the shell, so it is held to the config's network.
    func set(_ args: [String: Any], entries: [String]) throws {
        guard let list = args["tabs"] as? [[String: Any]], let names = args["names"] as? [String] else {
            throw BridgeError(message: "library.set: tabs and names are lists")
        }
        func text(_ from: [String: Any], _ key: String, _ at: String) throws -> String {
            guard let value = from[key] as? String, !value.isEmpty else {
                throw BridgeError(message: "library.set: \(at) has an id and a title")
            }
            return value
        }
        let tabs = try list.prefix(4).map { tab in
            let id = try text(tab, "id", "a tab")
            guard let items = tab["items"] as? [[String: Any]] else {
                throw BridgeError(message: "library.set: a tab's items are a list")
            }
            return LibraryTab(
                id: id, title: try text(tab, "title", "a tab"), icon: tab["icon"] as? String,
                empty: tab["empty"] as? String,
                items: try items.prefix(100).map { item in
                    var artwork: URL?
                    if let link = item["artwork"] {
                        guard let link = link as? String, link.hasPrefix("https://"), let url = allowedLink(link, entries: entries) else {
                            throw BridgeError(message: "library.set: artwork \"\(link)\" is not an https address the config's network allows")
                        }
                        artwork = url
                    }
                    return LibraryItem(
                        id: try text(item, "id", "an item"), title: try text(item, "title", "an item"),
                        subtitle: item["subtitle"] as? String, artwork: artwork,
                        playing: item["playing"] as? Bool ?? false, progress: item["progress"] as? Double)
                })
        }
        self.entries = entries
        guard !given || tabs != self.tabs || names != self.names else { return }
        given = true
        self.tabs = tabs
        self.names = Array(names.prefix(1000))
        changed.forEach { $0() }
    }

    /// `library.asked`: an ask from before the page listened, once.
    func take() -> [String: Any]? {
        defer { waiting = nil }
        return waiting
    }

    /// `library.answer`: how an ask ended.
    func answer(_ seq: Int, _ answer: LibraryAnswer) throws {
        guard ["playing", "notFound", "failed", "found", "unknown"].contains(answer.status) else {
            throw BridgeError(message: "library.answer: \"\(answer.status)\" is not one of: playing, notFound, failed, found, unknown")
        }
        if waiting?["seq"] as? Int == seq { waiting = nil }
        open.removeValue(forKey: seq)?(answer)
    }

    /// Asks the page for something, and says how it ended: "playing", "notFound", or "failed"
    /// (also when `seconds` pass with no answer). `look`: only what it would play ("found", with it;
    /// "unknown" from a page that can't say).
    func ask(id: String? = nil, name: String? = nil, latest: Bool = false, look: Bool = false, from: String, seconds: TimeInterval) async -> LibraryAnswer {
        seq += 1
        let mine = seq
        let ask: [String: Any] = ["seq": mine, "from": from, "id": id ?? NSNull(), "name": name ?? NSNull(), "latest": latest, "look": look]
        waiting = ask
        return await withCheckedContinuation { continuation in
            open[mine] = { continuation.resume(returning: $0) }
            deliver?(ask, seconds)
            DispatchQueue.main.asyncAfter(deadline: .now() + seconds) { [weak self] in
                guard let self, let late = open.removeValue(forKey: mine) else { return }
                if waiting?["seq"] as? Int == mine { waiting = nil }
                late(LibraryAnswer(status: "failed"))
            }
        }
    }

    /// The build has a CarPlay scene (bin/ios.ts writes one only for an app that declares `car`).
    static var hasCar: Bool {
        let scenes = (Bundle.main.object(forInfoDictionaryKey: "UIApplicationSceneManifest") as? [String: Any])?["UISceneConfigurations"] as? [String: Any]
        return scenes?["CPTemplateApplicationSceneSessionRoleApplication"] != nil
    }

    #if DEBUG
    func reset() {
        tabs = []
        names = []
        waiting = nil
        open.values.forEach { $0(LibraryAnswer(status: "failed")) }
        open = [:]
        changed.forEach { $0() }
    }
    #endif
}
