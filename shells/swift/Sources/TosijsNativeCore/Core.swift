// The Swift shells' shared core: the bridge protocol (src/bridge.tjs) in Swift, the save
// file, and the tosijs:// scheme the page is served from. The macOS app
// (Sources/TosijsNativeShell) and the iOS app (ios/) are each a window around
// `makeWebView()`. The iOS build compiles this folder into the app directly (bin/ios.ts),
// so nothing here may depend on AppKit or UIKit: what only the app around the web view can
// do (the share sheet, the idle timer, the payment sheet) reaches this file through `Platform`.
//
// The shell is built with the app's config (`tosijs-native.config.json` in the web root,
// written at build time). It reads what it may do from that file and never from the page:
// the page is on the other side of a trust boundary. The same boundary is why the bridge
// answers only the main frame of the app's own origin, and why the web view may not leave it.

import AVFoundation
import CryptoKit
import Foundation
import Security
import StoreKit
import WebKit
#if os(iOS)
import UIKit
#else
import AppKit
#endif

let appOrigin = (scheme: "tosijs", host: "app")
// Where downloads are served (Downloads.swift): never the page's origin.
let downloadsOrigin = (scheme: "tosijs", host: "downloads")
let startURL = URL(string: "tosijs://app/index.html")!

// What only the app around the web view can do. Each app supplies one.
@MainActor
public protocol Platform: AnyObject {
    /// Keeps the screen awake, or lets it sleep again. Returns the state now in force.
    func keepAwake(_ on: Bool) -> Bool
    /// Hands a link to the system browser or mail app.
    func open(_ url: URL) async -> Bool
    /// Presents the share sheet. Answers "shared", "cancelled" or "unavailable".
    func share(title: String?, items: [Any]) async -> String
    /// Keeps the app itself running while the page finishes its pause work. Returns what
    /// ends the hold, or nil where the platform has nothing to hold.
    func holdAwake() -> (@MainActor () -> Void)?
    /// Buys a product, with the system's payment sheet over the app's scene or window.
    /// `options` carries the player's account (`appAccountToken`), when the page gave one.
    func purchase(_ product: Product, options: Set<Product.PurchaseOption>) async throws -> Product.PurchaseResult
    /// Shows the store's page for the player's subscriptions to this app. True once it was shown (and, where
    /// it is a sheet over the app, closed).
    func manageSubscriptions() async throws -> Bool
    /// Whether this install came from a store that takes reviews in the app.
    var reviewable: Bool { get }
    /// Asks the store for its rating prompt. True when the store was asked (it decides
    /// whether to show anything, and never says).
    func requestReview() -> Bool
    /// Asks the system to wake the app for its task about every `every` seconds. Answers
    /// "background" when it may (also with the app closed), or "foreground" when only the
    /// page's own catch-up and timer will run it.
    func scheduleTask(every: TimeInterval, network: Bool) -> String
    func cancelTask()
}

struct Persisted: Codable {
    var saves: [String: String] = [:]
    var owned: [String] = []
    var achievements: [String] = []
    // The app's task: its interval and last run, in ms. Absent in a save file from before.
    var tasks: TaskRecord?
}

struct TaskRecord: Codable {
    var every: Double?
    var lastRun: Double?
}

struct BridgeError: Error {
    let message: String
}

// The capability each gated method belongs to: METHOD_CAPABILITY in src/bridge.tjs.
let methodCapability = [
    "awake.set": "keepAwake",
    "links.open": "openExternal",
    "share.open": "share",
    "reviews.request": "reviews",
    "reviews.open": "reviews",
    "tasks.schedule": "tasks",
    "tasks.cancel": "tasks",
    "tasks.info": "tasks",
    "tasks.due": "tasks",
    "tasks.done": "tasks",
    "media.update": "backgroundAudio",
    "media.stop": "backgroundAudio",
    "playback.load": "backgroundAudio",
    "playback.play": "backgroundAudio",
    "playback.pause": "backgroundAudio",
    "playback.seek": "backgroundAudio",
    "playback.rate": "backgroundAudio",
    "playback.volume": "backgroundAudio",
    "playback.unload": "backgroundAudio",
    "playback.state": "backgroundAudio",
    "location.current": "location",
    "location.watch": "location",
    "location.stop": "location",
    "location.fixes": "location",
    "notifications.schedule": "notifications",
    "notifications.cancel": "notifications",
    "notifications.pending": "notifications",
    "notifications.opened": "notifications",
    "files.info": "files",
    "files.list": "files",
    "files.read": "files",
    "files.write": "files",
    "files.remove": "files",
    "settings.values": "settings",
    "settings.set": "settings",
    "net.text": "network",
    "downloads.start": "downloads",
    "downloads.list": "downloads",
    "downloads.remove": "downloads",
    "appLinks.initial": "appLinks",
    "library.set": "library",
    "library.asked": "library",
    "library.answer": "library",
]

// The settings a schema declares, by stored key, with the kind of each (src/settings.tjs):
// its properties, and a titled group's (`display.size`).
func declaredSettingKinds(_ schema: Any?) -> [String: String] {
    guard let properties = (schema as? [String: Any])?["properties"] as? [String: Any] else { return [:] }
    func kind(_ setting: [String: Any]) -> String {
        if setting["anyOf"] != nil || setting["oneOf"] != nil || setting["enum"] != nil { return "choice" }
        switch setting["type"] as? String {
        case "boolean": return "toggle"
        case "number", "integer": return "number"
        default: return "text"
        }
    }
    var kinds: [String: String] = [:]
    for (key, value) in properties {
        guard let setting = value as? [String: Any] else { continue }
        if setting["type"] as? String == "object" {
            for (child, inner) in setting["properties"] as? [String: Any] ?? [:] {
                if let inner = inner as? [String: Any] { kinds["\(key).\(child)"] = kind(inner) }
            }
        } else {
            kinds[key] = kind(setting)
        }
    }
    return kinds
}

// A JSON boolean arrives as an NSNumber, as a JSON number does: CFBoolean tells them apart.
func isBoolean(_ value: Any) -> Bool {
    (value as? NSNumber).map { CFGetTypeID($0) == CFBooleanGetTypeID() } ?? false
}

func isNumber(_ value: Any) -> Bool {
    (value as? NSNumber).map { CFGetTypeID($0) != CFBooleanGetTypeID() } ?? false
}

// The most net.text reads, and for how long: a podcast feed of a thousand episodes is a few
// megabytes.
let netTextLimit = 25 * 1024 * 1024
let netTextTimeout: TimeInterval = 30

// Redirects, each checked before it is followed: a hop the config's network does not allow
// is refused, and the request stops there, unread (URLSession followed every redirect and only
// the landing was checked, by which time the forbidden host had been asked and read).
final class Hops: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    let entries: [String]
    // A download's hops with cleartextMedia declared: plain http:// passes too (allowedMediaLink).
    let cleartext: Bool
    private(set) var refused: String?
    // A hop that was plain http:// (cleartextMedia): what came is served to the page as media
    // only, never readable (Downloads.servedHeaders).
    private(set) var plain = false
    // What net.text asks a server to compare, sent to the address that gave it and to no other.
    private let mark: TextMark?

    init(entries: [String], cleartext: Bool = false, mark: TextMark? = nil) {
        self.entries = entries
        self.cleartext = cleartext
        self.mark = mark
    }

    static func allowed(_ url: URL?, entries: [String], cleartext: Bool = false) -> Bool {
        guard let link = url?.absoluteString else { return false }
        if cleartext && link.hasPrefix("http://") { return allowedMediaLink(link, entries: entries, cleartext: true) != nil }
        return link.hasPrefix("https://") && allowedLink(link, entries: entries) != nil
    }

    func urlSession(
        _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest request: URLRequest
    ) async -> URLRequest? {
        if Hops.allowed(request.url, entries: entries, cleartext: cleartext) {
            if request.url?.scheme?.lowercased() == "http" { plain = true }
            var next = request
            TextMark.ask(&next, mark)
            return next
        }
        refused = request.url?.absoluteString ?? "nowhere"
        return nil
    }
}

// net.text's own session: 30 s for the whole answer, not 30 s between bytes (a slow drip ran
// on past it), and no cache.
let textSession: URLSession = {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.timeoutIntervalForRequest = netTextTimeout
    configuration.timeoutIntervalForResource = netTextTimeout
    configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
    return URLSession(configuration: configuration)
}()

// At most `limit` bytes of an answer, read as it arrives; nil past it, so an answer too big is
// never held whole.
func readCapped<Bytes: AsyncSequence>(_ bytes: Bytes, limit: Int) async throws -> Data? where Bytes.Element == UInt8 {
    var data = Data()
    for try await byte in bytes {
        data.append(byte)
        if data.count > limit { return nil }
    }
    return data
}

/// What was read last time, kept by the page and handed back (net.text's `mark` and `have`): a hash of
/// its bytes, the address that answered, and what its server gave to ask by. The page could have written
/// it, so it is held to what a header may be.
struct TextMark: Sendable {
    let hash: String
    /// A hash of the address that answered, past any redirect: a feed that has moved is another
    /// server's, whose "nothing newer" is about another file, and which has no business with this one's tag.
    let at: String
    let etag: String?
    let modified: String?

    init(of data: Data, _ http: HTTPURLResponse) {
        hash = TextMark.sum(data)
        at = TextMark.place(http.url)
        etag = TextMark.header(http.value(forHTTPHeaderField: "ETag"))
        modified = TextMark.header(http.value(forHTTPHeaderField: "Last-Modified"))
    }

    init?(text: String) {
        guard text.utf8.count <= 2000,
              let said = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any],
              let hash = said["hash"] as? String, hash.count == 64, hash.allSatisfy(\.isHexDigit)
        else { return nil }
        self.hash = hash
        at = said["at"] as? String ?? ""
        etag = TextMark.header(said["etag"] as? String)
        modified = TextMark.header(said["modified"] as? String)
    }

    var text: String {
        var said = ["hash": hash, "at": at]
        if let etag { said["etag"] = etag }
        if let modified { said["modified"] = modified }
        return (try? JSONSerialization.data(withJSONObject: said, options: .sortedKeys)).flatMap { String(data: $0, encoding: .utf8) } ?? ""
    }

    static func sum(_ data: Data) -> String { SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined() }
    static func place(_ url: URL?) -> String { String(sum(Data((url?.absoluteString ?? "").utf8)).prefix(16)) }

    /// Whether a request to this address asks its server to compare.
    func asks(_ url: URL?) -> Bool { (etag != nil || modified != nil) && at == TextMark.place(url) }

    /// A request, asking to compare with the mark where it is that address's, and with nothing where not
    /// (a redirect's request comes with the first one's headers).
    static func ask(_ request: inout URLRequest, _ mark: TextMark?) {
        guard let mark else { return }
        let asks = mark.asks(request.url)
        request.setValue(asks ? mark.etag : nil, forHTTPHeaderField: "If-None-Match")
        request.setValue(asks ? mark.modified : nil, forHTTPHeaderField: "If-Modified-Since")
    }

    /// A header's value as it may be sent back: printable ASCII, and not long: two of them, every
    /// character escaped, fit in the 2000 a mark may be.
    static func header(_ value: String?) -> String? {
        guard let value, !value.isEmpty, value.utf8.count <= 400, value.utf8.allSatisfy({ $0 >= 0x20 && $0 < 0x7f }) else { return nil }
        return value
    }
}

