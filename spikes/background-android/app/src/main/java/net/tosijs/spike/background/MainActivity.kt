// The activity: the page in a window, every lifecycle callback logged with the time, and
// what it does to the web view on pause chosen at launch:
//
//   am start -n net.tosijs.spike.background/.MainActivity --es opts <a,b,c> --es q <page query> --es jobq <job page query>
//
//   opts: (none)       webView.onPause() in onPause, as shells/kotlin does today
//         nopause      leave the web view alone
//         pausetimers  also WebView.pauseTimers() in onPause (resumeTimers in onResume)
//         mixed        let the https page fetch http (the test server on the host)
//         job=periodic | job=once | job=short, persisted, reuse, offmain   (see PollJob.kt)

package net.tosijs.spike.background

import android.app.Activity
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import android.os.Bundle
import android.os.Process
import android.os.SystemClock
import android.webkit.WebView
import org.json.JSONObject

class MainActivity : Activity() {
    companion object {
        // The page of the running activity, for a job that would rather use it than load another.
        var live: Page? = null
    }

    private lateinit var page: Page
    private var opts = setOf<String>()

    // Test hooks, for when waking the process does not spoil the measurement:
    //   am broadcast -a net.tosijs.spike.background.CMD --es do eval --es arg '<js>'
    private val commands = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            val arg = intent.getStringExtra("arg") ?: ""
            when (val command = intent.getStringExtra("do")) {
                "eval" -> page.view.evaluateJavascript(arg) { log("eval -> $it") }
                "emit" -> page.emit(arg)
                "focus.take" -> log("focus.take $arg -> ${Focus.take(context, arg)}")
                "focus.release" -> log("focus.release -> ${Focus.release(context)}")
                "fgs" -> log("fgs -> ${Playback.start(page, JSONObject().put("fgs", true).put("title", "from a broadcast"))}")
                else -> log("unknown command $command")
            }
        }
    }

    override fun onCreate(saved: Bundle?) {
        super.onCreate(saved)
        val age = SystemClock.elapsedRealtime() - Process.getStartElapsedRealtime()
        opts = (intent.getStringExtra("opts") ?: "").split(',').filter { it.isNotEmpty() }.toSet()
        log("activity onCreate saved=${saved != null} processAge=${age}ms opts=$opts")
        WebView.setWebContentsDebuggingEnabled(true)
        page = Page(this, "main", "index.html?${intent.getStringExtra("q") ?: ""}", mixed = "mixed" in opts) { _, _, _, _ -> false }
        live = page
        setContentView(page.view)
        Jobs.schedule(this, opts, intent.getStringExtra("jobq") ?: "")
        Extras.onCreate(this, opts, intent.getStringExtra("jobq") ?: "")
        val filter = IntentFilter("net.tosijs.spike.background.CMD")
        if (Build.VERSION.SDK_INT >= 33) registerReceiver(commands, filter, RECEIVER_EXPORTED) else registerReceiver(commands, filter)
    }

    override fun onStart() {
        super.onStart()
        log("activity onStart")
    }

    override fun onResume() {
        super.onResume()
        log("activity onResume")
        if ("nopause" !in opts) page.view.onResume()
        if ("pausetimers" in opts) page.view.resumeTimers()
        page.emit("resume")
    }

    override fun onPause() {
        super.onPause()
        log("activity onPause")
        page.emit("pause")
        if ("nopause" !in opts) page.view.onPause()
        if ("pausetimers" in opts) page.view.pauseTimers()
    }

    override fun onStop() {
        super.onStop()
        log("activity onStop")
    }

    override fun onRestart() {
        super.onRestart()
        log("activity onRestart")
    }

    override fun onDestroy() {
        log("activity onDestroy finishing=$isFinishing")
        unregisterReceiver(commands)
        if (live === page) live = null
        page.destroy()
        super.onDestroy()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        log("activity onWindowFocusChanged $hasFocus")
    }

    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        log("activity onUserLeaveHint")
    }

    override fun onTrimMemory(level: Int) {
        super.onTrimMemory(level)
        log("activity onTrimMemory $level")
    }
}
