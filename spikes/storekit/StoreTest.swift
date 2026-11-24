// DEBUG ONLY. A local StoreKit environment for the contract suite: an SKTestSession
// (StoreKitTest, the framework behind Xcode's "StoreKit Configuration" scheme option) made
// from the .storekit file in the bundle, and the `debug.store.*` methods that drive it.
//
// The whole file compiles to nothing unless the build passes `-D DEBUG -D STOREKIT_TEST`
// and can find StoreKitTest.framework (`-F <platform>/Developer/Library/Frameworks`), so a
// release build neither imports nor links it.

#if DEBUG && STOREKIT_TEST && canImport(StoreKitTest)
import Foundation
import StoreKit
import StoreKitTest

@MainActor
final class StoreTest {
    let session: SKTestSession

    init() throws {
        guard let url = Bundle.main.url(forResource: "Products", withExtension: "storekit") else {
            throw BridgeError(message: "Products.storekit is not in the bundle")
        }
        #if !os(macOS)
        // On iOS, SKTestSession soft-links XCTest by this exact path and abort()s when it
        // is missing. XCTest is in Xcode's platform directory, not in the Simulator runtime,
        // so it is there only when the app was launched with DYLD_FRAMEWORK_PATH pointing at
        // <Xcode>/Platforms/iPhoneSimulator.platform/Developer/Library/Frameworks.
        guard dlopen("/System/Library/Frameworks/XCTest.framework/XCTest", RTLD_LAZY) != nil else {
            throw BridgeError(message: "XCTest is not loadable (launch with DYLD_FRAMEWORK_PATH)")
        }
        #endif
        session = try SKTestSession(contentsOf: url)
        // Without this a purchase puts up the system payment sheet and waits for a person.
        if ProcessInfo.processInfo.environment["SPIKE_DIALOGS"] == nil {
            session.disableDialogs = true
        }
    }

    func call(_ method: String, _ args: [String: Any]) async throws -> [String: Any] {
        switch method {
        case "debug.store.reset":
            // A clean slate: no transactions, default settings, still no dialogs.
            // resetToDefaultState() is also the only thing that clears a simulated error:
            // setSimulatedError(nil, forAPI: .purchase) makes every purchase throw
            // StoreKitError.unknown (measured, iOS 26.5 Simulator).
            session.resetToDefaultState()
            session.clearTransactions()
            session.disableDialogs = true
            return [:]
        case "debug.store.askToBuy":
            session.askToBuyEnabled = args["enabled"] as? Bool ?? true
            return [:]
        case "debug.store.dialogs":
            session.disableDialogs = !(args["enabled"] as? Bool ?? true)
            return [:]
        case "debug.store.failPurchase":
            // What the next purchase() does instead of buying.
            let failure: SKTestFailures.Purchase? = switch args["with"] as? String {
            case "userCancelled": .generic(.userCancelled)
            case "networkError": .generic(.networkError(URLError(.notConnectedToInternet)))
            case "unknown": .generic(.unknown)
            case "notAvailableInStorefront": .generic(.notAvailableInStorefront)
            case "purchaseNotAllowed": .purchase(.purchaseNotAllowed)
            case "productUnavailable": .purchase(.productUnavailable)
            default: nil
            }
            if let failure {
                try await session.setSimulatedError(failure, forAPI: .purchase)
            } else if args["with"] as? String == "nil" {
                try await session.setSimulatedError(nil, forAPI: .purchase) // the broken way
            } else {
                // Clears every setting, so Ask to Buy and the rest go back to off.
                session.resetToDefaultState()
                session.disableDialogs = true
            }
            return [:]
        case "debug.store.purchaseError":
            return ["error": String(describing: await session.simulatedError(forAPI: .purchase))]
        case "debug.store.failSync":
            let failure: SKTestFailures.AppStoreSync? = switch args["with"] as? String {
            case "userCancelled": .generic(.userCancelled)
            case "networkError": .generic(.networkError(URLError(.notConnectedToInternet)))
            default: nil
            }
            if let failure {
                try await session.setSimulatedError(failure, forAPI: .appStoreSync)
            } else {
                session.resetToDefaultState()
                session.disableDialogs = true
            }
            return [:]
        case "debug.store.failLoad":
            if (args["with"] as? String) == "networkError" {
                try await session.setSimulatedError(
                    .generic(.networkError(URLError(.notConnectedToInternet))), forAPI: .loadProducts)
            } else {
                session.resetToDefaultState()
                session.disableDialogs = true
            }
            return [:]
        case "debug.store.interrupted":
            session.interruptedPurchasesEnabled = args["enabled"] as? Bool ?? true
            return [:]
        case "debug.store.approve", "debug.store.decline":
            guard let pending = session.allTransactions().first(where: { $0.pendingAskToBuyConfirmation }) else {
                throw BridgeError(message: "no transaction is waiting on Ask to Buy")
            }
            if method == "debug.store.approve" {
                try session.approveAskToBuyTransaction(identifier: pending.identifier)
            } else {
                try session.declineAskToBuyTransaction(identifier: pending.identifier)
            }
            return ["transaction": pending.identifier]
        case "debug.store.refund":
            let id = args["productId"] as? String
            guard let bought = session.allTransactions().last(where: {
                $0.productIdentifier == id && $0.cancelDate == nil && !$0.pendingAskToBuyConfirmation
            }) else {
                throw BridgeError(message: "no transaction for \"\(id ?? "")\" to refund")
            }
            try session.refundTransaction(identifier: bought.identifier)
            return ["transaction": bought.identifier]
        case "debug.store.resolve":
            guard let issue = session.allTransactions().first(where: { $0.hasPurchaseIssue }) else {
                throw BridgeError(message: "no transaction has a purchase issue")
            }
            try session.resolveIssueForTransaction(identifier: issue.identifier)
            return ["transaction": issue.identifier]
        case "debug.store.buyOutside":
            // A purchase made outside the app (another device, a promoted purchase).
            guard let id = args["productId"] as? String else {
                throw BridgeError(message: "missing string argument \"productId\"")
            }
            let transaction = try await session.buyProduct(identifier: id)
            return ["transaction": transaction.id]
        case "debug.store.transactions":
            return ["transactions": session.allTransactions().map {
                ["id": $0.identifier, "productId": $0.productIdentifier,
                 "pendingAskToBuy": $0.pendingAskToBuyConfirmation,
                 "refunded": $0.cancelDate != nil, "issue": $0.hasPurchaseIssue,
                 "state": $0.state.rawValue] as [String: Any]
            }]
        default:
            throw BridgeError(message: "unknown method \"\(method)\"")
        }
    }
}
#endif
