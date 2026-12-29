// Pictures the shell fetches (Pictures.swift): never past the config's network by a redirect,
// never more than the limit, and one request however many rows show it.
import Foundation
import ImageIO
import XCTest
@testable import TosijsNativeCore

// A web of its own: no request leaves the test.
private final class FakeWeb: URLProtocol, @unchecked Sendable {
    nonisolated(unsafe) static var asked: [String] = []
    /// Whether the endless picture was let go before its end; nil while it is still being sent.
    nonisolated(unsafe) static var gaveUp: Bool?
    /// What every other address answers, and how long it takes to.
    nonisolated(unsafe) static var picture = Data()
    nonisolated(unsafe) static var slow = false
    nonisolated(unsafe) static var open = 0
    nonisolated(unsafe) static var most = 0
    private var stopped = false

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() { stopped = true }
    override func startLoading() {
        let url = request.url!
        FakeWeb.asked.append(url.absoluteString)
        func answer(_ status: Int, _ headers: [String: String] = [:]) -> HTTPURLResponse {
            HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers)!
        }
        switch url.path {
        case "/moved":
            let to = URLRequest(url: URL(string: "https://elsewhere.example/secret.png")!)
            client?.urlProtocol(self, wasRedirectedTo: to, redirectResponse: answer(302, ["Location": to.url!.absoluteString]))
        case "/endless":
            client?.urlProtocol(self, didReceive: answer(200), cacheStoragePolicy: .notAllowed)
            let piece = Data(count: 1024 * 1024)
            // Until it is told to stop, ten seconds at most: how much it gets rid of meanwhile says only how
            // fast this Mac reads (a debug build, a byte at a time), since nothing holds it back.
            DispatchQueue.global().async {
                for _ in 0 ..< 200 where !self.stopped {
                    self.client?.urlProtocol(self, didLoad: piece)
                    Thread.sleep(forTimeInterval: 0.05)
                }
                FakeWeb.gaveUp = self.stopped
                if !self.stopped { self.client?.urlProtocolDidFinishLoading(self) }
            }
        case "/missing":
            client?.urlProtocol(self, didReceive: answer(404), cacheStoragePolicy: .notAllowed)
            client?.urlProtocolDidFinishLoading(self)
        case "/words":
            client?.urlProtocol(self, didReceive: answer(200), cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: Data("picture".utf8))
            client?.urlProtocolDidFinishLoading(self)
        default:
            FakeWeb.open += 1
            FakeWeb.most = max(FakeWeb.most, FakeWeb.open)
            let end = {
                FakeWeb.open -= 1
                self.client?.urlProtocol(self, didReceive: answer(200), cacheStoragePolicy: .notAllowed)
                self.client?.urlProtocol(self, didLoad: FakeWeb.picture)
                self.client?.urlProtocolDidFinishLoading(self)
            }
            // On the thread the web's requests are made on, one at a time, so the counts hold.
            if FakeWeb.slow { Timer.scheduledTimer(withTimeInterval: 0.05, repeats: false) { _ in end() } } else { end() }
        }
    }
}

@MainActor
final class PicturesTests: XCTestCase {
    private let network = ["https://pictures.example/"]
    private var folder = PictureFolder(folder: FileManager.default.temporaryDirectory)
    override func setUp() async throws {
        folder = PictureFolder(folder: FileManager.default.temporaryDirectory.appendingPathComponent("pictures-\(UUID().uuidString)"))
        FakeWeb.picture = square(40)
        FakeWeb.slow = false
    }
    override func tearDown() async throws { try? FileManager.default.removeItem(at: folder.folder) }

    /// The app started again is another of these, over the same folder.
    private func pictures() -> Pictures {
        FakeWeb.asked = []
        FakeWeb.gaveUp = nil
        FakeWeb.most = 0
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [FakeWeb.self]
        // A redirect refused ends the request on the real web; this one just waits.
        configuration.timeoutIntervalForRequest = 1
        return Pictures(session: URLSession(configuration: configuration), folder: folder)
    }

    func testOnlyWhatTheNetworkAllows() async {
        let pictures = pictures()
        let allowed = await pictures.data("https://pictures.example/a.png", entries: network)
        XCTAssertEqual(size(allowed), 40)
        for link in ["https://elsewhere.example/a.png", "http://pictures.example/a.png", "file:///etc/hosts", ""] {
            let refused = await pictures.data(link, entries: network)
            XCTAssertNil(refused, link)
        }
        XCTAssertEqual(FakeWeb.asked, ["https://pictures.example/a.png"])
    }