// Text read by the shell, past the page's CORS rules (most podcast feeds send no CORS header):
// an https address the config's network allows, by allowedLink's rule, and every redirect on
// the way (Hops). At most 25 MB, read as it arrives, and 30 s in all. The answer is net.text's:
// ok with the text, failed with a reason, or same: what the page's mark (`have`) says it has.
func readText(_ link: String, entries: [String], have: String? = nil) async -> [String: Any] {
    guard link.hasPrefix("https://"), let url = allowedLink(link, entries: entries) else {
        return ["status": "failed", "reason": "\(link) is not an https address the config's network allows"]
    }
    do {
        let had = have.flatMap(TextMark.init(text:))
        let hops = Hops(entries: entries, mark: had)
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: netTextTimeout)
        TextMark.ask(&request, had)
        let (bytes, response) = try await textSession.bytes(for: request, delegate: hops)
        if let refused = hops.refused {
            return ["status": "failed", "reason": "it redirected to \(refused), which the network does not allow"]
        }
        guard let http = response as? HTTPURLResponse else {
            return ["status": "failed", "reason": "the server sent no HTTP answer"]
        }
        // Believed only from the address that gave the mark, asked to compare with it.
        if http.statusCode == 304 {
            bytes.task.cancel()
            guard let have, let had, had.asks(http.url) else {
                return ["status": "failed", "reason": "the server said nothing has changed, and was not asked"]
            }
            return ["status": "same", "mark": have]
        }
        guard http.expectedContentLength <= Int64(netTextLimit),
              let data = try await readCapped(bytes, limit: netTextLimit)
        else {
            return ["status": "failed", "reason": "it is larger than 25 MB"]
        }
        let mark = http.statusCode == 200 ? TextMark(of: data, http) : nil
        if let mark, mark.hash == had?.hash { return ["status": "same", "mark": mark.text] }
        let encoding = http.textEncodingName.flatMap { name -> String.Encoding? in
            let cf = CFStringConvertIANACharSetNameToEncoding(name as CFString)
            return cf == kCFStringEncodingInvalidId ? nil : String.Encoding(rawValue: CFStringConvertEncodingToNSStringEncoding(cf))
        } ?? .utf8
        let text = String(data: data, encoding: encoding) ?? String(decoding: data, as: UTF8.self)
        return [
            "status": "ok",
            "code": http.statusCode,
            "type": http.value(forHTTPHeaderField: "Content-Type") ?? "",
            "text": text,
            "mark": mark.map { $0.text as Any } ?? NSNull(),
        ]
    } catch {
        return ["status": "failed", "reason": error.localizedDescription]
    }
}

// The link if the config's openExternal entries allow it. The page sends a link as a
// browser writes it, so anything that would resolve somewhere other than it reads is
// refused rather than normalised: a backslash, a user name, a `.` or `..` segment
// (percent-encoded or not), anything outside printable ASCII. Only https and mailto.
// The same rule, line for line, as allowedLink in src/config.tjs.
func allowedLink(_ link: String, entries: [String]) -> URL? {
    guard link.unicodeScalars.allSatisfy({ $0.value > 0x20 && $0.value < 0x7f }), !link.contains("\\") else {
        return nil
    }
    if link.hasPrefix("mailto:") {
        return entries.contains("mailto:") ? URL(string: link) : nil
    }
    guard link.hasPrefix("https://") else { return nil }
    let end = link.firstIndex(where: { $0 == "?" || $0 == "#" }) ?? link.endIndex
    let rest = link[link.index(link.startIndex, offsetBy: "https://".count)..<end]
    guard let slash = rest.firstIndex(of: "/"), slash > rest.startIndex else { return nil }
    if rest[..<slash].contains("@") { return nil }
    for segment in rest[slash...].split(separator: "/", omittingEmptySubsequences: false) {
        let plain = segment.lowercased().replacingOccurrences(of: "%2e", with: ".")
        if plain == "." || plain == ".." { return nil }
    }
    guard entries.contains(where: { $0 != "mailto:" && link.hasPrefix($0) }) else { return nil }
    return URL(string: link)
}

// The link if the config's appLinks claim it: https, a host that is one of the domains exactly,
// and a path that is one of the paths or goes on below one (`/play` claims `/play/7`, not
// `/player`; `/` claims the whole site; no path at all is `/`). The query and the fragment are
// ignored. Refused rather than tidied, as allowedLink: anything outside printable ASCII, a
// backslash, a `.` or `..` step (percent-encoded or not). The system hands the app whatever
// link the site's association file matched; the page is given nothing else.
// The same rule, line for line, as allowedAppLink in src/config.tjs.
func allowedAppLink(_ link: String, appLinks: [String: Any]) -> URL? {
    let domains = appLinks["domains"] as? [String] ?? []
    let paths = appLinks["paths"] as? [String] ?? []
    guard link.unicodeScalars.allSatisfy({ $0.value > 0x20 && $0.value < 0x7f }), !link.contains("\\"),
          link.hasPrefix("https://")
    else { return nil }
    let end = link.firstIndex(where: { $0 == "?" || $0 == "#" }) ?? link.endIndex
    let rest = link[link.index(link.startIndex, offsetBy: "https://".count)..<end]
    let slash = rest.firstIndex(of: "/") ?? rest.endIndex
    let host = String(rest[..<slash])
    let path = slash == rest.endIndex ? "/" : String(rest[slash...])
    guard domains.contains(host) else { return nil }
    for segment in path.split(separator: "/", omittingEmptySubsequences: false) {
        let plain = segment.lowercased().replacingOccurrences(of: "%2e", with: ".")
        if plain == "." || plain == ".." { return nil }
    }
    guard paths.contains(where: { $0 == "/" || path == $0 || path.hasPrefix($0 + "/") }) else { return nil }
    return URL(string: link)
}

#if os(macOS)
// Whether the running app is signed with an entitlement. A Mac app's links reach it only when
// its signature carries the Associated Domains entitlement, which needs a provisioning profile:
// an ad hoc or a plain Developer ID build has none (bin/mac.ts).
func signedWith(_ entitlement: String) -> Bool {
    guard let task = SecTaskCreateFromSelf(nil) else { return false }
    return SecTaskCopyValueForEntitlement(task, entitlement as CFString, nil) != nil
}
#endif

// A download's address, and every address it is redirected to: allowedLink, and with
// cleartextMedia declared a plain http:// address on any host, held to allowedLink's rules.
// The same rule, line for line, as allowedMediaLink in src/config.tjs.
func allowedMediaLink(_ link: String, entries: [String], cleartext: Bool) -> URL? {
    if cleartext && link.hasPrefix("http://") {
        return allowedLink("https://" + link.dropFirst("http://".count), entries: ["https://"]) == nil ? nil : URL(string: link)
    }
    return allowedLink(link, entries: entries)
}

#if DEBUG
// A cloud that lives for one launch, for the contract suite and for a debug build with no
// iCloud entitlement: the save store then runs its real merge against something. It claims a
// new account each launch, so the store never mistakes its emptiness for "removed elsewhere".
@MainActor
final class MemoryCloud: CloudKeyValueStore {
    private var values: [String: Data] = [:]
    private let token = Data(UUID().uuidString.utf8)
    var onChange: ((CloudChangeReason, [String]) -> Void)?
    func synchronize() -> Bool { true }
    var account: Data? { token }
    var keys: [String] { Array(values.keys) }
    func data(forKey key: String) -> Data? { values[key] }
    func set(_ data: Data, forKey key: String) { values[key] = data }
    func removeValue(forKey key: String) { values.removeValue(forKey: key) }
    // Another device saved this (nil: removed it there), and the cloud delivered it here.
    func deliver(_ key: String, _ value: String?) {
        let time = Int64(Date().timeIntervalSince1970 * 1000) + 1
        values[key] = value.map { SaveEnvelope.encode($0, time: time) }
        onChange?(.server, [key])
    }
}
#endif

@MainActor
final class Shell {
    let url: URL
    var data: Persisted
    // What the app's config declares, from the bundle. Debug builds may swap it per
    // contract case (`debug.reset`); nothing else can change it.
    let bundled: [String: Any]
    var capabilities: [String: Any]
    // The app's number in the App Store, from the config: where its review page is.
    let appStoreId: String?
    // The launch screen, from the config: what covers the page until it is ready.
    let launch: [String: Any]?
    var hideSplash: () -> Void = {}
    // Started only to run the app's task, with no window.
    var headless = false
    // The link that launched the app (appLinks), until the page asks for it once.
    var launchLink: String?
    // A run the system woke the app for, waiting for the page: its deadline (ms), and who
    // to tell when the page says it is over.
    var due: Double?
    var whenDone: ((Bool) -> Void)?
    weak var platform: Platform? {
        didSet { appStore.platform = platform }
    }
    // The App Store, for the config's products (Store.swift). Where there is no store to
    // ask (`appStore.enabled` is false), the product methods answer from the save file.
    // Not to be confused with `store` below, which is the saves.
    let appStore: Store
    #if DEBUG && STOREKIT_TEST && canImport(StoreKitTest)
    private var storeTest: StoreTest?
    #endif
    var emit: (String, [String: Any]) -> Void = { _, _ in }
    // The system's text size, for the page (TextScale.swift).
    let textScale = TextScale()
    // The app is being paused by the shell itself (set by Bridge): the real path, hold and all.
    var pause: () -> Void = {}
    // A task run is sent to the page, held while it runs (set by Bridge).
    var deliverTask: (Double) -> Void = { _ in }

    func wake(_ deadline: Double, _ done: @escaping (Bool) -> Void) {
        due = deadline
        whenDone = done
        deliverTask(deadline)
    }
    var holding: () -> Bool = { false }

    // A link to the app's site that the system opened the app with (a Universal Link): kept
    // for the page to ask for once when it launched the app, else sent to the page as it comes.
    // Only a link the config's appLinks claim; the answer says whether it was taken.
    @discardableResult
    func appLink(_ link: String, launching: Bool) -> Bool {
        guard let appLinks = capabilities["appLinks"] as? [String: Any], allowedAppLink(link, appLinks: appLinks) != nil
        else { return false }
        if launching { launchLink = link } else { emit("appLink", ["url": link]) }
        return true
    }

    // Saves mirrored to iCloud's key-value store: only with cloudSaves declared.
    private var store: SaveStore?
    private var cloudIsReal = false
    private var reported = ""
    #if DEBUG
    private var memory: MemoryCloud?
    #endif
    private var folder: AppFolder?
    // Settings: kept in UserDefaults, where the iOS Settings app writes the app's own page
    // (bin/ios.ts makes its Settings.bundle). The stored values as JSON, to tell what
    // changed outside; whether the system asked to show them before the page asked.
    private var settingKinds: [String: String] = [:]
    private var settingsSeen: [String: String] = [:]
    var settingsShowPending = false
    private var settingsObserver: NSObjectProtocol?
    // Makes the app's folder on first use, not at launch: on the Mac, the first look in
    // Documents is what raises the system's prompt.
    private var makeFolder: (() async -> AppFolder)?
    // The app's name, from its config: the Mac names its folder in Documents after it.
    private let appName: String?

    init(root: URL) {
        // No config in the bundle means nothing is declared: closed by default.
        let config = bundledConfig(root)
        // The save file is kept under the app's id: the config's, which is also what the
        // bundle is built as (an unbundled debug binary has only the config to go by).
        let id = config?["appId"] as? String ?? Bundle.main.bundleIdentifier ?? "net.tosijs.native"
        Downloads.appId = id
        let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        url = support.appendingPathComponent(id).appendingPathComponent("tosijs-native.json")
        data = (try? Data(contentsOf: url)).flatMap { try? JSONDecoder().decode(Persisted.self, from: $0) }
            ?? Persisted()
        bundled = config?["capabilities"] as? [String: Any] ?? [:]
        // Digits only: it goes into a URL the shell opens.
        appStoreId = (config?["appStoreId"] as? String).flatMap {
            $0.allSatisfy(\.isASCII) && $0.allSatisfy(\.isNumber) && !$0.isEmpty ? $0 : nil
        }
        capabilities = bundled
        launch = config?["launch"] as? [String: Any]
        appName = config?["name"] as? String
        appStore = Store(productIds: config?["products"] as? [String] ?? [])
        configure()
        appStore.quiet = unattended
        appStore.onOwnedChanged = { [weak self] owned in self?.emit("owned", ["owned": owned]) }
        #if DEBUG && STOREKIT_TEST && canImport(StoreKitTest)
        // The local test store has to exist before the first thing asks StoreKit anything.
        if appStore.enabled, let test = StoreTest(quiet: unattended) {
            storeTest = test
            appStore.answersItself = test.live
        }
        #endif
        appStore.start()
    }

