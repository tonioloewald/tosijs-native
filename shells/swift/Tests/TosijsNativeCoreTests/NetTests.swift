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

    // cleartextMedia: plain http:// reaches a download and its redirects only when declared, held
    // to allowedLink's rules; the same cases as allowedMediaLink's test in src/config.tjs.
    func testPlainHttpReachesADownloadOnlyWithCleartextMedia() {
        let bbc = "http://open.live.bbc.co.uk/mediaselector/6/redir/version/2.0/mediaset/audio-nondrm-download-rss/proto/http/vpid/p0prh85j.mp3"
        XCTAssertEqual(allowedMediaLink(bbc, entries: ["https://"], cleartext: true)?.absoluteString, bbc)
        XCTAssertNil(allowedMediaLink(bbc, entries: ["https://"], cleartext: false))
        XCTAssertNil(allowedMediaLink("http://me@evil.example/a.mp3", entries: ["https://"], cleartext: true))
        XCTAssertNil(allowedMediaLink("http://a.example/%2E%2E/a.mp3", entries: ["https://"], cleartext: true))
        XCTAssertNil(allowedMediaLink("http://a.example", entries: ["https://"], cleartext: true))
        XCTAssertEqual(allowedMediaLink("https://cdn.example/a.mp3", entries: ["https://cdn.example/"], cleartext: true)?.absoluteString, "https://cdn.example/a.mp3")
        XCTAssertNil(allowedMediaLink("https://elsewhere.example/a.mp3", entries: ["https://cdn.example/"], cleartext: true))
        // A download redirected to plain http (the BBC's, to its ad-measurement host): followed
        // only with cleartextMedia.
        let hop = URL(string: "http://bbc.pdn.tritondigital.com/media/a.mp3")
        XCTAssertFalse(Hops.allowed(hop, entries: ["https://"]))
        XCTAssertTrue(Hops.allowed(hop, entries: ["https://"], cleartext: true))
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
