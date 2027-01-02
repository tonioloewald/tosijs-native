// The Swift shell for iOS and iPadOS: a full-screen window around the same web view as the
// macOS app (TosijsNativeCore, compiled into this app by bin/ios.ts), and what only UIKit
// can do (`PhonePlatform`).
//
// Scene-based, because iOS 26 warns that the next release will require it. The classes
// have fixed Objective-C names so Info.plist can name them without the module.

import BackgroundTasks
import StoreKit
import UIKit
import WebKit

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

    func purchase(_ product: Product, options: Set<Product.PurchaseOption>) async throws -> Product.PurchaseResult {
        // The payment sheet goes over the app's scene. visionOS has no other way to buy.
        guard let scene = window?.windowScene else { return try await product.purchase(options: options) }
        return try await product.purchase(confirmIn: scene, options: options)
    }

    // Apple's sheet over the app: this app's subscriptions, those bought in TestFlight too, which the Apple
    // Account's own page leaves out.
    func manageSubscriptions() async throws -> Bool {
        guard let scene = window?.windowScene else { return false }
        try await AppStore.showManageSubscriptions(in: scene)
        return true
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

    func scheduleTask(every: TimeInterval, network: Bool) -> String {
        Tasks.schedule(every: every)
    }

    func cancelTask() { Tasks.cancel() }
}

// The app's task in the background: one refresh task, which iOS runs when it chooses, or
// never (spikes/background-apple.md). A run goes to the page: the scene's, if the app is
// running, or a page started in a web view in no window (one in a window would be suspended)
// when the system launched the app just for the run. Opening the app cuts a headless run off,
// which a run must allow: if it was overdue, the scene's page runs it as catch-up.
@MainActor
enum Tasks {
    static let identifier = (Bundle.main.bundleIdentifier ?? "net.tosijs.native") + ".task"
    // The interval the page asked for, while the app runs: each run asks for the next.
    static var every: TimeInterval?
    // The scene's bridge while there is one.
    static weak var live: Bridge?
    // The headless page while a run has one, and how to cut its run off.
    static var headless: (bridge: Bridge, view: WKWebView)?
    static var cutOff: (() -> Void)?

    // Registered before the app finishes launching, as iOS requires.
    static func register() {
        BGTaskScheduler.shared.register(forTaskWithIdentifier: identifier, using: .main) { task in
            MainActor.assumeIsolated { run(task) }
        }
    }

    // What the page asks for, in a window or in a run without one.
    static func schedule(every interval: TimeInterval) -> String {
        every = interval
        return submit(by: "page") ? "background" : "foreground"
    }

    static func cancel() {
        every = nil
        note("cancel")
        BGTaskScheduler.shared.cancel(taskRequestWithIdentifier: identifier)
    }

    // The Simulator refuses every request, so a debug build leaves what was asked for, in turn, for
    // bin/tasks-ios.ts to read.
    private static func note(_ by: String) {
        #if DEBUG
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("task-asked.json")
        var asked = (try? Data(contentsOf: file)).flatMap { try? JSONSerialization.jsonObject(with: $0) as? [[String: Any]] } ?? []
        asked.append(["by": by, "every": every ?? NSNull(), "headless": headless != nil])
        try? JSONSerialization.data(withJSONObject: asked).write(to: file)
        #endif
    }

    // Asks for the next run. False where none will come: the player switched background
    // refresh off, or this is the Simulator, which cannot run them.
    @discardableResult
    static func submit(by: String = "shell") -> Bool {
        note(by)
        guard UIApplication.shared.backgroundRefreshStatus == .available else { return false }
        let request = BGAppRefreshTaskRequest(identifier: identifier)
        request.earliestBeginDate = Date().addingTimeInterval(every ?? 15 * 60)
        do {
            try BGTaskScheduler.shared.submit(request)
            return true
        } catch {
            return false
        }
    }

    // The next run, asked for as one begins, whatever its page does. The interval is what a page asked for in
    // this launch or, where none has yet, in an earlier one: the save file's (#6405, #6448).
    static func askForNext(_ bridge: Bridge?) {
        if every == nil { every = bridge?.taskInterval }
        if every != nil { submit() }
    }

    static func run(_ task: BGTask) {
        askForNext(live)
        // At most about once per interval: a run the page did itself counts.
        if let live, live.taskRanRecently { return task.setTaskCompleted(success: true) }
        start(seconds: live == nil ? 20 : 12) { ok in task.setTaskCompleted(success: ok) }
        task.expirationHandler = { MainActor.assumeIsolated { cutOff?() } }
    }

