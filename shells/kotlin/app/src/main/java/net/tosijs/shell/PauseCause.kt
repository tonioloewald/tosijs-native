// Why the shell's player paused (board #6200): what stopped it, judged with what the system says around
// it, which comes a moment before the pause or a moment after. As PauseCause.swift in the Swift shell.

package net.tosijs.shell

import kotlin.math.abs

class PauseCause {
    /**
     * page, command (a headset's button, the notification, a car), interruption (another app, a call), route
     * (the headphones went), end, error, or system (it stopped by itself, and nothing said why). Null while
     * it plays, and where it has not since its source was given.
     */
    var by: String? = null
        private set
    /** What the system said of it, in its own words: for a log, never to decide by. */
    var note: String? = null
        private set
    /** Another app, or a call, took the audio, and has not been heard to give it back. */
    var interrupted = false
        private set

    private var stoppedAt: Long? = null
    private var routeLostAt: Long? = null
    private var routeNote = ""
    private var taken: String? = null

    /** Asked to play, or given another source. */
    fun cleared() {
        by = null
        note = null
        stoppedAt = null
        routeLostAt = null
    }

    /** It is heard: nobody else has the audio. */
    fun heard() {
        interrupted = false
        taken = null
    }

    fun stopped(who: String, said: String?, now: Long) {
        by = who
        note = said
        stoppedAt = now
        // Its end and its failure are its own. Anything else that stops it just after the headphones went,
        // or while another has the audio, is the answer to that: the page's own pause too.
        if (who == "end" || who == "error") return
        if (close(routeLostAt, now)) {
            by = "route"
            note = routeNote
        } else if (interrupted) {
            by = "interruption"
            note = taken
        }
    }

    // What the system says. Each answers whether it changed anything a page may already have been told. Only
    // a pause nobody here made (system) is explained afterwards: one the listener made stays theirs.

    fun routeGone(said: String, now: Long): Boolean {
        routeLostAt = now
        routeNote = said
        if (by != "system" || !close(stoppedAt, now)) return false
        by = "route"
        note = said
        return true
    }

    fun interruptionBegan(said: String, now: Long): Boolean {
        interrupted = true
        taken = said
        if (by == "system" && close(stoppedAt, now)) {
            by = "interruption"
            note = said
        }
        return true
    }

    fun interruptionEnded(resumes: Boolean): Boolean {
        if (!interrupted) return false
        interrupted = false
        if (by == "interruption") note = taken.orEmpty() + if (resumes) "; over, to resume" else "; over, with no word to resume"
        taken = null
        return true
    }

    private fun close(one: Long?, other: Long) = one != null && abs(one - other) < NEAR

    companion object {
        /** The system's word and the pause it explains are this close (ms). */
        const val NEAR = 3000L
    }
}
