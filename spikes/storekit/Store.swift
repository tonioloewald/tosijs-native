// StoreKit 2 behind the three bridge methods (src/bridge.tjs) and the `owned` event.
// Non-consumables only. This file is what would ship: it imports StoreKit and nothing
// test-only. StoreKit is the source of truth for ownership (`Transaction.currentEntitlements`
// is cached on the device by the system and answers offline), so nothing is persisted here.
//
// The same code runs on iOS, iPadOS and macOS. The only per-platform lines are which
// `purchase` overload is called (`buy`) and which notification means "the app is active
// again" (`start`).
//
// Three things measured in the spike shape this file (FINDINGS.md, Surprises):
// 1. `Transaction.currentEntitlements` does not show a purchase for about a second after
//    `purchase()` returns it, so every verified transaction is `settle`d before it is
//    reported.
// 2. On macOS, `Transaction.updates` did not deliver an approved Ask to Buy or a refund to
//    an app that was not active until the app next asked StoreKit something. So ownership
//    is asked again whenever the app becomes active (`recheck`).
// 3. A purchase that needs no dialog still wants somewhere to put one: `confirmIn`.

import Foundation
import StoreKit
#if canImport(UIKit)
import UIKit
#elseif canImport(AppKit)
import AppKit
#endif

@MainActor
final class Store {
    // The product ids from the app's config: the only thing the shell needs to know.
    let productIds: Set<String>
    // Called when ownership changes outside a purchase call (the bridge's `owned` event).
    var onOwnedChanged: (([String]) -> Void)?
    // Spike only: which purchase overload to use, so each can be measured.
    var ui = "auto"

    private var updates: Task<Void, Never>?
    private var products: [String: Product] = [:]
    // What StoreKit last said is owned, and the last list the page was given: an `owned`
    // event is sent only when the second has gone stale.
    private var ownedIds: Set<String>?
    private var reported: [String]?

    init(productIds: [String]) {
        self.productIds = Set(productIds)
    }

    // Start at launch, before the page loads: StoreKit delivers transactions that completed
    // while the app was not running (an approved Ask to Buy, a refund, a purchase on
    // another device) as soon as something iterates `Transaction.updates`.
    func start() {
        guard updates == nil else { return }
        updates = Task { [weak self] in
            for await result in Transaction.updates {
                guard let self else { return }
                #if DEBUG
                self.trace("Transaction.updates \(result.unsafePayloadValue.productID) revoked=\(result.unsafePayloadValue.revocationDate != nil)")
                #endif
                guard case .verified(let transaction) = result else { continue }
                await transaction.finish()
                await self.settle(transaction)
                self.publish()
            }
        }
        #if canImport(UIKit)
        let active = UIApplication.didBecomeActiveNotification
        #elseif canImport(AppKit)
        let active = NSApplication.didBecomeActiveNotification
        #endif
        NotificationCenter.default.addObserver(forName: active, object: nil, queue: .main) { [weak self] _ in
            Task { @MainActor in await self?.recheck() }
        }
    }

    // products.owned: every verified, unrevoked non-consumable this Apple account owns.
    func owned() async -> [String] {
        if ownedIds == nil { await refresh() }
        reported = ownedIds!.sorted()
        return reported!
    }

    // products.purchase: never throws for a cancel; `failed` carries no detail over the bridge.
    func purchase(_ productId: String) async -> (status: String, owned: [String], detail: String) {
        do {
            let product = try await product(productId)
            switch try await buy(product) {
            case .success(let verification):
                guard case .verified(let transaction) = verification else {
                    return ("failed", await owned(), "unverified transaction")
                }
                await transaction.finish()
                await settle(transaction)
                return ("purchased", await owned(), "")
            case .userCancelled:
                return ("cancelled", await owned(), "PurchaseResult.userCancelled")
            case .pending:
                return ("pending", await owned(), "PurchaseResult.pending")
            @unknown default:
                return ("failed", await owned(), "unknown PurchaseResult")
            }
        } catch StoreKitError.userCancelled {
            return ("cancelled", await owned(), "threw StoreKitError.userCancelled")
        } catch {
            return ("failed", await owned(), "threw \(type(of: error)).\(error)")
        }
    }

    // products.restore: ask the App Store again, then report what is owned. In production
    // `AppStore.sync()` shows the App Store sign-in sheet, so only call it from a button.
    func restore() async throws -> [String] {
        do {
            try await AppStore.sync()
        } catch StoreKitError.userCancelled {
            // The player dismissed the sign-in sheet: what is already known still stands.
        }
        await refresh()
        return await owned()
    }

    // The app is active again: anything that changed while it was not (see 2 above).
    func recheck() async {
        await refresh()
        publish()
    }

    // Ask StoreKit. The answer is cached on the device by the system, so this works offline.
    private func refresh() async {
        var ids = Set<String>()
        for await result in Transaction.currentEntitlements {
            guard case .verified(let transaction) = result else { continue }
            if transaction.revocationDate == nil, productIds.contains(transaction.productID) {
                ids.insert(transaction.productID)
            }
        }
        ownedIds = ids
    }

    // A verified transaction says a product is owned (or, revoked, that it no longer is).
    // Wait until `currentEntitlements` agrees, so a later query cannot contradict what the
    // page is about to be told; after 3 s the transaction is believed regardless.
    private func settle(_ transaction: Transaction) async {
        let id = transaction.productID
        guard productIds.contains(id) else { return }
        let want = transaction.revocationDate == nil
        let epoch = self.epoch
        for _ in 0..<30 {
            await refresh()
            if ownedIds!.contains(id) == want || epoch != self.epoch { return }
            try? await Task.sleep(for: .milliseconds(100))
        }
        if epoch != self.epoch { return }
        if want { ownedIds!.insert(id) } else { ownedIds!.remove(id) }
    }

