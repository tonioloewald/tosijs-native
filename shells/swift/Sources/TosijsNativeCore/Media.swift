// Background audio (`media.*` in src/bridge.tjs) on Apple platforms: this tells the system
// what is playing (the lock screen, Control Center, the Mac's Now Playing) and carries the
// system's buttons back to the page as `media` events. The shell's own player (Playback.swift,
// native.media.audio()) is told its play and pause at once, and gives the position and speed:
// the page's account of them would be late with the page asleep.
//
// The page's own navigator.mediaSession reaches the system with no native code, but its
// buttons did not come back to the page in the spike; MPRemoteCommandCenter's do
// (spikes/background-apple.md). Playing on in the background on iOS also needs the audio
// background mode, which an app gets only when its config declares backgroundAudio
// (bin/ios.ts), and whether a device then keeps the page running is still to be seen.

import AVFoundation
import Foundation
import MediaPlayer
#if os(iOS)
import UIKit
typealias ArtworkImage = UIImage
#else
import AppKit
typealias ArtworkImage = NSImage
#endif

@MainActor
final class NowPlaying {
    static let shared = NowPlaying()
    var emit: (String, [String: Any]) -> Void = { _, _ in }
    // An event the page must act on before iOS suspends it (an interruption's pause): held.
    var emitHeld: (String, [String: Any]) -> Void = { _, _ in }
    private var hooked = false
    private var playing = false
    // The artwork asked for last (fetched once, not on every update), and the one drawn, with its
    // address and what it was drawn for. A picture stays while the same thing is given another (an
    // episode's own, once there, for its show's), rather than the lock screen going blank between
    // them; never for anything else.
    private var artworkURL: String?
    private var artwork: (address: String, of: [String], item: MPMediaItemArtwork)?
    private var described: [String] = []

    // `kind`: what the app's library holds (podcasts, say), when it declares one.
    func update(_ args: [String: Any], entries: [String], kind: String? = nil) {
        hook()
        let native = Playback.shared.loaded
        playing = native ? Playback.shared.wanted : args["playing"] as? Bool ?? false
        let rate = (args["rate"] as? Double) ?? 1.0
        var info: [String: Any] = [
            MPMediaItemPropertyTitle: args["title"] as? String ?? "",
            MPNowPlayingInfoPropertyPlaybackRate: playing ? rate : 0.0,
            MPNowPlayingInfoPropertyDefaultPlaybackRate: rate,
        ]
        if let artist = args["artist"] as? String { info[MPMediaItemPropertyArtist] = artist }
        if let album = args["album"] as? String { info[MPMediaItemPropertyAlbumTitle] = album }
        info[MPNowPlayingInfoPropertyMediaType] = MPNowPlayingInfoMediaType.audio.rawValue
        info.merge(Self.sort(kind, args)) { $1 }
        if let duration = args["duration"] as? Double { info[MPMediaItemPropertyPlaybackDuration] = duration }
        if let position = args["position"] as? Double { info[MPNowPlayingInfoPropertyElapsedPlaybackTime] = position }
        // The shell's player knows where it is better than the page's last word.
        if native { info[MPNowPlayingInfoPropertyElapsedPlaybackTime] = Playback.shared.position() }
        let wanted = args["artwork"] as? String
        described = ["title", "artist", "album"].map { args[$0] as? String ?? "" }
        if artwork?.address == wanted { artwork?.of = described }
        if wanted == nil || artwork?.of != described { artwork = nil }
        if let artwork { info[MPMediaItemPropertyArtwork] = artwork.item }
        tell(info)
        skips(args["skip"] as? [String: Any])
        if let wanted, wanted != artworkURL { fetchArtwork(wanted, entries: entries) }
        if wanted == nil { artworkURL = nil }
    }

    /// What sort of thing it is, for Siri asked what's playing: a podcast says its show too. Nothing for
    /// a library of a kind the system has no word for (radio), or none declared.
    nonisolated static func sort(_ kind: String?, _ args: [String: Any]) -> [String: Any] {
        switch kind {
        case "podcasts":
            var info: [String: Any] = [MPMediaItemPropertyMediaType: MPMediaType.podcast.rawValue]
            info[MPMediaItemPropertyPodcastTitle] = args["album"] as? String ?? args["artist"] as? String
            return info
        case "audiobooks": return [MPMediaItemPropertyMediaType: MPMediaType.audioBook.rawValue]
        case "music": return [MPMediaItemPropertyMediaType: MPMediaType.music.rawValue]
        default: return [:]
        }
    }

