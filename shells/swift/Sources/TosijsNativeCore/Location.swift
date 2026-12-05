// Location (`location.*` in src/bridge.tjs) on Apple platforms, through CoreLocation: the
// web view's own geolocation cannot be gated per request before OS 27, and on macOS 26 it is
// always refused (spikes/permissions.md, finding 3).
//
// Nothing here asks the player except `request()`. A watch keeps every fix in a file beside
// the save file, in order, and nudges the page with a `location` event; the page takes them
// (`take()`), which empties the file. So a page that WebKit paused in the background, or an
// app the system ended, loses no fix and is given none twice.
//
// A background watch is iOS's background location updates: the `location` background mode
// (written by bin/ios.ts only for `background: true`), `allowsBackgroundLocationUpdates`,
// the location indicator, and a CLBackgroundActivitySession. Starting it needs only "while
// using the app", because the player starts it with the app in front.
//
// An app whose config does not declare location is built without any of this
// (TOSIJS_WITHOUT_LOCATION, bin/ios.ts): the App Store reads the binary, and asks for a reason
// to use location from an app that has CoreLocation's request in it, even unused.

#if !TOSIJS_WITHOUT_LOCATION
import CoreLocation
import Foundation

@MainActor
final class Location: NSObject, CLLocationManagerDelegate {
    static let shared = Location()
    var emit: (String, [String: Any]) -> Void = { _, _ in }

    private let manager = CLLocationManager()
    private var declared = false
    private var background = false
    private var approximate = false
    private var kept: URL?
    private(set) var watching = false
    private var asking: [CheckedContinuation<Void, Never>] = []
    private var waiting: [(CLLocation?) -> Void] = []
    #if os(iOS)
    private var session: AnyObject?
    #endif

    override init() {
        super.init()
        manager.delegate = self
    }

    // What the config declares ({ reason, background, approximate }, or nothing), and where
    // the fixes are kept.
    func configure(_ options: Any?, keptIn file: URL) {
        let declaration = options as? [String: Any]
        if declared, declaration == nil { stop() }
        declared = declaration != nil
        background = declaration?["background"] as? Bool ?? false
        approximate = declaration?["approximate"] as? Bool ?? false
        kept = file
    }

    // The build wrote the reason the player is shown: without it, asking does nothing.
    var available: Bool {
        guard declared else { return false }
        let info = Bundle.main.infoDictionary ?? [:]
        return info["NSLocationWhenInUseUsageDescription"] != nil || info["NSLocationUsageDescription"] != nil
    }

    // Background updates need the mode in the build; setting them without it is a crash.
    private var backgroundMode: Bool {
        #if os(iOS)
        let modes = Bundle.main.object(forInfoDictionaryKey: "UIBackgroundModes") as? [String] ?? []
        return modes.contains("location")
        #else
        return false
        #endif
    }

    func state() -> String {
        switch manager.authorizationStatus {
        case .notDetermined: return "prompt"
        case .denied, .restricted: return "denied"
        default: return "granted"
        }
    }

    // Asks the player, if the system still lets the app ask.
    func request() async -> String {
        if manager.authorizationStatus == .notDetermined {
            await withCheckedContinuation { done in
                asking.append(done)
                manager.requestWhenInUseAuthorization()
            }
        }
        return state()
    }

    // Where the device is now: a fix, or nil when not allowed, off, or nothing within 15 s.
    func current() async -> [String: Any]? {
        guard state() == "granted" else { return nil }
        // A watch is already getting fixes: a recent one is the answer, else the next.
        if watching, let last = manager.location, last.horizontalAccuracy >= 0,
           -last.timestamp.timeIntervalSinceNow < 30 {
            return fix(last)
        }
        let found: CLLocation? = await withCheckedContinuation { done in
            let answer = Once(done)
            waiting.append { answer.resume($0) }
            prepare()
            if !watching { manager.requestLocation() }
            Task { @MainActor in
                try? await Task.sleep(for: .seconds(15))
                answer.resume(nil)
            }
        }
        return found.map(fix)
    }

    // Starts recording. Answers background, foreground, denied, or off when Location Services
    // are switched off (iOS reports that as denied, which would send the player to the app's
    // permission instead of the switch). Asked off the main thread, as Core Location wants.
    func watch(distance: Double) async -> String {
        guard state() == "granted" else {
            let on = await Task.detached { CLLocationManager.locationServicesEnabled() }.value
            return on ? "denied" : "off"
        }
        prepare()
        manager.distanceFilter = distance > 0 ? distance : kCLDistanceFilterNone
        #if os(iOS)
        if background, backgroundMode {
            manager.allowsBackgroundLocationUpdates = true
            manager.showsBackgroundLocationIndicator = true
            manager.pausesLocationUpdatesAutomatically = false
            if session == nil { session = CLBackgroundActivitySession() }
        }
        #endif
        manager.startUpdatingLocation()
        watching = true
        #if os(iOS)
        return background && backgroundMode ? "background" : "foreground"
        #else
        // A Mac app keeps running when the player switches to another one.
        return background ? "background" : "foreground"
        #endif
    }

