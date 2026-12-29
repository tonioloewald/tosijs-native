// An app whose config names no products is built with this instead of Google Play Billing
// (src/billing): nothing owned, nothing priced, a purchase that fails saying why, and no
// billing library or permission in the APK.

package net.tosijs.shell

import android.app.Activity
import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

@Suppress("UNUSED_PARAMETER")
class Billing(context: Context, productIds: List<String>, emit: (String, JSONObject) -> Unit) {
    companion object {
        const val BUILT = false
    }

    fun owned(done: (JSONArray) -> Unit) = done(JSONArray())
    fun restore(done: (JSONArray) -> Unit, failed: (String) -> Unit) = done(JSONArray())
    fun recheck() {}
    fun proofs(done: (JSONArray) -> Unit, failed: (String) -> Unit) = done(JSONArray())
    fun close() {}
    fun managePage(productId: String, done: (String?) -> Unit) = done(null)
    internal fun slow(seconds: Double) {}
    fun prices(done: (JSONObject) -> Unit) = done(JSONObject())
    fun purchase(activity: Activity?, productId: String, account: String?, done: (JSONObject) -> Unit) =
        done(JSONObject().put("status", "failed").put("owned", JSONArray()).put("reason", "this app's config names no products, so it is built without a store"))
}