    /*
      What is playing, and on the Mac whether it plays, which there an app says itself. An iPhone
      works it out from the sound; its Simulator can't, and called everything paused (the car's Now
      Playing showed play, its clock still, while the episode played on: 2026-12-24), so there it is
      said too.
    */
    private var told: Date?
    private func tell(_ info: [String: Any]) {
        told = Date()
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
        #if os(macOS) || targetEnvironment(simulator)
        MPNowPlayingInfoCenter.default().playbackState = playing ? .playing : .paused
        #endif
    }

    // Skip buttons (a podcast's, with their seconds) in place of next and previous, or not.
    private func skips(_ skip: [String: Any]?) {
        let center = MPRemoteCommandCenter.shared()
        let back = skip?["back"] as? Double
        let forward = skip?["forward"] as? Double
        center.skipBackwardCommand.isEnabled = back != nil
        center.skipForwardCommand.isEnabled = forward != nil
        if let back { center.skipBackwardCommand.preferredIntervals = [NSNumber(value: back)] }
        if let forward { center.skipForwardCommand.preferredIntervals = [NSNumber(value: forward)] }
        center.previousTrackCommand.isEnabled = back == nil
        center.nextTrackCommand.isEnabled = forward == nil
    }

    // The artwork, fetched by the shell under the rules every picture is (Pictures.swift), then
    // put in what is playing if it is still what is playing.
    private func fetchArtwork(_ address: String, entries: [String]) {
        artworkURL = address
        Task.detached {
            guard let data = await Pictures.shared.data(address, entries: entries),
                  let image = ArtworkImage(data: data) else {
                // Asked for again by a later update (Pictures says when it may be).
                await MainActor.run { if NowPlaying.shared.artworkURL == address { NowPlaying.shared.artworkURL = nil } }
                return
            }
            let item = nowPlayingArtwork(image)
            await MainActor.run {
                let shared = NowPlaying.shared
                guard shared.artworkURL == address else { return }
                shared.artwork = (address, shared.described, item)
                // Stopped meanwhile: a picture alone would put the app back in Now Playing, paused, and
                // the Mac then paused what the page played next.
                guard var info = MPNowPlayingInfoCenter.default().nowPlayingInfo else { return }
                info[MPMediaItemPropertyArtwork] = item
                // The position is read from the moment it is told: told again with the picture, the
                // old one put the clock back by as long as the picture took. The shell's player knows
                // where it is, and may be waiting for its sound, where counting on ran ahead of it.
                if Playback.shared.loaded {
                    info[MPNowPlayingInfoPropertyElapsedPlaybackTime] = Playback.shared.position()
                } else if let was = info[MPNowPlayingInfoPropertyElapsedPlaybackTime] as? Double, let told = shared.told {
                    let rate = info[MPNowPlayingInfoPropertyPlaybackRate] as? Double ?? 0
                    info[MPNowPlayingInfoPropertyElapsedPlaybackTime] = was + Date().timeIntervalSince(told) * rate
                }
                // A picture says nothing of whether it plays: that is left as it was told.
                shared.told = Date()
                MPNowPlayingInfoCenter.default().nowPlayingInfo = info
            }
        }
    }

    // The shell's player moved (played, paused, sought, changed speed, learned its length): the
    // lock screen's clock follows, whatever the page last said.
    func times(position: Double, duration: Double?, rate: Double, playing: Bool) {
        self.playing = playing
        guard var info = MPNowPlayingInfoCenter.default().nowPlayingInfo else { return }
        info[MPNowPlayingInfoPropertyElapsedPlaybackTime] = position
        info[MPNowPlayingInfoPropertyPlaybackRate] = playing ? rate : 0.0
        info[MPNowPlayingInfoPropertyDefaultPlaybackRate] = rate
        if let duration { info[MPMediaItemPropertyPlaybackDuration] = duration }
        tell(info)
    }

    func stop() {
        playing = false
        artworkURL = nil
        artwork = nil
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
        #if os(macOS) || targetEnvironment(simulator)
        MPNowPlayingInfoCenter.default().playbackState = .stopped
        #endif
    }

