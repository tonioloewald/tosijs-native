// Background audio (`media.*` in src/bridge.tjs) on Apple platforms. The page plays the
// audio; this tells the system what is playing (the lock screen, Control Center, the Mac's
// Now Playing) and carries the system's buttons back to the page as `media` events.
//
// The page's own navigator.mediaSession reaches the system with no native code, but its
// buttons did not come back to the page in the spike; MPRemoteCommandCenter's do
// (spikes/background-apple.md). Playing on in the background on iOS also needs the audio
// background mode, which an app gets only when its config declares backgroundAudio
// (bin/ios.ts), and whether a device then keeps the page running is still to be seen.

import Foundation
import MediaPlayer

@MainActor
final class NowPlaying {
    static let shared = NowPlaying()
    var emit: (String, [String: Any]) -> Void = { _, _ in }
    private var hooked = false
    private var playing = false

    func update(_ args: [String: Any]) {
        hook()
        playing = args["playing"] as? Bool ?? false
        var info: [String: Any] = [
            MPMediaItemPropertyTitle: args["title"] as? String ?? "",
            MPNowPlayingInfoPropertyPlaybackRate: playing ? 1.0 : 0.0,
        ]
        if let artist = args["artist"] as? String { info[MPMediaItemPropertyArtist] = artist }
        if let album = args["album"] as? String { info[MPMediaItemPropertyAlbumTitle] = album }
        if let duration = args["duration"] as? Double { info[MPMediaItemPropertyPlaybackDuration] = duration }
        if let position = args["position"] as? Double { info[MPNowPlayingInfoPropertyElapsedPlaybackTime] = position }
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
