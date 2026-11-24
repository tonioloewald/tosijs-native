// The Kotlin shell for Android: one activity around the system WebView, with no Tauri and
// no Rust. The page is the web build, which is the APK's assets, served in-process at
// https://appassets.androidplatform.net/ (so the app needs no INTERNET permission), and it
// talks to the bridge (Shell.kt) exactly as it talks to the Swift shell:
// `webkit.messageHandlers.tosijsNative.postMessage({ method, args })` returns a promise, and
// events arrive as `tosijs-native:<event>` CustomEvents. So `swiftBridge()` (src/swift.tjs)
// is this shell's JS half too.

package net.tosijs.shell

import android.app.Activity
import android.app.PendingIntent
import android.content.ActivityNotFoundException
import android.content.BroadcastReceiver
import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.WindowManager
import android.webkit.GeolocationPermissions
import android.webkit.PermissionRequest
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.core.content.FileProvider
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import java.io.ByteArrayInputStream
import java.io.File
import java.io.IOException
import org.json.JSONException
import org.json.JSONObject

private const val HOST = "appassets.androidplatform.net"
private const val ORIGIN = "https://$HOST"
private const val SHARE_REQUEST = 1

// The page's half of the transport, run before any of the page's own script: a promise per
// call, matched to the shell's reply by id. It gives the page the message handler WebKit
// gives it in the Swift shell.
private const val SHIM = """(() => {
  const pending = new Map()
  let next = 0
  tosijsNativePort.onmessage = (e) => {
    const m = JSON.parse(e.data)
    const p = pending.get(m.id)
    if (!p) return
    pending.delete(m.id)
    'error' in m ? p[1](new Error(m.error)) : p[0](m.result)
  }
  const postMessage = (body) => new Promise((ok, fail) => {
    const id = next++
    pending.set(id, [ok, fail])
    tosijsNativePort.postMessage(JSON.stringify({ id, method: body.method, args: body.args }))
  })
  window.webkit = { messageHandlers: { tosijsNative: { postMessage } } }
})()"""

// What the page may load, as a Content-Security-Policy on every page the shell serves: the
// app's own files, and nothing from the network. The same policy as the Swift shell's.
// Scripts are never remote, because a remote script would run with the bridge.
private val CONTENT_SECURITY_POLICY = listOf(
    "default-src 'self'",
    "script-src 'self' 'wasm-unsafe-eval'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "media-src 'self' data: blob:",
    "font-src 'self' data:",
    "worker-src 'self' blob:",
    "connect-src 'self'",
    "frame-src 'self' blob: data:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
).joinToString("; ")

private val TYPES = mapOf(
    "html" to "text/html", "js" to "text/javascript", "mjs" to "text/javascript", "css" to "text/css",
    "json" to "application/json", "svg" to "image/svg+xml", "txt" to "text/plain", "wasm" to "application/wasm",
    "png" to "image/png", "jpg" to "image/jpeg", "jpeg" to "image/jpeg", "webp" to "image/webp",
    "gif" to "image/gif", "ico" to "image/x-icon", "mp3" to "audio/mpeg", "ogg" to "audio/ogg",
    "wav" to "audio/wav", "m4a" to "audio/mp4", "mp4" to "video/mp4", "webm" to "video/webm",
    "woff2" to "font/woff2", "woff" to "font/woff", "ttf" to "font/ttf", "otf" to "font/otf",
)
private val TEXT = setOf("html", "js", "mjs", "css", "json", "svg", "txt")

// A subclass, so this provider cannot collide with any other FileProvider in a merged manifest.
class ShareFiles : FileProvider()

// The chooser tells this receiver that the player picked a target. Nothing arrives on dismiss.
class ShareChoice : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        MainActivity.chosen = true
    }
}

class MainActivity : Activity(), Platform {
    companion object {
        @Volatile var chosen = false
    }

