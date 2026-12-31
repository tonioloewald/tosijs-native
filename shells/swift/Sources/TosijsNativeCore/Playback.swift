// Native audio playback (`playback.*` in src/bridge.tjs, under backgroundAudio): the shell
// plays, and the page drives it through an object shaped like an audio element
// (src/playback.tjs), so a player written for <audio> works on it unchanged.
//
// Why (board #4976): a page's audio is played by WebKit in its GPU process, which holds the
// audio session, not the app (spikes/background-apple.md, B.4). Paused, with the page suspended,
// iOS no longer took the app for the one to resume: a headset's play resumed another app that had
// played earlier. Played here, the app holds the session and stays the Now Playing app through a
// pause, and the system's play and pause (Media.swift) act on this player at once, page asleep
// or not.
//
// Reports go to the page as `playback` events, `{ events: [name], state }`, the names those an
// audio element fires. A report carries `seq`, the last page call this player had taken, so the
// page can tell a report made before its latest call (src/playback.tjs).

import AVFoundation
import Foundation
#if os(iOS)
import UIKit
#endif

@MainActor
final class Playback {
    static let shared = Playback()
    var emit: (String, [String: Any]) -> Void = { _, _ in }

    private var player = AVPlayer()
    private(set) var src = ""
    private(set) var item: AVPlayerItem?
    /// What the item was made of, to make it again (`remake`).
    private var opened: (url: URL, type: String?)?
    private var rate: Float = 1
    private var volume: Float = 1
    /// Asked to play (by the page or the system): AVPlayer may still be waiting for data.
    private(set) var wanted = false {
        didSet {
            if wanted, !oldValue { sounded = false }
            if !wanted, oldValue, sounded { stopped = Date() }
        }
    }
    /// It has really played since it was last asked to: a play that failed, or was refused, heard nothing.
    private var sounded = false
    private var stopped: Date?
    /// When it stopped playing (nil while it plays, or where it never has). A page made again while it
    /// played on says from this when the listener got to where it is, among what other devices say.
    var pausedAt: Date? { wanted ? nil : stopped }
    private var ended = false
    private var seeking = false
    /// Which seek was asked for last: an earlier one's end says nothing.
    private var seeks = 0
    /// Where it was when it could last say. An item that fails has no time, or 0, and the page took that
    /// for the listener's place.
    private var known = 0.0
    /// A place asked for before the item could take it (AVPlayerItem refuses a seek until ready).
    private var pendingSeek: Double?
    private var failure: [String: Any]?
    private var duration: Double?
    private var live = false
    private var seq = 0
    private var loading = 0
    private var watchers: [NSKeyValueObservation] = []
    private var notes: [NSObjectProtocol] = []
    private var ticker: Any?
    private var lastTick = Date.distantPast
    private var pauses = PauseWatch()
    private var cause = PauseCause()
    /// What AVPlayer said of its rate when it last went to 0.
    private var rateNote: String?

