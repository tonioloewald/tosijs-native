// Spike only: the bridge protocol as of 31e4677 (capabilities, lifecycle.settled, awake,
// links, share) hosted by a bare JSContext, which is all tvOS offers. macOS command line.
//   usage: host2 <bundled dist/index.js> [timers] [base64] [url]
// Each word adds one host-supplied global, to find out exactly what the JS half needs
// beyond the language itself. The host behaves like a TV: it can keep the screen awake,
// and has no share sheet and no browser.
import Foundation
import JavaScriptCore

let flags = Set(CommandLine.arguments.dropFirst(2))
let ctx = JSContext()!
var thrown: String?
ctx.exceptionHandler = { _, e in thrown = e?.toString() }
@discardableResult func eval(_ source: String) -> JSValue? {
    thrown = nil
    let v = ctx.evaluateScript(source)
    return thrown == nil ? v : nil
}
func fail(_ message: String) { // throws into the calling script
    JSContext.current().exception = JSValue(newErrorFromMessage: message, in: JSContext.current())
}

print("bare globals:", eval("""
JSON.stringify(Object.fromEntries(['setTimeout','setInterval','clearInterval','btoa','atob','URL','File','Uint8Array','TextEncoder','console','Promise']
  .map(n => [n, typeof globalThis[n]])))
""")!)

// Timers: a queue the loop at the bottom pumps.
var timers: [Int32: (at: Double, every: Double?, fn: JSValue)] = [:]
var nextTimer: Int32 = 1
if flags.contains("timers") {
    let set: @convention(block) (JSValue, Double, Bool) -> Int32 = { fn, ms, repeats in
        nextTimer += 1
        timers[nextTimer] = (Date().timeIntervalSince1970 + ms / 1000, repeats ? max(ms, 1) / 1000 : nil, fn)
        return nextTimer
    }
    let clear: @convention(block) (Int32) -> Void = { timers[$0] = nil }
    ctx.setObject(set, forKeyedSubscript: "__setTimer" as NSString)
    ctx.setObject(clear, forKeyedSubscript: "__clearTimer" as NSString)
    eval("""
    globalThis.setTimeout = (fn, ms = 0, ...a) => __setTimer(() => fn(...a), ms, false)
    globalThis.setInterval = (fn, ms = 0, ...a) => __setTimer(() => fn(...a), ms, true)
    globalThis.clearTimeout = globalThis.clearInterval = (id) => __clearTimer(id)
    """)
}
if flags.contains("base64") {
    let btoa: @convention(block) (String) -> String = { s in
        Data(s.unicodeScalars.map { UInt8(truncatingIfNeeded: $0.value) }).base64EncodedString()
    }
    let atob: @convention(block) (String) -> String = { s in
        guard let d = Data(base64Encoded: s) else { fail("atob: not base64"); return "" }
        return String(String.UnicodeScalarView(d.map { Unicode.Scalar($0) }))
    }
    ctx.setObject(btoa, forKeyedSubscript: "btoa" as NSString)
    ctx.setObject(atob, forKeyedSubscript: "atob" as NSString)
}
if flags.contains("url") {
    // The least `URL` the package uses: parse, .href, .protocol, .host, .pathname, .username.
    let parse: @convention(block) (String) -> [String: String]? = { s in
        guard s.unicodeScalars.allSatisfy({ $0.value > 0x20 && $0.value < 0x7f }),
              let c = URLComponents(string: s), let scheme = c.scheme else { return nil }
        let path = c.percentEncodedPath.isEmpty && c.host != nil ? "/" : c.percentEncodedPath
        var href = scheme + ":" + (c.host != nil ? "//" : "")
        if let u = c.percentEncodedUser { href += u + "@" }
        href += (c.percentEncodedHost ?? "") + (c.port.map { ":\($0)" } ?? "") + path
        if let q = c.percentEncodedQuery { href += "?" + q }
        if let f = c.percentEncodedFragment { href += "#" + f }
        return ["href": href, "protocol": scheme + ":", "host": c.percentEncodedHost ?? "", "hostname": c.percentEncodedHost ?? "",
                "pathname": path, "username": c.percentEncodedUser ?? "", "password": c.percentEncodedPassword ?? "",
                "search": c.percentEncodedQuery.map { "?" + $0 } ?? "", "hash": c.percentEncodedFragment.map { "#" + $0 } ?? "",
                "port": c.port.map(String.init) ?? "", "origin": scheme + "://" + (c.percentEncodedHost ?? "")]
    }
    ctx.setObject(parse, forKeyedSubscript: "__parseURL" as NSString)
    eval("""
    globalThis.URL = class URL { constructor(s) { const p = __parseURL(String(s)); if (!p) throw new TypeError('Invalid URL'); Object.assign(this, p) } toString() { return this.href } }
    """)
}

