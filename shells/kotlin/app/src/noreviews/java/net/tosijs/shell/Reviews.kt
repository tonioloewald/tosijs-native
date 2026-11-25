// An app whose config does not declare `reviews` is built with this instead of the Play
// review library (src/reviews): nothing to ask, and nothing extra in the APK.

package net.tosijs.shell

import android.app.Activity

object Reviews {
    const val BUILT = false

    @Suppress("UNUSED_PARAMETER")
    fun request(activity: Activity, done: (Boolean) -> Unit) = done(false)
}
