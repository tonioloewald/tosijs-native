// Background spike, iOS: periodic background work (BGTaskScheduler, a silent push) that ends
// in the PAGE running, and audio the page plays while the app is in the background.
//
// Options come from launch arguments (-key value) or Documents/config.json (a launch by the
// system has no arguments):
//   run NAME            log file Documents/NAME.log (appended)
//   server URL          the test server the page fetches from (http://127.0.0.1:8747)
//   submitOn launch|background|never   when the task requests are submitted (background)
//   earliest S          earliestBeginDate, seconds from the submit (none)
//   taskMode hold|eval|long|long-eval|native   what the task handler does (hold):
//                       hold: callAsyncJavaScript awaiting the page's task (the pause hold)
//                       eval: evaluateJavaScript, the page calls back when it is done
//                       long: the hold, around work that never ends (to meet the expiry)
//                       native: no page at all, URLSession (the baseline)
//   headless detached|window   with no scene: the web view alone, or in a window with no scene
//   inactivePolicy suspend|throttle|none   WKPreferences.inactiveSchedulingPolicy
//   resubmit 1          the handler submits the next request, as a periodic task must
//   session none|playback|playback-active|ambient   what the APP does to its AVAudioSession
//   autoplay none|audio|webaudio|both   what the page starts by itself when it loads
//   onEnded none|loop|next   what the page does when a track ends (next: fetch, then play)
//   userAction gesture  leave WebKit's "needs a tap to play" default on
//   bgtaskOnBackground 1   beginBackgroundTask in didEnterBackground (to compare)
//
// Commands arrive as Darwin notifications, so the host can drive the app with no UI:
//   xcrun simctl spawn <udid> notifyutil -p net.tosijs.spike.background.cmd.<name>
// (see `command` below). A suspended app does not receive them until it runs again.

import AVFoundation
import BackgroundTasks
import MediaPlayer
import UIKit
import UserNotifications
import WebKit

let bundleId = "net.tosijs.spike.background"
let refreshId = bundleId + ".refresh"
let processingId = bundleId + ".processing"
let commandPrefix = bundleId + ".cmd."
let commands = [
    "submit-refresh", "submit-processing", "simulate-refresh", "simulate-processing",
    "expire-refresh", "expire-processing", "simulate-refresh-exit", "task", "stop",
    "play", "pause", "resume", "next", "webaudio", "webaudio-suspend", "webaudio-resume",
    "session-playback", "session-ambient", "session-activate", "session-deactivate",
    "native-nowplaying", "native-remote", "dump", "bgtask-begin", "bgtask-end", "kill-web", "lock",
]

final class App: NSObject, UNUserNotificationCenterDelegate {
    static let shared = App()
    var spike: Spike!
    var offscreen: UIWindow?
    var helperWindow: UIWindow?
    var helperView: WKWebView?
    var tasks: [String: BGTask] = [:]
    var evalDone: [String: (Bool, String) -> Void] = [:]
    var sceneConnected = false
    var uiTask = UIBackgroundTaskIdentifier.invalid
    var taskCount = 0
    let started = nowMs()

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

    func sessionInfo() -> [String: Any] {
        let s = AVAudioSession.sharedInstance()
        return [
            "cat": s.category.rawValue.replacingOccurrences(of: "AVAudioSessionCategory", with: ""),
            "other": s.isOtherAudioPlaying, "hint": s.secondaryAudioShouldBeSilencedHint,
        ]
    }

    func nowPlaying() -> [String: Any] {
        let center = MPNowPlayingInfoCenter.default()
        return [
            "title": center.nowPlayingInfo?[MPMediaItemPropertyTitle] as? String ?? NSNull(),
            "keys": center.nowPlayingInfo?.count ?? 0, "state": center.playbackState.rawValue,
        ]
    }

