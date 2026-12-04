#if os(iOS)
import UIKit
import WebKit

/*
  An iPhone's status-bar tap (where the clock is) scrolls a UIScrollView that has scrollsToTop
  to its top. The web view's own is the one it finds, and its document does not scroll: an
  app's pages scroll themselves (a tosi-page's scroller). So the shell takes the web view's out
  of it and puts its own behind the page, covering it, which answers the tap by telling the page
  (`scroll.top`) instead of scrolling. With more than one scroll view asking for the tap, iOS
  scrolls none of them, so every other one in the web view is kept out of it too: WebKit makes
  one for each element that scrolls (WKChildScrollView), whenever the page makes such an element.
*/
@MainActor
final class TopTap: NSObject, UIScrollViewDelegate {
    static var shared: TopTap?

    private let catcher = UIScrollView()
    private weak var webView: WKWebView?
    private let tapped: () -> Void
    private var sweep: Timer?

    init(view: UIView, webView: WKWebView, tapped: @escaping () -> Void) {
        self.webView = webView
        self.tapped = tapped
        super.init()
        catcher.frame = view.bounds
        catcher.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        // Room to scroll, and not at the top, so it is one the tap can be for.
        catcher.contentSize = CGSize(width: view.bounds.width, height: view.bounds.height * 2)
        catcher.contentOffset = CGPoint(x: 0, y: 1)
        catcher.showsVerticalScrollIndicator = false
        catcher.scrollsToTop = true
        catcher.delegate = self
        view.insertSubview(catcher, belowSubview: webView)
        quiet()
        // A walk of the web view's views, twice a second: what the page made since is quiet
        // before a tap could come. Cheap next to a frame, and only while the app is in front.
        sweep = Timer.scheduledTimer(withTimeInterval: 0.5, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.quiet() }
        }
    }

    func scrollViewShouldScrollToTop(_ scrollView: UIScrollView) -> Bool {
        tapped()
        return false
    }

    // Every scroll view in the web view, kept from asking for the tap.
    func quiet() {
        guard let webView else { return }
        var views: [UIView] = [webView]
        while let view = views.popLast() {
            if let scroller = view as? UIScrollView, scroller.scrollsToTop { scroller.scrollsToTop = false }
            views.append(contentsOf: view.subviews)
        }
    }

    // The scroll views in the window asking for the tap (iOS acts on a tap only with one).
    private func askers() -> [UIScrollView] {
        guard let window = catcher.window else { return [] }
        var found: [UIScrollView] = []
        var views: [UIView] = [window]
        while let view = views.popLast() {
            if let scroller = view as? UIScrollView, scroller.scrollsToTop, !scroller.isHidden { found.append(scroller) }
            views.append(contentsOf: view.subviews)
        }
        return found
    }

    /// The tap, as a debug build's `debug.top` stands in for it: refused unless the shell's
    /// catcher is the only scroll view asking for it, as iOS would need.
    func tap() throws {
        let asking = askers()
        guard asking.count == 1, asking[0] === catcher else {
            let names = asking.map { $0 === catcher ? "the shell's" : String(describing: type(of: $0)) }
            throw BridgeError(message: "debug.top: iOS would scroll none of these, which all ask for the tap: \(names.joined(separator: ", "))")
        }
        _ = scrollViewShouldScrollToTop(catcher)
    }
}
#endif