    private init() {
        wire()
        #if os(iOS)
        let center = NotificationCenter.default
        center.addObserver(forName: AVAudioSession.mediaServicesWereResetNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.remake() }
        }
        center.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] note in
            guard let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
                  let type = AVAudioSession.InterruptionType(rawValue: raw) else { return }
            let reason = note.userInfo?[AVAudioSessionInterruptionReasonKey] as? UInt ?? 0
            let options = AVAudioSession.InterruptionOptions(rawValue: note.userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0)
            MainActor.assumeIsolated { self?.interruption(began: type == .began, reason: reason, resumes: options.contains(.shouldResume)) }
        }
        center.addObserver(forName: AVAudioSession.routeChangeNotification, object: nil, queue: .main) { [weak self] note in
            guard note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue
            else { return }
            // The kind of output only: a pair of headphones is named after its owner.
            let before = note.userInfo?[AVAudioSessionRouteChangePreviousRouteKey] as? AVAudioSessionRouteDescription
            let kinds = before?.outputs.map(\.portType.rawValue).joined(separator: ", ") ?? ""
            MainActor.assumeIsolated { self?.routeGone(kinds.isEmpty ? "output gone" : "\(kinds) gone") }
        }
        #endif
        let reasonKey = AVPlayer.rateDidChangeReasonKey
        NotificationCenter.default.addObserver(forName: AVPlayer.rateDidChangeNotification, object: nil, queue: .main) { [weak self] note in
            let reason = (note.userInfo?[reasonKey] as? AVPlayer.RateDidChangeReason)?.rawValue
            guard let from = note.object as? AVPlayer else { return }
            let which = ObjectIdentifier(from)
            MainActor.assumeIsolated {
                guard let self, which == ObjectIdentifier(self.player), self.player.rate == 0 else { return }
                self.rateNote = reason?.replacingOccurrences(of: "AVPlayerRateDidChangeReason", with: "")
            }
        }
    }

    #if os(iOS)
    // Another app or a call has the audio session: ours is no longer active, and the next play makes it so
    // again. Its end may never be told (iOS promises none).
    private func interruption(began: Bool, reason: UInt, resumes: Bool) {
        let changed: Bool
        if began {
            active = false
            // Only that iOS had suspended the app (it says so no more since 16): nobody took anything.
            if reason == 1 { return }
            // The headphones went, said as an interruption (17 and later).
            let route = reason == AVAudioSession.InterruptionReason.routeDisconnected.rawValue
            changed = route ? cause.routeGone("route disconnected", at: Date()) : cause.interruptionBegan("interrupted (\(reason))", at: Date())
        } else {
            changed = cause.interruptionEnded(resumes: resumes)
        }
        if changed { retell() }
    }

    private func routeGone(_ said: String) {
        if cause.routeGone(said, at: Date()) { retell() }
    }
    #endif

    /// The page has been told of the pause, and more is known of it now.
    private func retell() {
        if loaded, !wanted { report([]) }
    }

    /// The player, listened to: at the start, and each time it is made again.
    private func wire() {
        player.automaticallyWaitsToMinimizeStalling = true
        player.volume = volume
        // Four times a second while playing, as an audio element's timeupdate; once a second with
        // the app in the background, where nobody watches the page and every report wakes it.
        ticker = player.addPeriodicTimeObserver(forInterval: CMTime(value: 1, timescale: 4), queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.tick() }
        }
        watchers.append(player.observe(\.timeControlStatus, options: [.new]) { [weak self] _, _ in
            Task { @MainActor in self?.statusChanged() }
        })
    }

    var loaded: Bool { !src.isEmpty }

    // MARK: what the page asks

    func taken(_ args: [String: Any]) {
        if let number = args["seq"] as? NSNumber { seq = max(seq, number.intValue) }
    }

    /// A source: `url` is what AVPlayer opens (a file for a download, a checked address
    /// otherwise); `landing` resolves an address's redirects first, each held to the network.
    func load(src: String, url: URL, type: String?, landing: (@Sendable () async -> Result<URL, PlaybackFailure>)?) {
        clearItem()
        self.src = src
        wanted = false
        stopped = nil
        cause.cleared()
        pauses = PauseWatch()
        ended = false
        seeking = false
        pendingSeek = nil
        known = 0
        opened = nil
        failure = nil
        duration = nil
        live = false
        player.pause()
        loading += 1
        let mine = loading
        guard let landing else {
            attach(url, type: type)
            return
        }
        Task { @MainActor [weak self] in
            let result = await landing()
            guard let self, self.loading == mine else { return }
            switch result {
            case .success(let landed): self.attach(landed, type: type)
            case .failure(let failed): self.fail(failed.code, failed.message)
            }
        }
    }

    func play() {
        guard loaded, failure == nil else { return }
        if ended {
            ended = false
            seek(0)
        }
        if !wanted { cause.cleared() }
        wanted = true
        rateNote = nil
        activate()
        player.rate = rate
        nowPlaying()
    }

    func pause() {
        stop("page")
        // Paused in answer to something else, or already, its report crossing this call: the page takes it for
        // its own until told.
        if let by = cause.by, by != "page" { report([]) }
    }

    /// Whether it was playing.
    @discardableResult
    private func stop(_ who: String, _ said: String? = nil) -> Bool {
        let was = wanted
        wanted = false
        player.pause()
        if was { cause.stopped(who, said, at: Date()) }
        nowPlaying()
        return was
    }

    func seek(_ position: Double) {
        ended = false
        seeking = true
        seeks += 1
        let mine = seeks
        known = max(0, position)
        guard let item, item.status == .readyToPlay else {
            pendingSeek = position
            return
        }
        pendingSeek = nil
        let time = CMTime(seconds: max(0, position), preferredTimescale: 600)
        let near = CMTime(seconds: 0.25, preferredTimescale: 600)
        player.seek(to: time, toleranceBefore: near, toleranceAfter: near) { [weak self] _ in
            Task { @MainActor in
                // One cut short by a newer seek is that one's to end. One cut short by anything else has
                // ended too, wherever it got to: left "seeking", the player told the page nothing more
                // while it played on.
                guard let self, self.item === item, mine == self.seeks else { return }
                self.seeking = false
                self.report(["timeupdate", "seeked"])
                self.nowPlaying()
            }
        }
    }

    func setRate(_ value: Double) {
        rate = Float(value)
        player.defaultRate = rate
        if wanted { player.rate = rate }
        nowPlaying()
    }

    func setVolume(_ value: Double) {
        volume = Float(min(1, max(0, value)))
        player.volume = volume
    }

    func unload() {
        loading += 1
        clearItem()
        src = ""
        wanted = false
        ended = false
        seeking = false
        pendingSeek = nil
        known = 0
        stopped = nil
        cause.cleared()
        opened = nil
        failure = nil
        duration = nil
        player.pause()
    }

    /*
      The system's media service started again (it does after a crash), and every player made before is
      dead: a new one, with the same source, ready at the same place. Playing on if it was, unless
      another app has the audio.
    */
    func remake() {
        let at = position(), playing = wanted, over = ended
        #if os(iOS)
        active = false
        #endif
        let was = opened
        clearItem()
        if let ticker { player.removeTimeObserver(ticker) }
        ticker = nil
        for watcher in watchers { watcher.invalidate() }
        watchers = []
        player = AVPlayer()
        wire()
        pauses = PauseWatch()
        guard loaded, let was else { return }
        failure = nil
        seek(at)
        attach(was.url, type: was.type)
        // At its end, the next play is from the start.
        ended = over
        #if os(iOS)
        let another = AVAudioSession.sharedInstance().isOtherAudioPlaying
        #else
        let another = false
        #endif
        if playing, !another { play() } else if playing { pauseFromSystem("interruption", "another app plays, as the media service started again") }
    }

    // MARK: what the system asks (Media.swift): acted on at once, and told to the page

    func playFromSystem() {
        guard loaded, failure == nil, !wanted else { return }
        play()
        report(["play"])
    }

    func pauseFromSystem(_ who: String = "command", _ said: String? = nil) {
        guard loaded, wanted else { return }
        stop(who, said)
        report(["pause"])
    }

    /// For `debug.*`: the player stopped as the system stops it, with nothing here having asked.
    func cutOff() {
        player.pause()
    }

    // MARK: state

    func state() -> [String: Any] {
        [
            "src": src,
            "position": position(),
            "duration": duration.map { $0 as Any } ?? NSNull(),
            "live": live,
            "paused": !wanted,
            "ended": ended,
            "seeking": seeking,
            "readyState": readyState(),
            "rate": Double(rate),
            "volume": Double(volume),
            "error": failure.map { $0 as Any } ?? NSNull(),
            "pausedAt": pausedAt.map { ($0.timeIntervalSince1970 * 1000).rounded() as Any } ?? NSNull(),
            "pausedBy": cause.by ?? NSNull(),
            "pausedNote": cause.note ?? NSNull(),
            "interrupted": cause.interrupted,
            "seq": seq,
        ]
    }

    func position() -> Double {
        if let pendingSeek { return pendingSeek }
        guard failure == nil, let item, item.status == .readyToPlay else { return known }
        let seconds = player.currentTime().seconds
        // A player whose media service has died may still answer, and say 0. Only a load or a seek is ever
        // at 0, and each says so itself.
        if seconds.isFinite, seconds > 0, !seeking { known = seconds }
        return known
    }

    private func readyState() -> Int {
        guard let item, item.status == .readyToPlay else { return 0 }
        if player.timeControlStatus == .waitingToPlayAtSpecifiedRate { return 2 }
        return item.isPlaybackLikelyToKeepUp ? 4 : 3
    }

    // MARK: inside

    private func attach(_ url: URL, type: String?) {
        opened = (url, type)
        var options: [String: Any] = [:]
        // A download's type, from its sidecar: its name may have no extension to go by.
        if let type, type.hasPrefix("audio/") || type.hasPrefix("video/") {
            options[AVURLAssetOverrideMIMETypeKey] = type
        }
        let item = AVPlayerItem(asset: AVURLAsset(url: url, options: options))
        // Speech at other speeds without the chipmunk (an audio element's preservesPitch).
        item.audioTimePitchAlgorithm = .timeDomain
        self.item = item
        watchers.append(item.observe(\.status, options: [.new]) { [weak self] _, _ in
            Task { @MainActor in self?.itemStatusChanged(item) }
        })
        watchers.append(item.observe(\.duration, options: [.new]) { [weak self] _, _ in
            Task { @MainActor in self?.durationChanged(item) }
        })
        let center = NotificationCenter.default
        notes.append(center.addObserver(forName: AVPlayerItem.didPlayToEndTimeNotification, object: item, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.reachedEnd(item) }
        })
        notes.append(center.addObserver(forName: AVPlayerItem.failedToPlayToEndTimeNotification, object: item, queue: .main) { [weak self] note in
            let error = note.userInfo?[AVPlayerItemFailedToPlayToEndTimeErrorKey] as? Error
            MainActor.assumeIsolated {
                guard let self, self.item === item else { return }
                if Playback.serviceGone(error) { return self.awaitService(item, error) }
                self.fail(Playback.code(error), error?.localizedDescription ?? "The audio stopped coming.")
            }
        })
        player.replaceCurrentItem(with: item)
        player.defaultRate = rate
        if wanted { player.rate = rate }
    }

    private func clearItem() {
        // The player's own watcher (timeControlStatus) stays; the item's go with it.
        watchers = Array(watchers.prefix(1))
        for note in notes { NotificationCenter.default.removeObserver(note) }
        notes = []
        item = nil
        player.replaceCurrentItem(with: nil)
    }

    private func itemStatusChanged(_ item: AVPlayerItem) {
        guard self.item === item else { return }
        switch item.status {
        case .readyToPlay:
            durationChanged(item, quietly: true)
            // Sent to its place, it is still over if it was (`remake`).
            let over = ended
            if let pendingSeek { seek(pendingSeek) }
            ended = over
            report(["durationchange", "loadedmetadata", "loadeddata", "canplay"] + (item.isPlaybackLikelyToKeepUp ? ["canplaythrough"] : []))
            nowPlaying()
        case .failed:
            if Playback.serviceGone(item.error) { return awaitService(item, item.error) }
            fail(Playback.code(item.error), item.error?.localizedDescription ?? "The audio could not be played.")
        default:
            break
        }
    }

    private func durationChanged(_ item: AVPlayerItem, quietly: Bool = false) {
        guard self.item === item, item.status == .readyToPlay else { return }
        let time = item.duration
        let isLive = time.isIndefinite
        let seconds: Double? = isLive || !time.seconds.isFinite ? nil : time.seconds
        let changed = isLive != live || (seconds ?? -1) != (duration ?? -1)
        live = isLive
        duration = seconds
        if changed && !quietly {
            report(["durationchange"])
            nowPlaying()
        }
    }

    private func statusChanged() {
        guard loaded else { return }
        let status = player.timeControlStatus
        if pauses.saw(paused: status == .paused, at: Date()) {
            Task { @MainActor [weak self] in
                try? await Task.sleep(nanoseconds: UInt64(PauseWatch.holds * 1_000_000_000))
                self?.pauseHeld()
            }
        }
        switch status {
        case .playing:
            ended = false
            sounded = true
            cause.heard()
            if wanted {
                report(["playing"])
            } else {
                // Playing while this player had it paused: what it does is what the page is told,
                // never a paused player the page can't move while the audio plays on.
                wanted = true
                sounded = true
                cause.cleared()
                report(["play", "playing"])
                nowPlaying()
            }
        case .waitingToPlayAtSpecifiedRate:
            if wanted { report(["waiting"]) }
        case .paused:
            // Judged once it has held (pauseHeld): AVPlayer passes through paused by itself.
            break
        @unknown default:
            break
        }
    }

    /*
      Paused by nobody here: the system took the audio (a call, another app, headphones out), or it
      ended (reachedEnd says so itself). Only a pause that has held (PauseWatch) of an item that can
      play: told to play before its item is there, AVPlayer reports paused (its rate 0) for a moment
      by itself, then waits and plays. Taken for the system's pause, the page was told "pause" (its
      play refused: "interrupted by a pause") while the audio played on, and with no reports for a
      paused player the page's time stood still (one app, 2026-12-19). Paused here for real, so the
      player can't play on behind what the page was told.
    */
    private func pauseHeld() {
        guard loaded, wanted, !ended, player.timeControlStatus == .paused, pauses.held(at: Date()),
              let item, item.status == .readyToPlay
        else { return }
        wanted = false
        // When it stopped, not when that was believed: hours later, where iOS suspended the app between.
        if sounded { stopped = pauses.since }
        cause.stopped(rateNote == "AudioSessionInterrupted" ? "interruption" : "system", rateNote, at: pauses.since ?? Date())
        player.pause()
        report(["pause"])
        nowPlaying()
    }

    private func reachedEnd(_ item: AVPlayerItem) {
        guard self.item === item else { return }
        ended = true
        wanted = false
        cause.stopped("end", at: Date())
        report(["timeupdate", "pause", "ended"])
        nowPlaying()
    }

    /// The media service has gone from under this item. iOS says when it is back, and the player is made
    /// again then (`remake`), which nothing the page did could do. Where nothing says so within a few
    /// seconds (or ever: a Mac has no such word), it is an error like any other.
    private func awaitService(_ item: AVPlayerItem, _ error: Error?) {
        #if os(iOS)
        let patience: UInt64 = 5_000_000_000
        #else
        let patience: UInt64 = 0
        #endif
        let message = error?.localizedDescription ?? "The audio could not be played."
        Task { @MainActor [weak self] in
            if patience > 0 { try? await Task.sleep(nanoseconds: patience) }
            guard let self, self.item === item, self.failure == nil else { return }
            self.fail(2, message)
        }
    }

    /// AVError.mediaServicesWereReset, by any way an item says it; macOS has no name for it.
    nonisolated static func serviceGone(_ error: Error?) -> Bool {
        guard let error = error as NSError? else { return false }
        if error.domain == AVFoundationErrorDomain, error.code == -11819 { return true }
        return serviceGone(error.userInfo[NSUnderlyingErrorKey] as? Error)
    }

    func fail(_ code: Int, _ message: String) {
        failure = ["code": code, "message": message]
        if wanted { cause.stopped("error", message, at: Date()) }
        wanted = false
        player.pause()
        report(["error"])
        nowPlaying()
    }

    private func tick() {
        guard loaded, wanted, !seeking, player.timeControlStatus == .playing else { return }
        #if os(iOS)
        if UIApplication.shared.applicationState == .background, Date().timeIntervalSince(lastTick) < 1 { return }
        #endif
        lastTick = Date()
        report(["timeupdate"])
    }

    private func report(_ events: [String]) {
        emit("playback", ["events": events, "state": state()])
    }

    /*
      Speech (backgroundAudio: 'speech': a podcast, an audiobook): the session's spoken-audio mode,
      so the system pauses it for a short spoken prompt (Siri, directions) and resumes it after,
      where it would play music on quieter (the owner, 2026-12-08: Siri dipped the volume of an
      episode; Apple's own podcast player pauses).
    */
    var speech = false {
        didSet {
            #if os(iOS)
            if speech != oldValue { active = false }
            #endif
        }
    }
    #if os(iOS)
    private var active = false
    #endif
    // The app's audio session, for playback: ours, not WebKit's, which is the point. Activated on
    // the first play and kept through pauses, as Apple asks of an app that wants to stay the one
    // the system resumes.
    private func activate() {
        #if os(iOS)
        guard !active else { return }
        let session = AVAudioSession.sharedInstance()
        try? session.setCategory(.playback, mode: speech ? .spokenAudio : .default)
        active = (try? session.setActive(true)) != nil
        #endif
    }

    private func nowPlaying() {
        NowPlaying.shared.times(position: position(), duration: duration, rate: Double(rate), playing: wanted)
    }

    // An error as an audio element's code: 2 the network, 3 decoding, 4 the source.
    nonisolated static func code(_ error: Error?) -> Int {
        guard let error = error as NSError? else { return 4 }
        let underlying = error.userInfo[NSUnderlyingErrorKey] as? NSError
        if error.domain == NSURLErrorDomain || underlying?.domain == NSURLErrorDomain { return 2 }
        if error.domain == AVFoundationErrorDomain, error.code == AVError.decodeFailed.rawValue { return 3 }
        return 4
    }

    /*
      Where an address lands, each redirect held to the network as a download's are (Hops, in
      Core.swift), before AVPlayer is given it: AVPlayer follows redirects by itself, unasked.
      Only the answer's headers are waited for (a range of two bytes asked; a host that ignores
      it is cut off at its headers). Needed only where the network allows less than all of https.
    */
    nonisolated static func landing(_ url: URL, entries: [String], cleartext: Bool) async -> Result<URL, PlaybackFailure> {
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 30)
        request.setValue("bytes=0-1", forHTTPHeaderField: "Range")
        let hops = Hops(entries: entries, cleartext: cleartext)
        do {
            let (bytes, response) = try await URLSession.shared.bytes(for: request, delegate: hops)
            bytes.task.cancel()
            if let refused = hops.refused {
                return .failure(PlaybackFailure(code: 4, message: "It redirected to \(refused), which the config's network does not allow."))
            }
            let landed = response.url ?? url
            guard Hops.allowed(landed, entries: entries, cleartext: cleartext) else {
                return .failure(PlaybackFailure(code: 4, message: "It redirected to \(landed.absoluteString), which the config's network does not allow."))
            }
            return .success(landed)
        } catch {
            if let refused = hops.refused {
                return .failure(PlaybackFailure(code: 4, message: "It redirected to \(refused), which the config's network does not allow."))
            }
            return .failure(PlaybackFailure(code: 2, message: error.localizedDescription))
        }
    }
}

struct PlaybackFailure: Error, Sendable {
    let code: Int
    let message: String
}

/// How long AVPlayer has been paused, so a pause is the system's only once it holds: AVPlayer
/// told to play before its item is there reports paused for some 50 ms by itself, then waiting
/// (measured 2026-12-19), where the system's pause stays.
struct PauseWatch {
    static let holds: TimeInterval = 0.5
    private(set) var since: Date?

    /// A status seen; true when it has just become paused (look again in `holds`).
    mutating func saw(paused: Bool, at now: Date) -> Bool {
        guard paused else {
            since = nil
            return false
        }
        if since != nil { return false }
        since = now
        return true
    }

    /// Paused, without a break, for `holds` by `now`.
    func held(at now: Date) -> Bool {
        guard let since else { return false }
        return now.timeIntervalSince(since) >= PauseWatch.holds - 0.01
    }
}
