// A stand-in for NSUbiquitousKeyValueStore that behaves as the real one was measured to
// (iOS 26.5 Simulator): inert without the entitlement, and an over-quota write is dropped
// with no error, the old value kept, and a quota notification posted afterwards.

import Foundation
@testable import TosijsNativeCore

@MainActor
final class FakeCloud: CloudKeyValueStore {
    var entitled = true
    var account: Data? = Data("account-a".utf8)
    var values: [String: Data] = [:]
    var quotaBytes = 1_048_576
    var longestKeySeen = 0
    var setCalls: [String: Int] = [:]
    private var refusedKeys: [String] = []
    var onChange: ((CloudChangeReason, [String]) -> Void)?

    func synchronize() -> Bool { entitled }

    var keys: [String] { entitled ? Array(values.keys) : [] }

    func data(forKey key: String) -> Data? { entitled ? values[key] : nil }

    func set(_ data: Data, forKey key: String) {
        longestKeySeen = max(longestKeySeen, key.utf16.count)
        setCalls[key, default: 0] += 1
        guard entitled else { return }
        var next = values
        next[key] = data
        // each value costs its bytes plus about 46 of property-list wrapping; keys are free
        if next.values.reduce(0, { $0 + $1.count + 46 }) > quotaBytes || next.count > 1024 {
            refusedKeys.append(key)
            return
        }
        values = next
    }

    // Posts the quota notifications the real store sends a moment after refusing a write,
    // and those for any writes the handlers then make, for up to `rounds` rounds. Returns
    // how many rounds had something to post.
    func postQuotaNotifications(rounds: Int = 10) -> Int {
        var used = 0
        while !refusedKeys.isEmpty, used < rounds {
            let keys = refusedKeys
            refusedKeys = []
            used += 1
            for key in keys { onChange?(.quotaViolation, [key]) }
        }
        return used
    }

    func removeValue(forKey key: String) {
        if entitled { values.removeValue(forKey: key) }
    }

    // Another device saved (or removed, with nil) these, and iCloud delivered them here.
    func deliver(_ changes: [String: String?], time: Int64, reason: CloudChangeReason = .server) {
        for (key, value) in changes {
            values[key] = value.map { SaveEnvelope.encode($0, time: time) }
        }
        onChange?(reason, changes.keys.sorted())
    }

    func value(_ key: String) -> String? { values[key].flatMap(SaveEnvelope.decode)?.value }
}
