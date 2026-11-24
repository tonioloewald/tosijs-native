// Spike, macOS half: a small window that never activates (the owner is using this Mac),
// the open panel that <input type=file> needs, and NSOpenPanel / NSSavePanel.

import AppKit
import WebKit

final class Mac: NSObject, NSApplicationDelegate, Platform, WKUIDelegate {
    let bridge = Bridge(appName: "Files Spike")
    var window: NSWindow!

    func applicationDidFinishLaunching(_ notification: Notification) {
        bridge.platform = self
        window = NSWindow(
            contentRect: NSRect(x: 20, y: 60, width: 360, height: 240),
            styleMask: [.titled, .closable], backing: .buffered, defer: false)
        window.title = "files spike"
        makeWebView(bridge: bridge) { [self] webView in
            if (env("SPIKE_OPENPANEL") ?? "none") != "none" { webView.uiDelegate = self }
            webView.frame = window.contentView!.bounds
            webView.autoresizingMask = [.width, .height]
            window.contentView = webView
            window.orderFrontRegardless()  // visible, so timers run; never key
        }
    }

    // Without this method WKWebView on macOS does nothing for <input type=file>.
    func webView(
        _ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping ([URL]?) -> Void
    ) {
        bridge.log("OPENPANEL delegate called multiple=\(parameters.allowsMultipleSelection) directories=\(parameters.allowsDirectories)")
        if env("SPIKE_OPENPANEL") == "reply", let file = env("SPIKE_PICK_FILE") {
            completionHandler([URL(fileURLWithPath: file)])  // what a person's choice would hand back
        } else {
            completionHandler(nil)
        }
    }

    func pick(_ kind: String, args: [String: Any], reply: @escaping ([String: Any]?, String?) -> Void) {
        let panel: NSSavePanel
        switch kind {
        case "open", "folder":
            let open = NSOpenPanel()
            open.canChooseDirectories = kind == "folder"
            open.canChooseFiles = kind == "open"
            panel = open
        default:
            panel = NSSavePanel()
            panel.nameFieldStringValue = args["name"] as? String ?? "export.json"
        }
        let t0 = nowMs()
        panel.begin { response in
            if response == .OK, let url = panel.url {
                reply(["status": "picked", "path": url.path], nil)
            } else {
                reply(["status": "cancelled", "panelClass": String(describing: type(of: panel)), "openMs": round1(nowMs() - t0)], nil)
            }
        }
        if let ms = args["dismissAfterMs"] as? Double {
            DispatchQueue.main.asyncAfter(deadline: .now() + ms / 1000) {
                self.bridge.log("PANEL visible=\(panel.isVisible) class=\(type(of: panel))")
                panel.cancel(nil)
            }
        }
    }
}

// SPIKE_NATIVE_PROBE=1: the iCloud and folder facts with no web view at all (so the App
// Sandbox variant can be measured even where its web view does not come up).
if env("SPIKE_NATIVE_PROBE") != nil {
    let t0 = nowMs()
    let container = FileManager.default.url(forUbiquityContainerIdentifier: nil)
    let ms = round1(nowMs() - t0)
    var entitlement: String? = nil
    var sandbox: String? = nil
    if let task = SecTaskCreateFromSelf(nil) {
        entitlement = SecTaskCopyValueForEntitlement(task, "com.apple.developer.icloud-container-identifiers" as CFString, nil).map { "\($0)" }
        sandbox = SecTaskCopyValueForEntitlement(task, "com.apple.security.app-sandbox" as CFString, nil).map { "\($0)" }
    }
    let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
    let test = docs.appendingPathComponent("Files Spike")
    var wrote = "not tried"
    if sandbox != nil {
        // Inside the sandbox "Documents" is the container's own: writing there touches nothing of the owner's.
        do {
            try FileManager.default.createDirectory(at: test, withIntermediateDirectories: true)
            try Data("ok".utf8).write(to: test.appendingPathComponent("probe.txt"))
            wrote = "ok"
        } catch { wrote = "failed: \(error.localizedDescription)" }
    }
    print("NATIVE_PROBE container=\(container?.path ?? "nil") ms=\(ms) identityToken=\(FileManager.default.ubiquityIdentityToken != nil)")
    print("NATIVE_PROBE icloudEntitlement=\(entitlement ?? "nil") sandboxEntitlement=\(sandbox ?? "nil") APP_SANDBOX_CONTAINER_ID=\(env("APP_SANDBOX_CONTAINER_ID") ?? "nil")")
    print("NATIVE_PROBE documents=\(docs.path) home=\(NSHomeDirectory()) writeInDocuments=\(wrote)")
    exit(0)
}

let app = NSApplication.shared
let delegate = Mac()
app.delegate = delegate
app.setActivationPolicy(.accessory)
app.run()
