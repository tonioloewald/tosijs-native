// A release build has no `debug.*` methods, is never unattended and cannot be inspected.
// The debug build's Debug (src/debug) is the one with the contract harness in it.

package net.tosijs.shell

import android.content.Context
import org.json.JSONObject

object Debug {
    const val INSPECTABLE = false

    fun unattended(context: Context) = false

    @Suppress("UNUSED_PARAMETER")
    fun call(shell: Shell, method: String, args: JSONObject, answer: (JSONObject) -> Unit) = false
}
