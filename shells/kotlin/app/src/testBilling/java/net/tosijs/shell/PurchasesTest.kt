// The purchase rules (src/billing Purchases.kt) against a pretend Google Play that fails, stalls
// and answers late, on a clock of its own: `bun run test:android`. What Play itself does is seen
// only on an app's internal track with a licence tester.

package net.tosijs.shell

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private const val SUB = "pro_yearly"
private const val ONCE = "unlock"

private class FakePlay : Play {
    /** null: never answers. */
    var connection: Connection? = Connection.READY
    val rows = mutableMapOf<ProductKind, List<Bought>?>(ProductKind.SUBSCRIPTION to emptyList(), ProductKind.ONE_TIME to emptyList())
    /** Kinds whose purchases Play never answers about. */
    val silent = mutableSetOf<ProductKind>()
    var catalogue = listOf(Served(SUB, ProductKind.SUBSCRIPTION, "€14.99", "year"), Served(ONCE, ProductKind.ONE_TIME, "€3.99", null))
    var servedAfter = 0
    var asked = 0
    var refusal: String? = null
    val opened = mutableListOf<String>()
    var acknowledges = true
    val acknowledged = mutableListOf<String>()
    var closed = false

    override fun connect(then: (Connection, String) -> Unit) { connection?.let { then(it, "why") } }
    override fun purchases(kind: ProductKind, then: (List<Bought>?) -> Unit) { if (kind !in silent) then(rows[kind]) }
    override fun products(kind: ProductKind, ids: List<String>, then: (List<Served>?) -> Unit) {
        if (kind == ProductKind.SUBSCRIPTION) asked += 1
        then(if (asked > servedAfter) catalogue.filter { it.kind == kind && it.id in ids } else emptyList())
    }
    override fun acknowledge(token: String, then: (Boolean) -> Unit) { acknowledged += token; then(acknowledges) }
    override fun open(window: Any, product: Served, account: String?): String? { opened += product.id; return refusal }
    override fun close() { closed = true }
}

private class Bench(remembered: Set<String> = emptySet()) {
    val play = FakePlay()
    val events = mutableListOf<List<String>>()
    var kept = remembered
    private var now = 0L
    private val waiting = mutableListOf<Pair<Long, () -> Unit>>()
    val purchases = Purchases(
        listOf(SUB, ONCE), play,
        object : OwnedMemory {
            override fun read() = kept
            override fun write(ids: Set<String>) { kept = ids }
        },
        later = { wait, run -> if (wait <= 0) run() else waiting += (now + wait) to run },
        tell = { events += it },
    )

    fun pass(ms: Long) {
        val end = now + ms
        while (true) {
            val next = waiting.filter { it.first <= end }.minByOrNull { it.first } ?: break
            waiting.remove(next)
            now = next.first
            next.second()
        }
        now = end
    }
    fun has(vararg ids: String) {
        play.rows[ProductKind.SUBSCRIPTION] = ids.filter { it == SUB }.map { row(it) }
        play.rows[ProductKind.ONE_TIME] = ids.filter { it == ONCE }.map { row(it) }
    }
    fun owned(): List<String>? { var got: List<String>? = null; purchases.owned { got = it }; return got }
    fun buy(id: String): MutableList<PurchaseEnd> { val ends = mutableListOf<PurchaseEnd>(); purchases.purchase(Any(), id, null) { ends += it }; return ends }
}

private fun row(id: String, paid: Boolean = true, acknowledged: Boolean = true) = Bought(listOf(id), "token-$id", paid, acknowledged)

class PurchasesTest {
    @Test fun aFailedQuestionWithdrawsNothing() {
        val b = Bench()
        b.has(SUB, ONCE)
        assertEquals(listOf(SUB, ONCE).sorted(), b.owned())
        // Back in the app: Play can't say about subscriptions, and does about the rest.
        b.play.rows[ProductKind.SUBSCRIPTION] = null
        b.purchases.recheck()
        assertEquals(emptyList<List<String>>(), b.events)
        assertEquals(listOf(SUB, ONCE).sorted(), b.purchases.ownedNow())
    }

    @Test fun aQuestionThatFailedIsAskedAgain() {
        val b = Bench()
        b.play.rows[ProductKind.SUBSCRIPTION] = null
        assertEquals(emptyList<String>(), b.owned())
        b.has(SUB)
        b.pass(2_000)
        assertEquals(listOf(listOf(SUB)), b.events)
    }

