// The shell's player takes AVPlayer's pause for the system's (a call, headphones out) only once it
// holds: told to play before its item is there, AVPlayer reports paused for a moment by itself.
import XCTest
@testable import TosijsNativeCore

final class PauseWatchTests: XCTestCase {
    let start = Date(timeIntervalSince1970: 1_000)
    func at(_ seconds: Double) -> Date { start.addingTimeInterval(seconds) }

    func testAMomentaryPauseIsNotHeld() {
        var watch = PauseWatch()
        XCTAssertTrue(watch.saw(paused: true, at: at(0)))
        XCTAssertFalse(watch.saw(paused: false, at: at(0.05)))
        XCTAssertFalse(watch.held(at: at(0.5)))
    }

    func testAPauseThatStaysIsHeld() {
        var watch = PauseWatch()
        XCTAssertTrue(watch.saw(paused: true, at: at(0)))
        XCTAssertFalse(watch.held(at: at(0.2)))
        XCTAssertTrue(watch.held(at: at(0.5)))
    }

    func testSeeingPausedAgainKeepsWhenItBegan() {
        var watch = PauseWatch()
        XCTAssertTrue(watch.saw(paused: true, at: at(0)))
        XCTAssertFalse(watch.saw(paused: true, at: at(0.3)))
        XCTAssertTrue(watch.held(at: at(0.5)))
    }

    func testAPauseAfterABreakStartsOver() {
        var watch = PauseWatch()
        _ = watch.saw(paused: true, at: at(0))
        _ = watch.saw(paused: false, at: at(0.05))
        XCTAssertTrue(watch.saw(paused: true, at: at(0.3)))
        XCTAssertFalse(watch.held(at: at(0.5)))
        XCTAssertTrue(watch.held(at: at(0.8)))
    }

    func testNeverPausedIsNotHeld() {
        XCTAssertFalse(PauseWatch().held(at: at(10)))
    }
}
