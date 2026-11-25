// The Swift shell for iOS and iPadOS: a full-screen window around the same web view as the
// macOS app (TosijsNativeCore, compiled into this app by bin/ios.ts), and what only UIKit
// can do (`PhonePlatform`).
//
// Scene-based, because iOS 26 warns that the next release will require it. The classes
// have fixed Objective-C names so Info.plist can name them without the module.

import StoreKit
import UIKit

@MainActor
final class PhonePlatform: Platform {
    weak var window: UIWindow?

    func keepAwake(_ on: Bool) -> Bool {
        UIApplication.shared.isIdleTimerDisabled = on
        return UIApplication.shared.isIdleTimerDisabled
    }

    func open(_ url: URL) async -> Bool {
        await UIApplication.shared.open(url)
    }

    func share(title: String?, items: [Any]) async -> String {
        guard let root = window?.rootViewController, root.presentedViewController == nil else {
            return "unavailable"
        }
        return await withCheckedContinuation { continuation in
            let sheet = UIActivityViewController(activityItems: items, applicationActivities: nil)
            if let title { sheet.setValue(title, forKey: "subject") }
            sheet.completionWithItemsHandler = { _, completed, _, _ in
                continuation.resume(returning: completed ? "shared" : "cancelled")
            }
            // On iPad the sheet is a popover and must be anchored. The page has no source
            // view, so it opens from the middle of the screen with no arrow.
            if let popover = sheet.popoverPresentationController {
                popover.sourceView = root.view
                popover.sourceRect = CGRect(x: root.view.bounds.midX, y: root.view.bounds.midY, width: 0, height: 0)
                popover.permittedArrowDirections = []
            }
            root.present(sheet, animated: true)
        }
    }

    func holdAwake() -> (@MainActor () -> Void)? {
        // iOS suspends a backgrounded app within seconds. A background task keeps the app
        // running (about 30 s at most) while the page pauses. It does not keep the page
        // running: the shell's pending call to the page does that (Bridge.pause).
        var task = UIBackgroundTaskIdentifier.invalid
        let end: @MainActor () -> Void = {
            guard task != .invalid else { return }
            UIApplication.shared.endBackgroundTask(task)
            task = .invalid
        }
        task = UIApplication.shared.beginBackgroundTask(withName: "tosijs-native pause") {
            MainActor.assumeIsolated { end() }
        }
        return task == .invalid ? nil : end
    }

    func purchase(_ product: Product) async throws -> Product.PurchaseResult {
        // The payment sheet goes over the app's scene. visionOS has no other way to buy.
        guard let scene = window?.windowScene else { return try await product.purchase() }
        return try await product.purchase(confirmIn: scene)
    }

    // Every iOS app comes from the App Store, TestFlight or a developer's own build. The
    // prompt shows every time in a developer's build, never in TestFlight, and in the App
    // Store as Apple decides (at most three times a year).
    var reviewable: Bool { true }

    func requestReview() -> Bool {
        guard let scene = window?.windowScene else { return false }
        AppStore.requestReview(in: scene)
        return true
    }
}

@objc(SceneDelegate)
final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    let platform = PhonePlatform()
    lazy var bridge = Bridge(platform: platform)

    func scene(
        _ scene: UIScene, willConnectTo session: UISceneSession,
        options connectionOptions: UIScene.ConnectionOptions
    ) {
        guard let scene = scene as? UIWindowScene else { return }
        let controller = UIViewController()
        let webView = makeWebView(bridge: bridge)
        webView.frame = controller.view.bounds
        webView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        controller.view.addSubview(webView)
        let window = UIWindow(windowScene: scene)
        window.rootViewController = controller
        window.makeKeyAndVisible()
        self.window = window
        platform.window = window
    }

    func sceneDidEnterBackground(_ scene: UIScene) { bridge.pause() }
    func sceneWillEnterForeground(_ scene: UIScene) { bridge.resume() }
}

@main
@objc(AppDelegate)
final class AppDelegate: UIResponder, UIApplicationDelegate {
    func application(
        _ application: UIApplication,
        willFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        // Before the app finishes launching, so a notification that started it is not lost.
        installNotices()
        return true
    }
}
