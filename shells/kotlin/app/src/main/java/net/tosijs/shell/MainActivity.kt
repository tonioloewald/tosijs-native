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
import android.content.res.Configuration
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import android.text.TextUtils
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.WindowManager
import android.webkit.GeolocationPermissions
import android.webkit.MimeTypeMap
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.TextView
import android.window.OnBackInvokedCallback
import android.window.OnBackInvokedDispatcher
import androidx.core.content.FileProvider
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import java.io.ByteArrayInputStream
import java.io.File
import java.io.IOException
import org.json.JSONException
import org.json.JSONObject

private const val SHARE_REQUEST = 1
private const val PERMISSION_REQUEST = 2
private const val FILE_REQUEST = 3

// The launch screen's icon, in dp: as wide as the system's splash draws an adaptive icon.
private const val LAUNCH_ICON = 160

// What the system's document picker should show for a file input's accept: its media types, or
// nothing (every file) unless all it names are images, audio or video. Android's types for
// documents are the provider's guess (a .json in Downloads may be text/plain or
// application/octet-stream), and hiding the very file the page wants is worse than showing all.
internal fun pickerTypes(accept: Array<String>): List<String> {
    val types = accept.flatMap { it.split(",") }.map { it.trim().lowercase() }.filter { it.isNotEmpty() }.map { kind ->
        if (kind.startsWith(".")) MimeTypeMap.getSingleton().getMimeTypeFromExtension(kind.drop(1)) ?: "" else kind
    }
    val media = types.isNotEmpty() && types.all { type -> listOf("image/", "audio/", "video/").any { type.startsWith(it) } }
    return if (media) types.distinct() else emptyList()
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

        // The activity while it exists, for a task run to go to its page (TaskJob).
        @Volatile var live: java.lang.ref.WeakReference<MainActivity>? = null
    }

    private lateinit var page: Page
    private val webView: WebView get() = page.view
    // The page, and over it the launch screen until the page is ready.
    private lateinit var root: FrameLayout
    private var splash: View? = null
    private val main = Handler(Looper.getMainLooper())
    private val shell: Shell get() = page.shell
    private var shared: ((String) -> Unit)? = null
    // The file input waiting on the document picker.
    private var choosing: ValueCallback<Array<Uri>>? = null

    // Permission dialogs, one at a time: the system shows only one.
    private val asking = ArrayDeque<Pair<List<String>, () -> Unit>>()
    private var askedAt = 0L
    private val refusals by lazy { getSharedPreferences("tosijs-native", MODE_PRIVATE) }

    // What the page has put full screen (the Fullscreen API), and how to tell it that it ended.
    private var fullscreen: View? = null
    private var fullscreenEnded: WebChromeClient.CustomViewCallback? = null
    private var backCallback: Any? = null // an OnBackInvokedCallback, which older Androids do not have

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // The system's splash goes at once: launchView has drawn the same under it, and its own way out fades
        // the icon away first.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) splashScreen.setOnExitAnimationListener { it.remove() }
        // Files shared in an earlier run have been read by now.
        if (savedInstanceState == null) File(cacheDir, "share").deleteRecursively()
        WebView.setWebContentsDebuggingEnabled(Debug.INSPECTABLE)
        // A page started headless for a task gives way: one page, and one shell, at a time.
        // Its run is cut off, which a run must allow; if it was overdue, it runs here instead.
        TaskJob.stopHeadless()
        root = FrameLayout(this)
        setContentView(root)
        start()
        // Opened from the gear on the app's App info screen: the page shows its settings
        // once it asks (settings.values says so).
        if (intent?.action == Intent.ACTION_APPLICATION_PREFERENCES) shell.settingsShowPending = true
        splash = launchView()?.also { root.addView(it) }
        live = java.lang.ref.WeakReference(this)
        // A notification started the app: keep its id for the page that is about to load.
        // Not when the system is only bringing this activity back with its old intent.
        val fresh = savedInstanceState == null && intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY == 0
        if (fresh) Notices.openedBy(intent)?.let(Notices::wasOpened)
        // A link to the app's site launched it (an App Link): the page asks for it once.
        if (fresh) appLinkIn(intent)?.let { shell.appLink(it, launching = true) }
    }

    // The address an App Link intent carries, if it is one (the shell checks it against the
    // config's appLinks: Shell.appLink).
    private fun appLinkIn(intent: Intent?): String? =
        if (intent?.action == Intent.ACTION_VIEW) intent.dataString else null

    // A notification was tapped, or a link opened, while the app was running.
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        // The gear on App info, while the app was already running.
        if (intent.action == Intent.ACTION_APPLICATION_PREFERENCES) shell.emit("settings.show", JSONObject())
        Notices.openedBy(intent)?.let(Notices::wasOpened)
        // A link to the app's site while it runs (singleTask: this activity hears it here). Still
        // the launching one if the page hasn't loaded yet.
        appLinkIn(intent)?.let { shell.appLink(it, launching = !shell.pageLoaded) }
    }

    // A web view, configured and loading the page. Run again if the page's process dies.
    private fun start() {
        val next = Page(this, this, headless = false) { gone ->
            // The page's process is gone: the system took its memory back, or it crashed. A
            // WebView cannot be used again after that, and left alone Android ends the whole
            // app, so the page is loaded afresh in a new one (the Swift shell reloads too).
            leaveFullscreen()
            (gone.view.parent as? ViewGroup)?.removeView(gone.view)
            gone.close()
            if (gone === page) start()
        }
        page = next
        root.addView(next.view, 0, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        // The system bars, for the page. A WebView before 136 tells the page only the display
        // cutout through env(safe-area-inset-*), and from 136 to 143 only when full screen, so
        // nothing kept a page's bottom bar clear of the navigation bar: the shell sets the
        // bars' insets as --tosi-safe-top, -right, -bottom and -left, in CSS pixels, for the
        // page to take with env(). The insets go on to the WebView as they came.
        next.view.setOnApplyWindowInsetsListener { view, insets ->
            next.safeArea = if (Build.VERSION.SDK_INT >= 30) {
                val bars = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
                intArrayOf(bars.top, bars.right, bars.bottom, bars.left)
            } else {
                @Suppress("DEPRECATION")
                intArrayOf(insets.systemWindowInsetTop, insets.systemWindowInsetRight, insets.systemWindowInsetBottom, insets.systemWindowInsetLeft)
            }
            next.tellSafeArea()
            view.onApplyWindowInsets(insets)
        }
        // A page that never says it is ready (`native.ready()`) still gets the screen.
        next.onLoaded = { main.postDelayed({ hideSplash() }, 3000) }
        next.onHistory = { updateBack() }
        if (!next.ready) return
        next.view.webChromeClient = object : WebChromeClient() {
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
                val granted = ownOrigin(request.origin) && wanted.isNotEmpty() && wanted.all { shell.permission(it) == "granted" }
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
                updateBack()
            }

            override fun onHideCustomView() = leaveFullscreen()

            // A file input: the system's document picker. Without this WebView opens nothing at
            // all. Never the camera (`capture` is not honoured): the picker hands back a file the
            // player chose, and taking a photo here would need the camera the app may not have.
            override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                choosing?.onReceiveValue(null)
                choosing = null
                val pick = Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                val types = pickerTypes(params.acceptTypes)
                pick.type = types.singleOrNull() ?: "*/*"
                if (types.size > 1) pick.putExtra(Intent.EXTRA_MIME_TYPES, types.toTypedArray())
                if (params.mode == FileChooserParams.MODE_OPEN_MULTIPLE) pick.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
                return try {
                    @Suppress("DEPRECATION") // a plain Activity has no other way to hear a result
                    startActivityForResult(pick, FILE_REQUEST)
                    choosing = callback
                    true
                } catch (e: ActivityNotFoundException) {
                    false
                }
            }
        }
        next.load()
    }

    // The launch screen as the config draws it (`launch` in the bundled config): its colour,
    // and its image at its width in the middle, scaled to fit, or scaled to fill. The theme
    // showed the colour already, so this only adds the image (bin/launch.ts). Null when the
    // config can't be read.
    private fun launchView(): View? {
        val launch = try {
            JSONObject(assets.open("tosijs-native.config.json").bufferedReader().use { it.readText() }).optJSONObject("launch")
        } catch (e: Exception) {
            null
        } ?: return null
        // The theme's colour (bin/launch.ts): Android's own, and the dark one at night.
        val colour = getColor(R.color.launch_background)
        val view = FrameLayout(this).apply {
            setBackgroundColor(colour)
            // The page underneath is not the player's to touch until it is ready.
            isClickable = true
        }
        if (launch.optBoolean("image")) {
            val image = ImageView(this).apply {
                setImageResource(R.drawable.launch_image)
                importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
            }
            val fill = ViewGroup.LayoutParams.MATCH_PARENT
            when (launch.optString("fit")) {
                "cover" -> {
                    image.scaleType = ImageView.ScaleType.CENTER_CROP
                    view.addView(image, FrameLayout.LayoutParams(fill, fill))
                }
                "contain" -> {
                    image.scaleType = ImageView.ScaleType.FIT_CENTER
                    view.addView(image, FrameLayout.LayoutParams(fill, fill))
                }
                else -> {
                    val width = (launch.optDouble("width", 200.0) * resources.displayMetrics.density).toInt()
                    image.scaleType = ImageView.ScaleType.FIT_CENTER
                    image.adjustViewBounds = true
                    view.addView(image, FrameLayout.LayoutParams(width, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER))
                }
            }
        }
        // With no image, the app's icon and its name. The system's splash (Android 12 and later) has the
        // icon already, this size and in the middle: here it stays where it was, and gains its name.
        val name = launch.optString("name").takeIf { it.isNotEmpty() && !launch.isNull("name") }
        if (name != null) {
            fun dp(size: Int) = (size * resources.displayMetrics.density).toInt()
            val icon = ImageView(this).apply {
                setImageDrawable(packageManager.getApplicationIcon(applicationInfo))
                importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
            }
            view.addView(icon, FrameLayout.LayoutParams(dp(LAUNCH_ICON), dp(LAUNCH_ICON), Gravity.CENTER))
            val label = TextView(this).apply {
                text = name
                textSize = 22f
                typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
                setTextColor(getColor(R.color.launch_text))
                gravity = Gravity.CENTER_HORIZONTAL
                maxLines = 2
                ellipsize = TextUtils.TruncateAt.END
                setPadding(dp(32), 0, dp(32), 0)
            }
            // Its top, from the middle: half the icon, and a gap.
            view.addView(
                label,
                FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP)
            )
            view.addOnLayoutChangeListener { _, _, top, _, bottom, _, _, _, _ ->
                label.translationY = (bottom - top) / 2f + dp(LAUNCH_ICON / 2 + 20)
            }
        }
        return view
    }

    // The page is ready (or gave no word in time): the launch screen fades away.
    override fun hideSplash() {
        main.post {
            pageShown = true
            barsFollowAppearance()
            val going = splash ?: return@post
            splash = null
            going.animate().alpha(0f).setDuration(200).withEndAction { root.removeView(going) }
        }
    }

    private fun emit(event: String, payload: JSONObject) {
        if (::page.isInitialized) page.emit(event, payload)
    }

    // The system woke the app for a run of its task while this page is alive: it runs here.
    fun runTask(deadline: Long, done: (Boolean) -> Unit) = shell.wake(deadline, done)

    // The page is hidden when the activity pauses (another app, the share sheet, the screen
    // going off), which is also what makes its own `visibilitychange` fire.
    // (WebView.onPause stops animations and the like, not script: the page goes on hearing the
    // shell's player behind the activity, which reports once a second there.)
    override fun onPause() {
        super.onPause()
        emit("pause", JSONObject())
        webView.onPause()
        Playback.inFront = false
    }

    override fun onResume() {
        super.onResume()
        Playback.inFront = true
        webView.onResume()
        shell.noticeFiles()
        // A pending purchase completed, a refund or a lapse while away: the `owned` event (Billing).
        shell.billing.recheck()
        emit("resume", JSONObject())
    }

    override fun onDestroy() {
        if (live?.get() === this) live = null
        page.close()
        super.onDestroy()
    }

    // Back leaves full screen, then goes back in the page's history (a nav stack's pages: each
    // push is an entry), and only then leaves the app. Android 13 and later hear of Back
    // through a registered callback (the only way once an app targets Android 16), registered
    // only while there is somewhere to go back to, so that otherwise the system's predictive
    // back shows the app being left; earlier ones through onBackPressed.
    private fun updateBack() {
        if (Build.VERSION.SDK_INT < 33) return
        val wanted = fullscreen != null || webView.canGoBack()
        if (wanted && backCallback == null) {
            val callback = OnBackInvokedCallback { back() }
            onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, callback)
            backCallback = callback
        } else if (!wanted && backCallback != null) {
            (backCallback as? OnBackInvokedCallback)?.let { onBackInvokedDispatcher.unregisterOnBackInvokedCallback(it) }
            backCallback = null
        }
    }

    // One Back: false when there is nothing left to go back to in the app.
    override fun back(): Boolean {
        when {
            fullscreen != null -> leaveFullscreen()
            webView.canGoBack() -> webView.goBack()
            else -> return false
        }
        return true
    }

    @Deprecated("the platform's own back callback before Android 13")
    override fun onBackPressed() {
        if (!back()) {
            @Suppress("DEPRECATION")
            super.onBackPressed()
        }
    }

    // --- the page ------------------------------------------------------------------------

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
        updateBack()
    }

    // The system bars' icons follow the system's appearance once the page is up, as iOS's do:
    // dark by day, light by night, as the page's prefers-color-scheme does. Until then the
    // theme's hold, chosen for the launch screen's colour (bin/launch.ts), which in dark mode left
    // the clock dark on a dark page; and a switch to dark mode with the app open (configChanges
    // has uiMode, so the activity stays and its theme isn't applied again) left them as they were.
    private var pageShown = false

    private fun barsFollowAppearance() {
        val night = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
            Configuration.UI_MODE_NIGHT_YES
        if (Build.VERSION.SDK_INT >= 30) {
            val controller = window.insetsController ?: return
            val light = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or
                WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
            controller.setSystemBarsAppearance(if (night) 0 else light, light)
        } else {
            @Suppress("DEPRECATION")
            val light = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR or
                (if (Build.VERSION.SDK_INT >= 26) View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR else 0)
            @Suppress("DEPRECATION")
            window.decorView.systemUiVisibility =
                (window.decorView.systemUiVisibility and light.inv()) or (if (night) 0 else light)
        }
    }

    override fun darkBarIcons(): Boolean =
        if (Build.VERSION.SDK_INT >= 30) {
            ((window.insetsController?.systemBarsAppearance ?: 0) and
                WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS) != 0
        } else {
            @Suppress("DEPRECATION")
            (window.decorView.systemUiVisibility and View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR) != 0
        }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        if (pageShown) barsFollowAppearance()
        // The player changed the font size (fontScale is in configChanges: no restart).
        if (::page.isInitialized) page.tellTextScale()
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

    override fun purchaseActivity(): android.app.Activity = this

    override fun openSettings(page: String): Boolean {
        val app = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null))
        val intent = when {
            page == "location" -> Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS)
            page == "notifications" && Build.VERSION.SDK_INT >= 26 ->
                Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
            else -> app
        }
        return try {
            startActivity(intent)
            true
        } catch (e: ActivityNotFoundException) {
            // A device without that page (some builds lack one): the app's own, then nothing.
            try {
                startActivity(app)
                true
            } catch (e: ActivityNotFoundException) {
                false
            }
        }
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

    override fun ask(permissions: List<String>, done: () -> Unit) {
        asking.addLast(permissions to done)
        if (asking.size == 1) showDialog(permissions)
    }

    private fun showDialog(permissions: List<String>) {
        askedAt = SystemClock.elapsedRealtime()
        requestPermissions(permissions.toTypedArray(), PERMISSION_REQUEST)
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<String>, grantResults: IntArray) {
        if (requestCode != PERMISSION_REQUEST) return
        val (askedFor, done) = asking.removeFirstOrNull() ?: return
        val asked = askedFor.first()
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
            if (permission(next.first()) == "prompt") return showDialog(next)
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

    @Deprecated("the platform's own result callback, for share() and the file picker")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        if (requestCode == FILE_REQUEST) {
            // Nothing (null) when the player backed out: the input's cancel event.
            val clip = data?.clipData
            val picked = when {
                resultCode != RESULT_OK || data == null -> null
                clip != null -> Array(clip.itemCount) { clip.getItemAt(it).uri }
                else -> data.data?.let { arrayOf(it) }
            }
            choosing?.onReceiveValue(picked)
            choosing = null
            return
        }
        if (requestCode != SHARE_REQUEST) return
        // The pick is a separate delivery from the result: give it a moment to land.
        Handler(Looper.getMainLooper()).postDelayed({
            shared?.invoke(if (chosen) "shared" else "cancelled")
            shared = null
        }, 300)
    }
}
