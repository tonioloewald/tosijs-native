// DEBUG ONLY, and only in a build that asks for it (-D STOREKIT_TEST, which bin/ios.ts
// passes for the Simulator). A local store for the contract suite: an SKTestSession, from
// StoreKitTest (the framework behind Xcode's "StoreKit Configuration" scheme option), made
// from the `Products.storekit` the build put in the bundle. With it a purchase, a restore
// and a refund complete with nobody there and no App Store Connect.
//
// Without the flag this file compiles to nothing: a release build neither imports nor links
// StoreKitTest, which exists only in Xcode and the Simulator and would stop an app launching
// anywhere else.
//
// What the session needs, each found by a failure (spikes/storekit.md):
// - XCTest loadable at launch. StoreKitTest soft-links it and aborts the app when it is
//   missing; it lives in Xcode, so bin/contract-ios.ts launches with DYLD_FRAMEWORK_PATH.
//   A launch without it (a tap on the icon) gets no session rather than a crash.
// - `get-task-allow` in the app's entitlements, or the system refuses the session. The
//   initialiser does not say so, so `live` reads a setting back before believing it.

#if DEBUG && STOREKIT_TEST && canImport(StoreKitTest)
import Foundation
import StoreKit
import StoreKitTest

@MainActor
final class StoreTest {
    private let session: SKTestSession
    private let quiet: Bool
    // The test store keeps its transactions from one launch to the next.
    private var fresh = false

    /// nil where there can be no session. `quiet` is a run with nobody there: the session
    /// then confirms every purchase itself instead of showing Xcode's payment sheet.
    init?(quiet: Bool) {
        guard let url = Bundle.main.url(forResource: "Products", withExtension: "storekit"),
              dlopen("/System/Library/Frameworks/XCTest.framework/XCTest", RTLD_LAZY) != nil,
              let session = try? SKTestSession(contentsOf: url)
        else { return nil }
        self.session = session
        self.quiet = quiet
        session.disableDialogs = quiet
    }

    /// The system accepted the session, and it is answering sheets itself.
    var live: Bool { quiet && session.disableDialogs }

    /// A fresh store: nothing owned, default settings. Skipped when nothing was bought
    /// since the last one, because the contract asks for a fresh shell before every case.
    func reset(_ store: Store) async {
        guard store.touched || !fresh else { return }
        // Also the only thing that clears a simulated error (setSimulatedError(nil, …)
        // leaves every purchase failing).
        session.resetToDefaultState()
        session.clearTransactions()
        session.disableDialogs = quiet
        await store.forget()
        fresh = true
    }

    /// The App Store refunds the player's purchase of this product.
    func refund(_ productId: String) throws {
        guard let bought = session.allTransactions().last(where: {
            $0.productIdentifier == productId && $0.cancelDate == nil && !$0.pendingAskToBuyConfirmation
        }) else {
            throw BridgeError(message: "debug.store.refund: \"\(productId)\" has not been bought")
        }
        try session.refundTransaction(identifier: bought.identifier)
    }

    /// The subscription lapses: its period is over, and it was not renewed.
    func expire(_ productId: String) throws {
        try session.expireSubscription(productIdentifier: productId)
    }
}
#endif