    func start(_ launchOptions: [UIApplication.LaunchOptionsKey: Any]?) {
        let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        try? FileManager.default.createDirectory(at: docs, withIntermediateDirectories: true)
        Options.load(docs.appendingPathComponent("config.json"))
        Log.shared.open(docs.appendingPathComponent((option("run") ?? "background") + ".log").path)
        Log.shared.write("launch", [
            "args": Array(ProcessInfo.processInfo.arguments.dropFirst()),
            "file": Options.file, "state": state(), "remaining": remaining(),
            "launchOptions": (launchOptions ?? [:]).keys.map(\.rawValue),
            "refreshStatus": UIApplication.shared.backgroundRefreshStatus.rawValue,
            "lowPower": ProcessInfo.processInfo.isLowPowerModeEnabled,
            "os": UIDevice.current.systemVersion,
            "modes": Bundle.main.object(forInfoDictionaryKey: "UIBackgroundModes") ?? [],
            "session": sessionInfo(),
        ])
        spike = Spike(root: Bundle.main.resourceURL!.appendingPathComponent("web"))
        spike.onCall = { [weak self] body, reply in self?.called(body, reply) }

        // Launch handlers must be registered before the app finishes launching.
        for id in [refreshId, processingId] {
            let ok = BGTaskScheduler.shared.register(forTaskWithIdentifier: id, using: .main) { [weak self] task in
                self?.handle(task)
            }
            Log.shared.write("bgtask:registered", ["id": id, "ok": ok])
        }

        let session = AVAudioSession.sharedInstance()
        let wanted = option("session") ?? "none"
        do {
            if wanted.hasPrefix("playback") { try session.setCategory(.playback, mode: .default) }
            if wanted == "ambient" { try session.setCategory(.ambient) }
            if wanted == "playback-active" { try session.setActive(true) }
        } catch { Log.shared.write("session:error", ["error": "\(error)"]) }
        Log.shared.write("session:set", ["wanted": wanted].merging(sessionInfo()) { a, _ in a })

        let notifications = UNUserNotificationCenter.current()
        notifications.delegate = self
        notifications.requestAuthorization(options: [.alert, .provisional]) { granted, error in
            Log.shared.write("notifications:auth", ["granted": granted, "error": error.map { "\($0)" } ?? NSNull()])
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
            (UIApplication.backgroundRefreshStatusDidChangeNotification, "backgroundRefreshStatusDidChange"),
            (UIScene.willDeactivateNotification, "scene.willDeactivate"),
            (UIScene.didEnterBackgroundNotification, "scene.didEnterBackground"),
            (UIScene.willEnterForegroundNotification, "scene.willEnterForeground"),
            (UIScene.didActivateNotification, "scene.didActivate"),
            (AVAudioSession.routeChangeNotification, "audio.routeChange"),
            (AVAudioSession.mediaServicesWereLostNotification, "audio.mediaServicesWereLost"),
            (AVAudioSession.mediaServicesWereResetNotification, "audio.mediaServicesWereReset"),
            (AVAudioSession.silenceSecondaryAudioHintNotification, "audio.silenceSecondaryAudioHint"),
        ]
        for (name, label) in names {
            center.addObserver(forName: name, object: nil, queue: nil) { [weak self] _ in self?.notified(label) }
        }
        center.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: nil) { [weak self] note in
            let info = note.userInfo ?? [:]
            Log.shared.write("audio.interruption", [
                "type": info[AVAudioSessionInterruptionTypeKey] ?? NSNull(),
                "options": info[AVAudioSessionInterruptionOptionKey] ?? NSNull(),
                "reason": info[AVAudioSessionInterruptionReasonKey] ?? NSNull(),
                "state": self?.state() ?? "",
            ])
        }
        for name in commands {
            CFNotificationCenterAddObserver(
                CFNotificationCenterGetDarwinNotifyCenter(), nil,
                { _, _, name, _, _ in
                    guard let name = name?.rawValue as String? else { return }
                    DispatchQueue.main.async { App.shared.command(String(name.dropFirst(commandPrefix.count))) }
                }, (commandPrefix + name) as CFString, nil, .deliverImmediately)
        }
        Timer.scheduledTimer(withTimeInterval: 0.5, repeats: true) { [weak self] _ in
            guard let self else { return }
            Log.shared.write("ntick", [
                "state": self.state(), "remaining": self.remaining(), "webPid": self.spike.webPid,
                "session": self.sessionInfo(), "np": self.nowPlaying(), "scene": self.sceneConnected,
            ])
        }
        if option("registerPush") != "0" { UIApplication.shared.registerForRemoteNotifications() }
        if option("submitOn") == "launch" {
            submit("refresh")
            submit("processing")
        }
    }

    func notified(_ label: String) {
        Log.shared.write(label, ["state": state(), "remaining": remaining()])
        if label == "didEnterBackground" {
            if (option("submitOn") ?? "background") == "background" {
                submit("refresh")
                submit("processing")
            }
            if option("bgtaskOnBackground") == "1" { beginUITask() }
        }
    }

    func beginUITask() {
        guard uiTask == .invalid else { return }
        uiTask = UIApplication.shared.beginBackgroundTask(withName: "spike") { [weak self] in
            Log.shared.write("uitask:expired", ["remaining": self?.remaining() ?? 0])
            self?.endUITask()
        }
        Log.shared.write("uitask:begin", ["remaining": remaining(), "valid": uiTask != .invalid])
    }

    func endUITask() {
        guard uiTask != .invalid else { return }
        Log.shared.write("uitask:end", ["remaining": remaining()])
        UIApplication.shared.endBackgroundTask(uiTask)
        uiTask = .invalid
    }

    // ---- BGTaskScheduler -----------------------------------------------------------------

    func submit(_ kind: String) {
        let request: BGTaskRequest
        if kind == "refresh" {
            request = BGAppRefreshTaskRequest(identifier: refreshId)
        } else {
            let processing = BGProcessingTaskRequest(identifier: processingId)
            processing.requiresNetworkConnectivity = true
            processing.requiresExternalPower = false
            request = processing
        }
        if let seconds = Double(option("earliest") ?? "") {
            request.earliestBeginDate = Date(timeIntervalSinceNow: seconds)
        }
        do {
            try BGTaskScheduler.shared.submit(request)
            Log.shared.write("bgtask:submitted", ["kind": kind])
        } catch {
            let ns = error as NSError
            Log.shared.write("bgtask:submit:error", [
                "kind": kind, "domain": ns.domain, "code": ns.code, "error": "\(error)",
            ])
        }
        BGTaskScheduler.shared.getPendingTaskRequests { requests in
            Log.shared.write("bgtask:pending", ["ids": requests.map(\.identifier)])
        }
    }

    /// PRIVATE (development only, as Apple documents for the debugger): ask the scheduler to
    /// launch, or expire, a submitted task now.
    func simulate(_ what: String, _ id: String) {
        let selector = NSSelectorFromString("_simulate\(what)ForTaskWithIdentifier:")
        let scheduler = BGTaskScheduler.shared
        let responds = scheduler.responds(to: selector)
        Log.shared.write("simulate", ["what": what, "id": id, "responds": responds, "state": state()])
        if responds { _ = scheduler.perform(selector, with: id) }
    }

    func handle(_ task: BGTask) {
        let id = task.identifier
        taskCount += 1
        let name = (id == refreshId ? "refresh" : "processing") + "-\(taskCount)"
        let began = nowMs()
        Log.shared.write("bgtask:launch", [
            "id": id, "name": name, "state": state(), "remaining": remaining(),
            "hasWebView": spike.webView != nil, "scene": sceneConnected,
            "sinceLaunch": began - started, "type": "\(type(of: task))",
        ])
        tasks[id] = task
        var finished = false
        let finish = { [weak self] (ok: Bool, why: String) in
            guard !finished else { return }
            finished = true
            Log.shared.write("bgtask:complete", [
                "name": name, "ok": ok, "why": why, "ms": nowMs() - began,
                "remaining": self?.remaining() ?? 0, "state": self?.state() ?? "",
            ])
            task.setTaskCompleted(success: ok)
            self?.tasks[id] = nil
        }
        task.expirationHandler = { [weak self] in
            Log.shared.write("bgtask:expired", [
                "name": name, "ms": nowMs() - began, "remaining": self?.remaining() ?? 0,
            ])
            DispatchQueue.main.async {
                self?.spike.run("window.__stop = true")
                finish(false, "expired")
            }
        }
        if option("resubmit") == "1" { submit(id == refreshId ? "refresh" : "processing") }
        runPageTask(name, finish)
    }

    /// The work every background entry point ends in: the page's task, by `taskMode`.
    func runPageTask(_ name: String, _ done: @escaping (Bool, String) -> Void) {
        let mode = option("taskMode") ?? "hold"
        if mode == "native" {
            let server = option("server") ?? "http://127.0.0.1:8747"
            URLSession.shared.dataTask(with: URL(string: server + "/mail?id=native-\(name)")!) { data, _, error in
                Log.shared.write("native:fetched", ["bytes": data?.count ?? 0, "error": error.map { "\($0)" } ?? NSNull()])
                DispatchQueue.main.async { done(error == nil, "native") }
            }.resume()
            return
        }
        if option("helper") == "window", helperWindow == nil {
            // DOC (ApplicationStateTracker::isWindowAndSceneInBackground): a web view in a
            // window with no scene is "not in the background", and one such view is enough to
            // switch off WebKit's ProcessStateMonitor, which otherwise refuses every hold while
            // the app runs in the background on limited time.
            let helper = WKWebView(frame: CGRect(x: 0, y: 0, width: 1, height: 1))
            let window = UIWindow(frame: helper.frame)
            window.addSubview(helper)
            helperWindow = window
            helperView = helper
            Log.shared.write("helper:window")
        }
        ensureWebView { [weak self] in
            guard let self else { return }
            switch mode {
            case "eval":
                // No call is left pending: the page answers through the bridge when done.
                self.evalDone[name] = done
                self.spike.run(
                    "window.__task('\(name)').then((r) => window.webkit.messageHandlers.call.postMessage({ cmd: 'taskDone', id: '\(name)', r })); 0")
            case "long":
                self.spike.hold("long", "return await window.__taskLong('\(name)')") { _, error in
                    done(error == nil, error ?? "long ended")
                }
            case "long-eval":
                self.evalDone[name] = done
                self.spike.run("window.__taskLong('\(name)'); 0")
            default:
                self.spike.hold("task", "return await window.__task('\(name)')") { value, error in
                    let ok = (value as? String)?.contains("\"ok\":true") ?? false
                    done(ok, error ?? "page answered")
                }
            }
        }
    }

    /// With no scene there is no web view yet: make one, in no window (or in a window that
    /// belongs to no scene), and wait for the page to say it is ready.
    func ensureWebView(_ block: @escaping () -> Void) {
        if spike.webView == nil {
            let headless = option("headless") ?? "detached"
            let t0 = nowMs()
            let webView = spike.makeWebView(frame: CGRect(x: 0, y: 0, width: 320, height: 480))
            if headless == "window" {
                let window = UIWindow(frame: webView.frame)
                let controller = UIViewController()
                controller.view.addSubview(webView)
                window.rootViewController = controller
                window.isHidden = false
                offscreen = window
            }
            Log.shared.write("webview:headless", ["how": headless, "state": state(), "scene": sceneConnected])
            spike.ready { Log.shared.write("webview:headless:ready", ["ms": nowMs() - t0]) }
        }
        spike.ready(block)
    }

    // ---- the page's calls ----------------------------------------------------------------

    func called(_ body: [String: Any], _ reply: @escaping (Any?) -> Void) {
        let cmd = body["cmd"] as? String ?? ""
        switch cmd {
        case "notify":
            let content = UNMutableNotificationContent()
            content.title = body["title"] as? String ?? "?"
            content.body = body["body"] as? String ?? "?"
            // No sound: the Mac stays silent.
            let id = "spike-\(body["id"] as? String ?? "x")"
            let request = UNNotificationRequest(
                identifier: id, content: content,
                trigger: UNTimeIntervalNotificationTrigger(timeInterval: 1, repeats: false))
            let center = UNUserNotificationCenter.current()
            center.add(request) { error in
                center.getNotificationSettings { settings in
                    center.getPendingNotificationRequests { pending in
                        let status = error != nil ? "error" : settings.authorizationStatus == .denied
                            || settings.authorizationStatus == .notDetermined ? "denied" : "scheduled"
                        Log.shared.write("notify", [
                            "id": id, "status": status, "pending": pending.count,
                            "auth": settings.authorizationStatus.rawValue,
                            "error": error.map { "\($0)" } ?? NSNull(),
                        ])
                        DispatchQueue.main.async { reply(["status": status, "pending": pending.count]) }
                    }
                }
            }
        case "taskDone":
            let id = body["id"] as? String ?? ""
            Log.shared.write("taskDone", ["id": id, "r": body["r"] ?? NSNull()])
            evalDone[id]?(true, "page called back")
            evalDone[id] = nil
            reply([:])
        default:
            Log.shared.write("call:unknown", ["cmd": cmd])
            reply([:])
        }
    }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter, willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        Log.shared.write("notification:willPresent", ["id": notification.request.identifier, "state": state()])
        completionHandler([.banner, .list])
    }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        Log.shared.write("notification:opened", ["id": response.notification.request.identifier])
        completionHandler()
    }

    // ---- commands from the host ----------------------------------------------------------

    func command(_ name: String) {
        Log.shared.write("cmd:" + name, ["state": state(), "remaining": remaining()])
        let session = AVAudioSession.sharedInstance()
        switch name {
        case "submit-refresh": submit("refresh")
        case "submit-processing": submit("processing")
        case "simulate-refresh": simulate("Launch", refreshId)
        case "simulate-processing": simulate("Launch", processingId)
        case "expire-refresh": simulate("Expiration", refreshId)
        case "expire-processing": simulate("Expiration", processingId)
        case "simulate-refresh-exit":
            // "The app is not running": ask for the launch, then die before it arrives.
            simulate("Launch", refreshId)
            let delay = Double(option("exitDelay") ?? "0") ?? 0
            if delay <= 0 { exit(0) }
            DispatchQueue.main.asyncAfter(deadline: .now() + delay) { exit(0) }
        case "task":
            taskCount += 1
            runPageTask("cmd-\(taskCount)") { ok, why in Log.shared.write("task:complete", ["ok": ok, "why": why]) }
        case "stop": spike.run("window.__stop = true")
        case "play", "pause", "resume", "next", "webaudio", "webaudio-suspend", "webaudio-resume":
            spike.run("window.__audio('\(name)'); 0")
        case "session-playback":
            do { try session.setCategory(.playback) } catch { Log.shared.write("session:error", ["error": "\(error)"]) }
        case "session-ambient":
            do { try session.setCategory(.ambient) } catch { Log.shared.write("session:error", ["error": "\(error)"]) }
        case "session-activate":
            do { try session.setActive(true) } catch { Log.shared.write("session:error", ["error": "\(error)"]) }
        case "session-deactivate":
            do { try session.setActive(false, options: .notifyOthersOnDeactivation) } catch {
                Log.shared.write("session:error", ["error": "\(error)"])
            }
        case "native-nowplaying":
            // What a shell would do if the page's own media session did not reach the system.
            MPNowPlayingInfoCenter.default().nowPlayingInfo = [
                MPMediaItemPropertyTitle: "Native title", MPMediaItemPropertyArtist: "native",
                MPMediaItemPropertyPlaybackDuration: 12.0,
                MPNowPlayingInfoPropertyElapsedPlaybackTime: 1.0, MPNowPlayingInfoPropertyPlaybackRate: 1.0,
            ]
        case "native-remote":
            let remote = MPRemoteCommandCenter.shared()
            let page = { [weak self] (name: String, script: String) -> MPRemoteCommandHandlerStatus in
                Log.shared.write("native:remote", ["cmd": name, "state": self?.state() ?? ""])
                self?.spike.run(script)
                return .success
            }
            remote.playCommand.addTarget { _ in page("play", "window.__audio('resume'); 0") }
            remote.pauseCommand.addTarget { _ in page("pause", "window.__audio('pause'); 0") }
            remote.nextTrackCommand.addTarget { _ in page("next", "window.__audio('next'); 0") }
            remote.changePlaybackPositionCommand.addTarget { event in
                let time = (event as? MPChangePlaybackPositionCommandEvent)?.positionTime ?? 0
                return page("seek", "document.getElementById('a').currentTime = \(time); 0")
            }
        case "bgtask-begin": beginUITask()
        case "bgtask-end": endUITask()
        case "kill-web":
            // PRIVATE, spike only: what the system does to a page it needs the memory of.
            let selector = NSSelectorFromString("_killWebContentProcessAndResetState")
            if let webView = spike.webView, webView.responds(to: selector) { _ = webView.perform(selector) }
        case "dump":
            BGTaskScheduler.shared.getPendingTaskRequests { requests in
                Log.shared.write("dump", [
                    "pending": requests.map { "\($0.identifier) earliest=\(String(describing: $0.earliestBeginDate))" },
                    "session": self.sessionInfo(), "np": self.nowPlaying(),
                ])
            }
        default: break
        }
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
        let app = App.shared
        app.sceneConnected = true
        // sceneWebView=0: behave as a launch with no scene does (a BGTaskScheduler launch
        // connects none): no window and no web view until the app really comes to the front.
        if option("sceneWebView") == "0", UIApplication.shared.applicationState == .background {
            Log.shared.write("scene.willConnect", ["state": app.state(), "deferred": true])
            return
        }
        attach(scene)
    }

    func attach(_ scene: UIWindowScene) {
        guard window == nil else { return }
        let app = App.shared
        let controller = UIViewController()
        // A web view made for a background launch is the app's web view from then on.
        let adopted = app.spike.webView != nil
        let webView = app.spike.webView ?? app.spike.makeWebView()
        webView.removeFromSuperview()
        app.offscreen = nil
        webView.frame = controller.view.bounds
        webView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        controller.view.addSubview(webView)
        let window = UIWindow(windowScene: scene)
        window.rootViewController = controller
        window.makeKeyAndVisible()
        self.window = window
        Log.shared.write("scene.willConnect", [
            "state": app.state(), "adoptedWebView": adopted, "activation": scene.activationState.rawValue,
        ])
    }

    func sceneWillEnterForeground(_ scene: UIScene) {
        if let scene = scene as? UIWindowScene { attach(scene) }
    }

    func sceneDidDisconnect(_ scene: UIScene) {
        Log.shared.write("scene.didDisconnect")
        App.shared.sceneConnected = false
    }
}

