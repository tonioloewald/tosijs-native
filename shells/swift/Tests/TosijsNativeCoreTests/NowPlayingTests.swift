// What the system is told is playing, by the kind of library the app declares (Media.swift): Siri asked
// "what's playing?" says a podcast's show only where it is told that it is one.
import MediaPlayer
import XCTest
@testable import TosijsNativeCore

final class NowPlayingTests: XCTestCase {
    private func sort(_ kind: String?, _ args: [String: Any] = [:]) -> (type: UInt?, show: String?, count: Int) {
        let info = NowPlaying.sort(kind, args)
        return (info[MPMediaItemPropertyMediaType] as? UInt, info[MPMediaItemPropertyPodcastTitle] as? String, info.count)
    }

    func testAPodcastSaysItsShow() {
        let one = sort("podcasts", ["title": "Part 1", "artist": "Somebody", "album": "A Story"])
        XCTAssertEqual(one.type, MPMediaType.podcast.rawValue)
        XCTAssertEqual(one.show, "A Story")
        // By its artist, where the page gives no album; and by nothing it wasn't told.
        XCTAssertEqual(sort("podcasts", ["artist": "Somebody"]).show, "Somebody")
        XCTAssertEqual(sort("podcasts").count, 1)
    }

    func testAnAudiobookAndMusicSayWhatTheyAre() {
        XCTAssertEqual(sort("audiobooks", ["album": "A Story"]).type, MPMediaType.audioBook.rawValue)
        XCTAssertEqual(sort("music", ["album": "A Story"]).type, MPMediaType.music.rawValue)
        XCTAssertNil(sort("music", ["album": "A Story"]).show)
    }

    func testARadioAndNoLibraryAddNothing() {
        XCTAssertEqual(sort("radio", ["album": "A Story"]).count, 0)
        XCTAssertEqual(sort(nil, ["album": "A Story"]).count, 0)
    }
}
