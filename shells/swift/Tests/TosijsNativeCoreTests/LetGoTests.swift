// A page let go takes its bridge and its store with it (#6403). WebKit held the bridge for the page's calls,
// so a finished background run went on listening to iCloud with the saves as they were then.
import StoreKit
import WebKit
import XCTest
@testable import TosijsNativeCore

@MainActor
private final class NoPlatform: Platform {
    func keepAwake(_ on: Bool) -> Bool { false }
    func open(_ url: URL) async -> Bool { false }
    func share(title: String?, items: [Any]) async -> String { "unavailable" }
    func holdAwake() -> (@MainActor () -> Void)? { nil }
    func purchase(_ product: Product, options: Set<Product.PurchaseOption>) async throws -> Product.PurchaseResult {
        .userCancelled
    }
    func manageSubscriptions() async throws -> Bool { false }
    var reviewable: Bool { false }
    func requestReview() -> Bool { false }
    func scheduleTask(every: TimeInterval, network: Bool) -> String { "foreground" }
    func cancelTask() {}
}

// As the iPhone app's scene holds a page, and a task's run does: the bridge and the view.
@MainActor
private final class Holder {
    let platform = NoPlatform()
    let bridge: Bridge
    let view: WKWebView
    init(headless: Bool) {
        bridge = Bridge(platform: platform, headless: headless)
        view = makeWebView(bridge: bridge)
    }
}

final class LetGoTests: XCTestCase {
    @MainActor
    private func letGo(headless: Bool) async throws {
        weak var view: WKWebView?
        weak var bridge: Bridge?
        weak var shell: Shell?
        do {
            let holder = Holder(headless: headless)
            view = holder.view
            bridge = holder.bridge
            shell = holder.bridge.shell
            for _ in 0..<100 where holder.view.isLoading { try await Task.sleep(nanoseconds: 50_000_000) }
        }
        for _ in 0..<100 where view != nil || bridge != nil || shell != nil {
            try await Task.sleep(nanoseconds: 50_000_000)
        }
        XCTAssertNil(view, "the view is still there")
        XCTAssertNil(bridge, "the bridge is still there")
        XCTAssertNil(shell, "the shell, and its store, are still there")
    }

    // A task's run gives its page a platform nobody else holds: what the page asks of the system, the next
    // run above all, has to reach it (#6405).
    @MainActor func testABridgeKeepsThePlatformItWasGiven() async throws {
        let bridge = Bridge(platform: NoPlatform(), headless: true)
        XCTAssertNotNil(bridge.shell.platform)
        let platform = bridge.shell.platform
        XCTAssertEqual(platform?.scheduleTask(every: 900, network: false), "foreground")
    }

    // With a call still waiting, the bridge outlives its page until that returns: it may not write (#6432).
    @MainActor func testARunThatIsOverCannotWriteTheSaves() async throws {
        let bridge = Bridge(platform: NoPlatform(), headless: true)
        bridge.endPage()
        XCTAssertThrowsError(try bridge.shell.persist())
    }

    @MainActor func testAPageTakesItsBridgeAndStoreWithIt() async throws { try await letGo(headless: false) }
    @MainActor func testATasksPageTakesItsBridgeAndStoreWithIt() async throws { try await letGo(headless: true) }
}
