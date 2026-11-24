// The Android half of the shell. Loaded by name from Rust (register_android_plugin) and
// called only from Rust (run_mobile_plugin): the page never reaches these commands.
package net.tosijs.shell

import android.app.Activity
import android.app.Application
import android.app.PendingIntent
import android.content.ActivityNotFoundException
import android.content.BroadcastReceiver
import android.content.ClipData
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.util.Log
import android.view.WindowManager
import android.webkit.WebView
import androidx.activity.result.ActivityResult
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.FileProvider
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Channel
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File

private const val TAG = "tosijs-spike"

@InvokeArg
class WatchArgs {
  lateinit var handler: Channel
}

@InvokeArg
class KeepAwakeArgs {
  var on: Boolean = false
}

@InvokeArg
class ShareArgs {
  var title: String? = null
  var text: String? = null
  var url: String? = null
  var image: String? = null // base64 PNG
}

@InvokeArg
class OpenArgs {
  lateinit var url: String
}

// A subclass, so this library's <provider> cannot collide with another FileProvider entry.
class ShareFileProvider : FileProvider()

// Receives the chooser's "the player picked this target" broadcast. Nothing arrives on dismiss.
class ShareResultReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    @Suppress("DEPRECATION")
    val chosen: ComponentName? = intent.getParcelableExtra(Intent.EXTRA_CHOSEN_COMPONENT)
    ShellPlugin.chosen = chosen?.flattenToShortString()
    Log.i(TAG, "KT ${System.currentTimeMillis()} share-chosen ${ShellPlugin.chosen}")
  }
}

@TauriPlugin
class ShellPlugin(private val activity: Activity) : Plugin(activity) {
  companion object {
    @Volatile var chosen: String? = null
  }

  private var channel: Channel? = null
  private var webView: WebView? = null

  // Lifecycle goes three ways so the spike can compare them: logcat, the Rust channel
  // (which Rust re-emits to the page as a Tauri event), and straight into the page.
  private fun push(event: String) {
    val t = System.currentTimeMillis()
    Log.i(TAG, "KT $t $event")
    channel?.send(JSObject().put("event", event).put("t", t))
    webView?.evaluateJavascript(
      "window.dispatchEvent(new CustomEvent('tosijs-kt',{detail:{event:'$event',t:$t}}))", null
    )
  }

  override fun load(webView: WebView) {
    this.webView = webView
    Log.i(TAG, "KT ${System.currentTimeMillis()} load thread=${Thread.currentThread().name}")
    // Not among Plugin's hooks, but a plugin can still get them:
    webView.viewTreeObserver.addOnWindowFocusChangeListener { focused -> push("windowFocus:$focused") }
    activity.application.registerActivityLifecycleCallbacks(object : Application.ActivityLifecycleCallbacks {
      override fun onActivityStarted(a: Activity) { if (a === activity) push("onStart") }
      override fun onActivityCreated(a: Activity, b: Bundle?) {}
      override fun onActivityResumed(a: Activity) {}
      override fun onActivityPaused(a: Activity) {}
      override fun onActivityStopped(a: Activity) {}
      override fun onActivitySaveInstanceState(a: Activity, b: Bundle) {}
      override fun onActivityDestroyed(a: Activity) {}
    })
  }

  override fun onPause(activity: AppCompatActivity) = push("onPause")
  override fun onResume(activity: AppCompatActivity) = push("onResume")
  override fun onStop(activity: AppCompatActivity) = push("onStop")
  override fun onRestart(activity: AppCompatActivity) = push("onRestart")
  override fun onDestroy(activity: AppCompatActivity) = push("onDestroy")
  override fun onNewIntent(intent: Intent) = push("onNewIntent")
  override fun onConfigurationChanged(newConfig: Configuration) = push("onConfigurationChanged")

  @Command
  fun watch(invoke: Invoke) {
    channel = invoke.parseArgs(WatchArgs::class.java).handler
    invoke.resolve(JSObject().put("thread", Thread.currentThread().name))
  }

  // Sets or clears FLAG_KEEP_SCREEN_ON on the activity window; answers with the actual state.
  @Command
  fun keepAwake(invoke: Invoke) {
    val args = invoke.parseArgs(KeepAwakeArgs::class.java)
    val thread = Thread.currentThread().name
    activity.runOnUiThread {
      val flag = WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
      if (args.on) activity.window.addFlags(flag) else activity.window.clearFlags(flag)
      val actual = (activity.window.attributes.flags and flag) != 0
      invoke.resolve(JSObject().put("on", actual).put("thread", thread))
    }
  }

  // ACTION_SEND through the system chooser. Android has no URL field: the convention is the
  // URL at the end of EXTRA_TEXT. An image arrives as base64, is written to the cache and
  // shared as a content:// URI from this library's own FileProvider.
  @Command
  fun share(invoke: Invoke) {
    val args = invoke.parseArgs(ShareArgs::class.java)
    val text = listOfNotNull(args.text, args.url).joinToString("\n")
    val send = Intent(Intent.ACTION_SEND)
    val image = args.image
    if (image != null) {
      val dir = File(activity.cacheDir, "tosijs-share").apply { mkdirs() }
      val file = File(dir, "share.png")
      file.writeBytes(Base64.decode(image, Base64.DEFAULT))
      val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.tosijs.share", file)
      send.type = "image/png"
      send.putExtra(Intent.EXTRA_STREAM, uri)
      send.clipData = ClipData.newRawUri(args.title, uri) // preview + read grant for the sheet
      send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      if (text.isNotEmpty()) send.putExtra(Intent.EXTRA_TEXT, text)
    } else {
      send.type = "text/plain"
      send.putExtra(Intent.EXTRA_TEXT, text)
    }
    args.title?.let {
      send.putExtra(Intent.EXTRA_TITLE, it)
      send.putExtra(Intent.EXTRA_SUBJECT, it)
    }
    chosen = null
    var flags = PendingIntent.FLAG_UPDATE_CURRENT
    if (Build.VERSION.SDK_INT >= 31) flags = flags or PendingIntent.FLAG_MUTABLE
    // Explicit component: Android 14+ refuses a mutable PendingIntent around an implicit intent.
    val callback = PendingIntent.getBroadcast(
      activity, 0, Intent(activity, ShareResultReceiver::class.java), flags
    )
    Log.i(TAG, "KT ${System.currentTimeMillis()} share-start image=${image != null}")
    startActivityForResult(invoke, Intent.createChooser(send, args.title, callback.intentSender), "shareResult")
  }

  @ActivityCallback
  fun shareResult(invoke: Invoke, result: ActivityResult) {
    Log.i(TAG, "KT ${System.currentTimeMillis()} share-result resultCode=${result.resultCode} chosen=$chosen")
    // The chosen-target broadcast is a separate delivery: give it a moment to land.
    Handler(Looper.getMainLooper()).postDelayed({
      invoke.resolve(
        JSObject().put("completed", chosen != null).put("target", chosen).put("resultCode", result.resultCode)
      )
    }, 300)
  }

  @Command
  fun openExternal(invoke: Invoke) {
    val uri = Uri.parse(invoke.parseArgs(OpenArgs::class.java).url)
    if (uri.scheme != "https" && uri.scheme != "http") {
      invoke.reject("openExternal: only http(s) URLs")
      return
    }
    val view = Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE)
    val handler = view.resolveActivity(activity.packageManager)?.flattenToShortString()
    try {
      activity.startActivity(view)
      invoke.resolve(JSObject().put("opened", true).put("handler", handler))
    } catch (e: ActivityNotFoundException) {
      invoke.resolve(JSObject().put("opened", false).put("handler", handler))
    }
  }
}
