// net.text's mark: what the page hands back is only believed so far.
import XCTest
@testable import TosijsNativeCore

final class TextMarkTests: XCTestCase {
    func answer(_ headers: [String: String]) -> HTTPURLResponse {
        HTTPURLResponse(url: URL(string: "https://feeds.example.com/")!, statusCode: 200, httpVersion: nil, headerFields: headers)!
    }

    func testAMarkReadBackIsItself() throws {
        let mark = TextMark(of: Data("a feed".utf8), answer(["ETag": "\"abc\"", "Last-Modified": "Thu, 31 Dec 2026 09:45:00 GMT"]))
        let back = try XCTUnwrap(TextMark(text: mark.text))
        XCTAssertEqual(back.hash, mark.hash)
        XCTAssertEqual(back.etag, "\"abc\"")
        XCTAssertEqual(back.modified, "Thu, 31 Dec 2026 09:45:00 GMT")
        XCTAssertNotEqual(TextMark(of: Data("a feee".utf8), answer([:])).hash, mark.hash)
    }

    func testTheLongestMarkIsReadBack() throws {
        let long = String(repeating: "\"", count: 400)
        let mark = TextMark(of: Data(), answer(["ETag": long, "Last-Modified": long]))
        XCTAssertLessThanOrEqual(mark.text.utf8.count, 2000)
        XCTAssertEqual(try XCTUnwrap(TextMark(text: mark.text)).etag, long)
    }

    func testAServerIsAskedOnlyWithItsOwnMark() throws {
        let mark = TextMark(of: Data("a feed".utf8), answer(["ETag": "\"abc\"", "Last-Modified": "Thu, 31 Dec 2026 09:45:00 GMT"]))
        var own = URLRequest(url: URL(string: "https://feeds.example.com/")!)
        TextMark.ask(&own, mark)
        XCTAssertEqual(own.value(forHTTPHeaderField: "If-None-Match"), "\"abc\"")
        XCTAssertEqual(own.value(forHTTPHeaderField: "If-Modified-Since"), "Thu, 31 Dec 2026 09:45:00 GMT")
        // Redirected: the next request comes with the first one's headers.
        var other = own
        other.url = URL(string: "https://elsewhere.example.com/")!
        TextMark.ask(&other, mark)
        XCTAssertNil(other.value(forHTTPHeaderField: "If-None-Match"))
        XCTAssertNil(other.value(forHTTPHeaderField: "If-Modified-Since"))
        XCTAssertFalse(mark.asks(other.url))
        // With nothing to compare, its "nothing has changed" is of nothing.
        XCTAssertFalse(TextMark(of: Data(), answer([:])).asks(own.url))
    }

    func testARedirectedRequestIsAskedTheSameWay() async throws {
        let mark = TextMark(of: Data("a feed".utf8), answer(["ETag": "\"abc\""]))
        let hops = Hops(entries: ["https://"], mark: mark)
        let task = URLSession.shared.dataTask(with: URL(string: "https://feeds.example.com/")!)
        func hop(_ to: String) async -> URLRequest? {
            var next = URLRequest(url: URL(string: to)!)
            next.setValue("\"abc\"", forHTTPHeaderField: "If-None-Match")
            return await hops.urlSession(.shared, task: task, willPerformHTTPRedirection: answer([:]), newRequest: next)
        }
        let there = await hop("https://elsewhere.example.com/")
        XCTAssertNotNil(there)
        XCTAssertNil(there?.value(forHTTPHeaderField: "If-None-Match"))
        let back = await hop("https://feeds.example.com/")
        XCTAssertEqual(back?.value(forHTTPHeaderField: "If-None-Match"), "\"abc\"")
    }

    func testOneThatIsNoMarkIsNone() {
        for text in ["", "no mark", "[]", "{}", "{\"hash\":\"short\"}", "{\"hash\":7}", String(repeating: "x", count: 3000)] {
            XCTAssertNil(TextMark(text: text), text)
        }
    }

    func testWhatIsNoHeaderIsNotSent() throws {
        let hash = String(repeating: "0", count: 64)
        for bad in ["a\\r\\nX-Injected: 1", "caf\u{e9}", String(repeating: "a", count: 401)] {
            let mark = try XCTUnwrap(TextMark(text: "{\"hash\":\"\(hash)\",\"etag\":\"\(bad)\"}"), bad)
            XCTAssertNil(mark.etag, bad)
        }
    }
}
