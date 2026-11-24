// The real cloud: NSUbiquitousKeyValueStore (iOS, iPadOS, macOS, tvOS, visionOS).
// Foundation only.
//
// Without the com.apple.developer.ubiquity-kvstore-identifier entitlement the store is
// inert: `synchronize()` returns false, a set is not readable even within the launch, and
// nothing is notified. That is how "not usable" is detected at runtime.

import Foundation

@MainActor
public final class UbiquitousCloud: CloudKeyValueStore {
    private let store = NSUbiquitousKeyValueStore.default
    private var observers: [any NSObjectProtocol] = []
    public var onChange: ((CloudChangeReason, [String]) -> Void)?

    public init() {
        let center = NotificationCenter.default
        observers.append(
            center.addObserver(
                forName: NSUbiquitousKeyValueStore.didChangeExternallyNotification, object: store, queue: .main
            ) { [weak self] note in
                let raw = note.userInfo?[NSUbiquitousKeyValueStoreChangeReasonKey] as? Int
                let keys = note.userInfo?[NSUbiquitousKeyValueStoreChangedKeysKey] as? [String] ?? []
                let reason: CloudChangeReason
                switch raw {
                case NSUbiquitousKeyValueStoreInitialSyncChange: reason = .initialSync
                case NSUbiquitousKeyValueStoreQuotaViolationChange: reason = .quotaViolation
                case NSUbiquitousKeyValueStoreAccountChange: reason = .account
                default: reason = .server
                }
                MainActor.assumeIsolated { self?.onChange?(reason, keys) }
            })
        // Signing in or out of iCloud. It can arrive with no change behind it (seen on the
        // first launch after an install in the Simulator), so the handler is idempotent.
        observers.append(
            center.addObserver(forName: .NSUbiquityIdentityDidChange, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.onChange?(.account, []) }
            })
    }

    public func synchronize() -> Bool { store.synchronize() }

    // The token is opaque; archived, the same account gives the same bytes (checked on
    // macOS across launches). A false mismatch only costs the merge its common ancestor.
    public var account: Data? {
        FileManager.default.ubiquityIdentityToken.flatMap {
            try? NSKeyedArchiver.archivedData(withRootObject: $0, requiringSecureCoding: false)
        }
    }

    public var keys: [String] { Array(store.dictionaryRepresentation.keys) }

    public func data(forKey key: String) -> Data? { store.data(forKey: key) }

    public func set(_ data: Data, forKey key: String) { store.set(data, forKey: key) }

    public func removeValue(forKey key: String) { store.removeObject(forKey: key) }
}
