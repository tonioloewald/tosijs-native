// The Swift shell for iOS and iPadOS: a full-screen window around the same web view as the
// macOS app (TosijsNativeCore, compiled into this app by bin/ios.ts).
//
// Scene-based, because iOS 26 warns that the next release will require it. The classes
// have fixed Objective-C names so Info.plist can name them without the module.

import UIKit

@objc(SceneDelegate)
final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    let bridge = Bridge()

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
    }
}

@main
@objc(AppDelegate)
final class AppDelegate: UIResponder, UIApplicationDelegate {}
