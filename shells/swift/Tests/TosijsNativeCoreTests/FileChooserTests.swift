// A file input never offers a camera the app may not have: the page's script (FileChooser.swift), run as
// it is, and what it leaves read by WebKit's own rule, with the system's own types.
import JavaScriptCore
import UniformTypeIdentifiers
import XCTest
@testable import TosijsNativeCore

final class FileChooserTests: XCTestCase {
    /// The table WebKit takes an extension's MIME type from (MIMETypeRegistryCocoa.mm), which knows other types than UTType.
    let table = (NSClassFromString("NSURLFileTypeMappings") as AnyObject).perform(NSSelectorFromString("sharedMappings")).takeUnretainedValue()
    func mimeType(_ name: String) -> String? {
        table.perform(NSSelectorFromString("MIMETypeForExtension:"), with: name)?.takeUnretainedValue() as? String
    }

    /// HTMLInputElement.cpp's parseAcceptAttribute: what isn't a clean MIME type or an extension is dropped.
    func kinds(_ accept: String) -> [String] {
        let token = { (c: Unicode.Scalar) in c.value > 32 && c.value < 127 && !"\"(),/:;<=>?@[\\]{}".unicodeScalars.contains(c) }
        return accept.split(separator: ",").compactMap { part in
            let kind = part.trimmingCharacters(in: CharacterSet(charactersIn: " \t\n\u{c}\r"))
            let small = String(String.UnicodeScalarView(kind.unicodeScalars.map { ("A"..."Z").contains($0) ? Unicode.Scalar($0.value + 32)! : $0 }))
            if small.hasPrefix(".") { return small.count > 1 ? mimeType(String(small.dropFirst())) : nil }
            let halves = small.split(separator: "/", omittingEmptySubsequences: false)
            return halves.count == 2 && halves.allSatisfy { !$0.isEmpty && $0.unicodeScalars.allSatisfy(token) } ? small : nil
        }
    }

    /// WKFileUploadPanel.mm's UTIsForMIMETypes, and the media types it makes of them.
    func offers(_ accept: String) -> (photo: Bool, film: Bool) {
        var types: [UTType] = []
        for kind in kinds(accept) {
            if kind == "*/*" { return (true, true) }
            if kind == "image/*" { types.append(.image) }
            else if kind == "video/*" || kind == "audio/*" { types.append(.movie) }
            else if let type = UTType(mimeType: kind) { types.append(type) }
        }
        if types.isEmpty { return (true, true) }
        return (types.contains { $0.conforms(to: .image) }, types.contains { $0.conforms(to: .movie) })
    }

    /// An input's accept and capture, after the script has seen it opened.
    func opened(_ accept: String?, takesPhotos: Bool) throws -> (accept: String, capture: Bool) {
        let page = try XCTUnwrap(JSContext())
        var thrown: String?
        page.exceptionHandler = { _, error in thrown = error?.toString() }
        page.evaluateScript("""
            const console = { warn() {} }
            const addEventListener = () => {}
            class HTMLInputElement {
              localName = 'input'; type = 'file'; has = { capture: 'environment' }
              getAttribute(name) { return this.has[name] ?? null }
              setAttribute(name, value) { this.has[name] = value }
              removeAttribute(name) { delete this.has[name] }
              click() {}
            }
            """)
        page.evaluateScript(fileChooserScript(takesPhotos: takesPhotos))
        page.setObject(accept, forKeyedSubscript: "accept" as NSString)
        let has = page.evaluateScript("(() => { const input = new HTMLInputElement(); if (accept != null) input.has.accept = accept; input.click(); return input.has })()")
        XCTAssertNil(thrown)
        return (has?.forProperty("accept").toString() ?? "", has?.hasProperty("capture") ?? false)
    }

    let asked: [String?] = [
        nil, "", " , ", "*/*", "image/*", "IMAGE/*", "video/*", "audio/*", "image/*,*/*", "image/*,video/*", ".png,.heic", ".jpg,.mov",
        ".mov", ".mpg", ".mpeg", ".m2v", ".qt", ".3g2", ".ogv", ".wmv", ".ts", ".mkv", ".webm", "audio/webm", "audio/3gpp", "application/mxf",
        ".opml", ".gpx", ".fit", ".db", ".nosuchthing", ".opml,text/xml", ".mp3,audio/*", ".mp3", "audio/mpeg", ".dng", ".jpe", ".jp2", ".psd",
        "text/plain;charset=utf-8", "text/csv text/plain", "text/csv;text/plain", "text/csv; .csv", "image/*;capture=camera",
        "image/png image/jpeg", "image/* video/*", "\u{a0}.pdf", ".\u{212a}ey", "text/", "text", ".", ".ico", "image/x-icon", "image/x-png",
        "image/pjpeg", "image/foo", ".rar", ".pdf,.pages,.docx",
        "application/photoshop", "application/pdf", ".png,application/pdf", "image/*,.svg,application/pdf", ".json,application/json", ".csv, text/*", "video/mp4",
    ]

    func testNoInputOffersWhatTheAppMayNotHave() throws {
        for accept in asked {
            for takesPhotos in [false, true] {
                let left = try opened(accept, takesPhotos: takesPhotos)
                let menu = offers(left.accept)
                XCTAssertFalse(menu.film, "\(accept ?? "no accept") offers a film as \(left.accept)")
                if !takesPhotos { XCTAssertFalse(menu.photo, "\(accept ?? "no accept") offers a photo as \(left.accept)") }
                // capture goes straight to the camera, whatever it is for: only ever for a picture.
                XCTAssertFalse(left.capture && !menu.photo, "\(accept ?? "no accept") keeps capture as \(left.accept)")
            }
        }
    }

    func testAnInputThatIsSafeIsLeftAsThePageWroteIt() throws {
        for accept in ["application/pdf", ".json,application/json", ".csv, text/*", ".mp3", "audio/mpeg", ".pdf,.pages,.docx", "TEXT/Plain, .PDF"] {
            XCTAssertEqual(try opened(accept, takesPhotos: false).accept, accept)
            XCTAssertEqual(try opened(accept, takesPhotos: true).accept, accept)
        }
        for accept in ["image/*", ".png,application/pdf", "image/*,.svg,application/pdf"] {
            let left = try opened(accept, takesPhotos: true)
            XCTAssertEqual(left.accept, accept)
            XCTAssertTrue(left.capture)
        }
    }

    func testWithPhotosAllowedAnInputForAnythingStillTakesOne() throws {
        for accept in [nil, "*/*", "image/*,video/*", ".jpg,.mov", "image/*;capture=camera", "image/png image/jpeg", "image/x-icon"] {
            XCTAssertTrue(offers(try opened(accept, takesPhotos: true).accept).photo, accept ?? "no accept")
        }
    }

    /// What the lists say of each kind is what the system says: one with no MIME type, or a picture in the wrong list, fails.
    /// The Mac's table knows more than the iPhone's: a new extension is looked up there too (FileChooser.swift).
    func testTheListsAreTrue() {
        for name in plainExtensions.map({ "." + $0 }) + plainTypes {
            let menu = offers(name)
            XCTAssertFalse(menu.photo || menu.film, name)
        }
        for name in pictureExtensions.map({ "." + $0 }) + pictureTypes {
            let menu = offers(name)
            XCTAssertTrue(menu.photo && !menu.film, name)
        }
    }
}