@main
@objc(AppDelegate)
final class AppDelegate: UIResponder, UIApplicationDelegate {
    func application(
        _ application: UIApplication,
        willFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        App.shared.start(launchOptions)
        return true
    }

    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        Log.shared.write("didFinishLaunching", ["state": App.shared.state()])
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        Log.shared.write("push:registered", ["bytes": deviceToken.count])
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: any Error) {
        Log.shared.write("push:register:error", ["error": "\(error)"])
    }

    // The old background fetch (deprecated since iOS 13, still delivered). In the Simulator it
    // is the one way to be woken, or launched, in the background with nobody looking:
    // `xcrun simctl push` with content-available makes SpringBoard run a background fetch
    // (BGTaskScheduler refuses every request there). The app is in the same state as for an
    // app refresh task: running in the background, for a short time, under the system's hold.
    func application(
        _ application: UIApplication,
        performFetchWithCompletionHandler completionHandler: @escaping (UIBackgroundFetchResult) -> Void
    ) {
        let app = App.shared
        let began = nowMs()
        app.taskCount += 1
        Log.shared.write("fetch:received", [
            "state": app.state(), "remaining": app.remaining(), "hasWebView": app.spike.webView != nil,
            "scene": app.sceneConnected, "sinceLaunch": began - app.started,
        ])
        var answered = false
        app.runPageTask("fetch-\(app.taskCount)") { ok, why in
            guard !answered else { return }
            answered = true
            Log.shared.write("fetch:complete", ["ok": ok, "why": why, "ms": nowMs() - began, "remaining": app.remaining()])
            completionHandler(ok ? .newData : .failed)
        }
    }

    // A silent push (content-available): the other way the system starts the app with nobody
    // looking. Needs the remote-notification background mode.
    func application(
        _ application: UIApplication, didReceiveRemoteNotification userInfo: [AnyHashable: Any],
        fetchCompletionHandler completionHandler: @escaping (UIBackgroundFetchResult) -> Void
    ) {
        let app = App.shared
        let began = nowMs()
        app.taskCount += 1
        Log.shared.write("push:received", [
            "state": app.state(), "remaining": app.remaining(), "hasWebView": app.spike.webView != nil,
            "scene": app.sceneConnected, "sinceLaunch": began - app.started,
        ])
        app.runPageTask("push-\(app.taskCount)") { ok, why in
            Log.shared.write("push:complete", ["ok": ok, "why": why, "ms": nowMs() - began, "remaining": app.remaining()])
            completionHandler(ok ? .newData : .failed)
        }
    }
}
