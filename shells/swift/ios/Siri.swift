// "Play … in this app", by voice: SiriKit's play-media intent, handled in the app itself. In an
// app whose config declares `siri` only (bin/ios.ts compiles this file in, with the Siri
// entitlement, NSSiriUsageDescription and INIntentsSupported).
//
// The system may start the app for it with no screen (a phone in a pocket, a car), so the page
// is started with no window if it isn't running (AppPage). Siri gives an app about ten seconds.
// SiriKit rather than App Intents: it takes a name said freely, works from iOS 14, and Apple's
// audio App Intents need iOS 27's SDK.

import Intents
import MediaPlayer
import UIKit

@MainActor
enum Siri {
    static func install() {
        Library.shared.siriPermission = { ask in
            if ask, INPreferences.siriAuthorizationStatus() == .notDetermined {
                _ = await withCheckedContinuation { done in
                    INPreferences.requestSiriAuthorization { @Sendable status in done.resume(returning: status.rawValue) }
                }
                teach()
            }
            switch INPreferences.siriAuthorizationStatus() {
            case .authorized: return "granted"
            case .notDetermined: return "prompt"
            default: return "denied"
            }
        }
        Library.shared.changed.append { teach() }
    }

    // The library's titles, so Siri hears a show's name as a show's name.
    static func teach() {
        guard INPreferences.siriAuthorizationStatus() == .authorized else { return }
        let names = NSOrderedSet(array: Library.shared.names)
        INVocabulary.shared().setVocabularyStrings(names, of: .mediaShowTitle)
    }
}

extension AppDelegate {
    // The system asks the running (or just started) app for what handles an intent.
    @objc(application:handlerForIntent:)
    func application(_ application: UIApplication, handlerFor intent: INIntent) -> Any? {
        intent is INPlayMediaIntent ? PlayMedia() : nil
    }
}

final class PlayMedia: NSObject, INPlayMediaIntentHandling {
    // What it would play, as the page finds it: what Siri then says is playing. A page that can't say
    // (no `look`) leaves the words as they were heard. Siri may have started the app for this.
    func resolveMediaItems(
        for intent: INPlayMediaIntent, with completion: @escaping ([INPlayMediaMediaItemResolutionResult]) -> Void
    ) {
        let name = Self.name(intent)
        let type = intent.mediaSearch?.mediaType ?? .unknown
        let latest = intent.mediaSearch?.sortOrder == .newest
        let answer = UncheckedResolution(completion)
        Task { @MainActor in
            AppPage.needed()
            let found = await Library.shared.ask(name: name, latest: latest, look: true, from: "siri", seconds: 5)
            switch found.status {
            case "found": answer.send(.success(with: INMediaItem(identifier: found.id, title: found.title, type: type, artwork: nil, artist: found.subtitle)))
            case "notFound": answer.send(.unsupported())
            default: answer.send(.success(with: INMediaItem(identifier: nil, title: name, type: type, artwork: nil)))
            }
        }
    }

    private static func name(_ intent: INPlayMediaIntent) -> String? {
        intent.mediaSearch.flatMap { $0.mediaName ?? $0.albumName ?? $0.artistName }
    }

    func handle(intent: INPlayMediaIntent, completion: @escaping (INPlayMediaIntentResponse) -> Void) {
        // What the look found, by its id; else the words.
        let id = intent.mediaItems?.first?.identifier
        let name = id == nil ? Self.name(intent) : nil
        let latest = id == nil && intent.mediaSearch?.sortOrder == .newest
        let answer = UncheckedAnswer(completion)
        Task { @MainActor in
            AppPage.needed()
            let said = await Library.shared.ask(id: id, name: name, latest: latest, from: "siri", seconds: 9)
            answer.send(said.status == "playing" ? .success : .failure)
        }
    }

    private struct UncheckedResolution: @unchecked Sendable {
        let completion: ([INPlayMediaMediaItemResolutionResult]) -> Void
        init(_ completion: @escaping ([INPlayMediaMediaItemResolutionResult]) -> Void) { self.completion = completion }
        func send(_ result: INPlayMediaMediaItemResolutionResult) { completion([result]) }
    }

    // Siri's completion handler, called once, from the main actor.
    private struct UncheckedAnswer: @unchecked Sendable {
        let completion: (INPlayMediaIntentResponse) -> Void
        init(_ completion: @escaping (INPlayMediaIntentResponse) -> Void) { self.completion = completion }
        func send(_ code: INPlayMediaIntentResponseCode) {
            let response = INPlayMediaIntentResponse(code: code, userActivity: nil)
            if code == .success {
                // What the lock screen says, less its picture, which can't be sent to Siri.
                response.nowPlayingInfo = MPNowPlayingInfoCenter.default().nowPlayingInfo?.filter { $0.key != MPMediaItemPropertyArtwork }
            }
            completion(response)
        }
    }
}
