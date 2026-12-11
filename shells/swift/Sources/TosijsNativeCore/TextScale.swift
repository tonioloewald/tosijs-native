import WebKit
#if os(iOS)
import UIKit
#endif

/*
  The system's text size, for the page (src/bridge.tjs: info.textScale and the text.scale
  event). On iOS, Dynamic Type: the player's chosen size as a factor of the default (body text
  is 17 points at Large, the default), followed as it changes. A Mac has no such setting for
  apps: 1. The page gets it as --tosi-text-scale on its root element from its first script, so
  nothing is drawn at the wrong size, and again when it changes; WKWebView never scales a
  page's text itself, so the page's own sizes, by the variable, are all there is.
*/
@MainActor
final class TextScale {
    /// A size the contract suite set (debug.textScale), over the system's; nil: the system's.
    var override: Double?
    weak var webView: WKWebView?
    var emit: (String, [String: Any]) -> Void = { _, _ in }
    private var script: WKUserScript?
    private var observer: NSObjectProtocol?
    // What the page was last told: told again only when it differs, so a page that has set its
    // own --tosi-text-scale (the system's times its own factor) keeps it.
    private var told: Double?

    /// The size in force, to three places (as the page is told it, so the two compare equal).
    var current: Double { TextScale.rounded(override ?? TextScale.system) }

    static var system: Double {
        #if os(iOS)
        return factor(UIApplication.shared.preferredContentSizeCategory)
        #else
        return 1
        #endif
    }

    #if os(iOS)
    /// Body text's size at each Dynamic Type size (Apple's tables), over its size at Large.
    static func factor(_ category: UIContentSizeCategory) -> Double {
        let body: Double
        switch category {
        case .extraSmall: body = 14
        case .small: body = 15
        case .medium: body = 16
        case .large: body = 17
        case .extraLarge: body = 19
        case .extraExtraLarge: body = 21
        case .extraExtraExtraLarge: body = 23
        case .accessibilityMedium: body = 28
        case .accessibilityLarge: body = 33
        case .accessibilityExtraLarge: body = 40
        case .accessibilityExtraExtraLarge: body = 47
        case .accessibilityExtraExtraExtraLarge: body = 53
        default: body = 17
        }
        return body / 17
    }
    #endif

    static func rounded(_ value: Double) -> Double { (value * 1000).rounded() / 1000 }

    static func source(_ scale: Double) -> String {
        "document.documentElement.style.setProperty('--tosi-text-scale', '\(scale)')"
    }

    /// On every page from its first script, following the system's setting from now on.
    func install(_ controller: WKUserContentController) {
        told = current
        let first = WKUserScript(source: TextScale.source(current), injectionTime: .atDocumentStart, forMainFrameOnly: true)
        controller.addUserScript(first)
        script = first
        #if os(iOS)
        observer = NotificationCenter.default.addObserver(
            forName: UIContentSizeCategory.didChangeNotification, object: nil, queue: .main
        ) { [weak self] _ in
            MainActor.assumeIsolated { self?.changed() }
        }
        #endif
    }

    /// The size may have changed (the system's, or the suite's): the next page's first script
    /// (a reload after the web process ended), and, if it differs from what the page was told,
    /// the page there now and the event. The same size again leaves the page alone.
    func changed() {
        let scale = current
        guard scale != told else { return }
        told = scale
        if let webView {
            let controller = webView.configuration.userContentController
            let others = controller.userScripts.filter { $0 !== script }
            controller.removeAllUserScripts()
            others.forEach(controller.addUserScript)
            let next = WKUserScript(source: TextScale.source(scale), injectionTime: .atDocumentStart, forMainFrameOnly: true)
            controller.addUserScript(next)
            script = next
            webView.evaluateJavaScript(TextScale.source(scale))
        }
        emit("text.scale", ["scale": scale])
    }
}