    // True when nobody is there to answer a sheet: a contract run (debug builds only).
    var unattended: Bool {
        #if DEBUG
        return ProcessInfo.processInfo.environment["TOSIJS_NATIVE_CONTRACT"] != nil
        #else
        return false
        #endif
    }

    // Builds what the declared capabilities need: the cloud save store, the app's folder.
    private func configure() {
        store = nil
        cloudIsReal = false
        // The fixes a watch keeps for the page, beside the save file.
        Location.shared.configure(
            capabilities["location"],
            keptIn: url.deletingLastPathComponent().appendingPathComponent("tosijs-native.location"))
        if capabilities["cloudSaves"] != nil {
            var cloud: (any CloudKeyValueStore)?
            let real = UbiquitousCloud()
            // Without the iCloud entitlement the real store is inert, and says so here.
            if !unattended, real.synchronize() {
                cloud = real
                cloudIsReal = true
            }
            #if DEBUG
            memory = nil
            if cloud == nil {
                memory = MemoryCloud()
                cloud = memory
            }
            #endif
            let made = SaveStore(
                local: LocalSaves(
                    load: { [unowned self] in self.data.saves },
                    store: { [unowned self] saves in
                        self.data.saves = saves
                        try self.persist()
                    }),
                // Beside the save file, and separate from it: the Tauri shell shares that
                // file and would drop a field it does not know.
                shadow: url.deletingLastPathComponent().appendingPathComponent("tosijs-native.cloud.json"),
                cloud: cloud)
            made.onExternalChange = { [weak self] keys in self?.savesChanged(keys) }
            store = made
        }
        reported = durability

        settingKinds = declaredSettingKinds(capabilities["settings"])
        settingsSeen = storedSettings()
        if settingsObserver == nil {
            // A change in the Settings app is posted when the app is next in front; the app's
            // own writes are posted too, and are no news (settingsSeen is updated first).
            settingsObserver = NotificationCenter.default.addObserver(
                forName: UserDefaults.didChangeNotification, object: nil, queue: .main
            ) { [weak self] _ in
                MainActor.assumeIsolated { self?.settingsMayHaveChanged() }
            }
        }

        folder?.close()
        folder = nil
        makeFolder = nil
        if capabilities["files"] != nil {
            // files: 'private': the app's own data, never shown to the player, wherever it is.
            let privateFiles = capabilities["files"] as? String == "private"
            #if os(macOS)
            let hidden = url.deletingLastPathComponent().appendingPathComponent("files", isDirectory: true)
            // An app keeps the player's files in Documents, in a folder named after it, where
            // Finder shows them. macOS asks the player the first time (the Info.plist's
            // NSDocumentsFolderUsageDescription, from bin/mac.ts); refused, the files stay in a
            // private folder. Private files, the unbundled debug binary (no app to name) and a
            // contract run (nobody to ask) are in the private folder from the start.
            let documents = Bundle.main.bundleURL.pathExtension == "app" && !unattended && !privateFiles
                ? appName.flatMap { AppFolder.plain($0) ? $0 : nil }.map {
                    FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
                        .appendingPathComponent($0, isDirectory: true)
                }
                : nil
            let make: () async -> AppFolder = {
                // Off the main thread: the prompt holds the call until the player answers.
                if let documents, await Task.detached(operation: {
                    (try? FileManager.default.createDirectory(at: documents, withIntermediateDirectories: true)) != nil
                        && (try? FileManager.default.contentsOfDirectory(atPath: documents.path)) != nil
                }).value {
                    return AppFolder(url: documents, kind: "folder", visible: true)
                }
                return AppFolder(url: hidden, kind: "private", visible: false)
            }
            #else
            // The app's Documents: shown in the Files app when the build says so (bin/ios.ts
            // writes UIFileSharingEnabled for files: true, never for 'private').
            let shared = !privateFiles && Bundle.main.object(forInfoDictionaryKey: "UIFileSharingEnabled") as? Bool == true
            // iCloud Drive lists the container's Documents when the build says so (bin/ios.ts
            // writes NSUbiquitousContainers, public, for files: true with cloudFiles).
            let listed = !privateFiles && ((Bundle.main.object(forInfoDictionaryKey: "NSUbiquitousContainers") as? [String: Any]) ?? [:])
                .values.contains { ($0 as? [String: Any])?["NSUbiquitousContainerIsDocumentScopePublic"] as? Bool == true }
            let wantsCloud = capabilities["cloudFiles"] != nil
            let make: () async -> AppFolder = {
                let local = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
                // cloudFiles: the app's iCloud container, where the device is signed in to iCloud
                // and the build is entitled (bin/ios.ts). The player's files are in its Documents,
                // which the Files app shows under iCloud Drive; private files are in its Data
                // folder, outside Documents, in what Apple calls the container's data scope, which
                // iCloud Drive never lists but syncs all the same. Asked off the main thread: the
                // first call can take a while. The files already here move in.
                if wantsCloud, let container = await Task.detached(operation: {
                    FileManager.default.url(forUbiquityContainerIdentifier: nil)
                }).value {
                    let folder = container.appendingPathComponent(privateFiles ? "Data" : "Documents", isDirectory: true)
                    await Task.detached { AppFolder.moveIn(from: local, to: folder) }.value
                    return AppFolder(url: folder, kind: "icloud", visible: listed, synced: true)
                }
                return AppFolder(url: local, kind: shared ? "folder" : "private", visible: shared)
            }
            #endif
            makeFolder = { [weak self] in
                let made = await make()
                made.onChange = { [weak self] in self?.emit("files.changed", [:]) }
                return made
            }
        }
    }

    // What saves survive, now.
    var durability: String {
        if let store, cloudIsReal, store.durability == "reinstall" { return "reinstall" }
        #if os(macOS)
        return "device"
        #else
        // The app's container is in the device's backup (iCloud or a computer).
        return "backup"
        #endif
    }

    // Saves changed from outside this run, or what survives changed: tell the page.
    private func savesChanged(_ keys: [String]) {
        reported = durability
        emit("store.changed", ["keys": keys, "durability": reported])
    }

    private func noteDurability() {
        if durability != reported { savesChanged([]) }
    }

