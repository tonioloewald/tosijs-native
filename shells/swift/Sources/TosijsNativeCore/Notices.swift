// Local notifications and their permission, for `notifications.*` and
// `permissions.*("notifications")` in src/bridge.tjs. UserNotifications only, so this can
// live in the shared core.
//
// A tap can start the app, long before any page exists, so taps wait in `opened` until the
// page asks (`notifications.opened`). The delegate has to be in place before the app
// finishes launching, or that first tap is lost: each app calls `installNotices()` at start.

import Foundation
import UserNotifications

/// Call before the app finishes launching.
@MainActor
public func installNotices() {
    Notices.shared.install()
}

@MainActor
final class Notices: NSObject, UNUserNotificationCenterDelegate {
    static let shared = Notices()
    private var opened: [String] = []
    var emit: (String, [String: Any]) -> Void = { _, _ in }

    // UNUserNotificationCenter.current() raises an exception in a process with no bundle id
    // (the bare debug binary `bun run contract:swift` launches): no notifications there.
    private var center: UNUserNotificationCenter? {
        Bundle.main.bundleIdentifier == nil ? nil : UNUserNotificationCenter.current()
    }

    var available: Bool { center != nil }

    func install() {
        center?.delegate = self
    }

    // In the foreground, show it as usual: the game decides what a notification is for.
    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter, willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        completionHandler([.banner, .list, .sound])
    }

    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        let id = response.notification.request.identifier
        if response.actionIdentifier == UNNotificationDefaultActionIdentifier {
            Task { @MainActor in self.wasOpened(id) }
        }
        completionHandler()
    }

    // The player opened the app through this notification.
    func wasOpened(_ id: String) {
        opened.append(id)
        emit("notification", ["id": id])
    }

    // What the page has not been told about yet; asking empties the list.
    func takeOpened() -> [String] {
        defer { opened = [] }
        return opened
    }

    func state() async -> String {
        guard let center else { return "unavailable" }
        switch await center.notificationSettings().authorizationStatus {
        case .notDetermined: return "prompt"
        case .denied: return "denied"
        case .authorized, .provisional: return "granted"
        #if os(iOS)
        case .ephemeral: return "granted"
        #endif
        @unknown default: return "unavailable"
        }
    }

    // Asks the player, if they have not been asked. `quietly` is for a run with nobody
    // there: provisional authorization is given with no prompt (and delivers quietly).
    func request(quietly: Bool) async -> String {
        guard let center else { return "unavailable" }
        if await state() == "prompt" {
            var options: UNAuthorizationOptions = [.alert, .sound, .badge]
            if quietly { options = [.alert, .sound, .provisional] }
            _ = try? await center.requestAuthorization(options: options)
        }
        return await state()
    }

    // "scheduled", or "denied" when the player has not allowed notifications. (Left to
    // itself iOS accepts the request and silently never shows it, and macOS throws.)
    func schedule(id: String, title: String, body: String, at: Double) async throws -> String {
        guard let center else { return "unavailable" }
        guard await state() == "granted" else { return "denied" }
        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        content.sound = .default
        // An interval of zero or less raises an exception: at least a second from now.
        let seconds = max(1, at / 1000 - Date().timeIntervalSince1970)
        let trigger = UNTimeIntervalNotificationTrigger(timeInterval: seconds, repeats: false)
        // Adding a request with an id that is pending replaces it.
        try await center.add(UNNotificationRequest(identifier: id, content: content, trigger: trigger))
        return "scheduled"
    }

    func cancel(_ id: String) {
        center?.removePendingNotificationRequests(withIdentifiers: [id])
    }

    func pending() async -> [String] {
        guard let center else { return [] }
        return await center.pendingNotificationRequests().map(\.identifier).sorted()
    }

    #if DEBUG
    // A fresh state for the contract suite: only its own notifications go.
    func removeContractNotices() async {
        let ids = await pending().filter { $0.hasPrefix("contract-") }
        center?.removePendingNotificationRequests(withIdentifiers: ids)
        opened = []
    }
    #endif
}
