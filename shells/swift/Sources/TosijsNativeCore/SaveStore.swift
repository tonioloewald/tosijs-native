// Cloud saves for the Swift shell: the local file is the truth that reads come from, and an
// iCloud key-value store mirrors it when one is usable. Foundation only, so it can live in
// TosijsNativeCore (which may not import UIKit or AppKit).
//
//   set / remove   check the limits, write the local file, then mirror to the cloud
//   reconcile()    three-way merge of local, cloud and the last agreed value per key; run at
//                  launch and on resume. The store runs the same merge itself whenever the
//                  cloud says something changed.
//   durability     `reinstall` only while the cloud works AND an account is signed in AND
//                  nothing is waiting to be mirrored; otherwise `device`
//
// The cloud is injected (`CloudKeyValueStore`), so the tests run against a fake.

import Foundation

/// The limits every target enforces, so a game that fits on one fits on all. They sit inside
/// NSUbiquitousKeyValueStore's own (1 MB of values, 1024 keys, 128 UTF-16 units per key).
public struct SaveLimits: Sendable, Equatable {
    /// UTF-8 bytes in a key.
    public var maxKeyBytes: Int
    public var maxKeys: Int
    /// UTF-8 bytes of every key and value together.
    public var maxTotalBytes: Int

    public init(maxKeyBytes: Int = 64, maxKeys: Int = 256, maxTotalBytes: Int = 1_000_000) {
        self.maxKeyBytes = maxKeyBytes
        self.maxKeys = maxKeys
        self.maxTotalBytes = maxTotalBytes
    }

    public static let standard = SaveLimits()
}

public enum SaveError: Error, Equatable {
    case emptyKey
    case keyTooLong(bytes: Int, limit: Int)
    case tooManyKeys(limit: Int)
    case quota(bytes: Int, limit: Int)

    /// The text a bridge call rejects with.
    public var message: String {
        switch self {
        case .emptyKey: return "a save key cannot be empty"
        case .keyTooLong(let bytes, let limit): return "save key is \(bytes) bytes; the limit is \(limit)"
        case .tooManyKeys(let limit): return "too many saves; the limit is \(limit) keys"
        case .quota(let bytes, let limit): return "saves would total \(bytes) bytes; the limit is \(limit)"
        }
    }
}

public enum CloudChangeReason: Sendable, Equatable {
    case server, initialSync, quotaViolation, account
}

/// What the store needs of a cloud key-value store. `UbiquitousCloud` is the real one.
@MainActor
public protocol CloudKeyValueStore: AnyObject {
    /// False when the store cannot work in this process at all (no entitlement).
    func synchronize() -> Bool
    /// Equal bytes for the same signed-in account; nil when nobody is signed in.
    var account: Data? { get }
    var keys: [String] { get }
    func data(forKey key: String) -> Data?
    /// May drop the write silently when over quota: the caller reads back to find out.
    func set(_ data: Data, forKey key: String)
    func removeValue(forKey key: String)
    /// Values arrived from another device, a write was refused, or the account changed.
    var onChange: ((CloudChangeReason, [String]) -> Void)? { get set }
}

/// A value as it is stored in the cloud: version byte 1, the save time in milliseconds
/// (8 bytes, big-endian), then the value as UTF-8. Stored as Data because a String with one
/// non-ASCII character is charged two bytes a character against the quota.
public enum SaveEnvelope {
    public static func encode(_ value: String, time: Int64) -> Data {
        var data = Data([1])
        withUnsafeBytes(of: time.bigEndian) { data.append(contentsOf: $0) }
        data.append(contentsOf: value.utf8)
        return data
    }

    public static func decode(_ data: Data) -> (value: String, time: Int64)? {
        guard data.count >= 9, data[data.startIndex] == 1 else { return nil }
        let time = data.dropFirst().prefix(8).reduce(Int64(0)) { $0 << 8 | Int64($1) }
        guard let value = String(data: data.dropFirst(9), encoding: .utf8) else { return nil }
        return (value, time)
    }
}

/// Where the saves live on this device. The shell passes closures over its own file.
public struct LocalSaves {
    public var load: () -> [String: String]
    public var store: ([String: String]) throws -> Void

