// The plain flavour has no library: nothing to add.
package net.tosijs.spike.background

import android.content.Context

object Extras {
    @Suppress("UNUSED_PARAMETER")
    fun onCreate(context: Context, opts: Set<String>, jobq: String) = Unit
}
