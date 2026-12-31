// Why the player paused, whichever comes first: the pause, or the system's word about it. As
// PauseCauseTests.swift.
package net.tosijs.shell

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PauseCauseTest {
    @Test fun `the pause and the headphones, in either order`() {
        val cause = PauseCause()
        assertFalse(cause.routeGone("noisy", 1000))
        cause.stopped("system", null, 1400)
        assertEquals("route", cause.by)
        assertEquals("noisy", cause.note)

        cause.cleared()
        cause.stopped("system", null, 2000)
        assertEquals("system", cause.by)
        assertTrue(cause.routeGone("noisy", 3000))
        assertEquals("route", cause.by)
    }

    @Test fun `what happens long after explains nothing`() {
        val cause = PauseCause()
        cause.stopped("system", null, 1000)
        assertFalse(cause.routeGone("noisy", 61_000))
        assertEquals("system", cause.by)
        // Nor do headphones gone before it was played again.
        cause.cleared()
        cause.stopped("page", null, 62_000)
        assertEquals("page", cause.by)
    }

    @Test fun `the listener's own pause stays theirs`() {
        val cause = PauseCause()
        cause.stopped("command", null, 1000)
        assertFalse(cause.routeGone("noisy", 2000))
        assertTrue(cause.interruptionBegan("a call", 2000))
        assertEquals("command", cause.by)
        assertTrue(cause.interrupted)
    }

    @Test fun `an interruption that is over is told apart from one that is not`() {
        val cause = PauseCause()
        cause.interruptionBegan("lost", 1000)
        cause.stopped("page", null, 1100)
        assertEquals("interruption", cause.by)
        assertTrue(cause.interrupted)
        assertTrue(cause.interruptionEnded(false))
        assertFalse(cause.interrupted)
        assertEquals("lost; over, with no word to resume", cause.note)
        assertFalse(cause.interruptionEnded(false))
        // One whose end is never told is over once the player is heard.
        cause.interruptionBegan("lost", 5000)
        cause.cleared()
        cause.heard()
        cause.stopped("page", null, 6000)
        assertEquals("page", cause.by)
    }

    @Test fun `its end and its error are their own`() {
        for (own in listOf("end", "error")) {
            val cause = PauseCause()
            cause.interruptionBegan("a call", 1000)
            cause.routeGone("noisy", 1000)
            cause.stopped(own, null, 1000)
            assertEquals(own, cause.by)
        }
    }
}