    public init(load: @escaping () -> [String: String], store: @escaping ([String: String]) throws -> Void) {
        self.load = load
        self.store = store
    }

    /// A JSON file of `{ "saves": { key: value } }`, written atomically.
    public static func file(_ url: URL) -> LocalSaves {
        struct File: Codable { var saves: [String: String] = [:] }
        return LocalSaves(
            load: { (try? Data(contentsOf: url)).flatMap { try? JSONDecoder().decode(File.self, from: $0) }?.saves ?? [:] },
            store: { saves in
                try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
                try JSONEncoder().encode(File(saves: saves)).write(to: url, options: .atomic)
            })
    }
}

// What the store remembers about the cloud between launches, beside the saves file. Losing
// it is safe: the next merge then has no common ancestor and never deletes anything.
struct Shadow: Codable {
    /// The account `base` belongs to.
    var account: Data?
    /// Per key, the value this device and the cloud last agreed on.
    var base: [String: String] = [:]
    /// Per key, when its current value was saved (milliseconds since 1970).
    var times: [String: Int64] = [:]
}

@MainActor
public final class SaveStore {
    public private(set) var saves: [String: String]
    public let limits: SaveLimits
    /// Keys whose local value changed because of the cloud, sorted. Not called for the
    /// store's own writes.
    public var onExternalChange: (([String]) -> Void)?
    /// Whether the cloud answered at the last reconcile (the entitlement is present).
    public private(set) var cloudWorks = false
    /// Keys the cloud does not hold as this device has them: it refused the write, or the
    /// key does not fit its limits.
    public private(set) var unsynced: Set<String> = []

    private let local: LocalSaves
    private let shadowURL: URL
    private let cloud: (any CloudKeyValueStore)?
    private let now: () -> Date
    private var shadow: Shadow
    // Values the cloud refused since the last reconcile(): not offered again until then.
    private var refused: [String: String] = [:]
    private var over = false

    public init(
        local: LocalSaves, shadow shadowURL: URL, cloud: (any CloudKeyValueStore)?,
        limits: SaveLimits = .standard, now: @escaping () -> Date = Date.init
    ) {
        self.local = local
        self.shadowURL = shadowURL
        self.cloud = cloud
        self.limits = limits
        self.now = now
        saves = local.load()
        shadow = (try? Data(contentsOf: shadowURL)).flatMap { try? JSONDecoder().decode(Shadow.self, from: $0) } ?? Shadow()
        cloud?.onChange = { [weak self] reason, _ in
            // A refused write is already known from the read-back in push(). Merging here
            // would offer it again, be refused again, and be notified again, for ever.
            if reason != .quotaViolation { self?.merge(retry: false) }
        }
        reconcile()
    }

    /// Its page is over: what another device saves is the next page's to take. This store's picture of
    /// the saves is from before, and a merge into it would write them all back (#6432).
    public func stopListening() {
        cloud?.onChange = nil
        over = true
    }

    /// What survives: `reinstall` only when every save is in a signed-in account's cloud.
    public var durability: String {
        syncing && unsynced.isEmpty ? "reinstall" : "device"
    }

    /// The cloud answers and an account is signed in: saves really do travel.
    public var syncing: Bool { cloudWorks && cloud?.account != nil }

    public func get(_ key: String) -> String? { saves[key] }

    public func keys() -> [String] { saves.keys.sorted() }

    public func set(_ key: String, _ value: String) throws {
        try check(key, value)
        guard saves[key] != value else { return }
        var next = saves
        next[key] = value
        try local.store(next)  // the file first: if it cannot be written, nothing changed
        saves = next
        shadow.times[key] = Int64(now().timeIntervalSince1970 * 1000)
        push(key)
        saveShadow()
    }

    public func remove(_ key: String) throws {
        guard saves[key] != nil else { return }
        var next = saves
        next.removeValue(forKey: key)
        try local.store(next)
        saves = next
        shadow.times[key] = nil
        push(key)
        saveShadow()
    }

    /// Merges the cloud into the local file and pushes what the cloud lacks, including what
    /// it refused before. For launch and resume. Returns the keys whose local value changed
    /// (also reported through `onExternalChange`).
    @discardableResult
    public func reconcile() -> [String] { merge(retry: true) }

