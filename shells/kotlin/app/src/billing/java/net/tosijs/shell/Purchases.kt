// What an app's players own on Google Play, and how a purchase ends: the rules behind
// `products.*`, kept apart from Google's library (Billing.kt) so they can be tested against a
// Play that fails, stalls or answers late (src/testBilling; the 0.10.0 review, items 1 to 3).
//
// Play is the only source of what is owned, and it can't always be asked:
// - "couldn't ask" is never "owns nothing": what Play last said stands, for each type of
//   product, until Play says otherwise, and it is asked again after a while;
// - the page's first question is answered within a second (an app draws only once it knows), with
//   what Play last said on this device, and the `owned` event follows if Play's own answer
//   differs. That memory is kept where no backup or adb restore can write it (Billing.kt);
// - a purchase Play has just reported counts at once, whatever a question asked in the same
//   moment answers;
// - Play refunds a purchase not acknowledged within three days, so each is acknowledged as it is
//   seen, and again if that fails.

package net.tosijs.shell

enum class ProductKind { SUBSCRIPTION, ONE_TIME }

/** A purchase as Play lists it. `paid` is false while it is pending (cash, a slow bank). */
data class Bought(val products: List<String>, val token: String, val paid: Boolean, val acknowledged: Boolean)

/** A product Play serves. `period` is null for a one-time product; `handle` is the library's own. */
class Served(val id: String, val kind: ProductKind, val price: String?, val period: String?, val handle: Any? = null)

enum class Connection { READY, NO_STORE, FAILED }

enum class SheetEnd { OK, CANCELLED, ALREADY_OWNED, FAILED }

/** How a purchase ended, as `products.purchase` answers it. */
data class PurchaseEnd(val status: String, val owned: List<String>, val proof: String? = null, val reason: String? = null)

/** What the rules need of Google Play. Every callback comes at most once, on the main thread. */
interface Play {
    fun connect(then: (Connection, String) -> Unit)
    /** The purchases of one kind, or null when Play couldn't say. */
    fun purchases(kind: ProductKind, then: (List<Bought>?) -> Unit)
    /** Those of `ids` Play serves as this kind, or null when it couldn't say. */
    fun products(kind: ProductKind, ids: List<String>, then: (List<Served>?) -> Unit)
    fun acknowledge(token: String, then: (Boolean) -> Unit)
    /** Opens Play's sheet: null once it is open, or why it didn't. */
    fun open(window: Any, product: Served, account: String?): String?
    fun close()
}

/** What Play last said is owned, kept between launches. */
interface OwnedMemory {
    fun read(): Set<String>
    fun write(ids: Set<String>)
}

/** How often a subscription renews, from Play's ISO period, or null for one the page has no word for. */
fun renewal(iso: String): String? = when (iso) {
    "P1D" -> "day"
    "P1W", "P7D" -> "week"
    "P1M" -> "month"
    "P1Y", "P12M" -> "year"
    else -> null
}