// The package bundle, with its one `export { … }` statement turned into a global.
var lib = try! String(contentsOfFile: CommandLine.arguments[1], encoding: .utf8)
let exportAt = lib.range(of: "\nexport {", options: .backwards)!
lib = "(() => {\n" + lib[..<exportAt.lowerBound] + "\nglobalThis.__lib = {"
    + lib[exportAt.upperBound...].replacingOccurrences(of: "};", with: "};\n})()")
eval(lib)
print("bundle load [\(flags.sorted().joined(separator: " "))]:", thrown ?? "ok")
if thrown != nil { exit(1) }

// The host half: JSON strings in and out. Declared capabilities come from the config the
// host was built with (debug.reset swaps them, as the real shells' debug builds do).
var saves: [String: String] = [:], achievements: [String] = [], declared: [String: Any] = [:]
let supported = ["keepAwake"]  // a TV: an idle timer, no share sheet, no browser
let gate = ["awake.set": "keepAwake", "links.open": "openExternal", "share.open": "share"]
func allowedLink(_ link: String, _ entries: [String]) -> Bool {  // as Core.swift's allowedLink
    guard link.unicodeScalars.allSatisfy({ $0.value > 0x20 && $0.value < 0x7f }), !link.contains("\\") else { return false }
    if link.hasPrefix("mailto:") { return entries.contains("mailto:") }
    guard link.hasPrefix("https://") else { return false }
    let end = link.firstIndex(where: { $0 == "?" || $0 == "#" }) ?? link.endIndex
    let rest = link[link.index(link.startIndex, offsetBy: 8)..<end]
    guard let slash = rest.firstIndex(of: "/"), !rest[..<slash].contains("@") else { return false }
    for segment in rest[slash...].split(separator: "/", omittingEmptySubsequences: false) {
        let plain = segment.lowercased().replacingOccurrences(of: "%2e", with: ".")
        if plain == "." || plain == ".." { return false }
    }
    return entries.contains { $0 != "mailto:" && link.hasPrefix($0) }
}
let hostCall: @convention(block) (String, String) -> String = { method, argsJSON in
    let args = (try? JSONSerialization.jsonObject(with: Data(argsJSON.utf8))) as? [String: Any] ?? [:]
    func err(_ m: String) -> String { String(data: try! JSONSerialization.data(withJSONObject: ["error": m]), encoding: .utf8)! }
    if let capability = gate[method], declared[capability] == nil {
        return err("\(method): \"\(capability)\" is not declared in config.capabilities")
    }
    var ok: [String: Any] = [:]
    switch method {
    case "info": ok = ["target": "tvos", "shell": "jsc", "durability": "session",
                       "capabilities": supported.filter { declared[$0] != nil }]
    case "products.owned", "products.restore": ok = ["owned": [String]()]
    case "products.purchase": ok = ["status": "failed", "owned": [String]()]
    case "achievements.unlocked": ok = ["unlocked": achievements]
    case "achievements.unlock":
        if let id = args["achievementId"] as? String, !achievements.contains(id) { achievements.append(id) }
        ok = ["unlocked": achievements]
    case "store.get": ok = ["value": saves[args["key"] as? String ?? ""] ?? NSNull()]
    case "store.set": saves[args["key"] as! String] = args["value"] as? String
    case "store.remove": saves.removeValue(forKey: args["key"] as? String ?? "")
    case "store.keys": ok = ["keys": saves.keys.sorted()]
    case "splash.hide", "lifecycle.settled": break
    case "awake.set":
        guard let on = args["on"] as? Bool else { return err("awake.set: \"on\" must be true or false") }
        ok = ["on": on]
    case "links.open":  // no browser on a TV: check the link as every shell must, open nothing
        guard let link = args["url"] as? String, allowedLink(link, declared["openExternal"] as? [String] ?? []) else {
            return err("links.open: not an allowed link")
        }
    case "share.open":  // no share sheet on a TV: check the request, then say so
        let files = args["files"] as? [[String: Any]] ?? []
        if let url = args["url"] as? String, !url.hasPrefix("https://") { return err("share.open: url must be an https link") }
        for f in files {
            guard let name = f["name"] as? String, !name.isEmpty, !name.hasPrefix("."), !name.contains("/"), !name.contains("\\") else {
                return err("share.open: a file needs a plain file name")
            }
        }
        if (args["text"] as? String ?? "").isEmpty && args["url"] == nil && files.isEmpty { return err("share.open needs text, a url or files") }
        ok = ["status": "unavailable"]
    case "debug.reset":
        saves = [:]; achievements = []
        declared = args["capabilities"] as? [String: Any] ?? [:]
    default: return err("unknown method \"\(method)\"")
    }
    return String(data: try! JSONSerialization.data(withJSONObject: ["ok": ok]), encoding: .utf8)!
}
ctx.setObject(hostCall, forKeyedSubscript: "__hostCall" as NSString)