    // A run, with `seconds` for the page to finish it in. A page in a window is cut 15 s
    // before the system's end of a run; a headless one has longer.
    static func start(seconds: TimeInterval, completed: @escaping (Bool) -> Void) {
        var finished = false
        let deadline = Date().addingTimeInterval(seconds)
        func finish(_ ok: Bool) {
            guard !finished else { return }
            finished = true
            cutOff = nil
            if let page = headless {
                page.bridge.abandonRun()
                page.bridge.endPage()
                page.view.stopLoading()
                headless = nil
            } else {
                live?.abandonRun()
            }
            completed(ok)
        }
        cutOff = { finish(false) }
        if let live {
            live.wake(deadline: deadline) { ok in finish(ok) }
        } else {
            let bridge = Bridge(platform: HeadlessPlatform(), headless: true)
            let view = makeWebView(bridge: bridge)
            headless = (bridge, view)
            // The system launched the app for this run: only now is there a save file to read.
            if every == nil { askForNext(bridge) }
            // The page has no handler yet: the run waits in `tasks.due` until it asks.
            bridge.wake(deadline: deadline) { ok in finish(ok) }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + seconds) { finish(false) }
    }
}

// The app's page, when something other than the phone's screen may need it: Siri, or a car with
// the phone locked (an app that declares `library`). It starts with no window if it isn't
// running, a whole page that can play audio, unlike a task's headless one; the phone's scene
// puts the same page in its window when it opens, so nothing loads twice and nothing stops
// playing. In any other app the scene makes its own page, as before.
@MainActor
enum AppPage {
    struct Page {
        let platform: PhonePlatform
        let bridge: Bridge
        let view: WKWebView
    }
    static var live: Page?

    static func needed() {
        guard live == nil else { return }
        // A page started headless for a task gives way: one page, and one shell, at a time.
        Tasks.cutOff?()
        let platform = PhonePlatform()
        let bridge = Bridge(platform: platform)
        Tasks.live = bridge
        let view = makeWebView(bridge: bridge)
        // Laid out as the phone's screen will have it, so opening the phone shows a page, not one
        // being laid out from nothing.
        view.frame = UIScreen.main.bounds
        live = Page(platform: platform, bridge: bridge, view: view)
    }
}

// What a page with no window can do: run, and nothing that needs the player.
@MainActor
final class HeadlessPlatform: Platform {
    func keepAwake(_ on: Bool) -> Bool { false }
    func open(_ url: URL) async -> Bool { false }
    func share(title: String?, items: [Any]) async -> String { "unavailable" }
    func holdAwake() -> (@MainActor () -> Void)? { nil }
    func purchase(_ product: Product, options: Set<Product.PurchaseOption>) async throws -> Product.PurchaseResult {
        // Nobody is there to say yes: the store's sheet has no window, and a run may not buy (as on Android).
        throw BridgeError(message: "a page with no window cannot buy")
    }
    func manageSubscriptions() async throws -> Bool { false }
    var reviewable: Bool { false }
    func requestReview() -> Bool { false }
    func scheduleTask(every: TimeInterval, network: Bool) -> String {
        Tasks.schedule(every: every)
    }
    func cancelTask() { Tasks.cancel() }
}

