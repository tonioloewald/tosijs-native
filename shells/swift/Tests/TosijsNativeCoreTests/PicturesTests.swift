// Pictures the shell fetches (Pictures.swift): never past the config's network by a redirect,
// never more than the limit, and one request however many rows show it.
import Foundation
import ImageIO
import XCTest
@testable import TosijsNativeCore

// A web of its own: no request leaves the test.
private final class FakeWeb: URLProtocol, @unchecked Sendable {
    nonisolated(unsafe) static var asked: [String] = []
    nonisolated(unsafe) static var sent = 0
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
            DispatchQueue.global().async {
                for _ in 0 ..< 60 where !self.stopped {
                    FakeWeb.sent += piece.count
                    self.client?.urlProtocol(self, didLoad: piece)
                    Thread.sleep(forTimeInterval: 0.02)
                }
                if !self.stopped { self.client?.urlProtocolDidFinishLoading(self) }
            }
        case "/missing":
            client?.urlProtocol(self, didReceive: answer(404), cacheStoragePolicy: .notAllowed)
            client?.urlProtocolDidFinishLoading(self)
        default:
            client?.urlProtocol(self, didReceive: answer(200), cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: Data("picture".utf8))
            client?.urlProtocolDidFinishLoading(self)
        }
    }
}

@MainActor
final class PicturesTests: XCTestCase {
    private let network = ["https://pictures.example/"]
    private func pictures() -> Pictures {
        FakeWeb.asked = []
        FakeWeb.sent = 0
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [FakeWeb.self]
        // A redirect refused ends the request on the real web; this one just waits.
        configuration.timeoutIntervalForRequest = 1
        return Pictures(session: URLSession(configuration: configuration))
    }

    func testOnlyWhatTheNetworkAllows() async {
        let pictures = pictures()
        let allowed = await pictures.data("https://pictures.example/a.png", entries: network)
        XCTAssertEqual(allowed, Data("picture".utf8))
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
        XCTAssertLessThan(FakeWeb.sent, 40 * 1024 * 1024, "it went on being read well past the limit")
    }

    func testAHundredRowsWithOnePictureAskOnce() async {
        let pictures = pictures()
        await withTaskGroup(of: Data?.self) { group in
            for _ in 0 ..< 100 { group.addTask { await pictures.data("https://pictures.example/show.png", entries: ["https://pictures.example/"]) } }
            for await data in group { XCTAssertEqual(data, Data("picture".utf8)) }
        }
        _ = await pictures.data("https://pictures.example/show.png", entries: network)
        XCTAssertEqual(pictures.requests, 1)
        // One that isn't there isn't asked for at every redraw either.
        for _ in 0 ..< 5 { _ = await pictures.data("https://pictures.example/missing", entries: network) }
        XCTAssertEqual(pictures.requests, 2)
    }

    // A black PNG this many pixels square: a few kilobytes.
    private func square(_ side: Int) -> Data {
        let context = CGContext(data: nil, width: side, height: side, bitsPerComponent: 8, bytesPerRow: side, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: 0)!
        let data = NSMutableData()
        let file = CGImageDestinationCreateWithData(data, "public.png" as CFString, 1, nil)!
        CGImageDestinationAddImage(file, context.makeImage()!, nil)
        CGImageDestinationFinalize(file)
        return data as Data
    }

    func testAPictureTooBigToOpenIsRefusedByWhatItSays() {
        let big = square(5001)
        XCTAssertLessThan(big.count, pictureLimit)
        XCTAssertTrue(tooManyPixels(big))
        // A podcast's cover at its largest, and what is no picture (its reader refuses that).
        XCTAssertFalse(tooManyPixels(square(3000)))
        XCTAssertFalse(tooManyPixels(Data("picture".utf8)))
    }
}
