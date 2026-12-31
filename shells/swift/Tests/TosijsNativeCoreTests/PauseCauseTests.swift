// Why the player paused, whichever comes first: the pause, or the system's word about it.
import XCTest
@testable import TosijsNativeCore

final class PauseCauseTests: XCTestCase {
    let now = Date(timeIntervalSince1970: 1_000_000)
    func later(_ seconds: TimeInterval) -> Date { now.addingTimeInterval(seconds) }

    func testThePauseAndTheHeadphonesInEitherOrder() {
        var cause = PauseCause()
        XCTAssertFalse(cause.routeGone("Headphones gone", at: now))
        cause.stopped("system", at: later(0.4))
        XCTAssertEqual(cause.by, "route")
        XCTAssertEqual(cause.note, "Headphones gone")

        cause.cleared()
        cause.stopped("system", "SetRateCalled", at: now)
        XCTAssertEqual(cause.by, "system")
        XCTAssertTrue(cause.routeGone("Headphones gone", at: later(1)))
        XCTAssertEqual(cause.by, "route")
    }

    func testWhatHappensLongAfterExplainsNothing() {
        var cause = PauseCause()
        cause.stopped("system", at: now)
        XCTAssertFalse(cause.routeGone("Headphones gone", at: later(60)))
        XCTAssertEqual(cause.by, "system")
        // Nor do headphones gone before it was played again.
        cause.cleared()
        cause.stopped("page", at: later(61))
        XCTAssertEqual(cause.by, "page")
    }

    func testTheListenersOwnPauseStaysTheirs() {
        var cause = PauseCause()
        cause.stopped("command", at: now)
        XCTAssertFalse(cause.routeGone("Headphones gone", at: later(1)))
        XCTAssertTrue(cause.interruptionBegan("a call", at: later(1)))
        XCTAssertEqual(cause.by, "command")
        XCTAssertTrue(cause.interrupted)
    }

    func testAnInterruptionOverIsToldApartFromOneThatIsNot() {
        var cause = PauseCause()
        _ = cause.interruptionBegan("interrupted (0)", at: now)
        cause.stopped("page", at: later(0.1))
        XCTAssertEqual(cause.by, "interruption")
        XCTAssertTrue(cause.interrupted)
        XCTAssertTrue(cause.interruptionEnded(resumes: false))
        XCTAssertFalse(cause.interrupted)
        XCTAssertEqual(cause.note, "interrupted (0); over, with no word to resume")
        XCTAssertFalse(cause.interruptionEnded(resumes: false))
        // One whose end is never told is over once the player is heard.
        _ = cause.interruptionBegan("interrupted (0)", at: later(5))
        cause.cleared()
        cause.heard()
        cause.stopped("page", at: later(6))
        XCTAssertEqual(cause.by, "page")
    }

    func testItsEndAndItsErrorAreTheirOwn() {
        for own in ["end", "error"] {
            var cause = PauseCause()
            _ = cause.interruptionBegan("a call", at: now)
            _ = cause.routeGone("Headphones gone", at: now)
            cause.stopped(own, at: now)
            XCTAssertEqual(cause.by, own)
        }
    }
}
