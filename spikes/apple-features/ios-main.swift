// The iOS / iPadOS app: the window, and the UIKit half of each feature (IOSPlatform).

import UIKit
import WebKit

@MainActor
final class IOSPlatform: Platform {
    weak var presenter: UIViewController?

    func share(items: [Any], anchor: CGRect?, from webView: WKWebView, options: [String: Any]) async
        -> ShareResult
    {
        guard let presenter else { return ShareResult("unknown", why: "no view controller") }
        return await withCheckedContinuation { continuation in
            let sheet = UIActivityViewController(activityItems: items, applicationActivities: nil)
            // "Save Image" crashes the app when Info.plist has no NSPhotoLibraryAddUsageDescription.
            if options["debugAllowSave"] == nil,
                Bundle.main.object(forInfoDictionaryKey: "NSPhotoLibraryAddUsageDescription") == nil
            {
                sheet.excludedActivityTypes = [.saveToCameraRoll]
            }
            sheet.completionWithItemsHandler = { activity, completed, _, error in
                spikeLog(
                    "NATIVE share completion activity=\(activity?.rawValue ?? "nil") completed=\(completed) error=\(String(describing: error))")
                continuation.resume(
                    returning: ShareResult(completed ? "completed" : "cancelled", activity: activity?.rawValue))
            }
            let popover = sheet.popoverPresentationController
            spikeLog(
                "NATIVE share idiom=\(UIDevice.current.userInterfaceIdiom.rawValue) popoverController=\(popover != nil) "
                    + "modalStyle=\(sheet.modalPresentationStyle.rawValue)")
            // iPad: the sheet is a popover and needs an anchor. A page has no source view,
            // so anchor to the web view at the rect the page gave (CSS px are points here),
            // or at its centre with no arrow.
            if options["debugNoAnchor"] == nil, let popover {
                popover.sourceView = webView
                if let anchor {
                    popover.sourceRect = anchor
                } else {
                    popover.sourceRect = CGRect(x: webView.bounds.midX, y: webView.bounds.midY, width: 0, height: 0)
                    popover.permittedArrowDirections = []
                }
            }
            presenter.present(sheet, animated: true)
        }
    }

    func open(_ url: URL) async -> Bool {
        await UIApplication.shared.open(url)
    }

    func setKeepAwake(_ on: Bool, mode: String) -> Bool {
        UIApplication.shared.isIdleTimerDisabled = on
        return UIApplication.shared.isIdleTimerDisabled
    }

    func keepAwake() -> Bool {
        UIApplication.shared.isIdleTimerDisabled
    }

    func haptic(_ style: String) -> Bool {
        let styles: [String: UIImpactFeedbackGenerator.FeedbackStyle] = [
            "light": .light, "medium": .medium, "heavy": .heavy, "soft": .soft, "rigid": .rigid,
        ]
        guard let style = styles[style] else { return false }
        let generator = UIImpactFeedbackGenerator(style: style)
        generator.prepare()
        generator.impactOccurred()
        return true
    }

    func debug(_ what: String, _ args: [String: Any]) async -> [String: Any] {
        switch what {
        case "presented":
            let presented = presenter?.presentedViewController
            return [
                "class": presented.map { String(describing: type(of: $0)) } ?? NSNull(),
                "style": presented?.modalPresentationStyle.rawValue ?? -1,
                "popoverSourceView": presented?.popoverPresentationController?.sourceView
                    .map { String(describing: type(of: $0)) } ?? NSNull(),
                "idiom": UIDevice.current.userInterfaceIdiom.rawValue,
            ]
        case "dismiss":
            guard let presented = presenter?.presentedViewController else { return ["dismissed": false] }
            await withCheckedContinuation { done in presented.dismiss(animated: true) { done.resume() } }
            return ["dismissed": true]
        case "state":
            return ["applicationState": UIApplication.shared.applicationState.rawValue]
        default:
            return ["unknown": what]
        }
    }
}

@objc(SceneDelegate)
final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    let platform = IOSPlatform()
    lazy var bridge = Bridge(platform: platform)

    func scene(
        _ scene: UIScene, willConnectTo session: UISceneSession,
        options connectionOptions: UIScene.ConnectionOptions
    ) {
        guard let scene = scene as? UIWindowScene else { return }
        // A cold launch from a tap also carries the response here.
        spikeLog(
            "NATIVE scene willConnect notificationResponse=\(connectionOptions.notificationResponse?.notification.request.identifier ?? "nil")")
        let controller = UIViewController()
        platform.presenter = controller
        let webView = makeWebView(bridge: bridge)
        webView.frame = controller.view.bounds
        webView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        controller.view.addSubview(webView)
        let window = UIWindow(windowScene: scene)
        window.rootViewController = controller
        window.makeKeyAndVisible()
        self.window = window
    }
}

@main
@objc(AppDelegate)
final class AppDelegate: UIResponder, UIApplicationDelegate {
    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        spikeLog("NATIVE didFinishLaunching")
        // Before launch finishes, so a tap that launched the app reaches didReceive.
        Notifications.shared.install()
        return true
    }
}
