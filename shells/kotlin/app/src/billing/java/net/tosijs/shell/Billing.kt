// Google Play Billing behind `products.owned`, `products.purchase`, `products.restore`,
// `products.proofs`, `products.prices` and the `owned` event of src/bridge.tjs, in an app whose
// config names products (only such an app is built with this file and the library behind it:
// app/build.gradle.kts; src/nobilling has the other). The Android side of the Swift shell's
// Store.swift (#4980).
//
// A product is owned or it is not: a one-time product once bought, a subscription while Play
// lists it as purchased (it stops listing one that lapsed or was refunded). Play is the only
// source: nothing about ownership is kept in the save file or anywhere a backup could restore it
// (the 0.8.0 review: adb restore could rewrite the save file's `owned`, which the shell trusted).
//
// The shell's config carries product ids only, so each is asked about as a subscription and as
// a one-time product (Play takes one type per query). A purchase is for the app's account for
// the player when it names one (`obfuscatedAccountId`, a UUID the shell checked), and each
// purchase has its proof: Play's purchase token, for the app's server to verify with Google.
// Play refunds a purchase not acknowledged within three days, so every purchase Play lists as
// purchased and unacknowledged is acknowledged whenever ownership is read.
//
// Ownership is asked again when the app comes back (`recheck`): a pending purchase completing,
// a refund or a lapse is told as the `owned` event when it differs from what the page was told.
// Without Google Play (a device with no Play Store, or a build not installed from Play) there is
// no store: nothing owned, nothing priced, and a purchase fails saying why.

package net.tosijs.shell

import android.app.Activity
import android.content.Context
import android.os.Handler
import android.os.Looper
import com.android.billingclient.api.AcknowledgePurchaseParams
import com.android.billingclient.api.BillingClient
import com.android.billingclient.api.BillingClient.BillingResponseCode
import com.android.billingclient.api.BillingClient.ProductType
import com.android.billingclient.api.BillingClientStateListener
import com.android.billingclient.api.BillingFlowParams
import com.android.billingclient.api.BillingResult
import com.android.billingclient.api.PendingPurchasesParams
import com.android.billingclient.api.ProductDetails
import com.android.billingclient.api.Purchase
import com.android.billingclient.api.PurchasesUpdatedListener
import com.android.billingclient.api.QueryProductDetailsParams
import com.android.billingclient.api.QueryPurchasesParams
import org.json.JSONArray
import org.json.JSONObject

