// The shell's own player, on the Mac: what it says of itself when something cuts it short.
import AVFoundation
import XCTest
@testable import TosijsNativeCore

@MainActor
final class PlaybackTests: XCTestCase {
    // Ten seconds of silence, as a WAV file.
    static func silence() throws -> URL {
        let rate: UInt32 = 8000, bytes = rate * 10
        func four(_ value: UInt32) -> Data { withUnsafeBytes(of: value.littleEndian) { Data($0) } }
        func two(_ value: UInt16) -> Data { withUnsafeBytes(of: value.littleEndian) { Data($0) } }
        var wav = Data("RIFF".utf8) + four(36 + bytes) + Data("WAVEfmt ".utf8) + four(16) + two(1) + two(1)
        wav += four(rate) + four(rate) + two(1) + two(8) + Data("data".utf8) + four(bytes)
        wav += Data(repeating: 128, count: Int(bytes))
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("silence-\(UUID().uuidString).wav")
        try wav.write(to: url)
        made.append(url)
        return url
    }
    nonisolated(unsafe) static var made: [URL] = []
    override class func tearDown() {
        for url in made { try? FileManager.default.removeItem(at: url) }
        super.tearDown()
    }

    func until(_ what: String, _ ready: @escaping () -> Bool) async throws {
        for _ in 0..<200 {
            if ready() { return }
            try await Task.sleep(nanoseconds: 25_000_000)
        }
        XCTAssertTrue(ready(), what)
    }

    func opened() async throws -> Playback {
        let player = Playback.shared
        let url = try Self.silence()
        player.load(src: "silence.wav", url: url, type: "audio/wav", landing: nil)
        try await until("it never loaded") { player.item?.status == .readyToPlay }
        return player
    }

    func testASeekCutShortByNothingNewerIsOver() async throws {
        let player = try await opened()
        defer { player.unload() }
        player.seek(4)
        player.item?.cancelPendingSeeks()
        // Left seeking, it told the page nothing more as it played on.
        try await until("still seeking") { player.state()["seeking"] as? Bool == false }
        player.setVolume(0)
        player.play()
        let from = player.position()
        try await until("no time as it plays") { player.position() > from + 0.3 }
        player.pause()
    }

    func testOnlyTheLastOfManySeeksEndsThem() async throws {
        let player = try await opened()
        defer { player.unload() }
        for at in [1.0, 7, 2, 6, 3] { player.seek(at) }
        try await until("still seeking") { player.state()["seeking"] as? Bool == false }
        XCTAssertEqual(player.position(), 3, accuracy: 0.3)
    }

    func testWhenItStoppedIsSaidOnlyOnceItHas() async throws {
        let player = try await opened()
        defer { player.unload() }
        XCTAssertNil(player.pausedAt)
        player.setVolume(0)
        // Told to play and paused before a sound: nothing was heard, and nothing is said.
        player.play()
        player.pause()
        XCTAssertNil(player.pausedAt)
        player.play()
        try await until("no sound") { player.position() > 0.2 }
        XCTAssertNil(player.pausedAt)
        player.pause()
        let stopped = try XCTUnwrap(player.pausedAt)
        XCTAssertEqual(stopped.timeIntervalSinceNow, 0, accuracy: 1)
        // Nor does a play that comes to nothing move it.
        try await Task.sleep(nanoseconds: 50_000_000)
        player.play()
        player.fail(2, "the network went")
        XCTAssertEqual(player.pausedAt, stopped)
    }

    func testOneThatFailsKeepsThePlaceItHad() async throws {
        let player = try await opened()
        defer { player.unload() }
        player.seek(4)
        try await until("still seeking") { player.state()["seeking"] as? Bool == false }
        XCTAssertEqual(player.position(), 4, accuracy: 0.3)
        player.fail(2, "the network went")
        // As a failed item is: with no time of its own, or 0.
        await player.item?.seek(to: .zero)
        XCTAssertEqual(player.position(), 4, accuracy: 0.3)
    }

    func testMadeAgainAtItsEndItPlaysFromTheStart() async throws {
        let player = try await opened()
        defer { player.unload() }
        player.setVolume(0)
        player.setRate(4)
        player.seek(9.5)
        player.play()
        try await until("it never ended") { player.state()["ended"] as? Bool == true }
        player.remake()
        XCTAssertTrue(player.state()["ended"] as? Bool ?? false)
        try await until("it never loaded again") { player.item?.status == .readyToPlay }
        player.play()
        try await until("not from the start: \(player.position())") { player.position() > 0.2 && player.position() < 5 }
        player.pause()
    }

    // A Mac never says that its media service is back: an item that lost it is an error, not silence.
    func testOnAMacAnItemWhoseServiceIsGoneIsAnError() async throws {
        let player = try await opened()
        defer { player.unload() }
        player.seek(4)
        try await until("still seeking") { player.state()["seeking"] as? Bool == false }
        let gone = NSError(domain: AVFoundationErrorDomain, code: -11819)
        NotificationCenter.default.post(
            name: AVPlayerItem.failedToPlayToEndTimeNotification, object: player.item,
            userInfo: [AVPlayerItemFailedToPlayToEndTimeErrorKey: gone])
        try await until("nothing said") { !(player.state()["error"] is NSNull) }
        XCTAssertEqual(player.position(), 4, accuracy: 0.3)
    }

    func testTheMediaServiceGoneIsKnownEitherWay() {
        let gone = NSError(domain: AVFoundationErrorDomain, code: -11819)
        XCTAssertTrue(Playback.serviceGone(gone))
        XCTAssertTrue(Playback.serviceGone(NSError(domain: NSURLErrorDomain, code: -1, userInfo: [NSUnderlyingErrorKey: gone])))
        XCTAssertFalse(Playback.serviceGone(NSError(domain: AVFoundationErrorDomain, code: -11800)))
        XCTAssertFalse(Playback.serviceGone(nil))
    }

    func testMadeAgainItHasItsSourceItsPlaceAndItsSpeed() async throws {
        let player = try await opened()
        defer { player.unload() }
        player.setVolume(0)
        player.setRate(1.5)
        player.seek(4)
        try await until("still seeking") { player.state()["seeking"] as? Bool == false }
        let was = player.item
        player.remake()
        try await until("it never loaded again") { player.item?.status == .readyToPlay && player.state()["seeking"] as? Bool == false }
        XCTAssertFalse(player.item === was)
        XCTAssertEqual(player.position(), 4, accuracy: 0.3)
        XCTAssertTrue(player.state()["paused"] as? Bool ?? false)
        // Its reports go on: the new player is listened to.
        var heard: [String] = []
        player.emit = { _, payload in heard += payload["events"] as? [String] ?? [] }
        defer { player.emit = { _, _ in } }
        player.play()
        try await until("nothing told as it plays: \(heard)") { heard.contains("playing") && heard.contains("timeupdate") }
        XCTAssertEqual(player.state()["rate"] as? Double, 1.5)
        player.remake()
        XCTAssertTrue(player.wanted)
        player.pause()
    }

    func testWhatCannotPlayKeepsThePlaceItWasGiven() async throws {
        let player = Playback.shared
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("no-audio-\(UUID().uuidString).wav")
        try Data("this is no audio".utf8).write(to: url)
        Self.made.append(url)
        defer { player.unload() }
        player.load(src: "no-audio.wav", url: url, type: "audio/wav", landing: nil)
        player.seek(612)
        try await until("no error") { !(player.state()["error"] is NSNull) }
        XCTAssertEqual(player.position(), 612)
    }
}
