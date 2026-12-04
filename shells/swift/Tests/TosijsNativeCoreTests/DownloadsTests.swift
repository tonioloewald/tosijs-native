// Downloads are served at an origin of their own, as media or opaque bytes, and kept in a
// folder of the app's own (Downloads.swift).
import Foundation
import XCTest
@testable import TosijsNativeCore

final class DownloadsTests: XCTestCase {
    func testServedOnlyAsAudioVideoOrAnImage() {
        XCTAssertEqual(Downloads.servedType("audio/mpeg", name: "a.mp3"), "audio/mpeg")
        XCTAssertEqual(Downloads.servedType("video/mp4", name: "a.mp4"), "video/mp4")
        XCTAssertEqual(Downloads.servedType("image/png", name: "a.png"), "image/png")
        // What a hostile host may send as anything at all.
        XCTAssertEqual(Downloads.servedType("text/html", name: "ep.mp3"), "audio/mpeg")
        XCTAssertEqual(Downloads.servedType("text/html", name: "page.html"), "application/octet-stream")
        XCTAssertEqual(Downloads.servedType("text/javascript", name: "x.js"), "application/octet-stream")
        XCTAssertEqual(Downloads.servedType("image/svg+xml", name: "a.svg"), "application/octet-stream")
        // Octet-stream says nothing: the name's extension decides, within the same list.
        XCTAssertEqual(Downloads.servedType("application/octet-stream", name: "ep.mp3"), "audio/mpeg")
        XCTAssertEqual(Downloads.servedType(nil, name: "notes.html"), "application/octet-stream")
    }

    func testHeadersRunNothingAndLetOnlyThePageRead() {
        let headers = Downloads.servedHeaders(type: "audio/mpeg")
        XCTAssertEqual(headers["Content-Security-Policy"], "sandbox; default-src 'none'")
        XCTAssertEqual(headers["X-Content-Type-Options"], "nosniff")
        XCTAssertEqual(headers["Access-Control-Allow-Origin"], "tosijs://app")
        XCTAssertEqual(headers["Accept-Ranges"], "bytes")
    }

    func testAnOriginOfTheirOwnAndAFolderOfTheAppsOwn() {
        XCTAssertEqual(Downloads.src("ep 1.mp3"), "tosijs://downloads/ep%201.mp3")
        XCTAssertNotEqual(downloadsOrigin.host, appOrigin.host)
        let saved = Downloads.appId
        defer { Downloads.appId = saved }
        Downloads.appId = "net.example.one"
        let one = Downloads.folder.path
        Downloads.appId = "net.example.two"
        XCTAssertNotEqual(one, Downloads.folder.path)
        XCTAssertTrue(one.contains("/net.example.one/"))
    }
}