    func persist() throws {
        try FileManager.default.createDirectory(
            at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        // .atomic writes then renames, so a crash mid-write cannot leave a truncated save.
        try JSONEncoder().encode(data).write(to: url, options: .atomic)
    }

    // The app is back: catch up with the cloud, and with the Settings app.
    func resumed() {
        store?.reconcile()
        noteDurability()
        settingsMayHaveChanged()
        activated()
    }

    // Each declared setting's stored value, as JSON.
    private func storedSettings() -> [String: String] {
        var seen: [String: String] = [:]
        for key in settingKinds.keys {
            guard let value = UserDefaults.standard.object(forKey: key),
                  let data = try? JSONSerialization.data(withJSONObject: [value]),
                  let json = String(data: data, encoding: .utf8)
            else { continue }
            seen[key] = json
        }
        return seen
    }

    // Tells the page which settings changed since it last heard, if any did.
    func settingsMayHaveChanged() {
        guard !settingKinds.isEmpty else { return }
        let now = storedSettings()
        let keys = settingKinds.keys.filter { now[$0] != settingsSeen[$0] }.sorted()
        settingsSeen = now
        if !keys.isEmpty { emit("settings.changed", ["keys": keys]) }
    }

    // The app is in front again: catch up with the App Store.
    func activated() {
        Task { await appStore.recheck() }
    }

    #if DEBUG
    // True when a purchase completes with nobody there: the local test store is answering.
    private func storeAnswersItself() async -> Bool {
        #if STOREKIT_TEST && canImport(StoreKitTest)
        guard let storeTest, storeTest.live else { return false }
        return await appStore.served()
        #else
        return false
        #endif
    }
    #endif

    // The declared capabilities this install really has. cloudSaves needs a real iCloud
    // store and a signed-in account; a capture permission needs its usage string in the
    // build (asking without one terminates the app); notifications need a bundle.
    var has: [String] {
        var has = ["backgroundAudio", "downloads", "files", "keepAwake", "library", "network", "openExternal", "settings", "share", "tasks"]
            .filter { capabilities[$0] != nil }
        if capabilities["cloudSaves"] != nil, cloudIsReal, store?.syncing == true { has.append("cloudSaves") }
        #if os(iOS)
        // The folder in iCloud Drive: once made, whether it is; before, whether iCloud is signed
        // in. (iPhone and iPad only: the Mac keeps its own folder rule.)
        if capabilities["cloudFiles"] != nil, folder?.synced ?? (FileManager.default.ubiquityIdentityToken != nil) { has.append("cloudFiles") }
        #endif
        if capabilities["camera"] != nil, usage("NSCameraUsageDescription") { has.append("camera") }
        if capabilities["microphone"] != nil, usage("NSMicrophoneUsageDescription") { has.append("microphone") }
        if capabilities["notifications"] != nil, Notices.shared.available { has.append("notifications") }
        if capabilities["reviews"] != nil, platform?.reviewable == true { has.append("reviews") }
        if capabilities["location"] != nil, Location.shared.available { has.append("location") }
        #if os(iOS)
        // An app's container is in the device's backup (iCloud or a computer) already. Not the Mac's:
        // Time Machine may hold it, but it is off unless the user sets it up.
        if capabilities["deviceBackup"] != nil { has.append("deviceBackup") }
        if capabilities["motion"] != nil { has.append("motion") }
        // Take Photo in a file input's menu (iOS's only: a Mac's panel, like Android's, picks files).
        if capabilities["takePhoto"] != nil, usage("NSCameraUsageDescription") { has.append("takePhoto") }
        // Siri and the car's screen: only in a build made for them (ios/Siri.swift, ios/Car.swift).
        if capabilities["siri"] != nil, Library.shared.siriPermission != nil, usage("NSSiriUsageDescription") { has.append("siri") }
        if capabilities["car"] != nil, Library.hasCar { has.append("car") }
        // A build for the config's appLinks is given its domains (bin/ios.ts).
        if capabilities["appLinks"] != nil { has.append("appLinks") }
        #else
        if capabilities["appLinks"] != nil, signedWith("com.apple.developer.associated-domains") { has.append("appLinks") }
        #endif
        return has.sorted()
    }

    private func usage(_ key: String) -> Bool {
        Bundle.main.object(forInfoDictionaryKey: key) != nil
    }

    // What the player has granted. `ask` is for permissions.request: it asks the player if
    // the system has not yet, except in a run with nobody there to answer.
    private func permission(_ name: String, ask: Bool) async -> String {
        guard has.contains(name) else { return "unavailable" }
        switch name {
        case "notifications":
            return ask ? await Notices.shared.request(quietly: unattended) : await Notices.shared.state()
        case "location":
            // Nobody is there to answer in a contract run: it answers what is already so.
            return ask && !unattended ? await Location.shared.request() : Location.shared.state()
        case "siri":
            return await Library.shared.siriPermission?(ask && !unattended) ?? "unavailable"
        case "camera", "microphone":
            #if TOSIJS_WITHOUT_CAPTURE
            // Built without either (bin/ios.ts): the App Store asks a binary that can request
            // the camera for reasons to, even an app that never does.
            return "unavailable"
            #else
            let media: AVMediaType = name == "camera" ? .video : .audio
            guard AVCaptureDevice.default(for: media) != nil else { return "unavailable" }
            if ask, !unattended, AVCaptureDevice.authorizationStatus(for: media) == .notDetermined {
                _ = await AVCaptureDevice.requestAccess(for: media)
            }
            switch AVCaptureDevice.authorizationStatus(for: media) {
            case .notDetermined: return "prompt"
            case .authorized: return "granted"
            default: return "denied"
            }
            #endif
        default:
            // Motion has no system permission. The page asks WebKit (inside a tap), WebKit
            // asks the shell, and the shell says yes to what the config declares: see
            // `Guard` here and the motion step in src/swift.tjs.
            return "prompt"
        }
    }

    private func files(_ method: String) async throws -> AppFolder {
        if let folder { return folder }
        guard let makeFolder else { throw BridgeError(message: "\(method): this app has no files folder") }
        let made = await makeFolder()
        // Two first calls can overlap while the prompt is up: the first folder made is kept.
        if let folder {
            made.close()
            return folder
        }
        folder = made
        return made
    }

    func call(_ method: String, _ args: [String: Any]) async throws -> [String: Any] {
        func arg(_ name: String) throws -> String {
            guard let value = args[name] as? String else {
                throw BridgeError(message: "missing string argument \"\(name)\"")
            }
            return value
        }
        if let capability = methodCapability[method], capabilities[capability] == nil {
            throw BridgeError(message: "\(method): \"\(capability)\" is not declared in config.capabilities")
        }
        switch method {
        case "info":
            // Only a Mac build is a direct download; every other Apple platform this core
            // could be built for (iPhone, iPad, Vision Pro) is the App Store's.
            #if os(macOS)
            let target = "mac-direct"
            #else
            let target = "ios"
            #endif
            var said: [String: Any] = [
                "target": target, "shell": "swift", "durability": durability, "capabilities": has,
                "headless": headless, "textScale": textScale.current,
            ]
            // The shell plays audio itself (Playback.swift): for a page with a window only.
            if !headless { said["playback"] = "native" }
            return said
        case "appLinks.initial":
            // Asked once: the page has it now.
            let link = launchLink
            launchLink = nil
            return ["url": link ?? NSNull()]
        case "products.owned":
            return ["owned": appStore.enabled ? await appStore.owned() : data.owned]
        case "products.restore":
            return ["owned": appStore.enabled ? await appStore.restore() : data.owned]
        case "products.purchase":
            let productId = try arg("productId")
            // The account a purchase is for: a UUID (src/bridge.tjs ACCOUNT_TOKEN), checked
            // before anything else, store or no store.
            var account: UUID?
            if let given = args["account"], !(given is NSNull) {
                guard let text = given as? String, Store.isAccountToken(text), let uuid = UUID(uuidString: text) else {
                    throw BridgeError(message: "products.purchase: account \(given) is not a UUID")
                }
                account = uuid
            }
            guard appStore.enabled else {
                return ["status": "failed", "owned": data.owned, "reason": "this build has no store (no bundle id, or no products in the config)"]
            }
            let result = await appStore.purchase(productId, account: account)
            var answer: [String: Any] = ["status": result.status, "owned": result.owned]
            if let proof = result.proof { answer["proof"] = proof }
            if let reason = result.reason { answer["reason"] = reason }
            return answer
        case "products.proofs":
            return ["proofs": appStore.enabled ? await appStore.proofs() : []]
        case "products.prices":
            return ["prices": appStore.enabled ? await appStore.prices() : [:]]
        case "products.manage":
            return ["opened": try await appStore.manage(try arg("productId"))]
        case "achievements.unlocked":
            return ["unlocked": data.achievements]
        case "achievements.unlock":
            let id = try arg("achievementId")
            if !data.achievements.contains(id) {
                data.achievements.append(id)
                try persist()
            }
            return ["unlocked": data.achievements]
        case "store.get":
            return ["value": data.saves[try arg("key")] ?? NSNull()]
        case "store.set":
            let key = try arg("key"), value = try arg("value")
            if let store {
                do {
                    try store.set(key, value)
                } catch let error as SaveError {
                    throw BridgeError(message: "store.set: \(error.message)")
                }
                noteDurability()
            } else {
                data.saves[key] = value
                try persist()
            }
            return [:]
        case "store.remove":
            let key = try arg("key")
            if let store {
                try store.remove(key)
                noteDurability()
            } else {
                data.saves.removeValue(forKey: key)
                try persist()
            }
            return [:]
        case "store.keys":
            return ["keys": data.saves.keys.sorted()]
        case "splash.hide":
            hideSplash()
            return [:]
        case "lifecycle.settled":
            // The page's own half already let the shell's pending pause call return.
            return [:]
        case "awake.set":
            guard let on = args["on"] as? Bool else {
                throw BridgeError(message: "awake.set: \"on\" must be true or false")
            }
            return ["on": platform?.keepAwake(on) ?? false]
        case "links.open":
            let link = try arg("url")
            guard let url = allowedLink(link, entries: capabilities["openExternal"] as? [String] ?? []) else {
                throw BridgeError(message: "links.open: \"\(link)\" is not an allowed link")
            }
            if unattended { return [:] }
            guard let platform, await platform.open(url) else {
                throw BridgeError(message: "links.open: the system would not open \"\(link)\"")
            }
            return [:]
        case "share.open":
            return ["status": try await share(args)]
        case "net.text":
            let link = try arg("url")
            let entries = capabilities["network"] as? [String] ?? []
            guard link.hasPrefix("https://"), allowedLink(link, entries: entries) != nil else {
                throw BridgeError(message: "net.text: \"\(link)\" is not an https address the config's network allows")
            }
            return await readText(link, entries: entries, have: args["have"] as? String)
        case "downloads.start":
            let link = try arg("url")
            let name = try arg("name")
            let entries = capabilities["network"] as? [String] ?? []
            let cleartext = capabilities["cleartextMedia"] as? Bool ?? false
            guard allowedMediaLink(link, entries: entries, cleartext: cleartext) != nil, link.hasPrefix("https://") || (cleartext && link.hasPrefix("http://")) else {
                throw BridgeError(message: "downloads.start: \"\(link)\" is not an address the config's network (or cleartextMedia) allows")
            }
            guard Downloads.file(name) != nil else {
                throw BridgeError(message: "downloads.start: that is not a plain file name")
            }
            var bytes: [Int]? = nil
            if let raw = args["bytes"] {
                guard let pair = raw as? [Any], pair.count == 2,
                      let first = (pair[0] as? NSNumber)?.intValue, let last = (pair[1] as? NSNumber)?.intValue,
                      first >= 0, last >= first
                else { throw BridgeError(message: "downloads.start: bytes is [first, last]") }
                bytes = [first, last]
            }
            return ["status": Downloads.shared.start(link, name, bytes: bytes, entries: entries, cleartext: cleartext)]
        case "downloads.list":
            return ["files": Downloads.shared.list()]
        case "downloads.remove":
            let name = try arg("name")
            guard Downloads.file(name) != nil else {
                throw BridgeError(message: "downloads.remove: that is not a plain file name")
            }
            Downloads.shared.remove(name)
            return [:]
        case "media.update":
            guard let title = args["title"] as? String, !title.isEmpty, args["playing"] is Bool else {
                throw BridgeError(message: "media.update: a title, and playing true or false")
            }
            // The shell fetches the artwork, so it is held to the config's network, as net.text is.
            if let artwork = args["artwork"] {
                let entries = capabilities["network"] as? [String] ?? []
                guard let link = artwork as? String, link.hasPrefix("https://"), allowedLink(link, entries: entries) != nil else {
                    throw BridgeError(message: "media.update: artwork \"\(artwork)\" is not an https address the config's network allows")
                }
            }
            NowPlaying.shared.update(args, entries: capabilities["network"] as? [String] ?? [], kind: capabilities["library"] as? String)
            return ["status": mediaStatus()]
        case "media.stop":
            NowPlaying.shared.stop()
            return [:]
        // What can be played, and what is asked for by voice or from a car (Library.swift).
        case "library.set":
            try Library.shared.set(args, entries: capabilities["network"] as? [String] ?? [])
            return [:]
        case "library.asked":
            return ["ask": Library.shared.take() ?? NSNull()]
        case "library.answer":
            guard let seq = args["seq"] as? Int else { throw BridgeError(message: "library.answer: seq is the ask's number") }
            try Library.shared.answer(seq, LibraryAnswer(
                status: try arg("status"), id: args["id"] as? String, title: args["title"] as? String, subtitle: args["subtitle"] as? String))
            return [:]
        case "playback.load", "playback.play", "playback.pause", "playback.seek", "playback.rate",
             "playback.volume", "playback.unload":
            // A page with no window (a background task) has no player: the windowed page's is
            // the app's one.
            if headless { return ["status": "unavailable"] }
            let player = Playback.shared
            switch method {
            case "playback.load":
                let src = try arg("src")
                let entries = capabilities["network"] as? [String] ?? []
                let cleartext = capabilities["cleartextMedia"] as? Bool ?? false
                guard let (url, type, landing) = playbackSource(src, entries: entries, cleartext: cleartext, root: webRoot()) else {
                    throw BridgeError(message: "playback.load: \"\(src)\" is not an address the config's network (or cleartextMedia) allows, nor one of the app's own")
                }
                player.taken(args)
                player.speech = (capabilities["backgroundAudio"] as? String) == "speech"
                player.load(src: src, url: url, type: type, landing: landing)
                return ["status": "loading"]
            case "playback.seek":
                guard let position = (args["position"] as? NSNumber)?.doubleValue, position.isFinite, position >= 0 else {
                    throw BridgeError(message: "playback.seek: position is a number of seconds, 0 or more")
                }
                player.taken(args)
                player.seek(position)
            case "playback.rate":
                guard let rate = (args["rate"] as? NSNumber)?.doubleValue, rate > 0, rate <= 4 else {
                    throw BridgeError(message: "playback.rate: rate is the speed, more than 0 and at most 4")
                }
                player.taken(args)
                player.setRate(rate)
            case "playback.volume":
                guard let volume = (args["volume"] as? NSNumber)?.doubleValue, volume >= 0, volume <= 1 else {
                    throw BridgeError(message: "playback.volume: volume is from 0 to 1")
                }
                player.taken(args)
                player.setVolume(volume)
            case "playback.play":
                player.taken(args)
                player.play()
            case "playback.pause":
                player.taken(args)
                player.pause()
            default:
                player.taken(args)
                player.unload()
            }
            return ["status": "ok"]
        case "playback.state":
            if headless || !Playback.shared.loaded { return ["state": NSNull()] }
            return ["state": Playback.shared.state()]
        case "location.current":
            return ["fix": await Location.shared.current() ?? NSNull()]
        case "location.watch":
            guard let distance = args["distance"] as? Double, distance >= 0 else {
                throw BridgeError(message: "location.watch: distance is a number of metres, 0 or more")
            }
            return ["status": has.contains("location") ? await Location.shared.watch(distance: distance) : "unavailable"]
        case "location.stop":
            Location.shared.stop()
            return [:]
        case "location.fixes":
            return ["fixes": Location.shared.take()]
        case "tasks.schedule":
            guard let every = args["every"] as? Double, every >= 15 * 60 * 1000 else {
                throw BridgeError(message: "tasks.schedule: every is at least 15 minutes, in ms")
            }
            data.tasks = TaskRecord(every: every, lastRun: data.tasks?.lastRun)
            try persist()
            let status = platform?.scheduleTask(every: every / 1000, network: args["network"] as? Bool ?? false)
            return ["status": status ?? "foreground"]
        case "tasks.cancel":
            data.tasks?.every = nil
            try persist()
            platform?.cancelTask()
            return [:]
        case "tasks.info":
            return ["every": data.tasks?.every ?? NSNull(), "lastRun": data.tasks?.lastRun ?? NSNull()]
        case "tasks.due":
            defer { due = nil }
            return due.map { ["due": true, "deadline": $0] } ?? ["due": false, "deadline": NSNull()]
        case "tasks.done":
            due = nil
            data.tasks = TaskRecord(every: data.tasks?.every, lastRun: Date().timeIntervalSince1970 * 1000)
            try persist()
            let tell = whenDone
            whenDone = nil
            tell?(args["ok"] as? Bool ?? true)
            return [:]
        case "reviews.request":
            guard has.contains("reviews"), let platform else { return ["status": "unavailable"] }
            // Unattended, nobody would see the prompt: the shell answers as the store would.
            if unattended { return ["status": "requested"] }
            return ["status": platform.requestReview() ? "requested" : "unavailable"]
        case "reviews.open":
            guard has.contains("reviews"), let platform, let id = appStoreId else { return ["opened": false] }
            #if os(macOS)
            let page = URL(string: "macappstore://apps.apple.com/app/id\(id)?action=write-review")!
            #else
            let page = URL(string: "https://apps.apple.com/app/id\(id)?action=write-review")!
            #endif
            if unattended { return ["opened": true] }
            return ["opened": await platform.open(page)]
        case "permissions.settings":
            let name = try arg("name")
            guard ["camera", "location", "microphone", "motion", "notifications"].contains(name) else {
                throw BridgeError(message: "\(method): \"\(name)\" is not a permission")
            }
            guard capabilities[name] != nil else {
                throw BridgeError(message: "\(method): \"\(name)\" is not declared in config.capabilities")
            }
            guard has.contains(name), let platform else { return ["opened": false] }
            #if os(macOS)
            // System Settings' panes, by the names macOS still answers to.
            let pane = ["location": "Privacy_LocationServices", "camera": "Privacy_Camera", "microphone": "Privacy_Microphone"][name]
            let page = name == "notifications"
                ? URL(string: "x-apple.systempreferences:com.apple.preference.notifications")!
                : URL(string: "x-apple.systempreferences:com.apple.preference.security?\(pane ?? "Privacy")")!
            #else
            // The app's own page in Settings: iOS offers no public way to Location Services.
            let page = URL(string: name == "notifications" ? UIApplication.openNotificationSettingsURLString : UIApplication.openSettingsURLString)!
            #endif
            if unattended { return ["opened": true] }
            return ["opened": await platform.open(page)]
        case "permissions.query", "permissions.request":
            let name = try arg("name")
            guard ["camera", "location", "microphone", "motion", "notifications", "siri"].contains(name) else {
                throw BridgeError(message: "\(method): \"\(name)\" is not a permission")
            }
            guard capabilities[name] != nil else {
                throw BridgeError(message: "\(method): \"\(name)\" is not declared in config.capabilities")
            }
            return ["state": await permission(name, ask: method == "permissions.request")]
        case "notifications.schedule":
            guard let at = args["at"] as? Double else {
                throw BridgeError(message: "notifications.schedule: \"at\" must be a time in ms")
            }
            let status = try await Notices.shared.schedule(
                id: try arg("id"), title: try arg("title"), body: args["body"] as? String ?? "", at: at)
            return ["status": status]
        case "notifications.cancel":
            Notices.shared.cancel(try arg("id"))
            return [:]
        case "notifications.pending":
            return ["ids": await Notices.shared.pending()]
        case "notifications.opened":
            return ["ids": Notices.shared.takeOpened()]
        case "files.info":
            let folder = try await files(method)
            return ["kind": folder.kind, "visible": folder.visible, "synced": folder.synced]
        case "files.list":
            return ["files": try await files(method).list()]
        case "files.read":
            let data = try await files(method).read(try arg("name"))
            return ["base64": data?.base64EncodedString() ?? NSNull()]
        case "files.write":
            let name = try arg("name")
            guard let data = Data(base64Encoded: try arg("base64")) else {
                throw BridgeError(message: "files.write: \"\(name)\" is not base64")
            }
            try await files(method).write(name, data)
            return [:]
        case "files.remove":
            try await files(method).remove(try arg("name"))
            return [:]
        case "settings.values":
            var values: [String: Any] = [:]
            for key in settingKinds.keys {
                if let value = UserDefaults.standard.object(forKey: key),
                   JSONSerialization.isValidJSONObject([value]) { values[key] = value }
            }
            let show = settingsShowPending
            settingsShowPending = false
            return ["values": values, "show": show]
        case "settings.set":
            let key = try arg("key")
            guard let kind = settingKinds[key] else {
                throw BridgeError(message: "settings.set: \"\(key)\" is not a declared setting")
            }
            let value = args["value"] as Any
            let fits: Bool
            switch kind {
            case "toggle": fits = isBoolean(value)
            case "number": fits = isNumber(value)
            case "choice": fits = value is String || isNumber(value)
            default: fits = value is String
            }
            guard fits else {
                throw BridgeError(message: "settings.set: that is the wrong kind of value for \"\(key)\"")
            }
            UserDefaults.standard.set(value, forKey: key)
            settingsSeen = storedSettings()
            return [:]
        #if DEBUG
        case "debug.mode":
            // `try` names a button of the hello page to press at launch, so a capability
            // can be watched working without anyone tapping.
            // `store` says a purchase will complete with nobody there (the local test store).
            return [
                "contract": unattended,
                "try": ProcessInfo.processInfo.environment["TOSIJS_NATIVE_TRY"] ?? NSNull(),
                "store": await storeAnswersItself(),
                // Which launch of a contract run this is (bin/contract-shell.ts).
                "session": ProcessInfo.processInfo.environment["TOSIJS_NATIVE_SESSION"] ?? NSNull(),
            ]
        case "debug.reset":
            data = Persisted()
            // The settings this run declared, and the ones it is about to, start unset.
            let resetKinds = declaredSettingKinds((args["capabilities"] as? [String: Any] ?? bundled)["settings"])
            for key in Set(settingKinds.keys).union(resetKinds.keys) {
                UserDefaults.standard.removeObject(forKey: key)
            }
            settingsShowPending = false
            launchLink = nil
            NowPlaying.shared.stop()
            Playback.shared.unload()
            Location.shared.reset()
            Library.shared.reset()
            due = nil
            whenDone = nil
            platform?.cancelTask()
            try persist()
            try? FileManager.default.removeItem(
                at: url.deletingLastPathComponent().appendingPathComponent("tosijs-native.cloud.json"))
            capabilities = args["capabilities"] as? [String: Any] ?? bundled
            configure()
            if makeFolder != nil { try? await files(method).removeContractFiles() }
            await Notices.shared.removeContractNotices()
            _ = platform?.keepAwake(false)
            #if STOREKIT_TEST && canImport(StoreKitTest)
            // A fresh test store too: nothing owned.
            await storeTest?.reset(appStore)
            #endif
            return [:]
        case "debug.store.refund":
            // The App Store refunds the purchase; the shell hears of it as it would from
            // the real store.
            #if STOREKIT_TEST && canImport(StoreKitTest)
            guard let storeTest else {
                throw BridgeError(message: "debug.store.refund: this run has no test store")
            }
            try storeTest.refund(try arg("productId"))
            return [:]
            #else
            throw BridgeError(message: "debug.store.refund: this build has no test store")
            #endif
        case "debug.textScale":
            // The player sets the system's text size to this factor (null: back to the real one).
            if let scale = (args["scale"] as? NSNumber)?.doubleValue {
                guard scale >= 0.5, scale <= 4 else { throw BridgeError(message: "debug.textScale: scale, from 0.5 to 4, or null") }
                textScale.override = scale
            } else {
                textScale.override = nil
            }
            textScale.changed()
            return [:]
        case "debug.store.slow":
            // StoreKit slow to say what is owned, as it can be on a weak connection: the shell
            // forgets what it was told this launch, and says nothing for this long.
            guard let seconds = (args["seconds"] as? NSNumber)?.doubleValue, seconds >= 0, seconds <= 60 else {
                throw BridgeError(message: "debug.store.slow: seconds, from 0 to 60")
            }
            appStore.slow(seconds)
            return [:]
        case "debug.store.unserved":
            // StoreKit serving none of the app's products for this long, as when the App Store
            // is unreachable or the products are not set up (0: served again at once).
            guard let seconds = (args["seconds"] as? NSNumber)?.doubleValue, seconds >= 0, seconds <= 60 else {
                throw BridgeError(message: "debug.store.unserved: seconds, from 0 to 60")
            }
            appStore.unserved(seconds)
            return [:]
        case "debug.store.expire":
            // The subscription lapses: its period is over and it was not renewed.
            #if STOREKIT_TEST && canImport(StoreKitTest)
            guard let storeTest else {
                throw BridgeError(message: "debug.store.expire: this run has no test store")
            }
            try storeTest.expire(try arg("productId"))
            return [:]
            #else
            throw BridgeError(message: "debug.store.expire: this build has no test store")
            #endif
        case "debug.setting":
            // The player changes a setting in the system's own page (the iOS Settings app):
            // stored as that page stores it, with no check; nil removes it.
            let key = try arg("key")
            if let value = args["value"], !(value is NSNull) {
                UserDefaults.standard.set(value, forKey: key)
            } else {
                UserDefaults.standard.removeObject(forKey: key)
            }
            return [:]
        case "debug.showSettings":
            // The system asks the app to show its settings (the Mac's Settings…).
            emit("settings.show", [:])
            return [:]
        case "debug.top":
            // The player taps the status bar: the shell's catcher answers, if it is the one
            // scroll view iOS would find (TopTap.swift).
            #if os(iOS)
            guard let top = TopTap.shared else { throw BridgeError(message: "debug.top: no page in a window") }
            try top.tap()
            return [:]
            #else
            throw BridgeError(message: "debug.top: a Mac has no status bar to tap")
            #endif
        case "debug.interrupt":
            // Another app takes the audio (began), or gives it back (ended, resuming or not): the
            // notification the system would post, so the shell's own handling is what runs.
            #if os(iOS)
            let began = (args["phase"] as? String) != "ended"
            var info: [AnyHashable: Any] = [
                AVAudioSessionInterruptionTypeKey: (began ? AVAudioSession.InterruptionType.began : .ended).rawValue,
            ]
            if !began, args["resume"] as? Bool == true {
                info[AVAudioSessionInterruptionOptionKey] = AVAudioSession.InterruptionOptions.shouldResume.rawValue
            }
            NotificationCenter.default.post(
                name: AVAudioSession.interruptionNotification, object: AVAudioSession.sharedInstance(), userInfo: info)
            if began { Playback.shared.cutOff() }
            return [:]
            #else
            throw BridgeError(message: "debug.interrupt: a Mac's audio is not interrupted by another app")
            #endif
        case "debug.route":
            // The headphones go: iOS stops the player, and says so by its notification.
            #if os(iOS)
            Playback.shared.cutOff()
            NotificationCenter.default.post(
                name: AVAudioSession.routeChangeNotification, object: AVAudioSession.sharedInstance(),
                userInfo: [AVAudioSessionRouteChangeReasonKey: AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue])
            return [:]
            #else
            throw BridgeError(message: "debug.route: a Mac's player plays on when its headphones go")
            #endif
        case "debug.mediaReset":
            // The system's media service has started again, and every player made before is dead: the
            // notification iOS posts, or what it leads to on a Mac, which has none.
            #if os(iOS)
            NotificationCenter.default.post(name: AVAudioSession.mediaServicesWereResetNotification, object: AVAudioSession.sharedInstance())
            #else
            Playback.shared.remake()
            #endif
            return [:]
        case "debug.appLink":
            // The system hands the shell a link to the app's site, as the iOS scene and the Mac's
            // app delegate pass one on: `launch` for the one that launched the app.
            return ["taken": appLink(try arg("url"), launching: args["launch"] as? Bool == true)]
        case "debug.notification":
            // The player opens the app through this notification.
            Notices.shared.wasOpened(try arg("id"))
            return [:]
        case "debug.external":
            // A save arrives as the cloud would deliver it from another device, through the
            // save store's own merge.
            guard let memory else {
                throw BridgeError(message: "debug.external: this run has no stand-in cloud")
            }
            memory.deliver(try arg("key"), args["value"] as? String)
            return [:]
        case "debug.file":
            // A file arrives in the folder from outside the app; the folder's watcher notices.
            let name = try arg("name")
            guard let data = Data(base64Encoded: try arg("base64")) else {
                throw BridgeError(message: "debug.file: not base64")
            }
            try await files(method).writeFromOutside(name, data)
            return [:]
        case "debug.download":
            // A download kept as if fetched (plain: over plain HTTP, with cleartextMedia), for the
            // suite to see how it is served without going out to the internet.
            let name = try arg("name")
            guard let data = Data(base64Encoded: try arg("base64")), let file = Downloads.file(name) else {
                throw BridgeError(message: "debug.download: a plain name and base64")
            }
            try data.write(to: file)
            let meta: [String: Any] = [
                "type": args["type"] as? String ?? "", "total": data.count, "ranged": false,
                "url": "debug", "plain": args["plain"] as? Bool ?? false,
            ]
            try JSONSerialization.data(withJSONObject: meta).write(to: Downloads.folder.appendingPathComponent(name + Downloads.sidecar))
            return [:]
        case "debug.emit":
            // Sends an event to the page the way the shell's own lifecycle does.
            let event = try arg("event")
            if event == "pause" { pause() } else { emit(event, args["payload"] as? [String: Any] ?? [:]) }
            return [:]
        case "debug.holding":
            return ["holding": holding()]
        case "debug.media":
            // The player presses one of the system's media buttons: what the system's own would
            // do (NowPlaying.press), play and pause acting on the shell's player too.
            NowPlaying.shared.press(try arg("command"), args["position"] as? Double)
            return [:]
        case "debug.location":
            // The device reports positions, as the system's location service would.
            guard let fixes = args["fixes"] as? [[String: Any]] else {
                throw BridgeError(message: "debug.location: fixes")
            }
            Location.shared.keep(fixes)
            return [:]
        case "debug.library":
            // Siri or the car asks for something, and hears the page's answer.
            let said = await Library.shared.ask(
                id: args["id"] as? String, name: args["name"] as? String, latest: args["latest"] as? Bool ?? false,
                look: args["look"] as? Bool ?? false, from: args["from"] as? String ?? "siri", seconds: 5)
            return ["status": said.status, "id": said.id ?? NSNull(), "title": said.title ?? NSNull(), "subtitle": said.subtitle ?? NSNull()]
        case "debug.task":
            // The system wakes the app for a background run, as the platform's scheduler does.
            guard let deadline = args["deadline"] as? Double else { throw BridgeError(message: "debug.task: deadline") }
            wake(deadline, { _ in })
            return [:]
        case "debug.cue":
            // The page saying a moment has come (a scene staged for a screenshot), to whatever
            // reads the app's stdout (bin/screenshots.ts); unlike debug.report the app runs on.
            let cue = (args["cue"] as? String) ?? ""
            guard !cue.isEmpty, !cue.contains("\n") else { throw BridgeError(message: "debug.cue: one line of text") }
            print("TOSIJS_NATIVE_CUE \(cue)")
            fflush(stdout)
            return [:]
        case "debug.report":
            let report = args["report"] ?? NSNull()
            let json = (try? JSONSerialization.data(withJSONObject: report, options: [.fragmentsAllowed]))
                .flatMap { String(data: $0, encoding: .utf8) } ?? "null"
            print("TOSIJS_NATIVE_CONTRACT_REPORT \(json)")
            fflush(stdout)
            let failed = (report as? [[String: Any]])?.contains { ($0["outcome"] as? String) == "failed" } ?? true
            exit(failed ? 1 : 0)
        #endif
        default:
            throw BridgeError(message: "unknown method \"\(method)\"")
        }
    }

    // Checks what the page wants shared, writes its files where the sheet can read them,
    // and presents the sheet. Unattended, it stops after the checks.
    private func share(_ args: [String: Any]) async throws -> String {
        var items: [Any] = []
        if let text = args["text"] as? String, !text.isEmpty { items.append(text) }
        if let link = args["url"] as? String {
            guard link.hasPrefix("https://"), let url = URL(string: link) else {
                throw BridgeError(message: "share.open: url must be an https link (got \"\(link)\")")
            }
            items.append(url)
        }
        var files: [(name: String, data: Data)] = []
        for file in args["files"] as? [[String: Any]] ?? [] {
            guard let name = file["name"] as? String, AppFolder.plain(name) else {
                throw BridgeError(message: "share.open: a file name must be a plain name, not a path")
            }
            guard let data = (file["base64"] as? String).flatMap({ Data(base64Encoded: $0) }) else {
                throw BridgeError(message: "share.open: file \"\(name)\" is not base64")
            }
            files.append((name, data))
        }
        guard !items.isEmpty || !files.isEmpty else {
            throw BridgeError(message: "share.open: nothing to share")
        }
        if unattended { return "cancelled" }
        guard let platform else { return "unavailable" }
        var folder: URL?
        if !files.isEmpty {
            // A fresh folder per share, so a name cannot land on anything that exists.
            let made = FileManager.default.temporaryDirectory
                .appendingPathComponent("share-\(UUID().uuidString)", isDirectory: true)
            try FileManager.default.createDirectory(at: made, withIntermediateDirectories: true)
            for file in files {
                let url = made.appendingPathComponent(file.name)
                try file.data.write(to: url)
                items.append(url)
            }
            folder = made
        }
        let status = await platform.share(title: args["title"] as? String, items: items)
        if let folder { try? FileManager.default.removeItem(at: folder) }
        return status
    }
}

@MainActor
func isAppFrame(_ frame: WKFrameInfo) -> Bool {
    let origin = frame.securityOrigin
    return frame.isMainFrame && origin.protocol == appOrigin.scheme && origin.host == appOrigin.host
        && origin.port == 0
}

// What the page may load, as a Content-Security-Policy on every page the shell serves. The
// policy is made when the app is built, from its config (`contentSecurityPolicy` in
// src/config.tjs: the app's own files, and its `network` entries for data), and is in the
// bundled config as `csp`. This is what an app with no config gets: the app's own files,
// and nothing from the network.
let closedContentSecurityPolicy = [
    "default-src 'self'",
    "script-src 'self' 'wasm-unsafe-eval'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "media-src 'self' data: blob:",
    "font-src 'self' data:",
    "worker-src 'self' blob:",
    "connect-src 'self'",
    "frame-src 'self' blob: data:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
].joined(separator: "; ")

// The web view shows the app and nothing else. A link, a script or a redirect cannot take it
// to another site (which would then be talking to the bridge), nothing opens a second
// window, and if the system kills the page's process the page is loaded again rather than
// left as a blank screen.
@MainActor
final class Guard: NSObject, WKNavigationDelegate, WKUIDelegate {
    // Whether the app's config declares a capability (set by Bridge).
    var declares: (String) -> Bool = { _ in false }
    // Told when the page has loaded (set by Bridge).
    var loaded: () -> Void = {}

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        loaded()
    }

