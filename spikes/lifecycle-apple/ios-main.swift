// Lifecycle spike, iOS: logs every UIApplication / UIScene lifecycle notification beside
// what the page in the WKWebView sees, and optionally holds a background task.
//
// Launch arguments (xcrun simctl launch <udid> net.tosijs.spike.lifecycle -key value ...):
//   -mode recommended  the recommended design and nothing else: see notified() below and
//                      "THE RECOMMENDED DESIGN" in web/index.html
//   -run NAME          log file Documents/NAME.log
//   -bgtask hold       begin a background task in didEnterBackground
//   -hold N|flush|expire   end it after N seconds, when the page says flushDone, or never
//                      (until the expiration handler)
//   -flushOn none|visibility|native|asyncjs   what starts the page's fake save flush
//   -flushMs N         how long the flush works: rounds of (bridge round trip + scheme fetch)
//   -flushDelay N      plus an N ms timer per round (0)
//   -taskOn NAME       the notification that begins the background task (didEnterBackground)
//   -asyncOn NAME      the notification that starts the asyncjs flush (didEnterBackground)
//   -asyncDelay S      start the asyncjs flush S seconds after that notification
//   -inactivePolicy suspend|throttle|none   WKPreferences.inactiveSchedulingPolicy
//   -pauseOn NAME      which pushed notification is the page's "pause" (didEnterBackground)
//   -recover none|reload   on webViewWebContentProcessDidTerminate

import UIKit
import WebKit

final class Lifecycle {
    static let shared = Lifecycle()
    var spike: Spike!
    var task = UIBackgroundTaskIdentifier.invalid
    let bgtask = option("bgtask") ?? "none"
    let hold = option("hold") ?? "flush"
    let flushOn = option("flushOn") ?? "none"
    let taskOn = option("taskOn") ?? "didEnterBackground"
    let asyncOn = option("asyncOn") ?? "didEnterBackground"
    var lastPid = 0

    func remaining() -> Double {
        let r = UIApplication.shared.backgroundTimeRemaining
        return r > 1e6 ? -1 : (r * 10).rounded() / 10
    }

    func state() -> String {
        switch UIApplication.shared.applicationState {
        case .active: return "active"
        case .inactive: return "inactive"
        case .background: return "background"
        @unknown default: return "?"
        }
    }

    func start() {
        let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        try? FileManager.default.createDirectory(at: docs, withIntermediateDirectories: true)
        Log.shared.open(docs.appendingPathComponent((option("run") ?? "lifecycle") + ".log").path)
        Log.shared.write("launch", [
            "args": Array(ProcessInfo.processInfo.arguments.dropFirst()),
            "pid": ProcessInfo.processInfo.processIdentifier,
            "os": UIDevice.current.systemVersion,
        ])
        spike = Spike(root: Bundle.main.resourceURL!.appendingPathComponent("web"))
        spike.onFlushDone = { [weak self] reason in
            guard let self else { return }
            if self.hold == "flush" { self.endTask("flushDone") }
        }

        let center = NotificationCenter.default
        let names: [(Notification.Name, String)] = [
            (UIApplication.willResignActiveNotification, "willResignActive"),
            (UIApplication.didEnterBackgroundNotification, "didEnterBackground"),
            (UIApplication.willEnterForegroundNotification, "willEnterForeground"),
            (UIApplication.didBecomeActiveNotification, "didBecomeActive"),
            (UIApplication.willTerminateNotification, "willTerminate"),
            (UIApplication.didReceiveMemoryWarningNotification, "didReceiveMemoryWarning"),
            (UIApplication.protectedDataWillBecomeUnavailableNotification, "protectedDataWillBecomeUnavailable"),
            (UIApplication.protectedDataDidBecomeAvailableNotification, "protectedDataDidBecomeAvailable"),
            (UIScene.willDeactivateNotification, "scene.willDeactivate"),
            (UIScene.didEnterBackgroundNotification, "scene.didEnterBackground"),
            (UIScene.willEnterForegroundNotification, "scene.willEnterForeground"),
            (UIScene.didActivateNotification, "scene.didActivate"),
        ]
        for (name, label) in names {
            center.addObserver(forName: name, object: nil, queue: nil) { [weak self] _ in
                self?.notified(label)
            }
        }
        Timer.scheduledTimer(withTimeInterval: 0.5, repeats: true) { [weak self] _ in
            guard let self else { return }
            let pid = self.spike.webPid
            Log.shared.write("ntick", ["state": self.state(), "remaining": self.remaining(), "webPid": pid])
        }
    }

    func notified(_ label: String) {
        Log.shared.write(label, ["state": state(), "remaining": remaining()])
        guard spike.webView != nil else { return }
        if option("mode") == "recommended" {
            // The whole recommended iOS lifecycle: scene notifications, as WebKit uses.
            if label == "scene.didEnterBackground" {
                beginTask()
                spike.pause { [weak self] _ in self?.endTask("pause settled") }
            }
            if label == "scene.willEnterForeground" {
                spike.resume()
                endTask("foreground")
            }
            return
        }
        if label == taskOn && bgtask == "hold" { beginTask() }
        if label == asyncOn && flushOn == "asyncjs" {
            let start = { [weak self] in
                guard let self else { return }
                self.spike.asyncFlush { [weak self] _ in
                    if self?.hold == "flush" { self?.endTask("asyncjs-reply") }
                }
            }
            // -asyncDelay S: call late, to see whether WebKit still grants its hold.
            if let delay = Double(option("asyncDelay") ?? "") {
                DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: start)
            } else { start() }
        }
        if !label.hasPrefix("scene.") { spike.push(label) }
        if label == "willEnterForeground" { endTask("foreground") }
    }

    func beginTask() {
        guard task == .invalid else { return }
        task = UIApplication.shared.beginBackgroundTask(withName: "tosijs-native pause") { [weak self] in
            Log.shared.write("bgtask:expired", ["remaining": self?.remaining() ?? 0])
            self?.endTask("expired")
        }
        Log.shared.write("bgtask:begin", ["remaining": remaining(), "valid": task != .invalid])
        if let seconds = Double(hold) {
            DispatchQueue.main.asyncAfter(deadline: .now() + seconds) { [weak self] in
                self?.endTask("timer")
            }
        }
    }

    func endTask(_ reason: String) {
        guard task != .invalid else { return }
        Log.shared.write("bgtask:end", ["reason": reason, "remaining": remaining()])
        UIApplication.shared.endBackgroundTask(task)
        task = .invalid
    }
}

@objc(SceneDelegate)
final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(
        _ scene: UIScene, willConnectTo session: UISceneSession,
        options connectionOptions: UIScene.ConnectionOptions
    ) {
        guard let scene = scene as? UIWindowScene else { return }
        let controller = UIViewController()
        let webView = Lifecycle.shared.spike.makeWebView()
        webView.frame = controller.view.bounds
        webView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        controller.view.addSubview(webView)
        let window = UIWindow(windowScene: scene)
        window.rootViewController = controller
        window.makeKeyAndVisible()
        self.window = window
        Log.shared.write("scene.willConnect")
    }
}

@main
@objc(AppDelegate)
final class AppDelegate: UIResponder, UIApplicationDelegate {
    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        Lifecycle.shared.start()
        return true
    }
}
