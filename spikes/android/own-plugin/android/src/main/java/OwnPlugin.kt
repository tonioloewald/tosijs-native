// SPIKE: which notification launched (cold) or resumed (warm) the activity. The official
// notification plugin puts these extras on its content intent; it reports the tap only to
// listeners registered at that moment, and on a cold start there are none yet.
package net.tosijs.spike.own

import android.app.Activity
import android.content.Intent
import android.webkit.WebView
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin

@TauriPlugin
class OwnPlugin(private val activity: Activity) : Plugin(activity) {
  private var tap: JSObject? = null

  override fun load(webView: WebView) {
    super.load(webView)
    activity.intent?.let { read(it, "cold") }
  }

  override fun onNewIntent(intent: Intent) {
    read(intent, "warm")
  }

  private fun read(intent: Intent, start: String) {
    android.util.Log.i("tosijs-spike", "SPIKE own-plugin $start intent action=${intent.action} extras=${intent.extras?.keySet()}")
    val id = intent.getIntExtra("NotificationId", Int.MIN_VALUE)
    if (id == Int.MIN_VALUE) return
    val found = JSObject()
    found.put("id", id)
    found.put("start", start)
    found.put("action", intent.getStringExtra("NotificationUserAction"))
    found.put("source", intent.getStringExtra("LocalNotficationObject"))
    tap = found
    // so a recreated activity does not report the same tap again
    intent.removeExtra("NotificationId")
  }

  @Command
  fun takeTap(invoke: Invoke) {
    val result = JSObject()
    result.put("tap", tap ?: org.json.JSONObject.NULL)
    tap = null
    invoke.resolve(result)
  }
}
