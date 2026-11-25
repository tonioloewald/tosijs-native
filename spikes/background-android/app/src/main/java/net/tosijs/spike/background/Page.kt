// One web view around the bundled page, served and bridged exactly as shells/kotlin does it
// (assets in-process at https://appassets.androidplatform.net/, addWebMessageListener, a
// promise per call). The difference that matters to the spike: `context` may be the
// application, with no activity and no window.

package net.tosijs.spike.background

import android.annotation.SuppressLint
import android.content.Context
import android.net.Uri
import android.os.SystemClock
import android.util.Log
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.WebViewCompat
import java.io.ByteArrayInputStream
import java.io.IOException
import org.json.JSONException
import org.json.JSONObject

const val HOST = "appassets.androidplatform.net"
const val ORIGIN = "https://$HOST"
const val SERVER = "http://10.0.2.2:8757" // the test server on the host Mac

fun log(text: String) {
    Log.i("spike-bg", "${SystemClock.elapsedRealtime()} $text")
}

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

private val TYPES = mapOf(
    "html" to "text/html", "js" to "text/javascript", "json" to "application/json",
    "wav" to "audio/wav", "mp3" to "audio/mpeg", "ogg" to "audio/ogg",
)

@SuppressLint("SetJavaScriptEnabled")
class Page(
    val context: Context,
    val name: String,
    path: String,
    mixed: Boolean = false,
    private val onCall: (Page, String, JSONObject, (JSONObject) -> Unit) -> Boolean,
) {
    val view = WebView(context)
    var jobDone: ((JSONObject) -> Unit)? = null

    // The shell's policy, plus the one server the spike's fetch may reach.
    private val policy = listOf(
        "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'",
        "media-src 'self' data: blob:", "connect-src 'self' $SERVER", "object-src 'none'",
    ).joinToString("; ")

    init {
        view.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false
            allowContentAccess = false
            // An https page fetching http is mixed content: refused unless this says otherwise.
            if (mixed) mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
        }
        view.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                when {
                    own(request.url) -> serve(request.url)
                    request.isForMainFrame -> refusal(403, "Forbidden")
                    else -> null
                }

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = !own(request.url)

            override fun onPageFinished(view: WebView, url: String) = log("[$name] onPageFinished $url")

            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                log("[$name] onRenderProcessGone crashed=${detail.didCrash()} priority=${detail.rendererPriorityAtExit()}")
                return true
            }
        }
        WebViewCompat.addDocumentStartJavaScript(view, SHIM, setOf(ORIGIN))
        WebViewCompat.addWebMessageListener(view, "tosijsNativePort", setOf(ORIGIN)) { _, message, _, isMainFrame, reply ->
            val request = try {
                JSONObject(message.data ?: "")
            } catch (e: JSONException) {
                return@addWebMessageListener
            }
            val id = request.opt("id")
            fun send(m: JSONObject) = try {
                reply.postMessage(m.put("id", id).toString())
            } catch (e: Exception) {
            }
            if (!isMainFrame) return@addWebMessageListener send(JSONObject().put("error", "main frame only"))
            val method = request.optString("method")
            val args = request.optJSONObject("args") ?: JSONObject()
            try {
                call(method, args) { send(JSONObject().put("result", it)) }
            } catch (e: Exception) {
                log("[$name] $method threw $e")
                send(JSONObject().put("error", "$method: $e"))
            }
        }
        view.loadUrl("$ORIGIN/$path")
    }

    // What every page of the spike may ask for; the rest goes to whoever made the page.
    private fun call(method: String, args: JSONObject, answer: (JSONObject) -> Unit) {
        when (method) {
            "log" -> {
                log("[$name] ${args.optString("text")}")
                answer(JSONObject())
            }
            "notify" -> {
                Notify.post(context, args.optString("id", "page"), args.optString("title"), args.optString("body"))
                answer(JSONObject())
            }
            "job.done" -> {
                answer(JSONObject())
                jobDone?.invoke(args)
            }
            "playback.start" -> answer(JSONObject().put("status", Playback.start(this, args)))
            "playback.state" -> {
                Playback.state(context, args)
                answer(JSONObject())
            }
            "playback.stop" -> {
                Playback.stop(context)
                answer(JSONObject())
            }
            "focus.take" -> answer(JSONObject().put("result", Focus.take(context)))
            "focus.release" -> answer(JSONObject().put("result", Focus.release(context)))
            else -> if (!onCall(this, method, args, answer)) throw IllegalArgumentException("unknown method \"$method\"")
        }
    }

    fun emit(event: String, payload: JSONObject = JSONObject()) {
        view.evaluateJavascript("window.dispatchEvent(new CustomEvent('tosijs-native:$event', { detail: $payload }))", null)
    }

    fun destroy() {
        view.destroy()
    }

    private fun own(url: Uri) = url.scheme == "https" && url.host == HOST && url.port == -1

    private fun refusal(status: Int, reason: String) =
        WebResourceResponse("text/plain", "utf-8", status, reason, emptyMap(), ByteArrayInputStream(ByteArray(0)))

    private fun serve(url: Uri): WebResourceResponse {
        val path = (url.path ?: "/").let { if (it.endsWith("/")) it + "index.html" else it }
        if (path.split('/').any { it == ".." }) return refusal(404, "Not Found")
        val extension = path.substringAfterLast('.', "").lowercase()
        return try {
            WebResourceResponse(
                TYPES[extension] ?: "application/octet-stream",
                if (extension in setOf("html", "js", "json")) "utf-8" else null,
                200, "OK",
                if (extension == "html") mapOf("Content-Security-Policy" to policy) else emptyMap(),
                context.assets.open(path.removePrefix("/")),
            )
        } catch (e: IOException) {
            refusal(404, "Not Found")
        }
    }
}