    func webView(
        _ webView: WKWebView, decidePolicyFor action: WKNavigationAction
    ) async -> WKNavigationActionPolicy {
        guard let url = action.request.url else { return .cancel }
        // The app's origin only: never tosijs://downloads, which holds what other hosts sent.
        if url.scheme == appOrigin.scheme, url.host == appOrigin.host { return .allow }
        // A frame inside the page may hold what the page itself made (srcdoc, a blob).
        let inFrame = action.targetFrame.map { !$0.isMainFrame } ?? false
        if inFrame, ["about", "blob", "data"].contains(url.scheme ?? "") { return .allow }
        return .cancel
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        if webView.url != nil { webView.reload() } else { webView.load(URLRequest(url: startURL)) }
    }

    func webView(
        _ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        nil
    }

    // The camera, the microphone and (on iOS) motion: granted to the app's own page for
    // what the config declares, with no second prompt from WebKit, and refused for the rest.
    // The system's own prompt comes first and is decided by the usage strings the build
    // wrote, which are the declared ones and no others.
    func webView(
        _ webView: WKWebView, decideMediaCapturePermissionsFor origin: WKSecurityOrigin,
        initiatedBy frame: WKFrameInfo, type: WKMediaCaptureType
    ) async -> WKPermissionDecision {
        let needs = type == .camera ? ["camera"] : type == .microphone ? ["microphone"] : ["camera", "microphone"]
        return isAppFrame(frame) && needs.allSatisfy(declares) ? .grant : .deny
    }

