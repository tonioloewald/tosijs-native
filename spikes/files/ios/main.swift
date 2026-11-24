// Spike, iOS half: the window, and the document pickers.

import UIKit
import UniformTypeIdentifiers
import WebKit

@objc(SceneDelegate)
final class SceneDelegate: UIResponder, UIWindowSceneDelegate, Platform, UIDocumentPickerDelegate {
    var window: UIWindow?
    let bridge = Bridge(appName: "Files Spike")
    var controller = UIViewController()
    var pending: (([String: Any]?, String?) -> Void)?
    var pendingKind = ""

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
        guard let scene = scene as? UIWindowScene else { return }
        bridge.platform = self
        let window = UIWindow(windowScene: scene)
        window.rootViewController = controller
        window.makeKeyAndVisible()
        self.window = window
        makeWebView(bridge: bridge) { [self] webView in
            webView.frame = controller.view.bounds
            webView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            controller.view.addSubview(webView)
        }
    }

    // picker.open { types?: [uti], copy?: bool }, picker.save { name, base64 }, picker.folder {}
    // `dismissAfterMs` is the spike's stand-in for a person: nothing here can tap.
    func pick(_ kind: String, args: [String: Any], reply: @escaping ([String: Any]?, String?) -> Void) {
        let picker: UIDocumentPickerViewController
        switch kind {
        case "open":
            let types = (args["types"] as? [String] ?? ["public.item"]).compactMap { UTType($0) }
            picker = UIDocumentPickerViewController(forOpeningContentTypes: types, asCopy: args["copy"] as? Bool ?? true)
        case "folder":
            picker = UIDocumentPickerViewController(forOpeningContentTypes: [.folder], asCopy: false)
        default:
            let name = args["name"] as? String ?? "export.json"
            let temp = FileManager.default.temporaryDirectory.appendingPathComponent(name)
            try? Data(base64Encoded: args["base64"] as? String ?? "")?.write(to: temp)
            picker = UIDocumentPickerViewController(forExporting: [temp], asCopy: true)
        }
        picker.delegate = self
        pending = reply
        pendingKind = kind
        controller.present(picker, animated: false) { [self] in
            bridge.log("PICKER presented kind=\(kind) class=\(type(of: controller.presentedViewController!))")
        }
        if let ms = args["dismissAfterMs"] as? Double {
            DispatchQueue.main.asyncAfter(deadline: .now() + ms / 1000) { [self] in
                guard let pending else { return }
                let presented = controller.presentedViewController is UIDocumentPickerViewController
                controller.dismiss(animated: false)
                self.pending = nil
                pending(["status": "cancelled", "by": "spike timer", "wasPresented": presented], nil)
            }
        }
    }

    func documentPicker(_ picker: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        guard let pending, let url = urls.first else { return }
        self.pending = nil
        if pendingKind == "folder" {
            // A folder URL is security-scoped: a bookmark is how the app keeps it.
            let scoped = url.startAccessingSecurityScopedResource()
            let bookmark = try? url.bookmarkData()
            if scoped { url.stopAccessingSecurityScopedResource() }
            pending(["status": "picked", "path": url.path, "bookmarkBytes": bookmark?.count ?? 0], nil)
        } else {
            pending(["status": "picked", "name": url.lastPathComponent, "path": url.path], nil)
        }
    }

    func documentPickerWasCancelled(_ picker: UIDocumentPickerViewController) {
        pending?(["status": "cancelled", "by": "user"], nil)
        pending = nil
    }
}

@main
@objc(AppDelegate)
final class AppDelegate: UIResponder, UIApplicationDelegate {}
