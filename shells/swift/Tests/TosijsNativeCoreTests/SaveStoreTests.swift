import Foundation
import XCTest
@testable import TosijsNativeCore

@MainActor
final class SaveStoreTests: XCTestCase {
    var dir: URL!
    var clock: Int64 = 1_000  // milliseconds; each store reads it through `now`

    override func setUp() async throws {
        dir = FileManager.default.temporaryDirectory.appendingPathComponent("savestore-\(UUID().uuidString)")
        clock = 1_000
    }

    override func tearDown() async throws {
        try? FileManager.default.removeItem(at: dir)
    }

    var savesFile: URL { dir.appendingPathComponent("saves.json") }
    var shadowFile: URL { dir.appendingPathComponent("cloud.json") }

    // A store over this test's files: a second call is "the next launch".
    func launch(_ cloud: FakeCloud?, limits: SaveLimits = .standard) -> SaveStore {
        SaveStore(
            local: .file(savesFile), shadow: shadowFile, cloud: cloud, limits: limits,
            now: { [unowned self] in Date(timeIntervalSince1970: Double(self.clock) / 1000) })
    }

    func onDisk() -> [String: String] { LocalSaves.file(savesFile).load() }

    // set, get, keys and remove, with the local file as the truth

    func testSetGetKeysAndRemoveAreLocalAndSurviveARelaunch() throws {
        let store = launch(nil)
        try store.set("slot-1", "one")
        try store.set("slot-2", "zwei \u{20AC}")
        XCTAssertEqual(store.get("slot-1"), "one")
        XCTAssertEqual(store.keys(), ["slot-1", "slot-2"])
        try store.remove("slot-1")
        XCTAssertNil(store.get("slot-1"))
        try store.remove("never-set")

        let next = launch(nil)
        XCTAssertEqual(next.saves, ["slot-2": "zwei \u{20AC}"])
    }

    // A finished run's page, kept a while by a call that has not returned (#6432): what another device saves
    // then is not merged into its old picture of the saves, which would write over the open page's.
    func testAStoreWhosePageIsOverLeavesTheFileAlone() throws {
        let cloud = FakeCloud()
        let old = launch(cloud)
        try old.set("achievements", "one")
        let heard = try XCTUnwrap(cloud.onChange)
        try launch(nil).set("achievements", "one, two")
        old.stopListening()
        cloud.deliver(["other": "from elsewhere"], time: 2_000)
        heard(.server, ["other"])  // one that was on its way already
        old.reconcile()
        XCTAssertEqual(onDisk(), ["achievements": "one, two"])
    }

    func testSetAndRemoveAreMirroredToTheCloud() throws {
        let cloud = FakeCloud()
        let store = launch(cloud)
        try store.set("slot-1", "one")
        XCTAssertEqual(cloud.value("slot-1"), "one")
        try store.set("slot-1", "uno")
        XCTAssertEqual(cloud.value("slot-1"), "uno")
        try store.remove("slot-1")
        XCTAssertNil(cloud.values["slot-1"])
        XCTAssertEqual(store.unsynced, [])
    }

    // an external change is merged into the local file and reported as changed keys

    func testAnExternalChangeIsMergedIntoTheFileAndReportedByKey() throws {
        let cloud = FakeCloud()
        let store = launch(cloud)
        try store.set("slot-1", "one")
        try store.set("slot-2", "two")
        try store.set("settings", "quiet")
        var reports: [[String]] = []
        store.onExternalChange = { reports.append($0) }

        // another device rewrote slot-1, removed slot-2 and added slot-3; settings untouched
        cloud.deliver(["slot-1": "ONE", "slot-2": nil, "slot-3": "three"], time: 2_000)

        XCTAssertEqual(reports, [["slot-1", "slot-2", "slot-3"]])
        XCTAssertEqual(store.saves, ["slot-1": "ONE", "slot-3": "three", "settings": "quiet"])
        XCTAssertEqual(onDisk(), store.saves, "the merge is in the local file, not only in memory")
        XCTAssertEqual(launch(cloud).saves, store.saves)
    }

    func testTheStoresOwnWritesAreNotReportedAsExternal() throws {
        let cloud = FakeCloud()
        let store = launch(cloud)
        var reports: [[String]] = []
        store.onExternalChange = { reports.append($0) }
        try store.set("slot-1", "one")
        cloud.onChange?(.server, ["slot-1"])  // iCloud echoing nothing new
        XCTAssertEqual(reports, [])
    }

    // quota: refused before anything changes, and never handed to the cloud