    func testARedirectElsewhereIsNeverAsked() async {
        let pictures = pictures()
        let data = await pictures.data("https://pictures.example/moved", entries: network)
        XCTAssertNil(data)
        XCTAssertEqual(FakeWeb.asked, ["https://pictures.example/moved"])
    }

    func testABodyPastTheLimitIsGivenUpAtTheLimit() async {
        let pictures = pictures()
        let data = await pictures.data("https://pictures.example/endless", entries: network)
        XCTAssertNil(data)
        for _ in 0 ..< 50 where FakeWeb.gaveUp == nil { try? await Task.sleep(for: .milliseconds(20)) }
        XCTAssertEqual(FakeWeb.gaveUp, true, "it was read to its end, past the limit")
        // Not all of it again in five minutes, as one that didn't come is.
        _ = await pictures.data("https://pictures.example/missing", entries: network)
        let wait = { (path: String) in pictures.refusedUntil["https://pictures.example/\(path)"]?.timeIntervalSinceNow ?? 0 }
        let (large, missing) = await MainActor.run { (wait("endless"), wait("missing")) }
        XCTAssertGreaterThan(large, 23 * 60 * 60)
        XCTAssertLessThan(missing, 6 * 60)
    }

    func testAHundredRowsWithOnePictureAskOnce() async {
        let pictures = pictures()
        await withTaskGroup(of: Data?.self) { group in
            for _ in 0 ..< 100 { group.addTask { await pictures.data("https://pictures.example/show.png", entries: ["https://pictures.example/"]) } }
            for await data in group { XCTAssertNotNil(data) }
        }
        _ = await pictures.data("https://pictures.example/show.png", entries: network)
        XCTAssertEqual(pictures.requests, 1)
        // One that isn't there isn't asked for at every redraw either.
        for _ in 0 ..< 5 { _ = await pictures.data("https://pictures.example/missing", entries: network) }
        XCTAssertEqual(pictures.requests, 2)
    }

    private func size(_ data: Data?) -> Int? { data.flatMap { smallPicture($0, side: 10000)?.width } }

    func testAPictureIsFetchedOnceEverAndKeptSmall() async {
        FakeWeb.picture = square(3000)
        let first = await pictures().data("https://pictures.example/show.png", entries: network)
        XCTAssertEqual(size(first), 1024)
        XCTAssertEqual(FakeWeb.asked.count, 1)
        // Another day, another car: from the disk, with no request at all.
        let again = await pictures().data("https://pictures.example/show.png", entries: network)
        XCTAssertEqual(again, first)
        XCTAssertEqual(FakeWeb.asked, [])
        // Kept is not allowed: a config that no longer names its host draws it no more.
        let refused = await pictures().data("https://pictures.example/show.png", entries: ["https://elsewhere.example/"])
        XCTAssertNil(refused)
    }

    func testWhatIsNoPictureIsNotKept() async {
        let data = await pictures().data("https://pictures.example/words", entries: network)
        XCTAssertNil(data)
        XCTAssertNil(folder.read("https://pictures.example/words"))
    }

    func testAnOldPictureIsDrawnAndFetchedAgainBehindIt() async throws {
        let link = "https://pictures.example/show.png"
        _ = await pictures().data(link, entries: network)
        let file = try XCTUnwrap(FileManager.default.contentsOfDirectory(at: folder.folder, includingPropertiesForKeys: nil).first)
        try FileManager.default.setAttributes([.modificationDate: Date().addingTimeInterval(-40 * 24 * 60 * 60)], ofItemAtPath: file.path)
        FakeWeb.picture = square(80)
        let old = await pictures().data(link, entries: network)
        XCTAssertEqual(size(old), 40)
        for _ in 0 ..< 100 where size(folder.read(link)?.data) != 80 { try await Task.sleep(nanoseconds: 20_000_000) }
        XCTAssertEqual(size(folder.read(link)?.data), 80)
    }

