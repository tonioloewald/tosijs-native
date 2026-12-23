// "Play … in this app", by voice: SiriKit's play-media intent, handled in the app itself. In an
// app whose config declares `siri` only (bin/ios.ts compiles this file in, with the Siri
// entitlement, NSSiriUsageDescription and INIntentsSupported).
//
// The system may start the app for it with no screen (a phone in a pocket, a car), so the page
// is started with no window if it isn't running (AppPage). Siri gives an app about ten seconds.
// SiriKit rather than App Intents: it takes a name said freely, works from iOS 14, and Apple's
// audio App Intents need iOS 27's SDK.

import Intents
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
    // What was asked for is taken as it was said: the page knows what it has.
    func resolveMediaItems(
        for intent: INPlayMediaIntent, with completion: @escaping ([INPlayMediaMediaItemResolutionResult]) -> Void
    ) {
        let name = intent.mediaSearch.flatMap { $0.mediaName ?? $0.albumName ?? $0.artistName }
        let item = INMediaItem(identifier: name, title: name, type: intent.mediaSearch?.mediaType ?? .unknown, artwork: nil)
        completion([.success(with: item)])
    }

    func handle(intent: INPlayMediaIntent, completion: @escaping (INPlayMediaIntentResponse) -> Void) {
        let name = intent.mediaItems?.first?.identifier ?? intent.mediaSearch?.mediaName
        let answer = UncheckedAnswer(completion)
        Task { @MainActor in
            AppPage.needed()
            let status = await Library.shared.ask(name: name, from: "siri", seconds: 9)
            answer.send(status == "playing" ? .success : .failure)
        }
    }

    // Siri's completion handler, called once, from the main actor.
    private struct UncheckedAnswer: @unchecked Sendable {
        let completion: (INPlayMediaIntentResponse) -> Void
        init(_ completion: @escaping (INPlayMediaIntentResponse) -> Void) { self.completion = completion }
        func send(_ code: INPlayMediaIntentResponseCode) {
            completion(INPlayMediaIntentResponse(code: code, userActivity: nil))
        }
    }
}
