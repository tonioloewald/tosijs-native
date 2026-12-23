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
    // The artwork drawn last, and its address: fetched once, not on every update.
    private var artworkURL: String?
    private var artwork: MPMediaItemArtwork?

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
        // What sort of thing it is, for Siri asked what's playing: a podcast says its show too.
        switch kind {
        case "podcasts":
            info[MPMediaItemPropertyMediaType] = MPMediaType.podcast.rawValue
            info[MPMediaItemPropertyPodcastTitle] = args["album"] as? String ?? args["artist"] as? String
        case "audiobooks": info[MPMediaItemPropertyMediaType] = MPMediaType.audioBook.rawValue
        case "music": info[MPMediaItemPropertyMediaType] = MPMediaType.music.rawValue
        default: break
        }
        if let duration = args["duration"] as? Double { info[MPMediaItemPropertyPlaybackDuration] = duration }
        if let position = args["position"] as? Double { info[MPNowPlayingInfoPropertyElapsedPlaybackTime] = position }
        // The shell's player knows where it is better than the page's last word.
        if native { info[MPNowPlayingInfoPropertyElapsedPlaybackTime] = Playback.shared.position() }
        let wanted = args["artwork"] as? String
        if wanted == artworkURL, let artwork { info[MPMediaItemPropertyArtwork] = artwork }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
        #if os(macOS)
        MPNowPlayingInfoCenter.default().playbackState = playing ? .playing : .paused
        #endif
        skips(args["skip"] as? [String: Any])
        if let wanted, wanted != artworkURL { fetchArtwork(wanted, entries: entries) }
        if wanted == nil { artworkURL = nil; artwork = nil }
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
        artwork = nil
        Task.detached {
            guard let data = await Pictures.shared.data(address, entries: entries),
                  let image = ArtworkImage(data: data) else { return }
            let item = nowPlayingArtwork(image)
            await MainActor.run {
                let shared = NowPlaying.shared
                guard shared.artworkURL == address else { return }
                shared.artwork = item
                var info = MPNowPlayingInfoCenter.default().nowPlayingInfo ?? [:]
                info[MPMediaItemPropertyArtwork] = item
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
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
        #if os(macOS)
        MPNowPlayingInfoCenter.default().playbackState = playing ? .playing : .paused
        #endif
    }

    func stop() {
        playing = false
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
        #if os(macOS)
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
    return MPMediaItemArtwork(boundsSize: image.size) { @Sendable _ in image }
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
