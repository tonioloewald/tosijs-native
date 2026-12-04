// net.text and downloads: every redirect checked before it is followed, an answer read no
// further than 25 MB, and 30 s for all of it (Core.swift).
import Foundation
import XCTest
@testable import TosijsNativeCore

final class NetTests: XCTestCase {
    func testARedirectIsFollowedOnlyWhereTheNetworkAllows() {
        let entries = ["https://feeds.example.com/"]
        XCTAssertTrue(Hops.allowed(URL(string: "https://feeds.example.com/show.xml"), entries: entries))
        XCTAssertFalse(Hops.allowed(URL(string: "https://elsewhere.example/show.xml"), entries: entries))
        XCTAssertFalse(Hops.allowed(URL(string: "http://feeds.example.com/show.xml"), entries: entries))
        XCTAssertFalse(Hops.allowed(nil, entries: entries))
    }

    func testAnAnswerIsReadNoFurtherThanItsLimit() async throws {
        struct Bytes: AsyncSequence {
            typealias Element = UInt8
            let count: Int
            struct AsyncIterator: AsyncIteratorProtocol {
                var left: Int
                var given = 0
                mutating func next() async -> UInt8? {
                    guard left > 0 else { return nil }
                    left -= 1
                    return 65
                }
            }
            func makeAsyncIterator() -> AsyncIterator { AsyncIterator(left: count) }
        }
        let small = try await readCapped(Bytes(count: 10), limit: 100)
        XCTAssertEqual(small?.count, 10)
        let big = try await readCapped(Bytes(count: 1_000_000), limit: 100)
        XCTAssertNil(big)
    }

    func testThirtySecondsForTheWholeAnswer() {
        XCTAssertEqual(textSession.configuration.timeoutIntervalForResource, 30)
        XCTAssertEqual(textSession.configuration.timeoutIntervalForRequest, 30)
    }
}