    // Changes only when a test empties the store (`forget`): a transaction from before
    // then is no longer evidence of anything. Constant in a release build.
    fileprivate(set) var epoch = 0

    // Tell the page, if what it was last told is no longer true.
    private func publish() {
        guard let ownedIds, let reported else { return }
        let now = ownedIds.sorted()
        if now != reported {
            self.reported = now
            onOwnedChanged?(now)
        }
    }

    private func product(_ id: String) async throws -> Product {
        if let known = products[id] { return known }
        guard productIds.contains(id) else { throw BridgeError(message: "unknown product \"\(id)\"") }
        guard let product = try await Product.products(for: [id]).first else {
            throw BridgeError(message: "the App Store has no product \"\(id)\"")
        }
        products[id] = product
        return product
    }

    private func buy(_ product: Product) async throws -> Product.PurchaseResult {
        #if os(iOS) || os(visionOS)
        let scene = UIApplication.shared.connectedScenes
            .first { $0.activationState == .foregroundActive } ?? UIApplication.shared.connectedScenes.first
        #if os(iOS)
        if ui == "plain" { return try await product.purchase() }
        if ui == "viewController", #available(iOS 18.2, *),
           let controller = (scene as? UIWindowScene)?.keyWindow?.rootViewController {
            return try await product.purchase(confirmIn: controller)
        }
        guard let scene else { return try await product.purchase() }
        #else
        guard let scene else { throw BridgeError(message: "no scene to confirm a purchase in") }
        #endif
        return try await product.purchase(confirmIn: scene)
        #elseif os(macOS)
        if ui != "plain", #available(macOS 15.2, *), let window = NSApplication.shared.windows.first {
            return try await product.purchase(confirmIn: window)
        }
        return try await product.purchase()
        #else
        return try await product.purchase()
        #endif
    }
}

// Everything below is for the spike's report and its tests. None of it would ship.
#if DEBUG
extension Store {
    func trace(_ line: String) {
        guard ProcessInfo.processInfo.environment["SPIKE_TRACE"] != nil else { return }
        print("SPIKE trace \(line)")
        fflush(stdout)
    }

    // The contract suite emptied the test store. `currentEntitlements` goes on listing the
    // deleted transactions for about a second, so wait until it agrees before going on.
    func forget() async {
        epoch += 1
        for _ in 0..<30 {
            await refresh()
            if ownedIds!.isEmpty { break }
            try? await Task.sleep(for: .milliseconds(100))
        }
        ownedIds = []
        reported = []
        products = [:]
    }

    // Which store answers? `local` is true only for a .storekit configuration
    // (AppStore.Environment.xcode), never for the sandbox or production App Store.
    func environment() async -> [String: Any] {
        do {
            let result = try await AppTransaction.shared
            let app: AppTransaction
            switch result {
            case .verified(let value): app = value
            case .unverified(let value, _): app = value
            }
            return ["local": app.environment == .xcode, "environment": app.environment.rawValue]
        } catch {
            return ["local": false, "why": "\(error)"]
        }
    }

    // Everything StoreKit reports, verified or not.
    func dump() async -> [String: Any] {
        func row(_ result: VerificationResult<Transaction>) -> [String: Any] {
            switch result {
            case .verified(let t):
                return ["verified": true, "id": t.id, "productId": t.productID,
                        "revoked": t.revocationDate != nil, "environment": t.environment.rawValue,
                        "ownership": t.ownershipType.rawValue]
            case .unverified(let t, let error):
                return ["verified": false, "id": t.id, "productId": t.productID, "error": "\(error)"]
            }
        }
        var current: [[String: Any]] = [], all: [[String: Any]] = [], unfinished: [[String: Any]] = []
        for await result in Transaction.currentEntitlements { current.append(row(result)) }
        for await result in Transaction.all { all.append(row(result)) }
        for await result in Transaction.unfinished { unfinished.append(row(result)) }
        return ["currentEntitlements": current, "all": all, "unfinished": unfinished]
    }

    // How long after a purchase `currentEntitlements` and `latest(for:)` lag, without settle.
    func lag(_ productId: String) async throws -> [String: Any] {
        guard case .success(.verified(let transaction)) = try await buy(try await product(productId)) else {
            return ["status": "not purchased"]
        }
        func inQuery() async -> Bool {
            for await result in Transaction.currentEntitlements where result.unsafePayloadValue.productID == productId {
                return true
            }
            return false
        }
        let before = ["currentEntitlements": await inQuery(), "latest": await Transaction.latest(for: productId) != nil]
        await transaction.finish()
        let after = ["currentEntitlements": await inQuery(), "latest": await Transaction.latest(for: productId) != nil]
        let start = Date()
        while !(await inQuery()), Date().timeIntervalSince(start) < 10 {
            try? await Task.sleep(for: .milliseconds(20))
        }
        await refresh()
        return ["beforeFinish": before, "afterFinish": after,
                "msUntilCurrentEntitlements": Int(Date().timeIntervalSince(start) * 1000)]
    }

    // Proves products load.
    func describe() async throws -> [[String: Any]] {
        try await Product.products(for: productIds).sorted { $0.id < $1.id }.map {
            ["id": $0.id, "type": $0.type.rawValue, "displayName": $0.displayName,
             "displayPrice": $0.displayPrice]
        }
    }
}
#endif
