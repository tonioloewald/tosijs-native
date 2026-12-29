// Google Play Billing behind `products.owned`, `products.purchase`, `products.restore`,
// `products.proofs`, `products.prices`, `products.manage` and the `owned` event of src/bridge.tjs, in an app whose
// config names products (only such an app is built with this file and the library behind it:
// app/build.gradle.kts; src/nobilling has the other). The Android side of the Swift shell's
// Store.swift (#4980).
//
// The rules (what is owned when Play can't say, how a purchase ends, what is acknowledged) are
// Purchases.kt's, which knows nothing of Google's library; this is the library, one call each,
// and JSON for the page.
//
// The shell's config carries product ids only, so each is asked about as a subscription and as
// a one-time product (Play takes one kind per query). A purchase is for the app's account for
// the player when it names one (`obfuscatedAccountId`, a UUID the shell checked). Its proof is
// Play's purchase token, which says nothing by itself: the app's server asks Google about it.
// Without Google Play (a device with no Play Store, or a build not installed from Play) there is
// no store: nothing owned, nothing priced, and a purchase fails saying why.

package net.tosijs.shell

import android.app.Activity
import android.content.Context
import android.net.Uri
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
import java.io.File
import java.io.IOException

class Billing(context: Context, productIds: List<String>, emit: (String, JSONObject) -> Unit) {
    companion object {
        const val BUILT = true
    }

    private val packageName = context.packageName
    private val main = Handler(Looper.getMainLooper())
    private val play = GooglePlay(context.applicationContext, main) { end, rows, why -> purchases.updated(end, rows, why) }
    private val purchases: Purchases = Purchases(
        productIds, play, LastOwned(context),
        later = { wait, run -> if (wait <= 0) run() else main.postDelayed(run, wait) },
        tell = { owned -> emit("owned", JSONObject().put("owned", JSONArray(owned))) },
    )

    fun owned(done: (JSONArray) -> Unit) = purchases.owned { done(JSONArray(it)) }

    fun restore(done: (JSONArray) -> Unit, failed: (String) -> Unit) = purchases.restore({ done(JSONArray(it)) }, failed)

    fun recheck() = purchases.recheck()

    fun proofs(done: (JSONArray) -> Unit, failed: (String) -> Unit) = purchases.proofs({ tokens ->
        val list = JSONArray()
        for ((id, token) in tokens) list.put(JSONObject().put("productId", id).put("proof", token))
        done(list)
    }, failed)

    fun prices(done: (JSONObject) -> Unit) = purchases.prices { served ->
        val prices = JSONObject()
        for (product in served) prices.put(product.id, JSONObject().put("price", product.price).put("period", product.period ?: JSONObject.NULL))
        done(prices)
    }

    /** Play's own page for a subscription of this app's, to change or cancel; null for one it doesn't serve here. */
    fun managePage(productId: String, done: (String?) -> Unit) = purchases.serves(productId) { served ->
        done(
            if (!served) null
            else "https://play.google.com/store/account/subscriptions?sku=${Uri.encode(productId)}&package=${Uri.encode(packageName)}",
        )
    }

    /** Play's purchase sheet for one product, over `activity` (null: no window, a task run). */
    fun purchase(activity: Activity?, productId: String, account: String?, done: (JSONObject) -> Unit) =
        purchases.purchase(activity, productId, account) { end ->
            val said = JSONObject().put("status", end.status).put("owned", JSONArray(end.owned))
            end.proof?.let { said.put("proof", it) }
            end.reason?.let { said.put("reason", it) }
            done(said)
        }

    /** The page has gone: the library's connection goes with it. */
    fun close() = purchases.close()

    /** Play takes this long to answer (the contract's slow store; debug builds only call it). */
    internal fun slow(seconds: Double) {
        play.slowFor = (seconds * 1000).toLong()
    }
}

