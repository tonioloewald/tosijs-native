// One page: a web view serving the app's web build, with its bridge (Shell.kt). The activity
// shows one (MainActivity); a task run with no activity starts one headless, with the
// application's context and no window (TaskJob). Only one exists at a time, because each
// has a shell over the same save file.

package net.tosijs.shell

import android.content.Context
import android.net.Uri
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.ScriptHandler
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import java.io.ByteArrayInputStream
import java.io.IOException
import org.json.JSONException
import org.json.JSONObject

private const val HOST = "appassets.androidplatform.net"
internal const val ORIGIN = "https://$HOST"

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
internal val MEDIA_TYPES = mapOf(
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

// The app's own origin, where the web build is served.
internal fun ownOrigin(url: Uri) = url.scheme == "https" && url.host == HOST && url.port == -1

class Page(
    context: Context,
    platform: Platform,
    headless: Boolean,
    // The page's process is gone, and this page with it.
    private val onGone: (Page) -> Unit,
) {
    val view = WebView(context)
    private val appContext = context.applicationContext
    val shell = Shell(context, platform, ::emit, headless, ::textScale)
    // Told when the page has finished loading.
    var onLoaded: (() -> Unit)? = null
    // The page's history changed (a push, a back): the activity's Back follows it.
    var onHistory: (() -> Unit)? = null
    private val assets = context.assets

    // False on a System WebView too old for the bridge: the page says so instead.
    val ready = WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) &&
        WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)

    init {
        if (!ready) {
            view.loadData("This app needs a newer Android System WebView.", "text/plain", null)
        } else {
            view.settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                mediaPlaybackRequiresUserGesture = false
                allowFileAccess = false
                allowContentAccess = false
                setGeolocationEnabled(false)
                // A native app's page doesn't zoom (as the Swift shell's noPageZoom): no pinch, no
                // double-tap, no zoom buttons. Android's own accessibility zoom still works.
                setSupportZoom(false)
                builtInZoomControls = false
                displayZoomControls = false
                // The page sizes its text by the system's font scale itself (--tosi-text-scale,
                // tellTextScale), as on iOS: the WebView would scale every font by it too (17px
                // drawn at 22.1 at 1.3 on the emulator, the boxes holding them not), and twice
                // with the page's own.
                textZoom = 100
                // cleartextMedia: plain-HTTP audio on the app's https page (passive mixed content).
                // What the page may load stays its content policy's: http: for media alone.
                if (shell.bundled.optBoolean("cleartextMedia", false)) {
                    mixedContentMode = android.webkit.WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
                }
            }
            view.webViewClient = object : WebViewClient() {
                // The app's own origin is the web build in the APK. A top-level load of anything
                // else gets an empty refusal; other requests go to a network the app has no
                // permission to use, unless its config declares `network`.
                // A download is served from its own origin (Downloads.kt), and only as something
                // the page reads: never navigated to.
                override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                    when {
                        ownOrigin(request.url) -> serve(request.url, request.requestHeaders["Range"] ?: request.requestHeaders["range"])
                        request.isForMainFrame -> refusal(403, "Forbidden")
                        request.url.host == DOWNLOADS_HOST ->
                            serveDownload(request.url, request.method, request.requestHeaders["Range"] ?: request.requestHeaders["range"])
                        else -> null
                    }

                // The window never leaves the app: a link goes out only through `links.open`.
                // A frame inside the page may hold what the page itself made (srcdoc, a blob).
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
                    !ownOrigin(request.url) && (request.isForMainFrame || request.url.scheme !in setOf("about", "blob", "data"))

                override fun doUpdateVisitedHistory(view: WebView, url: String, isReload: Boolean) {
                    onHistory?.invoke()
                }

                override fun onPageFinished(view: WebView, url: String) {
                    tellSafeArea()
                    // A link opened from now on goes to the page as it comes, not as the one
                    // that launched the app (Shell.appLink).
                    shell.pageLoaded = true
                    onLoaded?.invoke()
                }

                override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                    onGone(this@Page)
                    return true
                }
            }
            // Only the app's own page, in the main frame. A frame inside it, even one of the
            // app's own files, is refused: the origin rule keeps every other origin out, and
            // `receive` turns away what is not the main frame.
            WebViewCompat.addDocumentStartJavaScript(view, SHIM, setOf(ORIGIN))
            WebViewCompat.addWebMessageListener(view, "tosijsNativePort", setOf(ORIGIN)) { _, message, _, isMainFrame, reply ->
                receive(message.data, isMainFrame, reply)
            }
        }
    }

    fun load() {
        // The text size from the page's first script.
        if (ready) tellTextScale()
        if (ready) view.loadUrl("$ORIGIN/index.html")
    }

    fun close() {
        shell.close()
        view.destroy()
    }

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
            MEDIA_TYPES[extension] ?: "application/octet-stream",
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

    /*
      A download, at its own origin (DOWNLOADS_ORIGIN), by its plain name: served as audio, video
      or an image (or opaque bytes), with a policy that runs nothing, never sniffed, readable by
      the page alone (and a byte range at a time, as audio is read). The same headers as the
      Swift shell's (Downloads.servedHeaders).
    */
    private fun serveDownload(url: Uri, method: String, range: String?): WebResourceResponse {
        val name = Downloads.nameOf(url)
        val meta = name?.let { Downloads.meta(appContext, it) }
        val type = name?.let { Downloads.servedType(meta?.optString("type"), it) } ?: "application/octet-stream"
        // One that came over plain HTTP (cleartextMedia) is media the page can play but never
        // read: no leave to read it, and audio or video only. Otherwise cleartextMedia with
        // downloads let a page read any plain-HTTP address, loopback and the local network
        // included (the 0.6.0 review). As the Swift shell's (Downloads.servedHeaders).
        val plain = meta?.optBoolean("plain", false) ?: false
        val headers = mutableMapOf(
            "Content-Security-Policy" to "sandbox; default-src 'none'",
            "X-Content-Type-Options" to "nosniff",
            "Accept-Ranges" to "bytes",
        )
        if (!plain) {
            headers["Access-Control-Allow-Origin"] = ORIGIN
            headers["Access-Control-Allow-Headers"] = "Range"
            headers["Access-Control-Expose-Headers"] = "Content-Range, Content-Length, Content-Security-Policy, X-Content-Type-Options"
        }
        fun response(status: Int, reason: String, body: java.io.InputStream) =
            WebResourceResponse(type, null, status, reason, headers, body)
        // The page asking (CORS) before it reads a range with fetch.
        if (method == "OPTIONS") return response(204, "No Content", ByteArrayInputStream(ByteArray(0)))
        if (plain && !(type.startsWith("audio/") || type.startsWith("video/"))) {
            return response(404, "Not Found", ByteArrayInputStream(ByteArray(0)))
        }
        val file = Downloads.file(appContext, name)?.takeIf { it.isFile }
            ?: return response(404, "Not Found", ByteArrayInputStream(ByteArray(0)))
        val size = file.length()
        return when (val piece = range?.let { byteRange(it, size) }) {
            null -> {
                headers["Content-Length"] = size.toString()
                response(200, "OK", file.inputStream())
            }
            LongRange.EMPTY -> {
                headers["Content-Range"] = "bytes */$size"
                response(416, "Range Not Satisfiable", ByteArrayInputStream(ByteArray(0)))
            }
            else -> {
                // From the file's start, ending where the range ends: the web view skips to the
                // range's start itself (as for the app's own files, above).
                headers["Content-Range"] = "bytes ${piece.first}-${piece.last}/$size"
                headers["Content-Length"] = (piece.last - piece.first + 1).toString()
                response(206, "Partial Content", Bounded(file.inputStream(), piece.last + 1))
            }
        }
    }

    // The system bars' insets in device pixels (top, right, bottom, left), set by the activity.
    var safeArea = intArrayOf(0, 0, 0, 0)

    // Puts them on the page as CSS custom properties (MainActivity says why): on the page there
    // now, and on the next from its first script, so a page is never drawn without them. Told
    // only once it had loaded, a page drew with none and jumped when they came (0 → 52 px at the
    // top, 258 ms after it began, on the emulator: the hello page's safe-area check).
    private var safeAreaScript: ScriptHandler? = null
    fun tellSafeArea() {
        val density = view.resources.displayMetrics.density
        val set = listOf("top", "right", "bottom", "left").mapIndexed { index, side ->
            "s.setProperty('--tosi-safe-$side','${safeArea[index] / density}px')"
        }.joinToString(";")
        val script = "(()=>{const s=document.documentElement.style;$set})()"
        if (ready) {
            safeAreaScript?.remove()
            safeAreaScript = WebViewCompat.addDocumentStartJavaScript(view, script, setOf(ORIGIN))
        }
        view.evaluateJavascript(script, null)
    }

    // The system's text size (src/bridge.tjs: info.textScale), to three places: the font scale,
    // or the contract suite's (debug.textScale).
    var textScaleOverride: Double? = null
    fun textScale(): Double {
        val scale = textScaleOverride ?: view.context.resources.configuration.fontScale.toDouble()
        return Math.round(scale * 1000) / 1000.0
    }

    // Puts it on the page as --tosi-text-scale, as tellSafeArea does the insets: on the next page
    // from its first script, and, if it differs from what the page there now was told, on that
    // page and as the text.scale event. The same size again (a rotation, a dark-mode switch:
    // every configuration change comes here) leaves the page alone, so a page that has set its
    // own (the system's times its own factor) keeps it.
    private var textScaleScript: ScriptHandler? = null
    private var toldTextScale: Double? = null
    init {
        shell.setTextScale = { scale ->
            textScaleOverride = scale
            tellTextScale()
        }
    }
    fun tellTextScale() {
        val scale = textScale()
        val script = "document.documentElement.style.setProperty('--tosi-text-scale','$scale')"
        if (ready) {
            textScaleScript?.remove()
            textScaleScript = WebViewCompat.addDocumentStartJavaScript(view, script, setOf(ORIGIN))
        }
        val before = toldTextScale
        if (before == scale) return
        toldTextScale = scale
        view.evaluateJavascript(script, null)
        if (before != null) emit("text.scale", JSONObject().put("scale", scale))
    }

    // An event for the page: a CustomEvent on window named tosijs-native:<event>, which
    // src/swift.tjs listens for.
    fun emit(event: String, payload: JSONObject) {
        if (!event.all { it.isLetter() || it == '.' }) return
        view.evaluateJavascript(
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
            shell.call(method, request.optJSONObject("args") ?: JSONObject(), fail = { send(JSONObject().put("error", it)) }) { result ->
                send(JSONObject().put("result", result))
            }
        } catch (e: BridgeError) {
            send(JSONObject().put("error", e.message ?: "failed"))
        } catch (e: Exception) {
            send(JSONObject().put("error", "$method: $e"))
        }
    }
}
