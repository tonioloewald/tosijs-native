// What NSUbiquitousKeyValueStore actually does in this process. Foundation only.
//   args: write <tag> | read | overflow
import Foundation

func say(_ s: String) {
    print("PROBE \(s)")
    fflush(stdout)
}

// The process's own entitlements as the OS sees them. SecTask is public API on macOS and
// present but undeclared on iOS, so it is looked up by name: diagnostic use only.
func entitlement(_ name: String) -> String {
    typealias Create = @convention(c) (CFAllocator?) -> Unmanaged<AnyObject>?
    typealias Copy = @convention(c) (AnyObject, CFString, UnsafeMutablePointer<Unmanaged<CFError>?>?)
        -> Unmanaged<AnyObject>?
    let handle = UnsafeMutableRawPointer(bitPattern: -2)  // RTLD_DEFAULT
    guard let c = dlsym(handle, "SecTaskCreateFromSelf"),
        let v = dlsym(handle, "SecTaskCopyValueForEntitlement")
    else { return "<no SecTask>" }
    guard let task = unsafeBitCast(c, to: Create.self)(nil)?.takeRetainedValue() else { return "<no task>" }
    guard let value = unsafeBitCast(v, to: Copy.self)(task, name as CFString, nil)?.takeRetainedValue()
    else { return "<absent>" }
    return "\(value)"
}

let reasons = [0: "serverChange", 1: "initialSyncChange", 2: "quotaViolationChange", 3: "accountChange"]