    func testAFewAtATimeAndWhatPlaysFirst() async {
        let pictures = pictures()
        FakeWeb.slow = true
        let network = network
        await withTaskGroup(of: Void.self) { group in
            for n in 0 ..< 12 { group.addTask { _ = await pictures.data("https://pictures.example/row\(n)", entries: network, order: 2) } }
            while pictures.requests < 4 { await Task.yield() }
            group.addTask { _ = await pictures.data("https://pictures.example/shown", entries: network, order: 1) }
            // Already waiting as a row, and now what plays.
            let last = (0 ..< 12).map { "https://pictures.example/row\($0)" }.last { !FakeWeb.asked.contains($0) }!
            group.addTask { _ = await pictures.data(last, entries: network) }
            await group.waitForAll()
            XCTAssertEqual(FakeWeb.asked.count, 13)
            // Among the next four, which start together, in no order of their own.
            XCTAssertLessThan(FakeWeb.asked.firstIndex(of: last)!, 8)
            XCTAssertLessThan(FakeWeb.asked.firstIndex(of: "https://pictures.example/shown")!, 8)
        }
        XCTAssertLessThanOrEqual(FakeWeb.most, Pictures.together)
    }

    func testTheLongestKeptGoWhenThereAreTooMany() throws {
        folder.limit = 250
        for (n, name) in ["a", "b", "c"].enumerated() {
            folder.write(name, Data(count: 100))
            for file in try FileManager.default.contentsOfDirectory(atPath: folder.folder.path) {
                let path = folder.folder.appendingPathComponent(file).path
                let made = try FileManager.default.attributesOfItem(atPath: path)[.modificationDate] as! Date
                // Each a minute older than the next.
                if n < 2 { try FileManager.default.setAttributes([.modificationDate: made.addingTimeInterval(-60)], ofItemAtPath: path) }
            }
        }
        XCTAssertNil(folder.read("a"))
        XCTAssertNotNil(folder.read("b"))
        XCTAssertNotNil(folder.read("c"))
    }

    // A black picture this many pixels square: as a PNG, a few kilobytes.
    private func square(_ side: Int, _ kind: String = "public.png") -> Data {
        let context = CGContext(data: nil, width: side, height: side, bitsPerComponent: 8, bytesPerRow: side, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: 0)!
        let data = NSMutableData()
        let file = CGImageDestinationCreateWithData(data, kind as CFString, 1, nil)!
        CGImageDestinationAddImage(file, context.makeImage()!, nil)
        CGImageDestinationFinalize(file)
        return data as Data
    }

    // A page that draws a square: a document, which is drawn by running it, for as long as it says.
    private func document() -> Data {
        let data = NSMutableData()
        var page = CGRect(x: 0, y: 0, width: 100, height: 100)
        let context = CGContext(consumer: CGDataConsumer(data: data)!, mediaBox: &page, nil)!
        context.beginPDFPage(nil)
        context.fill(page)
        context.endPDFPage()
        context.closePDF()
        return data as Data
    }

    // A PDF of 2 KB took 16 s to draw, ten times that for each 222 bytes more, with every other picture
    // waiting behind it (the 0.11.2 review). And the limit on pixels is asked of what is fetched.
    func testOnlyAPictureOfAKnownKindAndSizeIsOpened() async {
        let pictures = pictures()
        // The TIFF says its size: its kind is all that keeps it out.
        for (name, data) in [("document", document()), ("other", square(40, "public.tiff")), ("big", square(5001))] {
            XCTAssertLessThan(data.count, pictureLimit)
            FakeWeb.picture = data
            let refused = await pictures.data("https://pictures.example/\(name)", entries: network)
            XCTAssertNil(refused, name)
            XCTAssertNil(folder.read("https://pictures.example/\(name)"), name)
        }
        FakeWeb.picture = square(40)
        let good = await pictures.data("https://pictures.example/good", entries: network)
        XCTAssertEqual(size(good), 40)
    }

    func testEveryKindOfPictureAHostSendsIsOpened() throws {
        let image = try XCTUnwrap(smallPicture(square(64), side: 64))
        for kind in ["public.jpeg", "public.png", "com.compuserve.gif", "com.microsoft.ico", "com.microsoft.bmp", "public.heic"] {
            let data = NSMutableData()
            let file = try XCTUnwrap(CGImageDestinationCreateWithData(data, kind as CFString, 1, nil), kind)
            CGImageDestinationAddImage(file, image, nil)
            XCTAssertTrue(CGImageDestinationFinalize(file), kind)
            XCTAssertEqual(size(keptPicture(data as Data)), 64, kind)
        }
        // This system writes no WebP: 1 by 1, as a host sent it.
        let webp = try XCTUnwrap(Data(base64Encoded: "UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA"))
        XCTAssertEqual(size(keptPicture(webp)), 1)
    }
}