eval("""
const listeners = { pause: new Set(), resume: new Set(), owned: new Set() }
const emit = (event, payload) => { for (const l of [...listeners[event]]) l(payload) }
const makeBridge = () => ({
  call: (method, args) => new Promise((resolve, reject) => {
    const r = JSON.parse(__hostCall(method, JSON.stringify(args ?? {})))
    r.error ? reject(new Error(r.error)) : resolve(r.ok)
  }),
  on: (event, listener) => {
    if (!listeners[event]) throw new Error(`unknown event "${event}"`)
    listeners[event].add(listener)
    return () => { listeners[event].delete(listener) }
  },
})
const harness = {
  make: async (capabilities) => {
    for (const set of Object.values(listeners)) set.clear()
    __hostCall('debug.reset', JSON.stringify({ capabilities: capabilities ?? __lib.CONTRACT_CONFIG.capabilities }))
    return makeBridge()
  },
  expects: ['keepAwake'],
  completes: ['links', 'share'],
  purchases: 'manual',
  reopen: async () => makeBridge(),
  simulate: { pause: async () => emit('pause', {}), resume: async () => emit('resume', {}) },
}
// What a game does first, with the defaults.
__lib.createNative(__lib.CONTRACT_CONFIG, makeBridge()).then(
  () => { globalThis.__defaults = 'ok' }, (e) => { globalThis.__defaults = 'rejected: ' + e.message })
__lib.runContract(harness).then(
  (r) => { globalThis.__report = JSON.stringify(r) },
  (e) => { globalThis.__report = 'runContract rejected: ' + e.message })
""")
if let t = thrown { print("script threw:", t) }
let deadline = Date().addingTimeInterval(20)
while eval("globalThis.__report")!.isUndefined && Date() < deadline {
    let t = Date().timeIntervalSince1970
    let due = timers.filter { $0.value.at <= t }.sorted { $0.value.at < $1.value.at }
    if due.isEmpty { if timers.isEmpty { break }; usleep(1000); continue }
    for (id, timer) in due {
        if let every = timer.every { timers[id]?.at = t + every } else { timers[id] = nil }
        timer.fn.call(withArguments: [])
    }
}
print("createNative with default options:", eval("String(globalThis.__defaults)")!)
let report = eval("globalThis.__report")!
if report.isUndefined {
    print("CONTRACT: never settled (a case waits on a timer the host does not have)")
} else if let rows = (try? JSONSerialization.jsonObject(with: Data(report.toString()!.utf8))) as? [[String: Any]] {
    for r in rows where r["outcome"] as? String != "passed" {
        print("  \(r["outcome"]!)  \(r["name"]!)\(r["error"].map { "  <- \($0)" } ?? "")")
    }
    let count = { (o: String) in rows.filter { $0["outcome"] as? String == o }.count }
    print("CONTRACT in a JSContext [\(flags.sorted().joined(separator: " "))]: \(count("passed")) passed, \(count("skipped")) skipped, \(count("failed")) failed")
} else { print("CONTRACT:", report) }