    #if os(macOS)
    // A file input: the system's open panel, as a sheet on the app's window. Without this WebKit
    // cancels a file input at once on the Mac (spikes/files.md, board #4513). Every file is
    // offered: WebKit does not tell the app what the input accepts. Only for the app's own
    // pages (a frame of the app's may hold an input too); WebKit asks only for a user's click.
    func webView(
        _ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
        initiatedByFrame frame: WKFrameInfo
    ) async -> [URL]? {
        let origin = frame.securityOrigin
        guard origin.protocol == appOrigin.scheme, origin.host == appOrigin.host, origin.port == 0 else { return nil }
        let panel = NSOpenPanel()
        panel.canChooseFiles = true
        panel.canChooseDirectories = parameters.allowsDirectories
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        let answer = if let window = webView.window { await panel.beginSheetModal(for: window) } else { panel.runModal() }
        return answer == .OK ? panel.urls : nil
    }
    #endif

    #if os(iOS)
    func webView(
        _ webView: WKWebView, requestDeviceOrientationAndMotionPermissionFor origin: WKSecurityOrigin,
        initiatedByFrame frame: WKFrameInfo
    ) async -> WKPermissionDecision {
        isAppFrame(frame) && declares("motion") ? .grant : .deny
    }
    #endif
}

@MainActor
public final class Bridge: NSObject, WKScriptMessageHandlerWithReply {
    let shell = Shell(root: webRoot())
    let guardian = Guard()
    let splash = Splash()
    weak var webView: WKWebView?
    private var holds = 0
    // The page has loaded once: a link that comes before then is the one that launched the app.
    private var pageLoaded = false

    public init(platform: Platform, headless: Bool = false) {
        super.init()
        shell.platform = platform
        shell.headless = headless
        shell.emit = { [weak self] event, payload in self?.emit(event, payload) }
        shell.textScale.emit = { [weak self] event, payload in self?.emit(event, payload) }
        shell.pause = { [weak self] in self?.pause() }
        shell.deliverTask = { [weak self] deadline in self?.deliverTask(deadline) }
        shell.hideSplash = { [weak self] in self?.splash.hide() }
        // A page that never says it is ready (`native.ready()`) still gets the screen.
        guardian.loaded = { [weak self] in
            self?.pageLoaded = true
            DispatchQueue.main.asyncAfter(deadline: .now() + 3) { self?.splash.hide() }
        }
        Downloads.shared.emit = { [weak self] event, payload in self?.emit(event, payload) }
        if !headless {
            NowPlaying.shared.emit = { [weak self] event, payload in self?.emit(event, payload) }
            NowPlaying.shared.emitHeld = { [weak self] event, payload in self?.emitHeld(event, payload) }
            Playback.shared.emit = { [weak self] event, payload in self?.emit(event, payload) }
            Location.shared.emit = { [weak self] event, payload in self?.emit(event, payload) }
            // Held, so a page in the background is awake to start what was asked for.
            Library.shared.deliver = { [weak self] ask, seconds in self?.emitHeld("library", ask, seconds: min(seconds, 9)) }
        }
        shell.holding = { [weak self] in (self?.holds ?? 0) > 0 }
        guardian.declares = { [weak self] name in self?.shell.capabilities[name] != nil }
        Notices.shared.emit = { [weak self] event, payload in self?.emit(event, payload) }
    }

    /// The app is leaving the foreground, quitting, or the machine is going to sleep. Asks
    /// the page to pause and waits for its answer; `done` runs when the page has finished
    /// (its pause listeners and its saves), or gave up waiting.
    ///
    /// The pending call is the hold: WebKit keeps a page running only while it owes the app
    /// an answer, so this is what lets a save finish after the app is backgrounded. The
    /// platform's own hold keeps the app process alive beside it.
    public func pause(then done: (@MainActor () -> Void)? = nil) {
        guard let webView else {
            done?()
            return
        }
        let release = shell.platform?.holdAwake()
        holds += 1
        webView.callAsyncJavaScript(
            "return await globalThis.__tosijsNative?.pause()", arguments: [:], in: nil, in: .page
        ) { [weak self] _ in
            MainActor.assumeIsolated {
                self?.holds -= 1
                release?()
                done?()
            }
        }
    }

    /// The system woke the app for a run of its task: the page runs it while this call is
    /// pending (the same hold as the pause), or asks for it in `tasks.due` if it has no
    /// handler yet. `done` hears when the page says the run is over.
    public func wake(deadline: Date, done: @escaping (Bool) -> Void) {
        shell.wake(deadline.timeIntervalSince1970 * 1000, done)
    }

    /// Whether the task ran within half its interval: then the system's run is skipped, so
    /// it runs at most about once per interval (a run the page did itself, catch-up or its
    /// timer, counts). The Kotlin shell's job does the same.
    public var taskRanRecently: Bool {
        guard let every = shell.data.tasks?.every, let last = shell.data.tasks?.lastRun else { return false }
        return Date().timeIntervalSince1970 * 1000 - last < every / 2
    }