    @Test fun whatWasJustBoughtCountsWhateverTheNextQuestionAnswers() {
        val b = Bench()
        b.owned()
        val ends = b.buy(SUB)
        b.play.rows[ProductKind.SUBSCRIPTION] = null
        b.purchases.updated(SheetEnd.OK, listOf(row(SUB, acknowledged = false)), "")
        assertEquals(listOf(PurchaseEnd("purchased", listOf(SUB), proof = "token-$SUB")), ends)
        assertEquals(listOf("token-$SUB"), b.play.acknowledged)
        // Asked as the sheet closes, before Play lists it: still owned, and nothing told.
        b.play.rows[ProductKind.SUBSCRIPTION] = emptyList()
        b.purchases.recheck()
        assertEquals(listOf(SUB), b.purchases.ownedNow())
        assertEquals(emptyList<List<String>>(), b.events)
    }

    @Test fun aRefundIsToldOncePlaySaysSo() {
        val b = Bench()
        b.has(SUB)
        b.owned()
        b.has()
        b.purchases.recheck()
        assertEquals(listOf(emptyList<String>()), b.events)
        assertEquals(emptySet<String>(), b.kept)
    }

    @Test fun thePageIsAnsweredWithinASecondByAPlayThatNeverConnects() {
        val b = Bench(remembered = setOf(SUB, "not one of ours"))
        b.play.connection = null
        var got: List<String>? = null
        b.purchases.owned { got = it }
        b.pass(999)
        assertNull(got)
        b.pass(1)
        assertEquals(listOf(SUB), got)
    }

    @Test fun aLateAnswerThatDiffersIsTold() {
        val b = Bench(remembered = setOf(SUB))
        b.play.silent += ProductKind.SUBSCRIPTION
        var answers = 0
        b.purchases.owned { answers += 1 }
        b.pass(1_000)
        // The question is given up after eight seconds and asked again two later.
        b.play.silent.clear()
        b.pass(20_000)
        assertEquals(1, answers)
        assertEquals(listOf(emptyList<String>()), b.events)
    }

    @Test fun aSecondPurchaseIsRefusedAndTheFirstStillEnds() {
        val b = Bench()
        b.play.connection = null
        val first = b.buy(SUB)
        val second = b.buy(ONCE)
        assertEquals("another purchase is already open", second.single().reason)
        b.pass(8_000)
        assertEquals("failed", first.single().status)
        b.play.connection = Connection.READY
        b.buy(ONCE)
        assertEquals(listOf(ONCE), b.play.opened)
    }

    @Test fun aPendingPurchaseCompletesLaterAndIsAcknowledged() {
        val b = Bench()
        b.owned()
        val ends = b.buy(ONCE)
        b.purchases.updated(SheetEnd.OK, listOf(row(ONCE, paid = false, acknowledged = false)), "")
        assertEquals(listOf(PurchaseEnd("pending", emptyList())), ends)
        assertTrue(b.play.acknowledged.isEmpty())
        b.purchases.updated(SheetEnd.OK, listOf(row(ONCE, acknowledged = false)), "")
        assertEquals(listOf(listOf(ONCE)), b.events)
        assertEquals(listOf("token-$ONCE"), b.play.acknowledged)
    }

    @Test fun alreadyOwnedIsAPurchaseWithItsProof() {
        val b = Bench()
        b.has(SUB)
        val ends = b.buy(SUB)
        b.purchases.updated(SheetEnd.ALREADY_OWNED, emptyList(), "")
        assertEquals(listOf(PurchaseEnd("purchased", listOf(SUB), proof = "token-$SUB")), ends)
    }

    @Test fun cancelledAndFailedSayWhich() {
        val b = Bench()
        val cancelled = b.buy(SUB)
        b.purchases.updated(SheetEnd.CANCELLED, emptyList(), "")
        assertEquals("cancelled", cancelled.single().status)
        val failed = b.buy(SUB)
        b.purchases.updated(SheetEnd.FAILED, emptyList(), "Google Play: no card")
        assertEquals("Google Play: no card", failed.single().reason)
    }

    @Test fun anotherProductFinishingDoesNotEndTheOpenPurchase() {
        val b = Bench()
        b.owned()
        val ends = b.buy(SUB)
        b.purchases.updated(SheetEnd.OK, listOf(row(ONCE)), "")
        assertTrue(ends.isEmpty())
        assertEquals(listOf(listOf(ONCE)), b.events)
        b.purchases.updated(SheetEnd.OK, listOf(row(SUB)), "")
        assertEquals("purchased", ends.single().status)
    }