    func testAWriteOverTheLimitsIsRefusedAndChangesNothing() throws {
        let cloud = FakeCloud()
        let store = launch(cloud, limits: SaveLimits(maxKeyBytes: 8, maxKeys: 2, maxTotalBytes: 40))
        try store.set("a", "0123456789")

        XCTAssertThrowsError(try store.set("b", String(repeating: "x", count: 40))) {
            XCTAssertEqual($0 as? SaveError, .quota(bytes: 52, limit: 40))
        }
        XCTAssertThrowsError(try store.set("a", String(repeating: "x", count: 40))) {
            XCTAssertEqual($0 as? SaveError, .quota(bytes: 41, limit: 40))
        }
        XCTAssertThrowsError(try store.set("123456789", "v")) {
            XCTAssertEqual($0 as? SaveError, .keyTooLong(bytes: 9, limit: 8))
        }
        XCTAssertThrowsError(try store.set("\u{20AC}\u{20AC}\u{20AC}", "v")) {  // 3 characters, 9 bytes
            XCTAssertEqual($0 as? SaveError, .keyTooLong(bytes: 9, limit: 8))
        }
        XCTAssertThrowsError(try store.set("", "v")) { XCTAssertEqual($0 as? SaveError, .emptyKey) }
        try store.set("b", "1")
        XCTAssertThrowsError(try store.set("c", "1")) { XCTAssertEqual($0 as? SaveError, .tooManyKeys(limit: 2)) }

        XCTAssertEqual(store.saves, ["a": "0123456789", "b": "1"])
        XCTAssertEqual(onDisk(), store.saves)
        XCTAssertEqual(cloud.value("a"), "0123456789")
        XCTAssertEqual(Set(cloud.values.keys), ["a", "b"])
        XCTAssertLessThanOrEqual(cloud.longestKeySeen, 8, "an over-long key must never reach the cloud: the real one raises")
        // replacing a value counts the new size, not old + new
        try store.set("a", String(repeating: "y", count: 37))
    }

    func testTheDefaultLimitsFitInsideTheRealStoresQuota() throws {
        // 256 keys of 64 bytes holding 1,000,000 bytes in all: the worst case the limits allow
        let cloud = FakeCloud()
        let store = launch(cloud)
        let keys = (0..<256).map { String(format: "%064d", $0) }
        let each = (1_000_000 - 256 * 64) / 256
        for key in keys { try store.set(key, String(repeating: "v", count: each)) }
        XCTAssertEqual(store.unsynced, [])
        XCTAssertEqual(cloud.values.count, 256)
        XCTAssertEqual(store.durability, "reinstall")
    }

    func testAWriteTheCloudRefusesStaysLocalAndDurabilityDrops() throws {
        let cloud = FakeCloud()
        cloud.quotaBytes = 100
        let store = launch(cloud)
        try store.set("small", "fits")
        XCTAssertEqual(store.durability, "reinstall")

        try store.set("big", String(repeating: "x", count: 500))
        XCTAssertEqual(cloud.postQuotaNotifications(), 1, "the refusal is notified once, and that is the end of it")
        cloud.deliver(["other": "from elsewhere"], time: 2_000)  // an unrelated change arrives
        XCTAssertEqual(cloud.postQuotaNotifications(), 0)
        XCTAssertEqual(cloud.setCalls["big"], 1, "a refused value is not offered again until the next reconcile()")

        XCTAssertEqual(store.get("big")?.count, 500, "the local file is the truth")
        XCTAssertNil(cloud.values["big"])
        XCTAssertEqual(store.unsynced, ["big"])
        XCTAssertEqual(store.durability, "device", "a save that is not in the cloud does not survive a reinstall")

        cloud.quotaBytes = 1_048_576  // room again: the next reconcile catches up
        XCTAssertEqual(store.reconcile(), [])
        XCTAssertEqual(cloud.value("big")?.count, 500)
        XCTAssertEqual(store.durability, "reinstall")
    }

    // not usable: no cloud, no entitlement, or no account

    func testWithoutAUsableCloudSavesAreDeviceOnly() throws {
        XCTAssertEqual(launch(nil).durability, "device")

        let unentitled = FakeCloud()
        unentitled.entitled = false
        let store = launch(unentitled)
        try store.set("slot-1", "one")
        XCTAssertEqual(store.get("slot-1"), "one")
        XCTAssertFalse(store.cloudWorks)
        XCTAssertEqual(store.durability, "device")
        XCTAssertEqual(unentitled.values, [:])
        XCTAssertEqual(launch(unentitled).saves, ["slot-1": "one"])
    }

    func testWithoutAnAccountTheMirrorIsKeptButDurabilityIsDevice() throws {
        let cloud = FakeCloud()
        cloud.account = nil
        let store = launch(cloud)
        try store.set("slot-1", "one")
        XCTAssertTrue(store.cloudWorks)
        XCTAssertEqual(cloud.value("slot-1"), "one", "the system uploads it when the player signs in")
        XCTAssertEqual(store.durability, "device")

        cloud.account = Data("account-a".utf8)
        cloud.onChange?(.account, [])
        XCTAssertEqual(store.durability, "reinstall")
        XCTAssertEqual(store.saves, ["slot-1": "one"])
    }

    // reinstall, offline edits, conflicts, account changes