    // The run was cut off (its time ran out, or the player opened the app).
    public func abandonRun() {
        shell.due = nil
        shell.whenDone = nil
    }

    func deliverTask(_ deadline: Double) {
        guard let webView else { return }
        webView.callAsyncJavaScript(
            "return await globalThis.__tosijsNative?.task(deadline)", arguments: ["deadline": deadline], in: nil,
            in: .page
        ) { _ in }
    }

    /// The system opened the app with a link to its site (a Universal Link). Before the page
    /// has loaded it is the link that launched the app, which the page asks for once
    /// (`appLinks.initial`); after, the page hears of it (`appLink`). Only a link the config's
    /// appLinks claim is taken: false for any other.
    @discardableResult
    public func appLink(_ url: URL) -> Bool {
        shell.appLink(url.absoluteString, launching: !pageLoaded)
    }

    /// The system asks the app to show its settings: the Mac's Settings… (⌘,).
    public func showSettings() {
        emit("settings.show", [:])
    }

    /// The config declares settings, so the app offers Settings….
    public var declaresSettings: Bool {
        shell.capabilities["settings"] != nil
    }

    /// The app is back.
    public func resume() {
        shell.resumed()
        emit("resume", [:])
    }

    /// The app is in front again without having been paused (a Mac app that was behind
    /// another). A refund, or an approved Ask to Buy, may have happened meanwhile.
    public func activated() {
        shell.activated()
    }

    // An event for the page: a CustomEvent on window named tosijs-native:<event>, which
    // src/swift.tjs listens for.
    func emit(_ event: String, _ payload: [String: Any]) {
        guard let webView, event.allSatisfy({ $0.isLetter || $0 == "." }),
              let detail = (try? JSONSerialization.data(withJSONObject: payload))
                  .flatMap({ String(data: $0, encoding: .utf8) })
        else { return }
        webView.evaluateJavaScript(
            "window.dispatchEvent(new CustomEvent('tosijs-native:\(event)', { detail: \(detail) }))")
    }

    // An event the page must act on before iOS suspends it: delivered in a call the page owes
    // an answer to (WebKit keeps a page running only while it does, as for the pause), which
    // gives it `seconds` to act, beside the platform's own hold on the process.
    func emitHeld(_ event: String, _ payload: [String: Any], seconds: Double = 1.5) {
        guard let webView, event.allSatisfy({ $0.isLetter || $0 == "." }),
              let detail = (try? JSONSerialization.data(withJSONObject: payload))
                  .flatMap({ String(data: $0, encoding: .utf8) })
        else { return }
        let release = shell.platform?.holdAwake()
        holds += 1
        webView.callAsyncJavaScript(
            "window.dispatchEvent(new CustomEvent('tosijs-native:\(event)', { detail: \(detail) })); "
                + "await new Promise((done) => setTimeout(done, \(Int(seconds * 1000)))); return true",
            arguments: [:], in: nil, in: .page
        ) { [weak self] _ in
            MainActor.assumeIsolated {
                self?.holds -= 1
                release?()
            }
        }
    }

    public func userContentController(
        _ controller: WKUserContentController, didReceive message: WKScriptMessage,
        replyHandler: @escaping @MainActor @Sendable (Any?, String?) -> Void
    ) {
        // Only the app's own page, in the main frame of this web view. Any frame inside it
        // (another origin, srcdoc, sandboxed) gets nothing, and so does the main frame if it
        // ever shows anything else.
        guard message.webView === webView, isAppFrame(message.frameInfo) else {
            replyHandler(nil, "the bridge only answers the app's own page")
            return
        }
        guard let body = message.body as? [String: Any], let method = body["method"] as? String else {
            replyHandler(nil, "a bridge call is { method, args }")
            return
        }
        let args = body["args"] as? [String: Any] ?? [:]
        Task { @MainActor in
            do {
                replyHandler(try await shell.call(method, args), nil)
            } catch let error as BridgeError {
                replyHandler(nil, error.message)
            } catch {
                replyHandler(nil, error.localizedDescription)
            }
        }
    }
}

// The media type a file is served with, by its extension. A browser will not play audio,
// use a font or compile WebAssembly served as the wrong type. The same table as the Kotlin
// shell's (TYPES in MainActivity.kt): keep the two in step; the hello page checks a sample.
let mediaTypes = [
    "html": "text/html", "js": "text/javascript", "mjs": "text/javascript", "css": "text/css",
    "json": "application/json", "svg": "image/svg+xml", "txt": "text/plain", "wasm": "application/wasm",
    "png": "image/png", "jpg": "image/jpeg", "jpeg": "image/jpeg", "webp": "image/webp",
    "avif": "image/avif", "gif": "image/gif", "ico": "image/x-icon", "mp3": "audio/mpeg",
    "ogg": "audio/ogg", "wav": "audio/wav", "m4a": "audio/mp4", "mp4": "video/mp4",
    "webm": "video/webm", "woff2": "font/woff2", "woff": "font/woff", "ttf": "font/ttf",
    "otf": "font/otf", "glb": "model/gltf-binary", "gltf": "model/gltf+json",
]

// The most of a download one range answer carries.
let downloadPiece = 4 * 1024 * 1024

// Serves the web build from `root` at tosijs://app/, and nothing outside it, and downloads
// (Downloads.swift) at tosijs://downloads/<name>, an origin of their own.
/*
  What the shell's player opens for a source (Playback.swift), or nil if it may not: a download
  by its src (the file, and its type from the sidecar), one of the app's own files, or an address
  the network allows (allowedMediaLink, as downloads.start). Where the network allows less than
  all of https, the address's redirects are followed and checked first (Playback.landing), since
  AVPlayer would follow them unasked.
*/
@MainActor
func playbackSource(_ src: String, entries: [String], cleartext: Bool, root: URL) -> (URL, String?, (@Sendable () async -> Result<URL, PlaybackFailure>)?)? {
    let downloads = "\(downloadsOrigin.scheme)://\(downloadsOrigin.host)/"
    let app = "\(appOrigin.scheme)://\(appOrigin.host)/"
    func pathOf(_ rest: Substring) -> String? {
        let end = rest.firstIndex(where: { $0 == "?" || $0 == "#" }) ?? rest.endIndex
        return String(rest[..<end]).removingPercentEncoding
    }
    if src.hasPrefix(downloads) {
        guard let name = pathOf(src.dropFirst(downloads.count)), let file = Downloads.file(name),
              FileManager.default.fileExists(atPath: file.path)
        else { return nil }
        return (file, Downloads.type(of: name), nil)
    }
    if src.hasPrefix(app) {
        let base = root.standardizedFileURL
        guard let path = pathOf(src.dropFirst(app.count)), !path.isEmpty else { return nil }
        let file = base.appendingPathComponent(path).standardizedFileURL
        guard file.path.hasPrefix(base.path + "/"), FileManager.default.fileExists(atPath: file.path) else { return nil }
        return (file, nil, nil)
    }
    guard src.hasPrefix("https://") || (cleartext && src.hasPrefix("http://")),
          let url = allowedMediaLink(src, entries: entries, cleartext: cleartext)
    else { return nil }
    if entries.contains("https://") { return (url, nil, nil) }
    return (url, nil, { await Playback.landing(url, entries: entries, cleartext: cleartext) })
}

final class Files: NSObject, WKURLSchemeHandler {
    let root: URL
    // The policy served with every page: the bundled config's, or closed.
    let policy: String

    init(root: URL) {
        self.root = root.standardizedFileURL
        policy = bundledConfig(root)?["csp"] as? String ?? closedContentSecurityPolicy
    }

    func webView(_ webView: WKWebView, start task: any WKURLSchemeTask) {
        let path = task.request.url?.path ?? "/"
        let host = task.request.url?.host
        // A download (Downloads.swift) is served from the caches, by its plain name, and only
        // at its own origin; the app's origin serves the web build and nothing else.
        let downloadName = host == downloadsOrigin.host ? String(path.dropFirst()) : nil
        let download = downloadName.flatMap { Downloads.file($0) }
        if let downloadName, task.request.httpMethod == "OPTIONS" {
            // The page asking (CORS) before it reads a range of one with fetch: never granted for
            // one that came over plain HTTP.
            let headers = Downloads.servedHeaders(type: "application/octet-stream", readable: !Downloads.plain(downloadName))
            task.didReceive(HTTPURLResponse(url: task.request.url!, statusCode: 204, httpVersion: nil, headerFields: headers)!)
            task.didFinish()
            return
        }
        let file = download ?? root.appendingPathComponent(path == "/" ? "index.html" : path).standardizedFileURL
        guard host == appOrigin.host || download != nil, download != nil || file.path.hasPrefix(root.path + "/"),
              let size = (try? FileManager.default.attributesOfItem(atPath: file.path))?[.size] as? Int,
              let handle = try? FileHandle(forReadingFrom: file)
        else {
            task.didFailWithError(URLError(.fileDoesNotExist))
            return
        }
        defer { try? handle.close() }
        let kind = file.pathExtension.lowercased()
        var headers: [String: String]
        if let downloadName {
            let type = Downloads.servedType(Downloads.type(of: downloadName), name: downloadName)
            let plain = Downloads.plain(downloadName)
            // One that came over plain HTTP is served as audio or video only, and unreadable.
            if plain && !Downloads.media(type) {
                task.didFailWithError(URLError(.fileDoesNotExist))
                return
            }
            headers = Downloads.servedHeaders(type: type, readable: !plain)
        } else {
            headers = ["Content-Type": mediaTypes[kind] ?? "application/octet-stream", "Accept-Ranges": "bytes"]
            if kind == "html" { headers["Content-Security-Policy"] = policy }
        }
        // Audio and video are read in pieces (a Range request), and Apple's media stack will
        // not play a file served any other way.
        var status = 200
        var body = Data()
        switch byteRange(task.request.value(forHTTPHeaderField: "Range"), size: size) {
        case .whole:
            body = (try? handle.readToEnd()) ?? Data()
        case .piece(let first, var last):
            // A download is answered a few megabytes at a time, however much is asked for (the
            // media stack asks again for the rest), so a podcast never sits in memory whole. A
            // debug build answers every range 1 KB at a time, so the contract's own sounds prove
            // the media stack takes an answer shorter than it asked for.
            #if DEBUG
            last = min(last, first + 1023)
            #else
            if download != nil { last = min(last, first + downloadPiece - 1) }
            #endif
            try? handle.seek(toOffset: UInt64(first))
            body = (try? handle.read(upToCount: last - first + 1)) ?? Data()
            status = 206
            headers["Content-Range"] = "bytes \(first)-\(last)/\(size)"
        case .unsatisfiable:
            status = 416
            headers["Content-Range"] = "bytes */\(size)"
        }
        headers["Content-Length"] = String(body.count)
        let response = HTTPURLResponse(
            url: task.request.url!, statusCode: status, httpVersion: nil, headerFields: headers)!
        task.didReceive(response)
        task.didReceive(body)
        task.didFinish()
    }

    func webView(_ webView: WKWebView, stop task: any WKURLSchemeTask) {}
}

// What part of a file a Range header asks for. One range, in bytes, as browsers send it
// (`bytes=0-99`, `bytes=100-`, `bytes=-100`); anything else is answered with the whole
// file, which a server may always do. The same rule as the Kotlin and Tauri shells'.
enum ByteRange: Equatable {
    case whole
    case piece(Int, Int)
    case unsatisfiable
}

func byteRange(_ header: String?, size: Int) -> ByteRange {
    guard let header, header.hasPrefix("bytes="), !header.contains(",") else { return .whole }
    let spec = header.dropFirst("bytes=".count).split(separator: "-", omittingEmptySubsequences: false)
    guard spec.count == 2 else { return .whole }
    let (from, to) = (Int(spec[0]), Int(spec[1]))
    if spec[0].isEmpty {
        guard let suffix = to, suffix > 0 else { return .unsatisfiable }
        return size == 0 ? .unsatisfiable : .piece(max(0, size - suffix), size - 1)
    }
    guard let first = from, spec[1].isEmpty || to != nil else { return .whole }
    guard first < size else { return .unsatisfiable }
    let last = min(to ?? size - 1, size - 1)
    return last < first ? .whole : .piece(first, last)
}

