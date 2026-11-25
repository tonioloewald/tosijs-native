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
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.WindowManager
import android.window.OnBackInvokedCallback
import android.window.OnBackInvokedDispatcher
import android.webkit.GeolocationPermissions
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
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
private const val PERMISSION_REQUEST = 2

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

// What the page may load, as a Content-Security-Policy on every page the shell serves. The
// policy is made when the app is built, from its config (`contentSecurityPolicy` in
// src/config.tjs: the app's own files, and its `network` entries for data), and is in the
// bundled config as `csp` (Shell.policy). This is what an app with no config gets: the
// app's own files, and nothing from the network.
internal val CLOSED_CONTENT_SECURITY_POLICY = listOf(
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

// The media type a file is served with, by its extension. The same table as the Swift
// shell's (mediaTypes in Core.swift): keep the two in step; the hello page checks a sample.
private val TYPES = mapOf(
    "html" to "text/html", "js" to "text/javascript", "mjs" to "text/javascript", "css" to "text/css",
    "json" to "application/json", "svg" to "image/svg+xml", "txt" to "text/plain", "wasm" to "application/wasm",
    "png" to "image/png", "jpg" to "image/jpeg", "jpeg" to "image/jpeg", "webp" to "image/webp",
    "avif" to "image/avif", "gif" to "image/gif", "ico" to "image/x-icon", "mp3" to "audio/mpeg",
    "ogg" to "audio/ogg", "wav" to "audio/wav", "m4a" to "audio/mp4", "mp4" to "video/mp4",
    "webm" to "video/webm", "woff2" to "font/woff2", "woff" to "font/woff", "ttf" to "font/ttf",
    "otf" to "font/otf", "glb" to "model/gltf-binary", "gltf" to "model/gltf+json",
)
private val TEXT = setOf("html", "js", "mjs", "css", "json", "svg", "txt")

// A stream that ends after `left` bytes of another.
internal class Bounded(private val inner: java.io.InputStream, private var left: Long) : java.io.InputStream() {
    override fun read(): Int {
        if (left <= 0) return -1
        return inner.read().also { if (it >= 0) left-- }
    }

    override fun read(b: ByteArray, off: Int, len: Int): Int {
        if (left <= 0) return -1
        val n = inner.read(b, off, minOf(len.toLong(), left).toInt())
        if (n > 0) left -= n
        return n
    }

    override fun skip(n: Long): Long = inner.skip(minOf(n, left)).also { left -= it }

    override fun close() = inner.close()
}

// What part of a file a Range header asks for: null for the whole file, LongRange.EMPTY when
// it cannot be satisfied. One range, in bytes, as browsers send it (`bytes=0-99`,
// `bytes=100-`, `bytes=-100`); anything else is answered with the whole file, which a server
// may always do. The same rule as the Swift and Tauri shells'.
internal fun byteRange(header: String, size: Long): LongRange? {
    if (!header.startsWith("bytes=") || header.contains(',')) return null
    val spec = header.removePrefix("bytes=").split('-')
    if (spec.size != 2) return null
    val (from, to) = spec[0].toLongOrNull() to spec[1].toLongOrNull()
    if (spec[0].isEmpty()) {
        val suffix = to ?: return LongRange.EMPTY
        if (suffix <= 0 || size == 0L) return LongRange.EMPTY
        return maxOf(0, size - suffix)..(size - 1)
    }
    val first = from ?: return null
    if (spec[1].isNotEmpty() && to == null) return null
    if (first >= size) return LongRange.EMPTY
    val last = minOf(to ?: (size - 1), size - 1)
    return if (last < first) null else first..last
}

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

    // Permission dialogs, one at a time: the system shows only one.
    private val asking = ArrayDeque<Pair<String, () -> Unit>>()
    private var askedAt = 0L
    private val refusals by lazy { getSharedPreferences("tosijs-native", MODE_PRIVATE) }

    // What the page has put full screen (the Fullscreen API), and how to tell it that it ended.
    private var fullscreen: View? = null
    private var fullscreenEnded: WebChromeClient.CustomViewCallback? = null
    private var backCallback: Any? = null // an OnBackInvokedCallback, which older Androids do not have

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Files shared in an earlier run have been read by now.
        if (savedInstanceState == null) File(cacheDir, "share").deleteRecursively()
        WebView.setWebContentsDebuggingEnabled(Debug.INSPECTABLE)
        shell = Shell(this, this, ::emit)
        start()
        // A notification started the app: keep its id for the page that is about to load.
        // Not when the system is only bringing this activity back with its old intent.
        val fresh = savedInstanceState == null && intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY == 0
        if (fresh) Notices.openedBy(intent)?.let(Notices::wasOpened)
    }

    // A notification was tapped while the app was running.
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        Notices.openedBy(intent)?.let(Notices::wasOpened)
    }

    // A web view, configured and loading the page. Run again if the page's process dies.
    private fun start() {
        val view = WebView(this)
        webView = view
        setContentView(view)
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) ||
            !WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)
        ) {
            view.loadData("This app needs a newer Android System WebView.", "text/plain", null)
            return
        }
        view.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false
            allowContentAccess = false
            setGeolocationEnabled(false)
        }
        view.webViewClient = object : WebViewClient() {
            // The app's own origin is the web build in the APK. A top-level load of anything
            // else gets an empty refusal; other requests go to a network the app has no
            // permission to use.
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                when {
                    own(request.url) -> serve(request.url, request.requestHeaders["Range"] ?: request.requestHeaders["range"])
                    request.isForMainFrame -> refusal(403, "Forbidden")
                    else -> null
                }

            // The window never leaves the app: a link goes out only through `links.open`.
            // A frame inside the page may hold what the page itself made (srcdoc, a blob).
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
                !own(request.url) && (request.isForMainFrame || request.url.scheme !in setOf("about", "blob", "data"))

            // The page's process is gone: the system took its memory back, or it crashed. A
            // WebView cannot be used again after that, and left alone Android ends the whole
            // app, so the page is loaded afresh in a new one (the Swift shell reloads too).
            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                leaveFullscreen()
                (view.parent as? ViewGroup)?.removeView(view)
                view.destroy()
                if (view === webView) start()
                return true
            }
        }
        view.webChromeClient = object : WebChromeClient() {
            // The page's camera or microphone request: granted to the app's own origin, for
            // what the config declares, once the player has granted Android's permission
            // (`permissions.request`). Everything else is refused, and no dialog is shown.
            override fun onPermissionRequest(request: PermissionRequest) {
                val wanted = request.resources.map {
                    when (it) {
                        PermissionRequest.RESOURCE_VIDEO_CAPTURE -> "camera"
                        PermissionRequest.RESOURCE_AUDIO_CAPTURE -> "microphone"
                        else -> ""
                    }
                }
                val granted = own(request.origin) && wanted.isNotEmpty() && wanted.all { shell.permission(it) == "granted" }
                if (granted) request.grant(request.resources) else request.deny()
            }

            override fun onGeolocationPermissionsShowPrompt(origin: String, callback: GeolocationPermissions.Callback) =
                callback.invoke(origin, false, false)

            // The Fullscreen API: the page's element, over everything, with the system bars away.
            override fun onShowCustomView(view: View, callback: CustomViewCallback) {
                if (fullscreen != null) return callback.onCustomViewHidden()
                fullscreen = view
                fullscreenEnded = callback
                (window.decorView as ViewGroup).addView(
                    view, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
                )
                systemBars(false)
                backLeavesFullscreen(true)
            }

            override fun onHideCustomView() = leaveFullscreen()
        }
        // Only the app's own page, in the main frame. A frame inside it, even one of the
        // app's own files, is refused: the origin rule keeps every other origin out, and
        // `receive` turns away what is not the main frame.
        WebViewCompat.addDocumentStartJavaScript(view, SHIM, setOf(ORIGIN))
        WebViewCompat.addWebMessageListener(view, "tosijsNativePort", setOf(ORIGIN)) { _, message, _, isMainFrame, reply ->
            receive(message.data, isMainFrame, reply)
        }
        view.loadUrl("$ORIGIN/index.html")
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

    // Back leaves full screen before it leaves the app. Android 13 and later hear of Back
    // through a registered callback (the only way once an app targets Android 16); earlier
    // ones through onBackPressed.
    private fun backLeavesFullscreen(on: Boolean) {
        if (Build.VERSION.SDK_INT < 33) return
        if (on && backCallback == null) {
            val callback = OnBackInvokedCallback { leaveFullscreen() }
            onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, callback)
            backCallback = callback
        } else if (!on) {
            (backCallback as? OnBackInvokedCallback)?.let { onBackInvokedDispatcher.unregisterOnBackInvokedCallback(it) }
            backCallback = null
        }
    }

    @Deprecated("the platform's own back callback before Android 13")
    override fun onBackPressed() {
        if (fullscreen != null) {
            leaveFullscreen()
        } else {
            @Suppress("DEPRECATION")
            super.onBackPressed()
        }
    }

    // --- the page ------------------------------------------------------------------------

    private fun own(url: Uri) = url.scheme == "https" && url.host == HOST && url.port == -1

    private fun refusal(status: Int, reason: String) =
        WebResourceResponse("text/plain", "utf-8", status, reason, emptyMap(), ByteArrayInputStream(ByteArray(0)))

    // Serves the web build, which is the APK's assets, and nothing outside it.
    private fun serve(url: Uri, range: String?): WebResourceResponse {
        val path = (url.path ?: "/").let { if (it.endsWith("/")) it + "index.html" else it }
        if (path.split('/').any { it == ".." }) return refusal(404, "Not Found")
        val extension = path.substringAfterLast('.', "").lowercase()
        val asset = path.removePrefix("/")
        val headers = mutableMapOf("Accept-Ranges" to "bytes")
        if (extension == "html") headers["Content-Security-Policy"] = shell.policy
        fun response(status: Int, reason: String, body: java.io.InputStream) = WebResourceResponse(
            TYPES[extension] ?: "application/octet-stream",
            if (extension in TEXT) "utf-8" else null,
            status,
            reason,
            headers,
            body,
        )
        return try {
            if (range == null) return response(200, "OK", assets.open(asset))
            // Audio and video are read in pieces (a Range request). A media file is stored
            // uncompressed, so its size is known without reading it; anything else is small.
            val size = try {
                assets.openFd(asset).use { it.length }
            } catch (e: IOException) {
                assets.open(asset).use { it.readBytes().size.toLong() }
            }
            when (val piece = byteRange(range, size)) {
                null -> response(200, "OK", assets.open(asset))
                LongRange.EMPTY -> {
                    headers["Content-Range"] = "bytes */$size"
                    response(416, "Range Not Satisfiable", ByteArrayInputStream(ByteArray(0)))
                }
                else -> {
                    // The WebView skips to the start of the range itself, then reads to the end
                    // of the stream (seen on the Android 16 emulator's WebView): so it is given
                    // the file from its start, ending where the range ends. A stream that
                    // started at the range would be cut twice. The hello page checks this.
                    headers["Content-Range"] = "bytes ${piece.first}-${piece.last}/$size"
                    headers["Content-Length"] = (piece.last - piece.first + 1).toString()
                    response(206, "Partial Content", Bounded(assets.open(asset), piece.last + 1))
                }
            }
        } catch (e: IOException) {
            refusal(404, "Not Found")
        }
    }

    // An event for the page: a CustomEvent on window named tosijs-native:<event>, which
    // src/swift.tjs listens for.
    private fun emit(event: String, payload: JSONObject) {
        if (!::webView.isInitialized || !event.all { it.isLetter() || it == '.' }) return
        webView.evaluateJavascript(
            "window.dispatchEvent(new CustomEvent('tosijs-native:$event', { detail: $payload }))", null
        )
    }

    // A bridge call from the page: { id, method, args }, answered with { id, result } or
    // { id, error }. An answer may come later (a share sheet, a permission dialog), and other
    // calls go on meanwhile.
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

    private fun leaveFullscreen() {
        val view = fullscreen ?: return
        fullscreen = null
        (window.decorView as ViewGroup).removeView(view)
        try {
            fullscreenEnded?.onCustomViewHidden()
        } catch (e: Exception) {
            // The web view it belonged to has gone.
        }
        fullscreenEnded = null
        systemBars(true)
        backLeavesFullscreen(false)
    }

    private fun systemBars(show: Boolean) {
        if (Build.VERSION.SDK_INT >= 30) {
            val controller = window.insetsController ?: return
            if (show) {
                controller.show(WindowInsets.Type.systemBars())
            } else {
                controller.systemBarsBehavior = WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                controller.hide(WindowInsets.Type.systemBars())
            }
        } else {
            @Suppress("DEPRECATION")
            window.decorView.systemUiVisibility = if (show) 0 else
                View.SYSTEM_UI_FLAG_FULLSCREEN or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
        }
    }

    // --- what only the activity can do ---------------------------------------------------

    override fun keepAwake(on: Boolean): Boolean {
        val flag = WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
        if (on) window.addFlags(flag) else window.clearFlags(flag)
        return window.attributes.flags and flag != 0
    }

    override fun requestReview(done: (Boolean) -> Unit) = Reviews.request(this, done)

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

    // Android says whether a permission is granted, but not whether it would still ask. It
    // will say it owes the player an explanation only between a first refusal and a second,
    // so having seen that, and seeing it no longer, is a permission refused for good. So is a
    // request that came straight back with no dialog (see onRequestPermissionsResult). A
    // dialog the player merely dismissed leaves no trace, and the system will show it again.
    override fun permission(permission: String): String {
        if (checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED) {
            if (refusals.contains(permission)) refusals.edit().remove(permission).apply()
            return "granted"
        }
        val refusedOnce = shouldShowRequestPermissionRationale(permission)
        if (refusedOnce) refusals.edit().putBoolean(permission, true).apply()
        return if (!refusedOnce && refusals.getBoolean(permission, false)) "denied" else "prompt"
    }

    override fun ask(permission: String, done: () -> Unit) {
        asking.addLast(permission to done)
        if (asking.size == 1) showDialog(permission)
    }

    private fun showDialog(permission: String) {
        askedAt = SystemClock.elapsedRealtime()
        requestPermissions(arrayOf(permission), PERMISSION_REQUEST)
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<String>, grantResults: IntArray) {
        if (requestCode != PERMISSION_REQUEST) return
        val (asked, done) = asking.removeFirstOrNull() ?: return
        // Refused faster than anyone can tap: the system showed no dialog, and will not again
        // (the player turned the permission off in Settings, or a policy fixed it).
        val unanswered = SystemClock.elapsedRealtime() - askedAt < 300
        if (unanswered && checkSelfPermission(asked) != PackageManager.PERMISSION_GRANTED) {
            refusals.edit().putBoolean(asked, true).apply()
        }
        done()
        // Whoever asked meanwhile: show the next dialog, or answer at once if one is no longer due.
        while (asking.isNotEmpty()) {
            val (next, nextDone) = asking.first()
            if (permission(next) == "prompt") return showDialog(next)
            asking.removeFirst()
            nextDone()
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
