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

    // One that came over plain HTTP (cleartextMedia): playable as media, never readable by the
    // page (no Access-Control-Allow-Origin), and only audio or video.
    func testAPlainHTTPDownloadIsMediaThePageCannotRead() {
        let headers = Downloads.servedHeaders(type: "audio/mpeg", readable: false)
        XCTAssertNil(headers["Access-Control-Allow-Origin"])
        XCTAssertNil(headers["Access-Control-Allow-Headers"])
        XCTAssertEqual(headers["Content-Type"], "audio/mpeg")
        XCTAssertEqual(headers["Content-Security-Policy"], "sandbox; default-src 'none'")
        XCTAssertEqual(headers["X-Content-Type-Options"], "nosniff")
        XCTAssertTrue(Downloads.media("audio/mpeg"))
        XCTAssertTrue(Downloads.media("video/mp4"))
        XCTAssertFalse(Downloads.media("image/png"))
        XCTAssertFalse(Downloads.media("application/octet-stream"))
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

    // Kept where the system won't empty it when space runs short, out of backups, and what was
    // kept in the caches before comes along (a preload is not lost to the move).
    func testKeptInApplicationSupportNotBackedUpAndMovedFromTheCaches() throws {
        let saved = Downloads.appId
        let id = "net.example.downloads-\(UUID().uuidString)"
        Downloads.appId = id
        let files = FileManager.default
        let support = files.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent(id)
        let caches = files.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent(id)
        defer {
            Downloads.appId = saved
            try? files.removeItem(at: support)
            try? files.removeItem(at: caches)
        }
        let old = caches.appendingPathComponent("tosijs-downloads")
        try files.createDirectory(at: old, withIntermediateDirectories: true)
        try Data("audio".utf8).write(to: old.appendingPathComponent("ep.mp3"))

        let folder = Downloads.folder
        XCTAssertTrue(folder.path.hasPrefix(support.path), folder.path)
        XCTAssertEqual(try folder.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup, true)
        XCTAssertEqual(try String(contentsOf: folder.appendingPathComponent("ep.mp3"), encoding: .utf8), "audio")
        XCTAssertFalse(files.fileExists(atPath: old.path))
    }
}