// The shell's copy of the app's config, written into the web root when the app is built.
func bundledConfig(_ root: URL) -> [String: Any]? {
    (try? Data(contentsOf: root.appendingPathComponent("tosijs-native.config.json")))
        .flatMap { try? JSONSerialization.jsonObject(with: $0) } as? [String: Any]
}

/// Whether the app's config declares tasks: the app registers its background task only then.
public func declaresTasks() -> Bool {
    (bundledConfig(webRoot())?["capabilities"] as? [String: Any])?["tasks"] != nil
}

/// The app declares `library`: Siri or a car may need its page with no window.
public func declaresLibrary() -> Bool {
    (bundledConfig(webRoot())?["capabilities"] as? [String: Any])?["library"] != nil
}

/// The app's name, as its config gives it: what a window is titled.
public func appName() -> String {
    bundledConfig(webRoot())?["name"] as? String
        ?? Bundle.main.object(forInfoDictionaryKey: "CFBundleName") as? String ?? "tosijs-native"
}

// The web build: `web` in the app's resources; debug builds may point elsewhere.
func webRoot() -> URL {
    #if DEBUG
    if let dir = ProcessInfo.processInfo.environment["TOSIJS_NATIVE_WEB"] {
        return URL(fileURLWithPath: dir)
    }
    #endif
    return Bundle.main.resourceURL!.appendingPathComponent("web")
}

#if os(iOS)
// On iOS a file input that accepts images, or anything (no accept), opens a menu with Take
// Photo, and picking it kills an app with no camera usage string (WebKit bug 236981, open
// since 2022): every app that declares neither camera nor takePhoto. WebKit's chooser is private, so the
// shell cannot take Take Photo out of it; instead, as a file input is opened (a tap, a label,
// the keyboard, click() or showPicker(), on an input in the page or not), one that would offer
// the camera is made to accept any file (public.data, which WebKit does not count as an
// image) and loses `capture`. The chooser then goes straight to Files, where images can still
// be picked. Declaring camera or takePhoto brings back Take Photo and the photo library (board
// #4807). With takePhoto alone, only for an input of pictures: one that could bring a film as
// well offers Take Video, which needs the microphone too, and this app declares no microphone for it.
// A native app's page doesn't zoom. iOS's web view lets a pinch, or a quick second tap (on a
// skip button pressed twice, say), zoom the page unless its viewport says otherwise, which an app's
// page rarely does (the owner, 2026-12-08: "It's easy to accidentally zoom it now"). So the
// viewport is held at its scale (the web view honours user-scalable=no; Safari doesn't, which is
// why it stays the page's own choice on the web) and taps are never double-tap zooms (touch-action:
// manipulation, which descendants inherit by intersection). The system's own Zoom still works.
// The window's safe area, for the page from its first frame (iOS). WebKit gives a page
// env(safe-area-inset-*) only once its web process has the web view's insets, some 0.3 s after
// the page begins (measured in the iPhone 17 Pro Simulator: 0 → 62 px at the top, 0 → 34 at the
// bottom, 0.4 s in), so everything kept clear of the status bar and the home indicator jumped
// down after the launch screen had gone (the podcast app's Settings, seen by the owner on an
// iPhone). Pages pad by max(env(...), var(--tosi-safe-...)), the variables Android's shell sets;
// here they hold the window's insets until WebKit's own arrive, and are dropped then, so env()
// follows rotation from there on. A window with no insets at all gives up after three seconds.
func safeAreaScript(_ insets: [Double]) -> String {
    let px = insets.map { "\($0)px" }
    return """
        (() => {
          const root = document.documentElement
          const sides = { top: '\(px[0])', right: '\(px[1])', bottom: '\(px[2])', left: '\(px[3])' }
          for (const side in sides) root.style.setProperty('--tosi-safe-' + side, sides[side])
          const probe = document.createElement('div')
          probe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)'
          root.append(probe)
          const started = Date.now()
          const settle = () => {
            const style = getComputedStyle(probe)
            const arrived = [style.paddingTop, style.paddingRight, style.paddingBottom, style.paddingLeft].some((side) => parseFloat(side) > 0)
            if (!arrived && Date.now() - started < 3000) return requestAnimationFrame(settle)
            for (const side in sides) root.style.removeProperty('--tosi-safe-' + side)
            probe.remove()
          }
          requestAnimationFrame(settle)
        })()
        """
}

let noPageZoom = """
    (() => {
      const head = document.head || document.documentElement
      let meta = document.querySelector('meta[name="viewport"]')
      if (!meta) {
        meta = document.createElement('meta')
        meta.name = 'viewport'
        meta.content = 'width=device-width, initial-scale=1'
        head.append(meta)
      }
      const kept = meta.content.split(',').map((part) => part.trim())
        .filter((part) => part && !/^(maximum-scale|minimum-scale|user-scalable)\\s*=/i.test(part))
      meta.content = [...kept, 'maximum-scale=1', 'user-scalable=no'].join(', ')
      const style = document.createElement('style')
      style.textContent = 'html { touch-action: manipulation; }'
      head.append(style)
    })()
    """

func fileChooserScript(takesPhotos: Bool) -> String { """
    (() => {
      const ANY_FILE = 'application/octet-stream'
      // Extensions iOS takes for images or video, either of which brings the camera.
      const FILMS = ['mov', 'mp4', 'm4v', '3gp', 'avi', 'webm', 'mkv']
      const SHOWN = \(takesPhotos) ? FILMS : ['jpg', 'jpeg', 'png', 'gif', 'heic', 'heif', 'webp', 'avif',
        'tif', 'tiff', 'bmp', 'svg', 'ico', ...FILMS]
      const offersCamera = (accept) => {
        const kinds = accept.split(',').map((kind) => kind.trim().toLowerCase()).filter(Boolean)
        return kinds.length === 0 || kinds.some((kind) =>
          (!\(takesPhotos) && kind.startsWith('image/')) || kind.startsWith('video/') ||
          SHOWN.includes(kind.startsWith('.') ? kind.slice(1) : kind))
      }
      let told = false
      const tame = (input) => {
        if (!input || input.localName !== 'input' || input.type !== 'file') return
        if (!offersCamera(input.getAttribute('accept') || '')) {
          if (!\(takesPhotos)) input.removeAttribute('capture')
          return
        }
        input.removeAttribute('capture')
        input.setAttribute('accept', ANY_FILE)
        if (told) return
        told = true
        console.warn(\(takesPhotos)
          ? 'tosijs-native: this app declares takePhoto, which is for pictures alone, so a file ' +
            'chooser that could bring a film as well offers Files instead. Give the input ' +
            'accept="image/*" for Take Photo and the photo library.'
          : 'tosijs-native: this app declares neither takePhoto nor camera, so a file chooser that ' +
            'would offer Take Photo (which crashes an app without it) offers Files instead. ' +
            'Declare takePhoto in the config for Take Photo and the photo library.')
      }
      // On the window, capturing: before any listener of the page's.
      addEventListener('click', (event) => tame(event.composedPath()[0]), true)
      const proto = HTMLInputElement.prototype
      const click = proto.click
      proto.click = function () { tame(this); return click.call(this) }
      if (proto.showPicker) {
        const showPicker = proto.showPicker
        proto.showPicker = function () { tame(this); return showPicker.call(this) }
      }
    })()
    """
}
#endif

// The configured web view both apps put in their window: the bridge handler, the scheme,
// the guard, and the page.
@MainActor
/// `safeArea`: the window's insets (top, right, bottom, left, in points), for the page before
/// WebKit has them (`safeAreaScript`); nil where there are none to give (the Mac, a headless page).
public func makeWebView(bridge: Bridge, safeArea: [Double]? = nil) -> WKWebView {
    let config = WKWebViewConfiguration()
    config.userContentController.addScriptMessageHandler(bridge, contentWorld: .page, name: "tosijsNative")
    config.setURLSchemeHandler(Files(root: webRoot()), forURLScheme: appOrigin.scheme)
    // Without this the page has no Fullscreen API at all, and a game wants one.
    config.preferences.isElementFullscreenEnabled = true
    // The app's own sound plays as a native app's does, without a tap first (the Kotlin shell
    // does the same). The page is only ever the app's own files. A game that should go quiet
    // with the ring/silent switch says so itself: navigator.audioSession.type = 'ambient'.
    config.mediaTypesRequiringUserActionForPlayback = []
    #if os(iOS)
    // Video plays in the page, not taken over full screen.
    config.allowsInlineMediaPlayback = true
    #endif
    // The same on both platforms: a script cannot open a window by itself (macOS would let it).
    config.preferences.javaScriptCanOpenWindowsAutomatically = false
    // With only one of camera and microphone declared, a page asking for the other would
    // get the app terminated by the system (its usage string is missing), and nothing the
    // shell answers afterwards prevents that. So the page is stopped before it asks.
    // takePhoto brings the camera's usage string and not the camera: it counts as one of the two.
    let capture = (camera: bridge.shell.bundled["camera"] != nil, microphone: bridge.shell.bundled["microphone"] != nil)
    if capture.camera != capture.microphone || (!capture.camera && bridge.shell.bundled["takePhoto"] != nil) {
        let guardScript = """
            (() => {
              // On the class, not on navigator.mediaDevices: WebKit drops that object when nothing
              // holds it and makes another, without what was put on it, so the page reached the
              // real one (6 launches of 15 on a Mac, 1 January 2027).
              const proto = window.MediaDevices && MediaDevices.prototype
              if (!proto || !proto.getUserMedia) return
              const real = proto.getUserMedia
              proto.getUserMedia = function (constraints) {
                const wants = constraints || {}
                if ((wants.video && !\(capture.camera)) || (wants.audio && !\(capture.microphone))) {
                  return Promise.reject(new DOMException('tosijs-native: not declared in the config', 'NotAllowedError'))
                }
                return real.call(this, constraints)
              }
            })()
            """
        config.userContentController.addUserScript(
            WKUserScript(source: guardScript, injectionTime: .atDocumentStart, forMainFrameOnly: false))
    }
    // The system's text size, as --tosi-text-scale from the page's first script (TextScale.swift).
    bridge.shell.textScale.install(config.userContentController)
    #if os(iOS)
    if let safeArea, safeArea.count == 4 {
        config.userContentController.addUserScript(
            WKUserScript(source: safeAreaScript(safeArea), injectionTime: .atDocumentStart, forMainFrameOnly: true))
    }
    config.userContentController.addUserScript(
        WKUserScript(source: noPageZoom, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
    if bridge.shell.bundled["camera"] == nil {
        config.userContentController.addUserScript(
            WKUserScript(
                source: fileChooserScript(takesPhotos: bridge.shell.bundled["takePhoto"] != nil),
                injectionTime: .atDocumentStart, forMainFrameOnly: false))
    }
    #endif
    // An app with a task: a suspended page cannot run when the system wakes the app for it
    // (WebKit refuses the shell's call), so the page is throttled instead of suspended in the
    // background (spikes/background-apple.md). Seen to work in the Simulator's RunningBoard
    // log; not yet on a device.
    // So too for background audio: the shell's player plays on with the app in the background,
    // and the page must hear its reports there (its end, to start what follows).
    if bridge.shell.bundled["tasks"] != nil || bridge.shell.bundled["backgroundAudio"] != nil {
        config.preferences.inactiveSchedulingPolicy = .throttle
    }
    let webView = WKWebView(frame: .zero, configuration: config)
    #if DEBUG
    webView.isInspectable = true
    #endif
    webView.navigationDelegate = bridge.guardian
    webView.uiDelegate = bridge.guardian
    // A long press on a link would otherwise load it in a preview.
    webView.allowsLinkPreview = false
    bridge.webView = webView
    bridge.shell.textScale.webView = webView
    // The launch screen covers the page until it is ready; a headless page has no screen.
    if !bridge.shell.headless { bridge.splash.show(over: webView, bridge.shell.launch) }
    webView.load(URLRequest(url: startURL))
    return webView
}
