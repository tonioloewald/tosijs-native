// StoreKit 2 behind `products.owned`, `products.purchase`, `products.restore` and the `owned`
// event of src/bridge.tjs. Non-consumables only: a product is owned or it is not.
//
// StoreKit is the source of truth. `Transaction.currentEntitlements` is kept on the device by
// the system and answers offline, so nothing is saved here. The store is asked only when the
// process has a bundle id and the config names products (`enabled`); the shell answers the
// product methods itself otherwise, as it did before there was a store.
//
// StoreKit only, so this can live in the shared core: what needs a scene or a window (the
// payment sheet) goes through `Platform.purchase`.
//
// Three things measured in the spike shape this file (spikes/storekit.md, Surprises):
// 1. `currentEntitlements` does not list a purchase for about a second after `purchase()`
//    returns it. Every verified transaction is `settle`d before the page is told, so a
//    query a moment later cannot contradict what it was told.
// 2. On macOS a refund or an approved Ask to Buy did not reach an app in the background
//    until the app next asked. So ownership is asked again when the app comes back
//    (`recheck`), as well as listened for.
// 3. Outside a store that serves this app's products, `AppStore.sync()` raises the system's
//    sign-in sheet. So restore only syncs when the products load, and a run with nobody
//    there (`quiet`) never does anything that could put up a sheet unless the test store
//    is answering for the player (`answersItself`).

import Foundation
import StoreKit

@MainActor
final class Store {
    /// The config's product ids: all a shell knows about products.
    let productIds: Set<String>
    /// False where there is no store to ask: no bundle id, or no products in the config.
    let enabled: Bool
    weak var platform: Platform?
    /// Ownership changed outside a purchase call: the bridge's `owned` event.
    var onOwnedChanged: ([String]) -> Void = { _ in }
    /// Nobody is there to answer a sheet (a contract run).
    var quiet = false
    /// The local test store is answering every sheet itself (debug builds only).
    var answersItself = false

    private var updates: Task<Void, Never>?
    private var products: [String: Product] = [:]
    // What StoreKit last said is owned, and the last list the page was given: an `owned`
    // event is sent only when the second has gone stale.
    private var ownedIds: Set<String>?
    private var reported: [String]?
    // Goes up when a test empties the store (`forget`): a transaction from before then is
    // no longer evidence of anything. Never changes in a release build.
    private var epoch = 0
    #if DEBUG
    /// Something was bought since the test store was last emptied.
    private(set) var touched = false
    // When it was last emptied: a transaction from before then was deleted with the rest.
    private var emptiedAt = Date.distantPast
    #endif

    init(productIds: [String]) {
        self.productIds = Set(productIds)
        enabled = Bundle.main.bundleIdentifier != nil && !productIds.isEmpty
    }

    /// Call at launch, before the page loads: StoreKit hands over what happened while the
    /// app was not running (an approved Ask to Buy, a refund, a purchase on another device)
    /// to the first thing that listens.
    func start() {
        guard enabled, updates == nil else { return }
        updates = Task { [weak self] in
            for await result in Transaction.updates {
                guard let self else { return }
                guard case .verified(let transaction) = result else { continue }
                await transaction.finish()
                await self.settle(transaction)
                self.publish()
            }
        }
    }

    /// `products.owned`: every verified, unrevoked product of the config this account owns.
    func owned() async -> [String] {
        if ownedIds == nil { await refresh() }
        reported = ownedIds!.sorted()
        return reported!
    }

    /// `products.purchase`. A cancel is a status, not an error, and so is everything that
    /// goes wrong: the bridge has four answers.
    func purchase(_ productId: String) async -> (status: String, owned: [String]) {
        guard sheetsAllowed, let platform, let product = await product(productId) else {
            return ("failed", await owned())
        }
        #if DEBUG
        touched = true
        #endif
        do {
            switch try await platform.purchase(product) {
            case .success(.verified(let transaction)):
                await transaction.finish()
                await settle(transaction)
                return ("purchased", await owned())
            case .success(.unverified):
                // Not signed by the App Store for this app and device: not a purchase.
                return ("failed", await owned())
            case .userCancelled:
                return ("cancelled", await owned())
            case .pending:
                // Ask to Buy, or a payment that needs something done outside the app.
                // If it is approved, it arrives through `Transaction.updates`.
                return ("pending", await owned())
            @unknown default:
                return ("failed", await owned())
            }
        } catch StoreKitError.userCancelled {
            return ("cancelled", await owned())
        } catch {
            return ("failed", await owned())
        }
    }

    /// `products.restore`: asks the App Store again, then says what is owned. In production
    /// the sync can show the App Store's sign-in sheet, so a game calls this from a button.
    func restore() async -> [String] {
        if sheetsAllowed, await served() {
            // A sync that fails or is dismissed changes nothing: what the device already
            // knows still stands.
            try? await AppStore.sync()
        }
        await refresh()
        return await owned()
    }

    /// The app is in front again: catch up with anything that changed while it was not.
    func recheck() async {
        guard enabled, ownedIds != nil else { return }
        await refresh()
        publish()
    }

    /// Whether StoreKit is serving this app's products at all: the App Store for a store
    /// build, a StoreKit configuration for a debug one, nothing for a build that is neither.
    func served() async -> Bool {
        guard enabled else { return false }
        if products.isEmpty, let found = try? await Product.products(for: productIds) {
            for product in found { products[product.id] = product }
        }
        return !products.isEmpty
    }

    private var sheetsAllowed: Bool { enabled && (!quiet || answersItself) }

    private func product(_ id: String) async -> Product? {
        guard productIds.contains(id), await served() else { return nil }
        return products[id]
    }

    // Ask StoreKit. Its answer is cached on the device, so this works offline, and it
    // never shows anything.
    private func refresh() async {
        var ids = Set<String>()
        if enabled {
            for await result in Transaction.currentEntitlements {
                guard case .verified(let transaction) = result else { continue }
                if transaction.revocationDate == nil, productIds.contains(transaction.productID) {
                    ids.insert(transaction.productID)
                }
            }
        }
        ownedIds = ids
    }

    // A verified transaction says a product is owned (or, revoked, that it no longer is).
    // Wait until `currentEntitlements` agrees; after three seconds believe the transaction.
    private func settle(_ transaction: Transaction) async {
        let id = transaction.productID
        guard productIds.contains(id) else { return }
        #if DEBUG
        if transaction.purchaseDate < emptiedAt { return }
        #endif
        let want = transaction.revocationDate == nil
        let epoch = self.epoch
        for _ in 0..<30 {
            await refresh()
            if epoch != self.epoch || ownedIds!.contains(id) == want { return }
            try? await Task.sleep(for: .milliseconds(100))
        }
        if epoch != self.epoch { return }
        if want { ownedIds!.insert(id) } else { ownedIds!.remove(id) }
    }

    // Tell the page, if what it was last told is no longer true.
    private func publish() {
        guard let ownedIds, let reported else { return }
        let now = ownedIds.sorted()
        if now != reported {
            self.reported = now
            onOwnedChanged(now)
        }
    }

    #if DEBUG
    /// The test store was just emptied (StoreTest). `currentEntitlements` goes on listing the
    /// deleted transactions for about a second, so wait until it agrees: then nothing is
    /// owned, and the page knows.
    func forget() async {
        epoch += 1
        touched = false
        emptiedAt = Date()
        for _ in 0..<30 {
            await refresh()
            if ownedIds!.isEmpty { break }
            try? await Task.sleep(for: .milliseconds(100))
        }
        ownedIds = []
        reported = []
    }
    #endif
}