class Purchases(
    private val ids: List<String>,
    private val play: Play,
    private val memory: OwnedMemory,
    /** Runs something later, on the main thread. */
    private val later: (Long, () -> Unit) -> Unit,
    /** The `owned` event. */
    private val tell: (List<String>) -> Unit,
) {
    companion object {
        /** The page's first question waits this long for Play. */
        const val FIRST_ANSWER = 1_000L
        /** A question Play hasn't answered by now is one it couldn't. */
        const val ANSWER_LIMIT = 8_000L
        /** Asked again after a question that failed. */
        val AGAIN = listOf(2_000L, 10_000L, 60_000L)
        /** A product Play doesn't serve is asked for again before a purchase of it fails. */
        val UNSERVED = listOf(0L, 500L, 1_000L, 1_500L)
        /** A purchase just made counts for this long, whatever a question meanwhile answers. */
        const val FRESH = 30_000L
    }

    private enum class Asked { ALL, NO_STORE, FAILED }
    private class Buying(val id: String, val done: (PurchaseEnd) -> Unit)

    // What Play last said, by kind; a kind it hasn't answered in this launch is not here.
    private val held = mutableMapOf<ProductKind, Map<String, Bought>>()
    private val fresh = mutableMapOf<String, Bought>()
    private val remembered: Set<String> = memory.read().filter { it in ids }.toSet()
    private var reported: List<String>? = null
    private var served: Map<String, Served> = emptyMap()
    private var buying: Buying? = null
    private var asking: MutableList<(Asked) -> Unit>? = null
    private var failures = 0
    private var closed = false

    fun ownedNow(): List<String> {
        val known = held.values.flatMap { it.keys } + fresh.keys
        // Until both kinds have answered, what Play said last time stands beside what is known.
        val all = held.size == ProductKind.entries.size
        return (if (all) known else known + remembered).distinct().sorted()
    }

    private fun purchase(id: String): Bought? = fresh[id] ?: held.values.firstNotNullOfOrNull { it[id] }

    // A callback that comes once, with `late` in its place when Play takes too long.
    private fun <T> once(limit: Long, late: T, then: (T) -> Unit): (T) -> Unit {
        var over = false
        val end: (T) -> Unit = { if (!over) { over = true; if (!closed) then(it) } }
        later(limit) { end(late) }
        return end
    }

    private fun connected(then: (Connection, String) -> Unit) {
        val end = once(ANSWER_LIMIT, Connection.FAILED to "Google Play didn't answer; try again") { then(it.first, it.second) }
        play.connect { state, why -> end(state to why) }
    }

    // Asks Play what is owned. Questions that overlap share one.
    private fun ask(then: (Asked) -> Unit) {
        asking?.let { it.add(then); return }
        val waiting = mutableListOf(then)
        asking = waiting
        fun over(how: Asked) {
            asking = null
            if (how == Asked.FAILED) again() else failures = 0
            if (how == Asked.ALL) memory.write(ownedNow().toSet())
            waiting.forEach { it(how) }
        }
        connected { state, _ ->
            if (state != Connection.READY) return@connected over(if (state == Connection.NO_STORE) Asked.NO_STORE else Asked.FAILED)
            var left = ProductKind.entries.size
            var all = true
            for (kind in ProductKind.entries) {
                play.purchases(kind, once(ANSWER_LIMIT, null) { list ->
                    if (list == null) all = false else {
                        held[kind] = list.filter { it.paid }.flatMap { row -> row.products.filter { it in ids }.map { it to row } }.toMap()
                        list.filter { it.paid && !it.acknowledged }.forEach { acknowledge(it.token) }
                    }
                    left -= 1
                    if (left == 0) over(if (all) Asked.ALL else Asked.FAILED)
                })
            }
        }
    }

    private fun again() {
        val wait = AGAIN.getOrNull(failures) ?: return
        failures += 1
        later(wait) { if (!closed) ask { say() } }
    }

    private fun acknowledge(token: String, tries: Int = 0) {
        play.acknowledge(token) { ok ->
            if (!ok && !closed && tries < AGAIN.size) later(AGAIN[tries]) { if (!closed) acknowledge(token, tries + 1) }
        }
    }

    // The `owned` event, when what is owned differs from what the page was last given.
    private fun say() {
        val now = ownedNow()
        if (reported == null || reported == now) return
        reported = now
        tell(now)
    }

    fun owned(done: (List<String>) -> Unit) {
        var answered = false
        fun answer() {
            if (answered || closed) return
            answered = true
            val now = ownedNow()
            reported = now
            done(now)
        }
        later(FIRST_ANSWER) { answer() }
        ask { answer(); say() }
    }

    /** Play keeps purchases on the account, so asking again is restoring. Fails when it can't be asked. */
    fun restore(done: (List<String>) -> Unit, failed: (String) -> Unit) = ask { how ->
        if (how == Asked.FAILED) return@ask failed("Google Play couldn't be asked what is owned; try again")
        reported = ownedNow()
        done(ownedNow())
    }

    /** Each owned product's purchase token. Fails when Play can't be asked. */
    fun proofs(done: (Map<String, String>) -> Unit, failed: (String) -> Unit) = ask { how ->
        if (how == Asked.FAILED) return@ask failed("Google Play couldn't be asked for proofs; try again")
        done(ownedNow().mapNotNull { id -> purchase(id)?.let { id to it.token } }.toMap())
    }

    /** The app is in front again: a pending purchase completed, a refund or a lapse meanwhile. */
    fun recheck() {
        failures = 0
        ask { say() }
    }

    private fun fetch(then: (Map<String, Served>) -> Unit) {
        if (ids.isEmpty()) return then(emptyMap())
        connected { state, _ ->
            if (state != Connection.READY) return@connected then(served)
            var left = ProductKind.entries.size
            for (kind in ProductKind.entries) {
                play.products(kind, ids, once(ANSWER_LIMIT, null) { list ->
                    if (list != null) served = served + list.associateBy { it.id }
                    left -= 1
                    if (left == 0) then(served)
                })
            }
        }
    }

    /** What the store serves. A price or a renewal the page has no word for is left out. */
    fun prices(done: (List<Served>) -> Unit) = fetch { found ->
        done(found.values.filter { it.price != null && (it.kind == ProductKind.ONE_TIME || it.period != null) })
    }

    /** Whether the store serves a product here: Play's page for one it doesn't has nothing of the app's on it. */
    fun serves(id: String, done: (Boolean) -> Unit) = fetch { done(id in it) }

    private fun failed(why: String) = PurchaseEnd("failed", ownedNow(), reason = why)

    private fun settle(end: PurchaseEnd) {
        val open = buying ?: return
        buying = null
        reported = end.owned
        open.done(end)
    }

    /** One purchase at a time; `window` is null in a run with none. */
    fun purchase(window: Any?, id: String, account: String?, done: (PurchaseEnd) -> Unit) {
        if (window == null) return done(failed("a purchase needs the app's window (this run has none)"))
        if (buying != null) return done(failed("another purchase is already open"))
        // Held before Play is asked anything, so a second call meanwhile is refused.
        val mine = Buying(id, done)
        buying = mine
        fun open(product: Served) {
            val problem = play.open(window, product, account)
            if (problem != null) settle(failed(problem))
        }
        fun find(tries: Int) {
            later(UNSERVED[tries]) {
                if (buying === mine && !closed) fetch { found ->
                    val product = found[id]
                    if (buying !== mine) return@fetch
                    if (product != null) open(product)
                    else if (tries + 1 < UNSERVED.size) find(tries + 1)
                    else settle(failed("Google Play doesn't serve $id to this app (is the product active in the Play Console, and was this build installed from Play?)"))
                }
            }
        }
        connected { state, why ->
            if (buying !== mine) return@connected
            if (state != Connection.READY) settle(failed(why))
            else served[id]?.let { open(it) } ?: find(0)
        }
    }

    /** Play's word on a purchase: the one in flight, or one finishing outside it. */
    fun updated(end: SheetEnd, rows: List<Bought>, why: String) {
        for (row in rows.filter { it.paid }) {
            if (!row.acknowledged) acknowledge(row.token)
            for (id in row.products.filter { it in ids }) {
                fresh[id] = row
                later(FRESH) { if (fresh[id] === row) fresh.remove(id) }
            }
        }
        val open = buying ?: return say()
        val row = rows.firstOrNull { open.id in it.products }
        when (end) {
            SheetEnd.OK -> when {
                row?.paid == true -> settle(PurchaseEnd("purchased", ownedNow(), proof = row.token))
                row != null -> settle(PurchaseEnd("pending", ownedNow()))
                // Another product's purchase, finishing while this one's sheet is open.
                rows.isNotEmpty() -> say()
                else -> settle(failed("Google Play finished without a purchase of ${open.id}"))
            }
            SheetEnd.CANCELLED -> settle(PurchaseEnd("cancelled", ownedNow()))
            SheetEnd.ALREADY_OWNED -> ask {
                val token = purchase(open.id)?.token
                settle(
                    if (token != null) PurchaseEnd("purchased", ownedNow(), proof = token)
                    else failed("Google Play says ${open.id} is already owned, but doesn't list it yet; restore purchases")
                )
            }
            SheetEnd.FAILED -> settle(failed(why))
        }
    }

    /** The page has gone: nothing more is answered or told, and a purchase in flight ends. */
    fun close() {
        settle(failed("the app's page was closed"))
        closed = true
        play.close()
    }
}
