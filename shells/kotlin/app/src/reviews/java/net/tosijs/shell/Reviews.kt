// Google Play's in-app review, in an app whose config declares `reviews` (only such an app is
// built with this file and the library behind it: app/build.gradle.kts).
//
// Play decides whether to show its card and never says whether it did or what the player
// chose: the flow just completes. It works only for an app installed from Play, on a device
// with the Play Store.

package net.tosijs.shell

import android.app.Activity
import com.google.android.play.core.review.ReviewManagerFactory

object Reviews {
    const val BUILT = true

    /** Asks Play for its review card; `done` hears whether Play was asked at all. */
    fun request(activity: Activity, done: (Boolean) -> Unit) {
        val manager = ReviewManagerFactory.create(activity)
        manager.requestReviewFlow().addOnCompleteListener { info ->
            if (!info.isSuccessful) return@addOnCompleteListener done(false)
            manager.launchReviewFlow(activity, info.result).addOnCompleteListener { done(true) }
        }
    }
}
