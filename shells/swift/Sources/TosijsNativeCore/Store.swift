// StoreKit 2 behind `products.owned`, `products.purchase`, `products.restore`,
// `products.proofs` and the `owned` event of src/bridge.tjs. A product is owned or it is not:
// a non-consumable once bought, an auto-renewable subscription while it is active (StoreKit's
// `currentEntitlements` lists one only then, and its lapsing arrives as the `owned` event).
//
// A purchase can be for the app's own account for the player (`appAccountToken`, a UUID), so
// the App Store's notifications to the app's server name the account; and each purchase, and
// each product owned, has its proof: the transaction as StoreKit's signed JWS, for that server
// to verify with Apple.
//
// StoreKit is the source of truth. `Transaction.currentEntitlements` is kept on the device by
// the system and answers offline, but not always at once: on a weak connection it has waited
// minutes (Apple's developer forums), and a page asks `products.owned` before it draws (the
// podcast app stayed white until the network came back, 2026-12-10). So what it last said is
// kept (`lastOwnedKey`), and the first `products.owned` of a launch answers with that when
// StoreKit takes more than a second, the `owned` event following if its own answer differs.
// The store is asked only when the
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
    private var statuses: Task<Void, Never>?
    private var products: [String: Product] = [:]
    // What StoreKit last said is owned, and the last list the page was given: an `owned`
    // event is sent only when the second has gone stale.
    // The first is kept between launches, for a launch where StoreKit is slow to say (`owned`).
    private var ownedIds: Set<String>? {
        didSet { if let ownedIds { UserDefaults.standard.set(ownedIds.sorted(), forKey: Store.lastOwnedKey) } }
    }
    static let lastOwnedKey = "tosijs-native.store.owned"
    private var reported: [String]?
    // StoreKit being asked what is owned, by the first `products.owned` of a launch.
    private var asking: Task<Void, Never>?
    // Goes up when a test empties the store (`forget`): a transaction from before then is
    // no longer evidence of anything. Never changes in a release build.
    private var epoch = 0
    #if DEBUG
    /// Something was bought since the test store was last emptied.
    private(set) var touched = false
    // When it was last emptied: a transaction from before then was deleted with the rest.
    private var emptiedAt = Date.distantPast
    // Until then every ask of StoreKit waits (`debug.store.slow`).
    private var slowUntil = Date.distantPast
    // Until then StoreKit serves none of the app's products (`debug.store.unserved`).
    private var unservedUntil = Date.distantPast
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
        // A subscription lapsing makes no transaction, so `Transaction.updates` never says so
        // (the contract's lapse case failed on that). Its status changing does.
        statuses = Task { [weak self] in
            for await _ in Product.SubscriptionInfo.Status.updates {
                guard let self else { return }
                await self.refresh()
                self.publish()
            }
        }
    }

    /// `products.owned`: every verified, unrevoked product of the config this account owns.
    /// The first time in a launch StoreKit gets a second to say; after that the answer is what
    /// it said last time, and its own answer, when it comes, is the `owned` event if it differs.
    /// Never held for StoreKit: the page is waiting to draw.
    func owned() async -> [String] {
        if ownedIds == nil {
            if asking == nil {
                asking = Task {
                    await self.refresh()
                    self.asking = nil
                    self.publish()
                }
            }
            for _ in 0..<100 where ownedIds == nil {
                try? await Task.sleep(for: .milliseconds(10))
            }
            if ownedIds == nil {
                let last = UserDefaults.standard.stringArray(forKey: Store.lastOwnedKey) ?? []
                reported = last.filter { productIds.contains($0) }.sorted()
                return reported!
            }
        }
        reported = ownedIds!.sorted()
        return reported!
    }

    /// The account rule of src/bridge.tjs (`ACCOUNT_TOKEN`): a UUID, written out.
    static func isAccountToken(_ text: String) -> Bool {
        text.range(
            of: "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$",
            options: .regularExpression
        ) != nil
    }

    /// `products.purchase`. A cancel is a status, not an error, and so is everything that
    /// goes wrong: the bridge has four answers. A purchase made has its proof, and one that
    /// failed its reason: a sentence for the app's developer, StoreKit's own words where it
    /// gave some (App Review saw only "an error" in one app, 2026-12-20, and so did its
    /// developer).
    func purchase(_ productId: String, account: UUID? = nil) async -> (status: String, owned: [String], proof: String?, reason: String?) {
        func failed(_ reason: String) async -> (status: String, owned: [String], proof: String?, reason: String?) {
            ("failed", await owned(), nil, reason)
        }
        guard sheetsAllowed else { return await failed("nobody is there to answer the App Store's sheet (a contract run)") }
        guard let platform else { return await failed("the app has no window to show the App Store's sheet in") }
        guard AppStore.canMakePayments else {
            return await failed("this device does not allow purchases (Screen Time's content restrictions, or a managed device)")
        }
        let (found, missing) = await product(productId)
        guard let product = found else { return await failed(missing) }
        #if DEBUG
        touched = true
        #endif
        var options = Set<Product.PurchaseOption>()
        if let account { options.insert(.appAccountToken(account)) }
        do {
            switch try await platform.purchase(product, options: options) {
            case .success(let verification):
                guard case .verified(let transaction) = verification else {
                    // Not signed by the App Store for this app and device: not a purchase.
                    if case .unverified(_, let error) = verification {
                        return await failed("the App Store's transaction did not verify: \(error)")
                    }
                    return await failed("the App Store's transaction did not verify")
                }
                await transaction.finish()
                await settle(transaction)
                return ("purchased", await owned(), verification.jwsRepresentation, nil)
            case .userCancelled:
                return ("cancelled", await owned(), nil, nil)
            case .pending:
                // Ask to Buy, or a payment that needs something done outside the app.
                // If it is approved, it arrives through `Transaction.updates`.
                return ("pending", await owned(), nil, nil)
            @unknown default:
                return await failed("StoreKit answered the purchase with a result this shell does not know")
            }
        } catch StoreKitError.userCancelled {
            return ("cancelled", await owned(), nil, nil)
        } catch {
            return await failed("StoreKit: \(error.localizedDescription) (\(String(describing: error)))")
        }
    }

    /// `products.proofs`: the signed transaction behind each product of the config owned now,
    /// from what the device keeps (offline too, and never a sheet).
    func proofs() async -> [[String: String]] {
        var found: [String: String] = [:]
        for await result in Transaction.currentEntitlements {
            guard case .verified(let transaction) = result,
                  transaction.revocationDate == nil, productIds.contains(transaction.productID)
            else { continue }
            #if DEBUG
            if transaction.purchaseDate < emptiedAt { continue }
            #endif
            found[transaction.productID] = result.jwsRepresentation
        }
        return found.keys.sorted().map { ["productId": $0, "proof": found[$0]!] }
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

    /// `products.manage`: the App Store's page for the player's subscriptions, where the store serves this
    /// app's products (in a build that isn't the store's, it would be a page with nothing of the app's on it).
    func manage(_ productId: String) async throws -> Bool {
        guard productIds.contains(productId), let platform, await served() else { return false }
        // Nobody is there to close it (a contract run).
        if quiet { return true }
        let shown: Bool
        do { shown = try await platform.manageSubscriptions() } catch {
            throw BridgeError(message: "products.manage: the App Store did not show its page: \(error.localizedDescription)")
        }
        await recheck()
        return shown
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
        _ = await load(productIds)
        return !products.isEmpty
    }

    // Asks StoreKit for those of `ids` it has not served yet (all of them were asked for only
    // while none had come, so a product missing from a partial answer was never asked for
    // again). Nil, or what went wrong.
    private func load(_ ids: Set<String>) async -> String? {
        let missing = ids.subtracting(products.keys)
        guard !missing.isEmpty else { return nil }
        #if DEBUG
        if unservedUntil > Date() { return "the store serves none of the app's products (debug.store.unserved)" }
        #endif
        do {
            for product in try await Product.products(for: missing) { products[product.id] = product }
            return nil
        } catch {
            return "StoreKit: \(error.localizedDescription) (\(String(describing: error)))"
        }
    }

    /*
      What the store asks for each configured product it serves (`products.prices`), for the
      page to show before a purchase: the store's own words (`displayPrice`, localized, with its
      currency), and how often a subscription renews. Asked afresh, never kept: prices change.
      A product the store does not know is left out, as is a subscription renewing at a period
      the protocol has no word for (three or six months: a config's subscription renews every
      week, month or year, so its own never does).
    */
    func prices() async -> [String: [String: Any]] {
        #if DEBUG
        if unservedUntil > Date() { return [:] }
        #endif
        guard enabled, let found = try? await Product.products(for: productIds) else { return [:] }
        var prices: [String: [String: Any]] = [:]
        for product in found where productIds.contains(product.id) {
            products[product.id] = product
            let period: String?
            if let renewing = product.subscription?.subscriptionPeriod {
                guard let named = Store.periodName(unit: renewing.unit, value: renewing.value) else { continue }
                period = named
            } else {
                period = nil
            }
            prices[product.id] = ["price": product.displayPrice, "period": period.map { $0 as Any } ?? NSNull()]
        }
        return prices
    }

    // A subscription's period by its word: one unit, or seven days (a week) or twelve months
    // (a year), as a store may write them; anything else has none.
    nonisolated static func periodName(unit: Product.SubscriptionPeriod.Unit, value: Int) -> String? {
        switch (unit, value) {
        case (.day, 1): return "day"
        case (.day, 7), (.week, 1): return "week"
        case (.month, 1): return "month"
        case (.month, 12), (.year, 1): return "year"
        default: return nil
        }
    }

    private var sheetsAllowed: Bool { enabled && (!quiet || answersItself) }

    // The product to sell, or why there is none. One the store has not served is asked for
    // again, four times over three seconds, before the purchase fails: a store unreachable for
    // a moment, or slow to answer just after launch, then serves it, and the player who tapped
    // Buy sees the App Store's sheet instead of an error.
    private func product(_ id: String) async -> (Product?, String) {
        guard enabled, productIds.contains(id) else { return (nil, "\(id) is not one of the config's products") }
        var problem: String?
        for pause in [0, 0.5, 1, 1.5] {
            if pause > 0 { try? await Task.sleep(for: .seconds(pause)) }
            problem = await load([id])
            if let product = products[id] { return (product, "") }
        }
        return (nil, "the App Store did not serve \(id), asked four times in three seconds: "
            + (problem ?? "it answered without it (in App Store Connect: is the product ready, in this storefront, "
                + "and submitted with this version, with the Paid Apps Agreement active?)"))
    }

    // Ask StoreKit. Its answer is cached on the device, so this works offline (though it may be
    // slow to come: `owned`), and it never shows anything.
    private func refresh() async {
        #if DEBUG
        let wait = slowUntil.timeIntervalSinceNow
        if wait > 0 { try? await Task.sleep(for: .seconds(wait)) }
        #endif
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
    /// StoreKit slow to say what is owned, as on a weak connection (`debug.store.slow`): this
    /// launch's answer is forgotten, so the next `products.owned` asks again, and for the next
    /// `seconds` every ask waits until they are up.
    func slow(_ seconds: Double) {
        slowUntil = Date().addingTimeInterval(seconds)
        ownedIds = nil
        reported = nil
    }

    /// StoreKit serving none of the app's products for `seconds` (`debug.store.unserved`), as
    /// when the App Store is unreachable or the products are not set up: what it served is
    /// forgotten, so the next purchase must ask again. Zero serves them again at once.
    func unserved(_ seconds: Double) {
        unservedUntil = Date().addingTimeInterval(seconds)
        products = [:]
    }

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
