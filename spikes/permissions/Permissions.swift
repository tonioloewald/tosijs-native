// Spike: permissions.query / permissions.request over the system APIs. No UIKit or AppKit:
// AVFoundation (camera, microphone), CoreLocation (geolocation), UserNotifications
// (notifications) and, on iOS, CoreMotion (only to say whether the sensors exist).

import AVFoundation
import CoreLocation
import Foundation
import UserNotifications
#if os(iOS)
import CoreMotion
#endif

public enum PermissionState: String, Sendable {
    case granted, denied, prompt, unavailable
}

// The Info.plist usage-description keys a declared permission needs. The build generates
// them from the config; a missing one here is a build bug, and asking the system without
// it kills the app (camera, microphone) or silently does nothing (location).
let usageKeys: [String: [String]] = [
    "camera": ["NSCameraUsageDescription"],
    "microphone": ["NSMicrophoneUsageDescription"],
    "geolocation": ["NSLocationWhenInUseUsageDescription"],
    "motion": [],
    "notifications": [],
]

@MainActor
final class Permissions: NSObject, CLLocationManagerDelegate {
    let config: ShellConfig
    private var manager: CLLocationManager?
    private var waiters: [CheckedContinuation<Void, Never>] = []

    init(config: ShellConfig) {
        self.config = config
    }

    // Undeclared is refused before any system API is touched, naming the declaration.
    func check(_ name: String) throws {
        guard let keys = usageKeys[name] else {
            throw BridgeError("unknown permission \"\(name)\" (permissions are: \(usageKeys.keys.sorted().joined(separator: ", ")))")
        }
        guard config.declared(name) else {
            throw BridgeError("permission \"\(name)\" is not declared in the app's config (declared: \(config.declaredList)); add permissions.\(name) with its reason")
        }
        for key in keys where (Bundle.main.object(forInfoDictionaryKey: key) as? String ?? "").isEmpty {
            throw BridgeError("permission \"\(name)\" is declared but Info.plist has no \(key): the shell was not generated from this config")
        }
    }

    func query(_ name: String) async throws -> PermissionState {
        try check(name)
        return await state(name)
    }

    func request(_ name: String) async throws -> PermissionState {
        try check(name)
        let now = await state(name)
        guard now == .prompt else { return now }
        switch name {
        case "camera": return await AVCaptureDevice.requestAccess(for: .video) ? .granted : .denied
        case "microphone": return await AVCaptureDevice.requestAccess(for: .audio) ? .granted : .denied
        case "geolocation":
            let manager = locationManager()
            manager.requestWhenInUseAuthorization()
            while manager.authorizationStatus == .notDetermined {
                await withCheckedContinuation { waiters.append($0) }
            }
            return locationState()
        case "notifications":
            let granted = (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge])) ?? false
            return granted ? .granted : .denied
        default: return now
        }
    }

    // The state with no declaration check (the report shows it for every name).
    func state(_ name: String) async -> PermissionState {
        switch name {
        case "camera": return captureState(.video)
        case "microphone": return captureState(.audio)
        case "geolocation": return locationState()
        case "notifications":
            switch await UNUserNotificationCenter.current().notificationSettings().authorizationStatus {
            case .notDetermined: return .prompt
            case .denied: return .denied
            default: return .granted
            }
        case "motion":
            // DeviceMotion / DeviceOrientation events have no system permission. WebKit asks
            // the UI delegate per page, and the gate grants a declared one, so the state is
            // the declaration. macOS has no such events at all.
            #if os(iOS)
            return CMMotionManager().isDeviceMotionAvailable ? .granted : .unavailable
            #else
            return .unavailable
            #endif
        default: return .unavailable
        }
    }

    func captureState(_ type: AVMediaType) -> PermissionState {
        guard AVCaptureDevice.default(for: type) != nil else { return .unavailable }
        switch AVCaptureDevice.authorizationStatus(for: type) {
        case .authorized: return .granted
        case .notDetermined: return .prompt
        default: return .denied
        }
    }

    func locationManager() -> CLLocationManager {
        if let manager { return manager }
        let created = CLLocationManager()
        created.delegate = self
        manager = created
        return created
    }

    func locationState() -> PermissionState {
        switch locationManager().authorizationStatus {
        case .notDetermined: return .prompt
        case .denied, .restricted: return .denied
        default: return .granted
        }
    }

    nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        Task { @MainActor in
            Recorder.shared.note("CoreLocation authorization changed: \(self.locationManager().authorizationStatus.rawValue)")
            let waiting = self.waiters
            self.waiters = []
            for waiter in waiting { waiter.resume() }
        }
    }

    // Test scaffolding: what the raw system state is, and what happens when the system is
    // asked without the declaration check (does the app die?).
    func unsafe(_ what: String) async throws -> [String: Any] {
        switch what {
        case "raw":
            var raw: [String: Any] = [
                "camera.device": AVCaptureDevice.default(for: .video) != nil,
                "microphone.device": AVCaptureDevice.default(for: .audio) != nil,
                "camera.status": AVCaptureDevice.authorizationStatus(for: .video).rawValue,
                "microphone.status": AVCaptureDevice.authorizationStatus(for: .audio).rawValue,
                "location.status": Int(locationManager().authorizationStatus.rawValue),
                "notifications.status": await UNUserNotificationCenter.current().notificationSettings().authorizationStatus.rawValue,
            ]
            #if os(iOS)
            raw["motion.deviceMotionAvailable"] = CMMotionManager().isDeviceMotionAvailable
            raw["motion.accelerometerAvailable"] = CMMotionManager().isAccelerometerAvailable
            #endif
            for name in usageKeys.keys { raw["state." + name] = await state(name).rawValue }
            return raw
        case "camera": return ["granted": await AVCaptureDevice.requestAccess(for: .video)]
        case "microphone": return ["granted": await AVCaptureDevice.requestAccess(for: .audio)]
        case "geolocation":
            locationManager().requestWhenInUseAuthorization()
            try? await Task.sleep(nanoseconds: 2_000_000_000)
            return ["status": Int(locationManager().authorizationStatus.rawValue)]
        default: throw BridgeError("debug.unsafe: unknown \"\(what)\"")
        }
    }
}