func runProbe(_ args: [String], done: @escaping () -> Void) {
    let mode = args.first ?? "read"
    say("mode=\(mode) bundle=\(Bundle.main.bundleIdentifier ?? "nil")")
    say("entitlement kvstore=\(entitlement("com.apple.developer.ubiquity-kvstore-identifier"))")
    say("entitlement application-identifier=\(entitlement("application-identifier"))")
    say("entitlement com.apple.application-identifier=\(entitlement("com.apple.application-identifier"))")
    say("ubiquityIdentityToken=\(FileManager.default.ubiquityIdentityToken == nil ? "nil" : "non-nil")")

    let store = NSUbiquitousKeyValueStore.default
    var notes = 0
    NotificationCenter.default.addObserver(
        forName: NSUbiquitousKeyValueStore.didChangeExternallyNotification, object: nil, queue: .main
    ) { note in
        notes += 1
        let reason = note.userInfo?[NSUbiquitousKeyValueStoreChangeReasonKey] as? Int ?? -1
        let keys = note.userInfo?[NSUbiquitousKeyValueStoreChangedKeysKey] as? [String] ?? []
        if notes <= 6 { say("notification didChangeExternally reason=\(reasons[reason] ?? "\(reason)") keys=\(keys.prefix(5)) count=\(keys.count)") }
    }
    NotificationCenter.default.addObserver(
        forName: .NSUbiquityIdentityDidChange, object: nil, queue: .main
    ) { _ in say("notification NSUbiquityIdentityDidChange") }

    say("before: probe.key=\(store.string(forKey: "probe.key") ?? "nil") count=\(store.dictionaryRepresentation.count)")
    let first = store.synchronize()
    say("synchronize() at start=\(first)")
    say("after first synchronize: probe.key=\(store.string(forKey: "probe.key") ?? "nil")")

    var wait = 4.0
    switch mode {
    case "write":
        let tag = args.count > 1 ? args[1] : "x"
        store.set(tag, forKey: "probe.key")
        say("set probe.key=\(tag); read back=\(store.string(forKey: "probe.key") ?? "nil")")
        say("synchronize() after set=\(store.synchronize())")
    case "remove":
        store.removeObject(forKey: "probe.key")
        say("removed probe.key; read back=\(store.string(forKey: "probe.key") ?? "nil")")
        say("synchronize() after remove=\(store.synchronize())")
    case "overflow":
        // 1. a key longer than 64 bytes
        let longKey = String(repeating: "k", count: 65)
        store.set("v", forKey: longKey)
        say("65-byte key: read back=\(store.string(forKey: longKey) ?? "nil") sync=\(store.synchronize())")
        store.removeObject(forKey: longKey)
        // 2. one value over 1 MB
        let big = String(repeating: "a", count: 1_100_000)
        store.set(big, forKey: "big")
        say("1.1 MB value: read back length=\(store.string(forKey: "big")?.count ?? -1) sync=\(store.synchronize())")
        store.removeObject(forKey: "big")
        say("after removing big: sync=\(store.synchronize())")
        // 3. total over 1 MB in 300 KB pieces
        let piece = String(repeating: "b", count: 300_000)
        for i in 0..<5 {
            store.set(piece, forKey: "piece\(i)")
            say("piece\(i) (300 KB each): read back length=\(store.string(forKey: "piece\(i)")?.count ?? -1) sync=\(store.synchronize())")
        }
        for i in 0..<5 { store.removeObject(forKey: "piece\(i)") }
        say("after removing pieces: sync=\(store.synchronize())")
        // 4. more than 1024 keys
        for i in 0..<1100 { store.set("v", forKey: "n\(i)") }
        let present = (0..<1100).filter { store.string(forKey: "n\($0)") != nil }.count
        say("1100 keys set: present=\(present) total=\(store.dictionaryRepresentation.count) sync=\(store.synchronize())")
        wait = 8.0
    case "overwrite":
        // does an over-quota overwrite keep the old value, or delete the key?
        store.set("small", forKey: "slot")
        say("slot=small; read back=\(store.string(forKey: "slot") ?? "nil") sync=\(store.synchronize())")
        store.set(String(repeating: "a", count: 1_100_000), forKey: "slot")
        let now = store.string(forKey: "slot")
        say("slot=<1.1 MB>; read back=\(now == nil ? "nil" : now!.count > 10 ? "length \(now!.count)" : now!) sync=\(store.synchronize())")
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) {
            let later = store.string(forKey: "slot")
            say("2s later slot=\(later == nil ? "nil" : later!.count > 10 ? "length \(later!.count)" : later!)")
        }
    case "longkey":
        for n in [64, 65, 128, 1024, 5000] {
            let key = String(repeating: "k", count: n)
            store.set("v", forKey: key)
            say("\(n)-byte key: read back=\(store.string(forKey: key) ?? "nil") sync=\(store.synchronize())")
        }
        // 64 characters but 192 UTF-8 bytes
        let wide = String(repeating: "\u{20AC}", count: 64)
        store.set("v", forKey: wide)
        say("64-char / 192-byte key: read back=\(store.string(forKey: wide) ?? "nil")")
    case "manykeys":
        for i in 0..<1100 { store.set("v", forKey: "n\(i)") }
        let present = (0..<1100).filter { store.string(forKey: "n\($0)") != nil }.count
        say("1100 keys set: present=\(present) total=\(store.dictionaryRepresentation.count) sync=\(store.synchronize())")
        wait = 6.0
    case "burst":
        // rate limiting: 500 rewrites of one key, as fast as possible
        let start = Date()
        for i in 0..<500 { store.set("v\(i)", forKey: "burst") }
        say("500 sets in \(String(format: "%.3f", Date().timeIntervalSince(start)))s; read back=\(store.string(forKey: "burst") ?? "nil") sync=\(store.synchronize())")
    case "key":
        // one key length per launch: an over-long key raises an Objective-C exception
        let n = Int(args.count > 1 ? args[1] : "64") ?? 64
        let unit = args.count > 2 ? "\u{20AC}" : "k"   // a third arg: 3-byte characters
        let key = String(repeating: unit, count: n)
        say("setting a key of \(key.count) characters, \(key.utf8.count) UTF-8 bytes, \(key.utf16.count) UTF-16 units")
        store.set("v", forKey: key)
        say("\(key.utf8.count)-byte key: read back=\(store.string(forKey: key) ?? "nil") sync=\(store.synchronize())")
    case "tombstones":
        for i in 0..<1000 { store.set("v", forKey: "t\(i)") }
        say("1000 keys set: total=\(store.dictionaryRepresentation.count) sync=\(store.synchronize())")
        for i in 0..<1000 { store.removeObject(forKey: "t\(i)") }
        say("1000 keys removed: total=\(store.dictionaryRepresentation.count) sync=\(store.synchronize())")
        for i in 0..<100 { store.set("v", forKey: "u\(i)") }
        let present = (0..<100).filter { store.string(forKey: "u\($0)") != nil }.count
        say("100 new keys set after removing 1000: present=\(present) total=\(store.dictionaryRepresentation.count)")
        wait = 6.0
    case "size":
        // how a value's size is counted: ASCII and 3-byte characters, around 1 MB
        for (unit, n) in [("a", 1_000_000), ("a", 1_048_000), ("a", 1_048_576), ("a", 1_048_577),
                          ("\u{20AC}", 349_000), ("\u{20AC}", 349_525), ("\u{20AC}", 349_526), ("\u{20AC}", 520_000)] {
            store.removeObject(forKey: "sz")
            let v = String(repeating: unit, count: n)
            store.set(v, forKey: "sz")
            say("value of \(n) x \(unit.utf8.count)-byte chars = \(v.utf8.count) UTF-8 bytes, \(v.utf16.count * 2) UTF-16 bytes: stored=\(store.string(forKey: "sz") != nil)")
        }
        store.removeObject(forKey: "sz")
        // does the key's own length count toward the total? two 524,288-byte values = exactly 1 MiB
        store.set(String(repeating: "a", count: 524_288), forKey: "h1")
        store.set(String(repeating: "a", count: 524_288), forKey: "h2")
        say("two 524,288-byte values: h1=\(store.string(forKey: "h1") != nil) h2=\(store.string(forKey: "h2") != nil)")
        store.removeObject(forKey: "h1"); store.removeObject(forKey: "h2")
    case "data":
        // values stored as UTF-8 Data instead of String: is the size then the UTF-8 byte count?
        for n in [349_000, 349_500, 349_526, 400_000] {
            let bytes = Data(String(repeating: "\u{20AC}", count: n).utf8)
            store.set(bytes, forKey: "d")
            say("Data of \(bytes.count) bytes: stored=\(store.data(forKey: "d")?.count == bytes.count)")
            store.removeObject(forKey: "d")
        }
        // one non-ASCII character in an otherwise ASCII string: counted as UTF-8 or UTF-16?
        for n in [524_000, 600_000] {
            let v = "\u{20AC}" + String(repeating: "a", count: n)
            store.set(v, forKey: "mixed")
            say("String of 1 euro sign + \(n) ASCII (\(v.utf8.count) UTF-8 bytes, \(v.utf16.count * 2) UTF-16 bytes): stored=\(store.string(forKey: "mixed") != nil)")
            store.removeObject(forKey: "mixed")
        }
    case "overhead":
        // fill with 1000-byte values under keys of a given length until the quota refuses
        let keyLength = Int(args.count > 1 ? args[1] : "5") ?? 5
        let value = String(repeating: "a", count: 1000)
        var stored = 0
        for i in 0..<1100 {
            let name = "n\(i)"
            let key = name + String(repeating: "k", count: max(0, keyLength - name.count))
            store.set(value, forKey: key)
            if store.string(forKey: key) == nil { break }
            stored += 1
        }
        say("1000-byte values under \(keyLength)-byte keys: \(stored) stored before the first refusal; 1048576 / \(stored) = \(1_048_576 / max(stored, 1)) bytes per entry")
    case "token":
        // Is the archived identity token the same bytes on the next launch? (args: token <scratch file>)
        // Prints only whether it matched; the scratch file is removed by the second run.
        let file = URL(fileURLWithPath: args.count > 1 ? args[1] : "token.bin")
        if let token = FileManager.default.ubiquityIdentityToken,
            let now = try? NSKeyedArchiver.archivedData(withRootObject: token, requiringSecureCoding: false) {
            let again = try? NSKeyedArchiver.archivedData(withRootObject: token, requiringSecureCoding: false)
            say("token archives to \(now.count) bytes; a second archive in this launch is identical=\(again == now)")
            if let before = try? Data(contentsOf: file) {
                let old = try? NSKeyedUnarchiver(forReadingFrom: before)
                old?.requiresSecureCoding = false
                let previous = old?.decodeObject(forKey: NSKeyedArchiveRootObjectKey) as? NSObject
                say("previous launch's archive: same bytes=\(before == now) isEqual after unarchiving=\(previous?.isEqual(token) ?? false)")
                try? FileManager.default.removeItem(at: file)
            } else {
                try? now.write(to: file)
                say("first launch: archive kept for the next one")
            }
        } else {
            say("no identity token")
        }
        wait = 0.5
    case "listen":
        // stays up for 3 minutes and prints every notification, for the two-device sync test
        say("listening for 180s; probe.key=\(store.string(forKey: "probe.key") ?? "nil")")
        NotificationCenter.default.addObserver(
            forName: NSUbiquitousKeyValueStore.didChangeExternallyNotification, object: nil, queue: .main
        ) { _ in say("probe.key is now \(store.string(forKey: "probe.key") ?? "nil")") }
        wait = 180.0
    case "cleanup":
        for key in store.dictionaryRepresentation.keys where key != "probe.key" { store.removeObject(forKey: key) }
        say("cleanup: count=\(store.dictionaryRepresentation.count) sync=\(store.synchronize())")
    default:
        break
    }

    DispatchQueue.main.asyncAfter(deadline: .now() + wait) {
        say("after \(wait)s: probe.key=\(store.string(forKey: "probe.key") ?? "nil") count=\(store.dictionaryRepresentation.count) notifications=\(notes) final synchronize()=\(store.synchronize())")
        done()
    }
}
