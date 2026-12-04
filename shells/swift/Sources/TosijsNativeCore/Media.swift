// Background audio (`media.*` in src/bridge.tjs) on Apple platforms. The page plays the
// audio; this tells the system what is playing (the lock screen, Control Center, the Mac's
// Now Playing) and carries the system's buttons back to the page as `media` events.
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

    func update(_ args: [String: Any]) {
        hook()
        playing = args["playing"] as? Bool ?? false
        let rate = (args["rate"] as? Double) ?? 1.0
        var info: [String: Any] = [
            MPMediaItemPropertyTitle: args["title"] as? String ?? "",
            MPNowPlayingInfoPropertyPlaybackRate: playing ? rate : 0.0,
            MPNowPlayingInfoPropertyDefaultPlaybackRate: rate,
        ]
        if let artist = args["artist"] as? String { info[MPMediaItemPropertyArtist] = artist }
        if let album = args["album"] as? String { info[MPMediaItemPropertyAlbumTitle] = album }
        if let duration = args["duration"] as? Double { info[MPMediaItemPropertyPlaybackDuration] = duration }
        if let position = args["position"] as? Double { info[MPNowPlayingInfoPropertyElapsedPlaybackTime] = position }
        let wanted = args["artwork"] as? String
        if wanted == artworkURL, let artwork { info[MPMediaItemPropertyArtwork] = artwork }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
        #if os(macOS)
        MPNowPlayingInfoCenter.default().playbackState = playing ? .playing : .paused
        #endif
        skips(args["skip"] as? [String: Any])
        if let wanted, wanted != artworkURL { fetchArtwork(wanted) }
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

    // The artwork, fetched by the shell (the page checked it is in the config's network, and
    // Core checks again), then put in what is playing if it is still what is playing.
    private func fetchArtwork(_ address: String) {
        artworkURL = address
        artwork = nil
        guard let url = URL(string: address) else { return }
        Task.detached {
            guard let (data, _) = try? await URLSession.shared.data(from: url),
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

    func stop() {
        playing = false
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
        #if os(macOS)
        MPNowPlayingInfoCenter.default().playbackState = .stopped
        #endif
    }

    // The system's buttons, hooked up once, on the first update.
    private func hook() {
        guard !hooked else { return }
        hooked = true
        let center = MPRemoteCommandCenter.shared()
        let send: @Sendable (String, Double?) -> Void = { command, position in
            Task { @MainActor in
                var payload: [String: Any] = ["command": command]
                if let position { payload["position"] = position }
                NowPlaying.shared.emit("media", payload)
            }
        }
        #if os(iOS)
        // Another app, or a call, takes the audio: WebKit suspends the page's element without a
        // pause event (it still says it is playing: the owner's Play button stayed at Pause), so
        // the page is told, as the system's pause button would tell it; and told to play again
        // when the interruption ends and the system says to resume (after a call).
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
            Task { @MainActor in send(NowPlaying.shared.playing ? "pause" : "play", nil) }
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