    @discardableResult
    private func merge(retry: Bool) -> [String] {
        guard let cloud, !over else { return [] }
        // synchronize() is for launch and resume (Apple: "call this method sparingly"); a
        // notification means the store has already been brought up to date.
        if retry || !cloudWorks { cloudWorks = cloud.synchronize() }
        guard cloudWorks else { return [] }
        if retry { refused = [:] }

        // Signed in, signed out, or another account: the remembered values are not an
        // ancestor of this cloud's, so merge without one. That merge only ever adds.
        if shadow.account != cloud.account {
            shadow.account = cloud.account
            shadow.base = [:]
        }

        // A cloud key longer than a save key can be is not a save: that space is left for
        // the shell's own records, so they can live in the same store one day.
        var remote: [String: (value: String, time: Int64)] = [:]
        for key in cloud.keys where key.utf8.count <= limits.maxKeyBytes {
            if let entry = cloud.data(forKey: key).flatMap(SaveEnvelope.decode) { remote[key] = entry }
        }

        var changed: [String] = []
        unsynced = []
        for key in Set(saves.keys).union(remote.keys).union(shadow.base.keys).sorted() {
            let mine = saves[key], theirs = remote[key]?.value, base = shadow.base[key]
            if mine == theirs {
                shadow.base[key] = mine
                continue
            }
            let takeTheirs: Bool
            if mine == base {
                takeTheirs = true  // only the cloud changed
            } else if theirs == base {
                takeTheirs = false  // only this device changed
            } else if theirs == nil || mine == nil {
                takeTheirs = mine == nil  // changed on one side, removed on the other: keep the data
            } else {
                takeTheirs = remote[key]!.time > (shadow.times[key] ?? 0)  // both changed: the newer save
            }
            if takeTheirs {
                saves[key] = theirs
                shadow.times[key] = remote[key]?.time
                shadow.base[key] = theirs
                changed.append(key)
            } else {
                push(key)
            }
        }

        if !changed.isEmpty {
            do {
                try local.store(saves)
            } catch {
                // The file is the truth: if it cannot take the merge, show what it holds and
                // forget the agreement, so the next reconcile tries again.
                saves = local.load()
                changed.forEach { shadow.base[$0] = nil }
                changed = []
            }
        }
        saveShadow()
        if !changed.isEmpty { onExternalChange?(changed) }
        return changed
    }

    private func check(_ key: String, _ value: String) throws {
        let keyBytes = key.utf8.count
        guard keyBytes > 0 else { throw SaveError.emptyKey }
        guard keyBytes <= limits.maxKeyBytes else { throw SaveError.keyTooLong(bytes: keyBytes, limit: limits.maxKeyBytes) }
        if saves[key] == nil, saves.count >= limits.maxKeys { throw SaveError.tooManyKeys(limit: limits.maxKeys) }
        let others = saves.reduce(0) { $1.key == key ? $0 : $0 + $1.key.utf8.count + $1.value.utf8.count }
        let total = others + keyBytes + value.utf8.count
        guard total <= limits.maxTotalBytes else { throw SaveError.quota(bytes: total, limit: limits.maxTotalBytes) }
    }

    // Mirrors one key's local state to the cloud.
    private func push(_ key: String) {
        guard let cloud, cloudWorks else { return }
        guard let value = saves[key] else {
            cloud.removeValue(forKey: key)
            shadow.base[key] = nil
            unsynced.remove(key)
            return
        }
        // A key from before the limits existed must never reach the cloud: one over 128
        // UTF-16 units makes NSUbiquitousKeyValueStore raise an exception.
        guard key.utf8.count <= limits.maxKeyBytes, refused[key] != value else {
            unsynced.insert(key)
            return
        }
        cloud.set(SaveEnvelope.encode(value, time: shadow.times[key] ?? 0), forKey: key)
        // An over-quota write is dropped without an error, so ask what the cloud holds now.
        if cloud.data(forKey: key).flatMap(SaveEnvelope.decode)?.value == value {
            shadow.base[key] = value
            unsynced.remove(key)
        } else {
            unsynced.insert(key)
            refused[key] = value
        }
    }

    private func saveShadow() {
        try? FileManager.default.createDirectory(at: shadowURL.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? JSONEncoder().encode(shadow).write(to: shadowURL, options: .atomic)
    }
}