    /*
      One of the system's buttons (a headset, the lock screen, Control Center): play and pause
      act on the shell's player at once, since the page may be asleep (it hears when it wakes),
      and every button reaches the page as a `media` event, so the page keeps its own account.
      Seeking, skipping, next and previous are the page's to decide.
    */
    func press(_ command: String, _ position: Double? = nil) {
        switch command {
        case "play": Playback.shared.playFromSystem()
        case "pause", "stop": Playback.shared.pauseFromSystem()
        case "toggle":
            let playing = Playback.shared.loaded ? Playback.shared.wanted : self.playing
            return press(playing ? "pause" : "play")
        default: break
        }
        var payload: [String: Any] = ["command": command]
        if let position { payload["position"] = position }
        emit("media", payload)
    }

    // The system's buttons, hooked up once, on the first update. Not known to be called on the
    // main thread: each asks the main actor.
    private func hook() {
        guard !hooked else { return }
        hooked = true
        let center = MPRemoteCommandCenter.shared()
        let send: @Sendable (String, Double?) -> Void = { command, position in
            Task { @MainActor in NowPlaying.shared.press(command, position) }
        }
        #if os(iOS)
        // Another app, or a call, takes the audio. WebKit suspends a page's element without a
        // pause event (it still says it is playing: the owner's Play button stayed at Pause), so
        // the page is told, as the system's pause button would tell it (the shell's player is
        // paused by the system itself, and says so); and told to play again when the
        // interruption ends and the system says to resume (after a call).
        NotificationCenter.default.addObserver(
            forName: AVAudioSession.interruptionNotification, object: nil, queue: .main
        ) { note in
            guard let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
                  let type = AVAudioSession.InterruptionType(rawValue: raw) else { return }
            if type == .began {
                MainActor.assumeIsolated { Playback.shared.interrupted() }
                // Held: the page pauses, saves the place and redraws while still awake in the
                // background, so it is right the moment the app is back (not half a second on).
                Task { @MainActor in NowPlaying.shared.emitHeld("media", ["command": "pause"]) }
            } else if type == .ended {
                let options = (note.userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt) ?? 0
                if AVAudioSession.InterruptionOptions(rawValue: options).contains(.shouldResume) {
                    send("play", nil)
                }
            }
        }
        #endif
        center.playCommand.addTarget { _ in
            send("play", nil)
            return .success
        }
        center.pauseCommand.addTarget { _ in
            send("pause", nil)
            return .success
        }
        center.togglePlayPauseCommand.addTarget { _ in
            send("toggle", nil)
            return .success
        }
        center.nextTrackCommand.addTarget { _ in
            send("next", nil)
            return .success
        }
        center.previousTrackCommand.addTarget { _ in
            send("previous", nil)
            return .success
        }
        center.stopCommand.addTarget { _ in
            send("stop", nil)
            return .success
        }
        center.changePlaybackPositionCommand.addTarget { event in
            send("seek", (event as? MPChangePlaybackPositionCommandEvent)?.positionTime)
            return .success
        }
        center.skipForwardCommand.addTarget { event in
            send("skipForward", (event as? MPSkipIntervalCommandEvent)?.interval)
            return .success
        }
        center.skipBackwardCommand.addTarget { event in
            send("skipBackward", (event as? MPSkipIntervalCommandEvent)?.interval)
            return .success
        }
        center.skipForwardCommand.isEnabled = false
        center.skipBackwardCommand.isEnabled = false
    }
}

// The artwork as MediaPlayer wants it. MediaPlayer asks for the image on a queue of its own,
// so the closure that answers must not belong to the main actor: one made there trapped in
// Swift's isolation check the moment the lock screen asked (an iPhone, 2026-12-04). Made here,
// in a plain function, it belongs to no actor.
func nowPlayingArtwork(_ image: ArtworkImage) -> MPMediaItemArtwork {
    nonisolated(unsafe) let image = image
    // At the size asked for, in pixels: a feed's picture can be 3000 pixels across, and what asks is a lock
    // screen, a watch, or a car over Bluetooth, on the radio the sound is on.
    return MPMediaItemArtwork(boundsSize: image.size) { @Sendable size in
        #if os(iOS)
        let scale = min(size.width / image.size.width, size.height / image.size.height)
        guard scale > 0, scale < 1 else { return image }
        return image.preparingThumbnail(of: CGSize(width: image.size.width * scale, height: image.size.height * scale)) ?? image
        #else
        return image
        #endif
    }
}

// Where audio the player started can play: iOS keeps it on in the background only with the
// audio background mode; a Mac app plays on hidden or minimised.
func mediaStatus() -> String {
    #if os(iOS)
    let modes = Bundle.main.object(forInfoDictionaryKey: "UIBackgroundModes") as? [String] ?? []
    return modes.contains("audio") ? "background" : "foreground"
    #else
    return "background"
    #endif
}