@objc(SceneDelegate)
final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    // This scene's own page, or the one Siri or a car started, taken over as it attaches.
    private(set) var platform = AppPage.live?.platform ?? PhonePlatform()
    private(set) lazy var bridge = AppPage.live?.bridge ?? Bridge(platform: platform)
    private var controller: UIViewController?
    // Held here as well as by its window: for an element's full screen WebKit takes the view out of the
    // window, and with nothing else holding it, it was gone by the end of the animation, and the app
    // with it (#6379).
    private var webView: WKWebView?
    private var attached = false

    func scene(
        _ scene: UIScene, willConnectTo session: UISceneSession,
        options connectionOptions: UIScene.ConnectionOptions
    ) {
        guard let scene = scene as? UIWindowScene else { return }
        let controller = UIViewController()
        self.controller = controller
        let window = UIWindow(windowScene: scene)
        window.rootViewController = controller
        window.makeKeyAndVisible()
        self.window = window
        platform.window = window
        // A scene can connect while the app is in the background (the system launched it for
        // a task run, or for Siri or a car): the scene's page waits for the player to open the
        // app, a task's run meanwhile gets a headless page (one in a window would be suspended,
        // in an app without background audio), and Siri or a car the app's own (AppPage).
        if UIApplication.shared.applicationState != .background { attach() }
        // A Universal Link that launched the app: kept for the page to ask for once.
        for activity in connectionOptions.userActivities { openLink(activity) }
    }

    // A Universal Link opened while the app runs (or, before the page has loaded, the one that
    // launched it). The shell takes it only if the config's appLinks claim it (Bridge.appLink).
    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        openLink(userActivity)
    }

    private func openLink(_ activity: NSUserActivity) {
        guard activity.activityType == NSUserActivityTypeBrowsingWeb, let url = activity.webpageURL else { return }
        bridge.appLink(url)
    }

    // The scene's page. A page started headless for a task gives way first: one page, and
    // one shell, at a time.
    private func attach() {
        guard !attached, let controller else { return }
        attached = true
        if let page = AppPage.live {
            platform = page.platform
            bridge = page.bridge
            platform.window = window
        }
        Tasks.cutOff?()
        Tasks.live = bridge
        // The window's safe area, known once it is visible, for the page's first frame.
        let insets = window?.safeAreaInsets ?? .zero
        let webView = AppPage.live?.view
            ?? makeWebView(bridge: bridge, safeArea: [insets.top, insets.right, insets.bottom, insets.left].map(Double.init))
        if declaresLibrary() { AppPage.live = .init(platform: platform, bridge: bridge, view: webView) }
        self.webView = webView
        webView.frame = controller.view.bounds
        webView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        controller.view.addSubview(webView)
        // A tap on the status bar reaches the page, which scrolls itself (TopTap.swift).
        TopTap.shared = TopTap(view: controller.view, webView: webView) { [weak bridge] in
            bridge?.emit("scroll.top", [:])
        }
    }

    func sceneDidEnterBackground(_ scene: UIScene) { bridge.pause() }
    func sceneDidDisconnect(_ scene: UIScene) {
        // A page that Siri or a car may need stays, with no window.
        guard attached, AppPage.live?.bridge !== bridge else { return }
        bridge.windowGone()
    }
    func sceneWillEnterForeground(_ scene: UIScene) {
        attach()
        bridge.resume()
    }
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
        #if TOSIJS_SIRI
        Siri.install()
        #endif
        if declaresTasks() { Tasks.register() }
        if declaresTasks() || declaresLibrary() {
            #if DEBUG
            // The Simulator cannot run a refresh task. A silent push (`simctl push`) launches
            // the app in the background the same way, so a debug build takes one as a run
            // (bin/tasks-ios.ts). Never in a release build.
            application.registerForRemoteNotifications()
            #endif
        }
        return true
    }

    #if DEBUG
    // The Simulator delivers a silent push as an old-style background fetch (or, sometimes,
    // as a remote notification): either is taken as a run, in a debug build only.
    func application(
        _ application: UIApplication, didReceiveRemoteNotification userInfo: [AnyHashable: Any],
        fetchCompletionHandler completionHandler: @escaping (UIBackgroundFetchResult) -> Void
    ) {
        debugRun(completionHandler)
    }

    func application(
        _ application: UIApplication,
        performFetchWithCompletionHandler completionHandler: @escaping (UIBackgroundFetchResult) -> Void
    ) {
        debugRun(completionHandler)
    }

    // Something asked for with no screen, as Siri or a car asks it (bin/library-ios.ts, which
    // leaves it in a file: a push delivered as a fetch carries nothing): how it ended, and how long
    // the answer took, for the script to read.
    private static var asked: [String: Any]? {
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("library-ask.json")
        defer { try? FileManager.default.removeItem(at: file) }
        return (try? Data(contentsOf: file)).flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
    }

    private func debugAsk(_ ask: [String: Any], _ completionHandler: @escaping (UIBackgroundFetchResult) -> Void) {
        let began = Date()
        let cold = AppPage.live == nil
        AppPage.needed()
        Task {
            let answer = await Library.shared.ask(
                id: ask["id"] as? String, name: ask["name"] as? String, latest: ask["latest"] as? Bool ?? false,
                look: ask["look"] as? Bool ?? false, from: "siri", seconds: 9)
            let said: [String: Any] = ["status": answer.status, "id": answer.id ?? NSNull(), "title": answer.title ?? NSNull(), "subtitle": answer.subtitle ?? NSNull(), "ms": Int(Date().timeIntervalSince(began) * 1000), "cold": cold]
            let file = FileManager.default.temporaryDirectory.appendingPathComponent("library-asked.json")
            try? JSONSerialization.data(withJSONObject: said).write(to: file)
            completionHandler(.newData)
        }
    }

    private func debugRun(_ completionHandler: @escaping (UIBackgroundFetchResult) -> Void) {
        if declaresLibrary(), let ask = Self.asked { return debugAsk(ask, completionHandler) }
        guard declaresTasks() else { return completionHandler(.noData) }
        Tasks.askForNext(Tasks.live)
        Tasks.start(seconds: Tasks.live == nil ? 20 : 12) { ok in completionHandler(ok ? .newData : .failed) }
    }
    #endif
}