    @Test fun anAcknowledgementThatFailsIsTriedAgain() {
        val b = Bench()
        b.play.acknowledges = false
        b.play.rows[ProductKind.SUBSCRIPTION] = listOf(row(SUB, acknowledged = false))
        b.owned()
        assertEquals(1, b.play.acknowledged.size)
        b.play.acknowledges = true
        b.pass(2_000)
        assertEquals(2, b.play.acknowledged.size)
        b.pass(100_000)
        assertEquals(2, b.play.acknowledged.size)
    }

    @Test fun restoreAndProofsTellCouldNotAskFromNothingOwned() {
        val b = Bench()
        b.play.connection = Connection.FAILED
        var restored: List<String>? = null
        var problem: String? = null
        b.purchases.restore({ restored = it }, { problem = it })
        assertNull(restored)
        assertTrue(problem!!.contains("couldn't be asked"))
        problem = null
        b.purchases.proofs({}, { problem = it })
        assertTrue(problem!!.contains("couldn't be asked"))
        // No store at all is an answer: nothing owned.
        b.play.connection = Connection.NO_STORE
        b.purchases.restore({ restored = it }, { problem = "no" })
        assertEquals(emptyList<String>(), restored)
        b.play.connection = Connection.READY
        b.has(SUB)
        var tokens: Map<String, String>? = null
        b.purchases.proofs({ tokens = it }, {})
        assertEquals(mapOf(SUB to "token-$SUB"), tokens)
    }

    @Test fun aProductNotServedYetIsAskedForAgain() {
        val b = Bench()
        b.play.servedAfter = 2
        val ends = b.buy(SUB)
        b.pass(3_000)
        assertEquals(listOf(SUB), b.play.opened)
        assertTrue(ends.isEmpty())
        val never = Bench()
        never.play.servedAfter = 100
        val refused = never.buy(SUB)
        never.pass(2_999)
        assertTrue(refused.isEmpty())
        never.pass(1)
        assertTrue(refused.single().reason!!.contains("doesn't serve"))
    }

    @Test fun aClosedPageEndsItsPurchaseAndHearsNothingMore() {
        val b = Bench()
        b.owned()
        val ends = b.buy(SUB)
        b.purchases.close()
        assertEquals("failed", ends.single().status)
        assertTrue(b.play.closed)
        b.has(SUB)
        b.pass(100_000)
        assertEquals(emptyList<List<String>>(), b.events)
    }

    @Test fun aRunWithNoWindowCannotBuy() {
        val b = Bench()
        var end: PurchaseEnd? = null
        b.purchases.purchase(null, SUB, null) { end = it }
        assertTrue(end!!.reason!!.contains("window"))
    }

    @Test fun thePageToManageASubscriptionIsOnlyForOneThatIsServedHere() {
        fun serves(bench: Bench, id: String): Boolean? {
            var said: Boolean? = null
            bench.purchases.serves(id) { said = it }
            bench.pass(60_000)
            return said
        }
        val b = Bench()
        assertEquals(true, serves(b, SUB))
        assertEquals(false, serves(b, "somebody_elses"))
        val none = Bench()
        none.play.connection = Connection.NO_STORE
        assertEquals(false, serves(none, SUB))
        // It never answers: no, rather than never.
        val silent = Bench()
        silent.play.connection = null
        assertEquals(false, serves(silent, SUB))
    }

    @Test fun onlyRenewalsThePageHasAWordForArePriced() {
        val words = mapOf("P1D" to "day", "P1W" to "week", "P7D" to "week", "P1M" to "month", "P1Y" to "year", "P12M" to "year")
        for ((iso, word) in words) assertEquals(iso, word, renewal(iso))
        for (iso in listOf("P2M", "P3M", "P6M", "P4W", "P2Y", "", "yearly")) assertNull(iso, renewal(iso))
        val b = Bench()
        b.play.catalogue = listOf(Served(SUB, ProductKind.SUBSCRIPTION, "€9", renewal("P6M")), Served(ONCE, ProductKind.ONE_TIME, "€3.99", null))
        var priced: List<String>? = null
        b.purchases.prices { priced = it.map { product -> product.id } }
        assertEquals(listOf(ONCE), priced)
    }
}