    func testAReinstallRestoresTheSavesFromTheCloud() throws {
        let cloud = FakeCloud()
        let first = launch(cloud)
        try first.set("slot-1", "one")
        try first.set("slot-2", "two")

        try FileManager.default.removeItem(at: dir)  // the app's container is deleted

        let second = launch(cloud)
        XCTAssertEqual(second.saves, ["slot-1": "one", "slot-2": "two"])
        XCTAssertEqual(onDisk(), second.saves)
        XCTAssertEqual(second.durability, "reinstall")
    }

    func testASaveMadeWhileTheCloudWasUnusableIsPushedNotOverwritten() throws {
        let cloud = FakeCloud()
        try launch(cloud).set("slot-1", "old")

        clock = 5_000
        try launch(nil).set("slot-1", "new")  // e.g. a launch with no cloud: only the file changes
        XCTAssertEqual(cloud.value("slot-1"), "old")

        let store = launch(cloud)
        XCTAssertEqual(store.get("slot-1"), "new")
        XCTAssertEqual(cloud.value("slot-1"), "new")
    }

    func testWhenBothSidesChangedTheNewerSaveWins() throws {
        let cloud = FakeCloud()
        try launch(cloud).set("slot-1", "base")
        try launch(cloud).set("slot-2", "base")

        clock = 5_000
        let offline = launch(nil)
        try offline.set("slot-1", "mine at 5000")
        try offline.set("slot-2", "mine at 5000")
        cloud.values["slot-1"] = SaveEnvelope.encode("theirs at 9000", time: 9_000)
        cloud.values["slot-2"] = SaveEnvelope.encode("theirs at 2000", time: 2_000)

        let store = launch(cloud)
        XCTAssertEqual(store.get("slot-1"), "theirs at 9000")
        XCTAssertEqual(store.get("slot-2"), "mine at 5000")
        XCTAssertEqual(cloud.value("slot-2"), "mine at 5000")
    }

    func testAChangeBeatsARemoval() throws {
        let cloud = FakeCloud()
        let setup = launch(cloud)
        try setup.set("slot-1", "base")
        try setup.set("slot-2", "base")

        clock = 5_000
        let offline = launch(nil)
        try offline.set("slot-1", "changed here")
        try offline.remove("slot-2")
        cloud.values["slot-1"] = nil  // removed there
        cloud.values["slot-2"] = SaveEnvelope.encode("changed there", time: 2_000)

        let store = launch(cloud)
        XCTAssertEqual(store.saves, ["slot-1": "changed here", "slot-2": "changed there"])
        XCTAssertEqual(cloud.value("slot-1"), "changed here")
    }

    func testSigningOutOrSwitchingAccountNeverDeletesLocalSaves() throws {
        let cloud = FakeCloud()
        let store = launch(cloud)
        try store.set("slot-1", "one")
        var reports: [[String]] = []
        store.onExternalChange = { reports.append($0) }

        // signed out: the system empties the store
        cloud.account = nil
        cloud.values = [:]
        cloud.onChange?(.account, [])
        XCTAssertEqual(store.saves, ["slot-1": "one"])
        XCTAssertEqual(store.durability, "device")

        // another account signs in, with a save of its own
        cloud.account = Data("account-b".utf8)
        cloud.values = ["slot-9": SaveEnvelope.encode("b's save", time: 500)]
        cloud.onChange?(.account, [])
        XCTAssertEqual(store.saves, ["slot-1": "one", "slot-9": "b's save"])
        XCTAssertEqual(reports, [["slot-9"]])
        XCTAssertEqual(cloud.value("slot-1"), "one")
        XCTAssertEqual(store.durability, "reinstall")
    }

    func testAKeyFromBeforeTheLimitsIsKeptLocallyAndNeverSentToTheCloud() throws {
        let long = String(repeating: "k", count: 200)
        try LocalSaves.file(savesFile).store([long: "old save", "ok": "fine"])
        let cloud = FakeCloud()
        let store = launch(cloud)
        XCTAssertEqual(store.get(long), "old save")
        XCTAssertEqual(store.unsynced, [long])
        XCTAssertEqual(Set(cloud.values.keys), ["ok"])
        XCTAssertLessThanOrEqual(cloud.longestKeySeen, 64)
        XCTAssertEqual(store.durability, "device")
    }

    func testAnEnvelopeRoundTripsAndForeignDataIsIgnored() throws {
        let data = SaveEnvelope.encode("h\u{E9}llo \u{1F600}", time: 1_732_000_000_123)
        XCTAssertEqual(data.count, 9 + "h\u{E9}llo \u{1F600}".utf8.count)
        let decoded = SaveEnvelope.decode(data)
        XCTAssertEqual(decoded?.value, "h\u{E9}llo \u{1F600}")
        XCTAssertEqual(decoded?.time, 1_732_000_000_123)
        XCTAssertNil(SaveEnvelope.decode(Data("not ours".utf8)))

        let cloud = FakeCloud()
        cloud.values["foreign"] = Data("not ours".utf8)
        XCTAssertEqual(launch(cloud).saves, [:])
    }
}