    func stop() {
        manager.stopUpdatingLocation()
        watching = false
        #if os(iOS)
        manager.allowsBackgroundLocationUpdates = false
        (session as? CLBackgroundActivitySession)?.invalidate()
        session = nil
        #endif
    }

    private func prepare() {
        manager.desiredAccuracy = approximate ? kCLLocationAccuracyReduced : kCLLocationAccuracyBest
    }

    // The fixes kept since the page last asked, oldest first; asking empties the file.
    func take() -> [[String: Any]] {
        guard let kept, let text = try? String(contentsOf: kept, encoding: .utf8) else { return [] }
        try? FileManager.default.removeItem(at: kept)
        return text.split(separator: "\n").compactMap {
            (try? JSONSerialization.jsonObject(with: Data($0.utf8))) as? [String: Any]
        }
    }

    // Appends fixes to the file and tells the page. Also what `debug.location` does, as the
    // system's location service would.
    func keep(_ fixes: [[String: Any]]) {
        guard let kept, !fixes.isEmpty else { return }
        let lines = fixes.compactMap { fix -> Data? in
            guard var line = try? JSONSerialization.data(withJSONObject: fix) else { return nil }
            line.append(0x0A)
            return line
        }
        try? FileManager.default.createDirectory(
            at: kept.deletingLastPathComponent(), withIntermediateDirectories: true)
        if let handle = try? FileHandle(forWritingTo: kept) {
            handle.seekToEndOfFile()
            for line in lines { handle.write(line) }
            try? handle.close()
        } else {
            try? lines.reduce(Data(), +).write(to: kept)
        }
        emit("location", [:])
    }

    func reset() {
        stop()
        if let kept { try? FileManager.default.removeItem(at: kept) }
    }

    private func fix(_ location: CLLocation) -> [String: Any] {
        let vertical = location.verticalAccuracy >= 0
        return [
            "latitude": location.coordinate.latitude,
            "longitude": location.coordinate.longitude,
            "accuracy": max(0, location.horizontalAccuracy),
            "altitude": vertical ? location.altitude : NSNull(),
            "altitudeAccuracy": vertical ? location.verticalAccuracy : NSNull(),
            "heading": location.course >= 0 ? location.course : NSNull(),
            "speed": location.speed >= 0 ? location.speed : NSNull(),
            "at": (location.timestamp.timeIntervalSince1970 * 1000).rounded(),
        ]
    }

    nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        let status = manager.authorizationStatus
        Task { @MainActor in
            // Asked and answered (or the player changed it in Settings).
            if status != .notDetermined {
                for done in asking { done.resume() }
                asking = []
            }
        }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        Task { @MainActor in
            // A fix with no accuracy is not a fix.
            let good = locations.filter { $0.horizontalAccuracy >= 0 }
            if let last = good.last {
                for answer in waiting { answer(last) }
                waiting = []
            }
            if watching { keep(good.map(fix)) }
        }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        Task { @MainActor in
            // `current()` gives up now; a watch keeps going (the next fix may come).
            if (error as? CLError)?.code != .locationUnknown || !watching {
                for answer in waiting { answer(nil) }
                waiting = []
            }
        }
    }
}

// A continuation answered once, whichever of the fix and the timeout comes first.
@MainActor
private final class Once {
    private var done: CheckedContinuation<CLLocation?, Never>?
    init(_ done: CheckedContinuation<CLLocation?, Never>) { self.done = done }
    func resume(_ location: CLLocation?) {
        done?.resume(returning: location)
        done = nil
    }
}

#else
import Foundation

// Built without location. The bridge refuses location.* for an app that does not declare it,
// so nothing reaches these; they answer as a device with no location would.
@MainActor
final class Location {
    static let shared = Location()
    var emit: (String, [String: Any]) -> Void = { _, _ in }
    func configure(_ options: Any?, keptIn file: URL) {}
    var available: Bool { false }
    func state() -> String { "unavailable" }
    func request() async -> String { "unavailable" }
    func current() async -> [String: Any]? { nil }
    func watch(distance: Double) async -> String { "unavailable" }
    func stop() {}
    func take() -> [[String: Any]] { [] }
    func keep(_ fixes: [[String: Any]]) {}
    func reset() {}
}
#endif