// Google's library, as Purchases asks for it. Its answers come on a thread of its own.
private class GooglePlay(
    context: Context,
    private val main: Handler,
    private val updated: (SheetEnd, List<Bought>, String) -> Unit,
) : Play {
    var slowFor = 0L
    private var connecting: ((Connection, String) -> Unit)? = null

    private val listener = PurchasesUpdatedListener { result, rows ->
        main.post { updated(end(result), rows.orEmpty().map(::bought), said(result)) }
    }

    private val client: BillingClient = BillingClient.newBuilder(context)
        .setListener(listener)
        .enablePendingPurchases(PendingPurchasesParams.newBuilder().enableOneTimeProducts().build())
        .build()

    private fun said(result: BillingResult) = "Google Play: ${result.debugMessage.ifEmpty { "response ${result.responseCode}" }}"

    private fun end(result: BillingResult) = when (result.responseCode) {
        BillingResponseCode.OK -> SheetEnd.OK
        BillingResponseCode.USER_CANCELED -> SheetEnd.CANCELLED
        BillingResponseCode.ITEM_ALREADY_OWNED -> SheetEnd.ALREADY_OWNED
        else -> SheetEnd.FAILED
    }

    private fun bought(row: Purchase) =
        Bought(row.products, row.purchaseToken, row.purchaseState == Purchase.PurchaseState.PURCHASED, row.isAcknowledged)

    private fun type(kind: ProductKind) = if (kind == ProductKind.SUBSCRIPTION) ProductType.SUBS else ProductType.INAPP

    override fun connect(then: (Connection, String) -> Unit) {
        if (slowFor > 0) {
            val wait = slowFor
            slowFor = 0
            main.postDelayed({ connect(then) }, wait)
            return
        }
        if (client.isReady) return then(Connection.READY, "")
        // The library takes one start at a time: whoever asked first is answered with this one.
        val before = connecting
        connecting = { state, why -> before?.invoke(state, why); then(state, why) }
        if (before != null) return
        fun answer(state: Connection, why: String) {
            val waiting = connecting
            connecting = null
            waiting?.invoke(state, why)
        }
        client.startConnection(object : BillingClientStateListener {
            override fun onBillingSetupFinished(result: BillingResult) {
                main.post {
                    when (result.responseCode) {
                        BillingResponseCode.OK -> answer(Connection.READY, "")
                        BillingResponseCode.BILLING_UNAVAILABLE, BillingResponseCode.FEATURE_NOT_SUPPORTED ->
                            answer(Connection.NO_STORE, "Google Play Billing isn't available here (${result.debugMessage.ifEmpty { "no Play Store, or this build wasn't installed from Play" }})")
                        else -> answer(Connection.FAILED, said(result))
                    }
                }
            }

            // Gone before it was ready: whoever waits hears it. The next question connects again.
            override fun onBillingServiceDisconnected() {
                main.post { answer(Connection.FAILED, "Google Play went away; try again") }
            }
        })
    }

    override fun purchases(kind: ProductKind, then: (List<Bought>?) -> Unit) {
        client.queryPurchasesAsync(QueryPurchasesParams.newBuilder().setProductType(type(kind)).build()) { result, rows ->
            val list = if (result.responseCode == BillingResponseCode.OK) rows.map(::bought) else null
            main.post { then(list) }
        }
    }

    override fun products(kind: ProductKind, ids: List<String>, then: (List<Served>?) -> Unit) {
        val wanted = ids.map { QueryProductDetailsParams.Product.newBuilder().setProductId(it).setProductType(type(kind)).build() }
        client.queryProductDetailsAsync(QueryProductDetailsParams.newBuilder().setProductList(wanted).build()) { result, got ->
            val list = if (result.responseCode == BillingResponseCode.OK) got.productDetailsList.map { served(it, kind) } else null
            main.post { then(list) }
        }
    }

    // A subscription's base plan (the offer with no offer id), else its first offer.
    private fun basePlan(product: ProductDetails): ProductDetails.SubscriptionOfferDetails? {
        val offers = product.subscriptionOfferDetails ?: return null
        return offers.firstOrNull { it.offerId == null } ?: offers.firstOrNull()
    }

    private fun served(product: ProductDetails, kind: ProductKind): Served {
        if (kind == ProductKind.ONE_TIME) return Served(product.productId, kind, product.oneTimePurchaseOfferDetails?.formattedPrice, null, product)
        // The price it renews at: the plan's last phase (a free trial or intro price comes first).
        val phase = basePlan(product)?.pricingPhases?.pricingPhaseList?.lastOrNull()
        return Served(product.productId, kind, phase?.formattedPrice, phase?.let { renewal(it.billingPeriod) }, product)
    }

    override fun acknowledge(token: String, then: (Boolean) -> Unit) {
        client.acknowledgePurchase(AcknowledgePurchaseParams.newBuilder().setPurchaseToken(token).build()) { result ->
            main.post { then(result.responseCode == BillingResponseCode.OK) }
        }
    }

    override fun open(window: Any, product: Served, account: String?): String? {
        val details = product.handle as ProductDetails
        val params = BillingFlowParams.ProductDetailsParams.newBuilder().setProductDetails(details)
        if (product.kind == ProductKind.SUBSCRIPTION) {
            val offer = basePlan(details) ?: return "${product.id} has no base plan in the Play Console"
            params.setOfferToken(offer.offerToken)
        }
        val flow = BillingFlowParams.newBuilder().setProductDetailsParamsList(listOf(params.build()))
        if (account != null) flow.setObfuscatedAccountId(account)
        val result = client.launchBillingFlow(window as Activity, flow.build())
        // Already owned (or cancelled) before the sheet opened: it ends as one that did.
        if (result.responseCode == BillingResponseCode.OK) return null
        if (end(result) == SheetEnd.FAILED) return said(result)
        main.post { updated(end(result), emptyList(), said(result)) }
        return null
    }

    override fun close() = client.endConnection()
}

// What Play last said is owned, for a launch where it is slow to say. In the folder Android never
// backs up, so neither a restored backup nor adb restore can write it (the 0.8.0 review), and for
// a month at most: Play is asked at every launch, and one that hasn't answered in that long has
// nothing to vouch for it.
private class LastOwned(context: Context) : OwnedMemory {
    private val file = File(context.noBackupFilesDir, "tosijs-native.owned.json")

    override fun read(): Set<String> = try {
        val kept = JSONObject(file.readText())
        val age = System.currentTimeMillis() - kept.getLong("at")
        if (age !in 0..MONTH) emptySet() else kept.getJSONArray("owned").let { list -> (0 until list.length()).map { list.getString(it) }.toSet() }
    } catch (e: Exception) {
        emptySet()
    }

    override fun write(ids: Set<String>) {
        try {
            file.writeText(JSONObject().put("at", System.currentTimeMillis()).put("owned", JSONArray(ids.sorted())).toString())
        } catch (e: IOException) {
            // Only a faster answer next time is lost.
        }
    }

    private companion object {
        const val MONTH = 30L * 24 * 60 * 60 * 1000
    }
}