class Billing(
    context: Context,
    private val productIds: List<String>,
    private val emit: (String, JSONObject) -> Unit,
) {
    companion object {
        const val BUILT = true
    }

    private val main = Handler(Looper.getMainLooper())
    // What Play last said: each owned product's purchase, and the list the page was last given
    // (an `owned` event is sent only when that has gone stale).
    private var purchases: Map<String, Purchase> = emptyMap()
    private var reported: List<String>? = null
    // Each product Play serves, by id, as last fetched.
    private var details: Map<String, ProductDetails> = emptyMap()
    // The purchase in flight: its product and who hears how it ended. One at a time.
    private var buying: Pair<String, (JSONObject) -> Unit>? = null
    // Why there is no store, once Play has said (an install without Play): '' while there may be.
    private var unavailable = ""
    private val waiting = mutableListOf<(Boolean) -> Unit>()
    private var connecting = false

    private val listener = PurchasesUpdatedListener { result, bought -> main.post { updated(result, bought ?: emptyList()) } }

    private val client: BillingClient = BillingClient.newBuilder(context.applicationContext)
        .setListener(listener)
        .enablePendingPurchases(PendingPurchasesParams.newBuilder().enableOneTimeProducts().build())
        .build()

    // Connected to Play, or why not: `then(true)` once ready.
    private fun connect(then: (Boolean) -> Unit) {
        if (client.isReady) return then(true)
        if (unavailable != "") return then(false)
        waiting.add(then)
        if (connecting) return
        connecting = true
        client.startConnection(object : BillingClientStateListener {
            override fun onBillingSetupFinished(result: BillingResult) {
                main.post {
                    connecting = false
                    val ready = result.responseCode == BillingResponseCode.OK
                    if (!ready && result.responseCode == BillingResponseCode.BILLING_UNAVAILABLE) {
                        unavailable = "Google Play Billing isn't available on this device (${result.debugMessage.ifEmpty { "no Play Store, or this build wasn't installed from Play" }})"
                    }
                    val all = waiting.toList()
                    waiting.clear()
                    all.forEach { it(ready) }
                }
            }

            // The next call connects again.
            override fun onBillingServiceDisconnected() {
                main.post { connecting = false }
            }
        })
    }

    // Every purchase Play lists, both types, then `then` with the owned ones by product.
    private fun query(then: (Map<String, Purchase>) -> Unit) {
        connect { ready ->
            if (!ready) return@connect then(emptyMap())
            val found = mutableMapOf<String, Purchase>()
            fun ask(types: List<String>) {
                if (types.isEmpty()) {
                    found.values.filter { !it.isAcknowledged }.distinct().forEach { acknowledge(it) }
                    purchases = found
                    return then(found)
                }
                client.queryPurchasesAsync(QueryPurchasesParams.newBuilder().setProductType(types[0]).build()) { result, list ->
                    main.post {
                        if (result.responseCode == BillingResponseCode.OK) {
                            for (purchase in list) {
                                if (purchase.purchaseState != Purchase.PurchaseState.PURCHASED) continue
                                for (id in purchase.products) if (id in productIds) found[id] = purchase
                            }
                        }
                        ask(types.drop(1))
                    }
                }
            }
            ask(listOf(ProductType.SUBS, ProductType.INAPP))
        }
    }

    private fun acknowledge(purchase: Purchase) {
        client.acknowledgePurchase(AcknowledgePurchaseParams.newBuilder().setPurchaseToken(purchase.purchaseToken).build()) {}
    }

    private fun ownedList(): List<String> = purchases.keys.sorted()

    // Told as the `owned` event when it differs from what the page was last given.
    private fun tell() {
        val now = ownedList()
        if (reported != null && reported != now) emit("owned", JSONObject().put("owned", JSONArray(now)))
        reported = now
    }

    fun owned(done: (JSONArray) -> Unit) = query {
        reported = ownedList()
        done(JSONArray(reported))
    }

    // Play keeps purchases on the account: asking again is restoring.
    fun restore(done: (JSONArray) -> Unit) = owned(done)

    // The app comes back to the front: what changed while it was away.
    fun recheck() = query { tell() }

    fun proofs(done: (JSONArray) -> Unit) = query { found ->
        val list = JSONArray()
        for ((id, purchase) in found.toSortedMap()) list.put(JSONObject().put("productId", id).put("proof", purchase.purchaseToken))
        done(list)
    }

    // The products Play serves, both types, by id.
    private fun fetch(then: (Map<String, ProductDetails>) -> Unit) {
        connect { ready ->
            if (!ready || productIds.isEmpty()) return@connect then(emptyMap())
            val found = mutableMapOf<String, ProductDetails>()
            fun ask(types: List<String>) {
                if (types.isEmpty()) {
                    details = found
                    return then(found)
                }
                val products = productIds.map { QueryProductDetailsParams.Product.newBuilder().setProductId(it).setProductType(types[0]).build() }
                client.queryProductDetailsAsync(QueryProductDetailsParams.newBuilder().setProductList(products).build()) { result, got ->
                    main.post {
                        if (result.responseCode == BillingResponseCode.OK) for (product in got.productDetailsList) found[product.productId] = product
                        ask(types.drop(1))
                    }
                }
            }
            ask(listOf(ProductType.SUBS, ProductType.INAPP))
        }
    }

    // A subscription's base plan (the offer with no offer id), else its first offer.
    private fun basePlan(product: ProductDetails): ProductDetails.SubscriptionOfferDetails? {
        val offers = product.subscriptionOfferDetails ?: return null
        return offers.firstOrNull { it.offerId == null } ?: offers.firstOrNull()
    }

    private fun period(iso: String): String? = when {
        iso.endsWith("Y") -> "year"
        iso.endsWith("M") -> "month"
        iso.endsWith("W") -> "week"
        iso.endsWith("D") -> "day"
        else -> null
    }

    fun prices(done: (JSONObject) -> Unit) = fetch { found ->
        val prices = JSONObject()
        for ((id, product) in found) {
            if (product.productType == ProductType.SUBS) {
                // The price it renews at: the plan's last phase (a free trial or intro price comes first).
                val phase = basePlan(product)?.pricingPhases?.pricingPhaseList?.lastOrNull() ?: continue
                prices.put(id, JSONObject().put("price", phase.formattedPrice).put("period", period(phase.billingPeriod) ?: JSONObject.NULL))
            } else {
                val offer = product.oneTimePurchaseOfferDetails ?: continue
                prices.put(id, JSONObject().put("price", offer.formattedPrice).put("period", JSONObject.NULL))
            }
        }
        done(prices)
    }

    private fun failed(reason: String) = JSONObject().put("status", "failed").put("owned", JSONArray(ownedList())).put("reason", reason)

    /**
     * Play's purchase sheet for one product, over `activity` (null: no window, a task run). The
     * account has been checked as a UUID by the shell. `done` hears purchased (with the proof),
     * pending, cancelled or failed (with a reason), and what is owned after it.
     */
    fun purchase(activity: Activity?, productId: String, account: String?, done: (JSONObject) -> Unit) {
        if (activity == null) return done(failed("a purchase needs the app's window (this run has none)"))
        if (buying != null) return done(failed("another purchase is already open"))
        connect { ready ->
            if (!ready) return@connect done(failed(unavailable.ifEmpty { "Google Play Billing couldn't connect; try again" }))
            // Asked again when not served yet: a store unreachable for a moment then serves it.
            val known = details[productId]
            if (known != null) launch(activity, known, account, done)
            else fetch { found ->
                val product = found[productId] ?: return@fetch done(failed("Google Play doesn't serve $productId to this app (is the product active in Play Console, and was this build installed from Play?)"))
                launch(activity, product, account, done)
            }
        }
    }

    private fun launch(activity: Activity, product: ProductDetails, account: String?, done: (JSONObject) -> Unit) {
        val params = BillingFlowParams.ProductDetailsParams.newBuilder().setProductDetails(product)
        if (product.productType == ProductType.SUBS) {
            val offer = basePlan(product) ?: return done(failed("${product.productId} has no base plan in Play Console"))
            params.setOfferToken(offer.offerToken)
        }
        val flow = BillingFlowParams.newBuilder().setProductDetailsParamsList(listOf(params.build()))
        if (account != null) flow.setObfuscatedAccountId(account)
        buying = product.productId to done
        val result = client.launchBillingFlow(activity, flow.build())
        if (result.responseCode != BillingResponseCode.OK) {
            buying = null
            done(ended(result, product.productId, emptyList()))
        }
    }

    // How a purchase ended, from Play's answer.
    private fun ended(result: BillingResult, productId: String, bought: List<Purchase>): JSONObject = when (result.responseCode) {
        BillingResponseCode.OK -> {
            val purchase = bought.firstOrNull { productId in it.products }
            when (purchase?.purchaseState) {
                Purchase.PurchaseState.PURCHASED -> JSONObject().put("status", "purchased").put("owned", JSONArray(ownedList())).put("proof", purchase.purchaseToken)
                Purchase.PurchaseState.PENDING -> JSONObject().put("status", "pending").put("owned", JSONArray(ownedList()))
                else -> failed("Google Play finished without a purchase of $productId")
            }
        }
        BillingResponseCode.USER_CANCELED -> JSONObject().put("status", "cancelled").put("owned", JSONArray(ownedList()))
        BillingResponseCode.ITEM_ALREADY_OWNED ->
            purchases[productId]?.let { JSONObject().put("status", "purchased").put("owned", JSONArray(ownedList())).put("proof", it.purchaseToken) }
                ?: failed("Google Play says $productId is already owned, but doesn't list it yet; restore purchases")
        else -> failed("Google Play: ${result.debugMessage.ifEmpty { "response ${result.responseCode}" }}")
    }

    // Play's word on a purchase: the one in flight, or one finishing outside it (a pending
    // purchase completing). Ownership is read again first, so what the page hears agrees with it.
    private fun updated(result: BillingResult, bought: List<Purchase>) {
        val open = buying
        query {
            if (open != null) {
                buying = null
                val (productId, done) = open
                val answer = if (result.responseCode == BillingResponseCode.ITEM_ALREADY_OWNED || result.responseCode == BillingResponseCode.OK) ended(result, productId, bought.ifEmpty { listOfNotNull(purchases[productId]) }) else ended(result, productId, bought)
                reported = ownedList()
                done(answer)
            } else tell()
        }
    }
}
