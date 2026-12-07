// appLinks: the shell hands the page only a link the config claims, by the same rule as
// allowedAppLink in src/config.tjs; the same cases as its test in src/config.test.ts.
import Foundation
import XCTest
@testable import TosijsNativeCore

final class AppLinkTests: XCTestCase {
    let appLinks: [String: Any] = ["domains": ["example.com", "www.example.com"], "paths": ["/play", "/code"]]

    func testALinkTheConfigClaimsIsTaken() {
        for link in [
            "https://example.com/play",
            "https://example.com/play/",
            "https://example.com/play/7",
            "https://example.com/play/7?t=42#start",
            "https://example.com/play?next=../admin",
            "https://www.example.com/code/abc",
        ] {
            XCTAssertEqual(allowedAppLink(link, appLinks: appLinks)?.absoluteString, link, link)
        }
    }

    func testAnyOtherLinkIsRefusedRatherThanTidied() {
        for link in [
            "https://example.com/player",
            "https://example.com/",
            "https://example.com",
            "https://example.com/other/play",
            "https://example.com/Play",
            "https://example.org/play",
            "https://example.com.evil.example/play",
            "https://api.example.com/play",
            "https://EXAMPLE.com/play",
            "https://example.com:443/play",
            "https://user@example.com/play",
            "http://example.com/play",
            "example.com/play",
            "https://example.com/play/../admin",
            "https://example.com/play/%2e%2e/admin",
            "https://example.com/play/.%2E/admin",
            "https://example.com/play/./7",
            "https://example.com/play/a b",
            "https://example.com\\@evil.example/play",
            "tosijs://app/play",
            "",
        ] {
            XCTAssertNil(allowedAppLink(link, appLinks: appLinks), link)
        }
    }

    func testTheWholeSiteIsSlash() {
        let site: [String: Any] = ["domains": ["example.com"], "paths": ["/"]]
        for link in ["https://example.com", "https://example.com/", "https://example.com/a/b?c"] {
            XCTAssertEqual(allowedAppLink(link, appLinks: site)?.absoluteString, link, link)
        }
        XCTAssertNil(allowedAppLink("https://example.com/a/../b", appLinks: site))
        XCTAssertNil(allowedAppLink("https://example.com/play", appLinks: [:]))
    }
}