    private lateinit var webView: WebView
    private lateinit var shell: Shell
    private var shared: ((String) -> Unit)? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Files shared in an earlier run have been read by now.
        if (savedInstanceState == null) File(cacheDir, "share").deleteRecursively()
        WebView.setWebContentsDebuggingEnabled(Debug.INSPECTABLE)
        webView = WebView(this)
        shell = Shell(this, this, ::emit)
        setContentView(webView)
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) ||
            !WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)
        ) {
            webView.loadData("This app needs a newer Android System WebView.", "text/plain", null)
            return
        }
        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false
            allowContentAccess = false
            setGeolocationEnabled(false)
        }
        webView.webViewClient = object : WebViewClient() {
            // The app's own origin is the web build in the APK. A top-level load of anything
            // else gets an empty refusal; other requests go to a network the app has no
            // permission to use.
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                when {
                    own(request.url) -> serve(request.url)
                    request.isForMainFrame -> refusal(403, "Forbidden")
                    else -> null
                }

            // The window never leaves the app: a link goes out only through `links.open`.
            // A frame inside the page may hold what the page itself made (srcdoc, a blob).
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
                !own(request.url) && (request.isForMainFrame || request.url.scheme !in setOf("about", "blob", "data"))
        }
        webView.webChromeClient = object : WebChromeClient() {
            // Camera, microphone and the rest: the shell has no such capability yet.
            override fun onPermissionRequest(request: PermissionRequest) = request.deny()

            override fun onGeolocationPermissionsShowPrompt(origin: String, callback: GeolocationPermissions.Callback) =
                callback.invoke(origin, false, false)
        }
        // Only the app's own page, in the main frame. A frame inside it, even one of the
        // app's own files, is refused: the origin rule keeps every other origin out, and
        // `receive` turns away what is not the main frame.
        WebViewCompat.addDocumentStartJavaScript(webView, SHIM, setOf(ORIGIN))
        WebViewCompat.addWebMessageListener(webView, "tosijsNativePort", setOf(ORIGIN)) { _, message, _, isMainFrame, reply ->
            receive(message.data, isMainFrame, reply)
        }
        webView.loadUrl("$ORIGIN/index.html")
    }

    // The page is hidden when the activity pauses (another app, the share sheet, the screen
    // going off), which is also what makes its own `visibilitychange` fire.
    override fun onPause() {
        super.onPause()
        emit("pause", JSONObject())
        webView.onPause()
    }

    override fun onResume() {
        super.onResume()
        webView.onResume()
        shell.noticeFiles()
        emit("resume", JSONObject())
    }

    override fun onDestroy() {
        shell.close()
        webView.destroy()
        super.onDestroy()
    }

    // --- the page ------------------------------------------------------------------------

    private fun own(url: Uri) = url.scheme == "https" && url.host == HOST && url.port == -1

    private fun refusal(status: Int, reason: String) =
        WebResourceResponse("text/plain", "utf-8", status, reason, emptyMap(), ByteArrayInputStream(ByteArray(0)))

    // Serves the web build, which is the APK's assets, and nothing outside it.
    private fun serve(url: Uri): WebResourceResponse {
        val path = (url.path ?: "/").let { if (it.endsWith("/")) it + "index.html" else it }
        if (path.split('/').any { it == ".." }) return refusal(404, "Not Found")
        val extension = path.substringAfterLast('.', "").lowercase()
        return try {
            WebResourceResponse(
                TYPES[extension] ?: "application/octet-stream",
                if (extension in TEXT) "utf-8" else null,
                200,
                "OK",
                if (extension == "html") mapOf("Content-Security-Policy" to CONTENT_SECURITY_POLICY) else emptyMap(),
                assets.open(path.removePrefix("/")),
            )
        } catch (e: IOException) {
            refusal(404, "Not Found")
        }
    }

    // An event for the page: a CustomEvent on window named tosijs-native:<event>, which
    // src/swift.tjs listens for.
    private fun emit(event: String, payload: JSONObject) {
        if (!event.all { it.isLetter() || it == '.' }) return
        webView.evaluateJavascript(
            "window.dispatchEvent(new CustomEvent('tosijs-native:$event', { detail: $payload }))", null
        )
    }

    // A bridge call from the page: { id, method, args }, answered with { id, result } or
    // { id, error }. An answer may come later (a share sheet), and other calls go on meanwhile.
    private fun receive(data: String?, isMainFrame: Boolean, reply: JavaScriptReplyProxy) {
        val request = try {
            JSONObject(data ?: "")
        } catch (e: JSONException) {
            return
        }
        val id = request.opt("id")
        fun send(message: JSONObject) {
            try {
                reply.postMessage(message.put("id", id).toString())
            } catch (e: Exception) {
                // The page that asked has gone.
            }
        }
        if (!isMainFrame) return send(JSONObject().put("error", "the bridge only answers the app's own page"))
        val method = request.opt("method") as? String
            ?: return send(JSONObject().put("error", "a bridge call is { method, args }"))
        try {
            shell.call(method, request.optJSONObject("args") ?: JSONObject()) { result ->
                send(JSONObject().put("result", result))
            }
        } catch (e: BridgeError) {
            send(JSONObject().put("error", e.message ?: "failed"))
        } catch (e: Exception) {
            send(JSONObject().put("error", "$method: $e"))
        }
    }

    // --- what only the activity can do ---------------------------------------------------

    override fun keepAwake(on: Boolean): Boolean {
        val flag = WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
        if (on) window.addFlags(flag) else window.clearFlags(flag)
        return window.attributes.flags and flag != 0
    }

    override fun open(link: String): Boolean {
        val view = Intent(Intent.ACTION_VIEW, Uri.parse(link))
        if (link.startsWith("https://")) view.addCategory(Intent.CATEGORY_BROWSABLE)
        return try {
            startActivity(view)
            true
        } catch (e: ActivityNotFoundException) {
            false
        }
    }

    override fun share(title: String?, text: String, files: List<Pair<File, String>>, done: (String) -> Unit) {
        if (shared != null) throw BridgeError("share.open: a share sheet is already open")
        val send = Intent(if (files.size > 1) Intent.ACTION_SEND_MULTIPLE else Intent.ACTION_SEND)
        if (text.isNotEmpty()) send.putExtra(Intent.EXTRA_TEXT, text)
        if (title != null) send.putExtra(Intent.EXTRA_TITLE, title).putExtra(Intent.EXTRA_SUBJECT, title)
        if (files.isEmpty()) {
            send.type = "text/plain"
        } else {
            val uris = ArrayList(files.map { (file, _) -> FileProvider.getUriForFile(this, "$packageName.share", file) })
            val types = files.map { (_, type) -> type.takeIf { Regex("[\\w.+-]+/[\\w.+*-]+").matches(it) } ?: "application/octet-stream" }
            send.type = types.distinct().singleOrNull() ?: "*/*"
            if (uris.size == 1) send.putExtra(Intent.EXTRA_STREAM, uris[0]) else send.putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris)
            // The clip is what gives the sheet its preview and the target its right to read.
            send.clipData = ClipData.newRawUri(title, uris[0]).apply { uris.drop(1).forEach { addItem(ClipData.Item(it)) } }
            send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        // The chooser reports a pick through this intent, and its result says nothing either
        // way, so both are needed to tell "shared" from "cancelled". Explicit and mutable:
        // Android 14 refuses a mutable PendingIntent around an implicit intent.
        var flags = PendingIntent.FLAG_UPDATE_CURRENT
        if (Build.VERSION.SDK_INT >= 31) flags = flags or PendingIntent.FLAG_MUTABLE
        val picked = PendingIntent.getBroadcast(this, 0, Intent(this, ShareChoice::class.java), flags)
        chosen = false
        try {
            @Suppress("DEPRECATION") // a plain Activity has no other way to hear a result
            startActivityForResult(Intent.createChooser(send, title, picked.intentSender), SHARE_REQUEST)
            shared = done
        } catch (e: ActivityNotFoundException) {
            done("unavailable")
        }
    }

    @Deprecated("the platform's own result callback, see share()")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        if (requestCode != SHARE_REQUEST) return
        // The pick is a separate delivery from the result: give it a moment to land.
        Handler(Looper.getMainLooper()).postDelayed({
            shared?.invoke(if (chosen) "shared" else "cancelled")
            shared = null
        }, 300)
    }
}
