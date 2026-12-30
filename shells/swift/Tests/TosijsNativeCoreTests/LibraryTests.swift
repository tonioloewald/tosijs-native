// What the page says can be asked for, and when the rest of the shell hears of it (Library.swift).
import XCTest
@testable import TosijsNativeCore

@MainActor
final class LibraryTests: XCTestCase {
    private func told(_ library: Library) -> () -> Int {
        var times = 0
        library.changed.append { times += 1 }
        return { times }
    }

    // Siri keeps its vocabulary while the app is closed: an app that starts with nothing to ask for has
    // to say so, or the titles taught before it was closed stay.
    func testTheFirstLibraryIsToldEvenWhenItIsEmpty() throws {
        let library = Library()
        let times = told(library)
        try library.set(["tabs": [], "names": []], entries: [])
        XCTAssertEqual(times(), 1)
        try library.set(["tabs": [], "names": []], entries: [])
        XCTAssertEqual(times(), 1)
    }

    func testOnlyAChangeIsToldAfterThat() throws {
        let library = Library()
        let times = told(library)
        try library.set(["tabs": [], "names": ["A Show"]], entries: [])
        try library.set(["tabs": [], "names": ["A Show"]], entries: [])
        XCTAssertEqual(times(), 1)
        try library.set(["tabs": [], "names": []], entries: [])
        XCTAssertEqual(times(), 2)
        XCTAssertEqual(library.names, [])
    }
}
