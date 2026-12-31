// Why the shell's player paused (board #6200): what stopped it, judged with what the system says around
// it, which comes a moment before the pause or a moment after. As PauseCause.kt in the Kotlin shell.

import Foundation

struct PauseCause {
    /// The system's word and the pause it explains are this close.
    static let near: TimeInterval = 3

    /// page, command (a headset's button, the lock screen, a car), interruption (another app, a call),
    /// route (the headphones went), end, error, or system (it stopped by itself, and nothing said why).
    /// Nil while it plays, and where it has not since its source was given.
    private(set) var by: String?
    /// What the system said of it, in its own words: for a log, never to decide by.
    private(set) var note: String?
    /// Another app, or a call, took the audio, and has not been heard to give it back.
    private(set) var interrupted = false

    private var stoppedAt: Date?
    private var routeLost: (at: Date, note: String)?
    private var taken: String?

    /// Asked to play, or given another source.
    mutating func cleared() {
        by = nil
        note = nil
        stoppedAt = nil
        routeLost = nil
    }

    /// It is heard: nobody else has the audio.
    mutating func heard() {
        interrupted = false
        taken = nil
    }

    mutating func stopped(_ who: String, _ said: String? = nil, at now: Date) {
        by = who
        note = said
        stoppedAt = now
        // Its end and its failure are its own. Anything else that stops it just after the headphones went,
        // or while another has the audio, is the answer to that: the page's own pause too.
        if who == "end" || who == "error" { return }
        if let lost = routeLost, PauseCause.close(lost.at, now) {
            by = "route"
            note = lost.note
        } else if interrupted {
            by = "interruption"
            note = taken
        }
    }

    // What the system says. Each answers whether it changed anything a page may already have been told. Only
    // a pause nobody here made (system) is explained afterwards: one the listener made stays theirs.

    mutating func routeGone(_ said: String, at now: Date) -> Bool {
        routeLost = (now, said)
        guard by == "system", let stoppedAt, PauseCause.close(stoppedAt, now) else { return false }
        by = "route"
        note = said
        return true
    }

    mutating func interruptionBegan(_ said: String, at now: Date) -> Bool {
        interrupted = true
        taken = said
        if by == "system", let stoppedAt, PauseCause.close(stoppedAt, now) {
            by = "interruption"
            note = said
        }
        return true
    }

    mutating func interruptionEnded(resumes: Bool) -> Bool {
        guard interrupted else { return false }
        interrupted = false
        if by == "interruption" { note = (taken ?? "") + (resumes ? "; over, to resume" : "; over, with no word to resume") }
        taken = nil
        return true
    }

    private static func close(_ one: Date, _ other: Date) -> Bool { abs(one.timeIntervalSince(other)) < near }
}
