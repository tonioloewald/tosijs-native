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
