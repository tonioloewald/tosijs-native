// The Kotlin shell's core: the bridge protocol (src/bridge.tjs) in Kotlin, the save file and
// the app's folder. It mirrors shells/swift/Sources/TosijsNativeCore/Core.swift method for
// method. What only the activity around the web view can do (the window flag, the share
// sheet, the browser) reaches this file through `Platform`.
//
// The shell is built with the app's config (`tosijs-native.config.json` beside the page in
// the APK's assets, written at build time). It reads what it may do from that file and never
// from the page: the page is on the other side of a trust boundary.
//
// Everything here runs on the main thread, where the web view delivers a call.

package net.tosijs.shell

import android.Manifest
import android.app.NotificationManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.FileObserver
import android.os.Handler
import android.os.Looper
import android.util.Base64
import java.io.File
import java.io.IOException
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject

class BridgeError(message: String) : Exception(message)

// The account rule of src/bridge.tjs (ACCOUNT_TOKEN): a UUID, written out.
val ACCOUNT_TOKEN = Regex("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")

// What only the activity can do.
interface Platform {
    /** Keeps the screen awake, or lets it sleep again. Returns the state now in force. */
    fun keepAwake(on: Boolean): Boolean

    /** Hands a link to the browser or mail app. False when nothing would take it. */
    fun open(link: String): Boolean

    /** Presents the share sheet; `done` hears "shared", "cancelled" or "unavailable". */
    fun share(title: String?, text: String, files: List<Pair<File, String>>, done: (String) -> Unit)

    /** Where an Android permission stands: "granted", "prompt" or "denied". */
    fun permission(permission: String): String

    /**
     * Shows the system's dialog for Android permissions asked together (coarse and fine
     * location are one dialog); `done` hears when it has closed. The first is the one whose
     * state `permission` reports.
     */
    fun ask(permissions: List<String>, done: () -> Unit)

    /** Asks Play for its review card; `done` hears whether Play was asked at all. */
    fun requestReview(done: (Boolean) -> Unit)

    /** The activity Play's purchase sheet opens over; null with no window (a task run). */
    fun purchaseActivity(): android.app.Activity?

    /**
     * Opens a page of the system's settings: "location" (the device's Location switch),
     * "notifications" (the app's notification settings) or "app" (the app's own page, with its
     * permissions). Returns whether one opened.
     */
    fun openSettings(page: String): Boolean

    /** The page is ready: the launch screen over it goes. */
    fun hideSplash()

    /**
     * One press of Back, as the player's: full screen ends, or the page goes back in its
     * history. False when there was nothing to go back to (the player's Back would leave the
     * app; this does not).
     */
    fun back(): Boolean

    /**
     * Whether the system bars' icons are dark (drawn for a light page). Null with no window.
     * For the debug build's check that they follow the page's appearance.
     */
    fun darkBarIcons(): Boolean?
}

// The capability each gated method belongs to: METHOD_CAPABILITY in src/bridge.tjs.
val methodCapability = mapOf(
    "awake.set" to "keepAwake",
    "links.open" to "openExternal",
    "share.open" to "share",
    "reviews.request" to "reviews",
    "reviews.open" to "reviews",
    "tasks.schedule" to "tasks",
    "tasks.cancel" to "tasks",
    "tasks.info" to "tasks",
    "tasks.due" to "tasks",
    "tasks.done" to "tasks",
    "media.update" to "backgroundAudio",
    "media.stop" to "backgroundAudio",
    "playback.load" to "backgroundAudio",
    "playback.play" to "backgroundAudio",
    "playback.pause" to "backgroundAudio",
    "playback.seek" to "backgroundAudio",
    "playback.rate" to "backgroundAudio",
    "playback.volume" to "backgroundAudio",
    "playback.unload" to "backgroundAudio",
    "playback.state" to "backgroundAudio",
    "location.current" to "location",
    "location.watch" to "location",
    "location.stop" to "location",
    "location.fixes" to "location",
    "notifications.schedule" to "notifications",
    "notifications.cancel" to "notifications",
    "notifications.pending" to "notifications",
    "notifications.opened" to "notifications",
    "files.info" to "files",
    "files.list" to "files",
    "files.read" to "files",
    "files.write" to "files",
    "files.remove" to "files",
    "settings.values" to "settings",
    "settings.set" to "settings",
    "net.text" to "network",
    "downloads.start" to "downloads",
    "downloads.list" to "downloads",
    "downloads.remove" to "downloads",
    "appLinks.initial" to "appLinks",
    "library.set" to "library",
    "library.asked" to "library",
    "library.answer" to "library",
)

// The settings a schema declares, by stored key, with the kind of each (src/settings.tjs):
// its properties, and a titled group's (`display.size`).
fun declaredSettingKinds(schema: JSONObject?): Map<String, String> {
    val properties = schema?.optJSONObject("properties") ?: return emptyMap()
    fun kind(setting: JSONObject) = when {
        setting.has("anyOf") || setting.has("oneOf") || setting.has("enum") -> "choice"
        setting.optString("type") == "boolean" -> "toggle"
        setting.optString("type") == "number" || setting.optString("type") == "integer" -> "number"
        else -> "text"
    }
    val kinds = mutableMapOf<String, String>()
    for (key in properties.keys()) {
        val setting = properties.optJSONObject(key) ?: continue
        if (setting.optString("type") == "object") {
            val inner = setting.optJSONObject("properties") ?: continue
            for (child in inner.keys()) inner.optJSONObject(child)?.let { kinds["$key.$child"] = kind(it) }
        } else {
            kinds[key] = kind(setting)
        }
    }
    return kinds
}

// The permissions `permissions.*` knows, each also the capability that gates it.
val permissionNames = listOf("camera", "location", "microphone", "motion", "notifications", "siri")

// True if the config's openExternal entries allow the link. The page sends a link as a
// browser writes it, so anything that would resolve somewhere other than it reads is
// refused rather than normalised: a backslash, a user name, a `.` or `..` segment
// (percent-encoded or not), anything outside printable ASCII. Only https and mailto.
// The same string rule as `allowedLink` in the Swift shell.
fun allowedLink(link: String, entries: List<String>): Boolean {
    if (!link.all { it.code > 0x20 && it.code < 0x7f } || link.contains('\\')) return false
    if (link.startsWith("mailto:")) return entries.contains("mailto:")
    if (!link.startsWith("https://")) return false
    val end = link.indexOfFirst { it == '?' || it == '#' }.let { if (it < 0) link.length else it }
    val rest = link.substring("https://".length, end)
    val slash = rest.indexOf('/')
    if (slash <= 0) return false
    if (rest.substring(0, slash).contains('@')) return false
    for (segment in rest.substring(slash).split('/')) {
        val plain = segment.lowercase().replace("%2e", ".")
        if (plain == "." || plain == "..") return false
    }
    return entries.any { it != "mailto:" && link.startsWith(it) }
}

// The link if the config's appLinks claim it: https, a host that is one of the domains exactly,
// and a path that is one of the paths or goes on below one (`/play` claims `/play/7`, not
// `/player`; `/` claims the whole site; no path at all is `/`). The query and the fragment are
// ignored. Refused rather than tidied: anything outside printable ASCII, a backslash, a `.` or
// `..` step (percent-encoded or not). The system hands the app whatever link its intent filter
// matched; the page is given nothing else. The same rule, line for line, as allowedAppLink in
// src/config.tjs and Core.swift.
fun allowedAppLink(link: String, appLinks: JSONObject): String? {
    val domains = appLinks.optJSONArray("domains")?.let { list -> (0 until list.length()).map { list.optString(it) } }.orEmpty()
    val paths = appLinks.optJSONArray("paths")?.let { list -> (0 until list.length()).map { list.optString(it) } }.orEmpty()
    if (!link.all { it.code in 0x21..0x7e } || link.contains('\\') || !link.startsWith("https://")) return null
    val beforeQuery = link.removePrefix("https://").split('?', '#')[0]
    val slash = beforeQuery.indexOf('/')
    val host = if (slash < 0) beforeQuery else beforeQuery.substring(0, slash)
    val path = if (slash < 0) "/" else beforeQuery.substring(slash)
    if (host !in domains) return null
    for (step in path.split('/')) {
        val plain = step.lowercase().replace("%2e", ".")
        if (plain == "." || plain == "..") return null
    }
    val claimed = paths.any { it == "/" || path == it || path.startsWith("$it/") }
    return if (claimed) link else null
}

// A download's address, and every address it is redirected to: allowedLink, and with
// cleartextMedia declared a plain http:// address on any host, held to allowedLink's rules.
// The same rule, line for line, as allowedMediaLink in src/config.tjs.
fun allowedMediaLink(link: String, entries: List<String>, cleartext: Boolean): Boolean {
    if (cleartext && link.startsWith("http://")) return allowedLink("https://" + link.removePrefix("http://"), listOf("https://"))
    return link.startsWith("https://") && allowedLink(link, entries)
}

// The most net.text reads, and for how long: a podcast feed of a thousand episodes is a few
// megabytes.
const val NET_TEXT_LIMIT = 25 * 1024 * 1024
const val NET_TEXT_TIMEOUT = 30_000

// Where a redirect leads, if the config's network allows it there: each hop is checked before
// it is asked for, so a host the network forbids is never sent a request (redirects were
// followed, headers and all, and only the landing checked).
fun allowedHop(from: String, location: String?, entries: List<String>): String? {
    val next = location?.let { runCatching { java.net.URL(java.net.URL(from), it).toString() }.getOrNull() } ?: return null
    return next.takeIf { it.startsWith("https://") && allowedLink(it, entries) }
}

// What was read last time, kept by the page and handed back (net.text's `mark` and `have`): a hash of
// its bytes, one of the address that answered (past any redirect: a feed that has moved is another
// server's), and what its server gave to ask by. The page could have written it, so it is held to what a
// header may be. As TextMark in the Swift shell's Core.swift.
class TextMark internal constructor(val hash: String, val at: String, val etag: String?, val modified: String?) {
    // Whether a request to this address asks its server to compare.
    fun asks(link: String): Boolean = (etag != null || modified != null) && at == place(link)

    val text: String
        get() = JSONObject().put("hash", hash).put("at", at).also { said ->
            etag?.let { said.put("etag", it) }
            modified?.let { said.put("modified", it) }
        }.toString()

    companion object {
        private fun sum(bytes: ByteArray) =
            java.security.MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

        fun place(link: String): String = sum(link.toByteArray()).take(16)

        fun of(bytes: ByteArray, link: String, etag: String?, modified: String?) =
            TextMark(sum(bytes), place(link), header(etag), header(modified))

        fun read(text: String): TextMark? {
            if (text.length > 2000) return null
            val said = runCatching { JSONObject(text) }.getOrNull() ?: return null
            val hash = said.opt("hash") as? String ?: return null
            if (!Regex("[0-9a-f]{64}").matches(hash)) return null
            return TextMark(hash, said.opt("at") as? String ?: "", header(said.opt("etag") as? String), header(said.opt("modified") as? String))
        }

        // A header's value as it may be sent back: printable ASCII, and not long: two of them, every
        // character escaped, fit in the 2000 a mark may be.
        fun header(value: String?): String? = value?.takeIf { it.isNotEmpty() && it.length <= 400 && it.all { c -> c in ' '..'~' } }
    }
}

// Text read by the shell, past the page's CORS rules (most podcast feeds send no CORS header):
// an https address the config's network allows, and every redirect on the way (allowedHop).
// At most 25 MB, read in pieces, and 30 s in all. Blocking: call it off the main thread. The
// answer is net.text's: ok with the text, failed with a reason, or same: what the page's mark
// (`have`) says it has.
fun readText(link: String, entries: List<String>, have: String? = null): JSONObject {
    fun failed(reason: String) = JSONObject().put("status", "failed").put("reason", reason)
    if (!link.startsWith("https://") || !allowedLink(link, entries)) {
        return failed("$link is not an https address the config's network allows")
    }
    val deadline = System.currentTimeMillis() + NET_TEXT_TIMEOUT
    val had = have?.let(TextMark::read)
    return try {
        var current = link
        var hops = 0
        var connection: javax.net.ssl.HttpsURLConnection
        var code: Int
        while (true) {
            connection = java.net.URL(current).openConnection() as javax.net.ssl.HttpsURLConnection
            connection.connectTimeout = NET_TEXT_TIMEOUT
            connection.readTimeout = NET_TEXT_TIMEOUT
            connection.instanceFollowRedirects = false
            connection.useCaches = false
            // To the address that gave the mark, and to no other on the way.
            val asks = had?.asks(current) == true
            if (asks) {
                had?.etag?.let { connection.setRequestProperty("If-None-Match", it) }
                had?.modified?.let { connection.setRequestProperty("If-Modified-Since", it) }
            }
            code = connection.responseCode
            if (code == 304) {
                connection.disconnect()
                if (!asks) return failed("the server said nothing has changed, and was not asked")
                return JSONObject().put("status", "same").put("mark", have)
            }
            if (code !in 300..399) break
            val location = connection.getHeaderField("Location")
            connection.disconnect()
            current = allowedHop(current, location, entries)
                ?: return failed("it redirected to ${location ?: "nowhere"}, which the network does not allow")
            if (++hops > 10) return failed("it redirected more than 10 times")
        }
        val stream = if (code >= 400) connection.errorStream else connection.inputStream
        val bytes = java.io.ByteArrayOutputStream()
        stream?.use {
            val chunk = ByteArray(64 * 1024)
            while (true) {
                val read = it.read(chunk)
                if (read < 0) break
                bytes.write(chunk, 0, read)
                if (bytes.size() > NET_TEXT_LIMIT) return failed("it is larger than 25 MB")
                if (System.currentTimeMillis() > deadline) return failed("it took longer than 30 s")
            }
        }
        val all = bytes.toByteArray()
        val mark = if (code == 200) TextMark.of(all, current, connection.getHeaderField("ETag"), connection.getHeaderField("Last-Modified")) else null
        if (mark != null && mark.hash == had?.hash) return JSONObject().put("status", "same").put("mark", mark.text)
        val type = connection.contentType ?: ""
        val charset = Regex("charset=\"?([^;\"]+)", RegexOption.IGNORE_CASE).find(type)?.groupValues?.get(1)?.trim()
            ?.let { runCatching { java.nio.charset.Charset.forName(it) }.getOrNull() } ?: Charsets.UTF_8
        JSONObject().put("status", "ok").put("code", code).put("type", type).put("text", String(all, charset))
            .put("mark", mark?.text ?: JSONObject.NULL)
    } catch (e: Exception) {
        failed(e.message ?: e.javaClass.simpleName)
    }
}

// One plain file name: not empty, no leading dot, no separator, no control character.
fun plainName(name: Any?): String? =
    (name as? String)?.takeIf {
        it.isNotEmpty() && !it.startsWith(".") && it.none { c -> c == '/' || c == '\\' || c.code < 0x20 || c.code == 0x7f }
    }

// The bytes of standard, padded base64, or null. android.util.Base64 skips every character
// it does not know, so "not base64!" would decode; the alphabet is checked here first.
fun base64(text: Any?): ByteArray? {
    val s = text as? String ?: return null
    val body = s.trimEnd('=')
    if (s.length % 4 != 0 || s.length - body.length > 2) return null
    if (!body.all { it in 'A'..'Z' || it in 'a'..'z' || it in '0'..'9' || it == '+' || it == '/' }) return null
    return try {
        Base64.decode(s, Base64.DEFAULT)
    } catch (e: IllegalArgumentException) {
        null
    }
}

class Shell(
    internal val context: Context,
    internal val platform: Platform,
    internal val emit: (String, JSONObject) -> Unit,
    // Started only to run the app's task, with no window (TaskJob).
    internal val headless: Boolean = false,
    // The system's text size, as the page has it (Page.textScale).
    internal val textScale: () -> Double = { 1.0 },
) {
    // Sets the text size to this factor (null: the system's again) and tells the page: the
    // contract suite's (debug.textScale), set by Page.
    internal var setTextScale: (Double?) -> Unit = {}
    // The same file, at the same path and in the same shape, as the Tauri shell's: a player
    // who gets the other shell in an update keeps their saves. It is also the one file the
    // backup rules include (res/xml/saves_*.xml: domain "root" is this directory).
    private val file = File(context.dataDir, "tosijs-native.json")
    internal var saves = JSONObject()
    internal var achievements = JSONArray()
    // The app's task: { every, lastRun } in ms, kept with the saves in the same file.
    internal var tasks = JSONObject()
    // A run the system woke the app for, waiting for the page: its deadline, and who to tell
    // when the page says it is done.
    private var due: Long? = null
    private var whenDone: ((Boolean) -> Unit)? = null

    // What the app's config declares, from the APK. Debug builds may swap it per contract
    // case (`debug.reset`); nothing else can change it. No config means nothing declared.
    private val config: JSONObject = try {
        JSONObject(context.assets.open("tosijs-native.config.json").bufferedReader().use { it.readText() })
    } catch (e: Exception) {
        JSONObject()
    }
    internal val bundled: JSONObject = config.optJSONObject("capabilities") ?: JSONObject()
    // The store: Google Play Billing in an app whose config names products (src/billing), none
    // otherwise (src/nobilling). The config's product ids are all it knows.
    internal val billing = Billing(
        context,
        config.optJSONArray("products")?.let { list -> (0 until list.length()).mapNotNull { list.opt(it) as? String } } ?: emptyList(),
        emit,
    )
    internal var capabilities = bundled

    // What the page may load: the policy the app was built with, served with every page.
    internal val policy: String = config.optString("csp").ifEmpty { CLOSED_CONTENT_SECURITY_POLICY }

    // The app's folder for `files.*`: private storage, one flat folder.
    internal val folder = File(context.filesDir, "files")

    // The folder is watched, so a file that arrives from outside the app is reported and the
    // app's own writes are not: after each of its own changes the shell takes a new picture
    // of the folder, and a change is only reported when the folder no longer matches it.
    private var picture: Map<String, Pair<Long, Long>>
    private val main = Handler(Looper.getMainLooper())
    private val watcher: FileObserver

    // What this APK was built to do. The manifest asks for a permission only when the config
    // the app was built with declares its capability (app/build.gradle.kts), so a capability
    // the page's side declares but the build did not is one this install does not have.
    private val requested: Set<String> by lazy {
        try {
            context.packageManager.getPackageInfo(context.packageName, PackageManager.GET_PERMISSIONS)
                .requestedPermissions?.toSet() ?: emptySet()
        } catch (e: PackageManager.NameNotFoundException) {
            emptySet()
        }
    }

    // The job that runs the app's task is enabled only in a build that declares tasks.
    private val tasksBuilt: Boolean by lazy {
        try {
            context.packageManager.getServiceInfo(ComponentName(context, TaskJob::class.java), 0).enabled
        } catch (e: PackageManager.NameNotFoundException) {
            false
        }
    }

    // The system woke the app for a run: the page is told, and the run waits for it in
    // `tasks.due` if it has no handler yet. `done` hears when the page says it is over.
    fun wake(deadline: Long, done: (Boolean) -> Unit) {
        due = deadline
        whenDone = done
        emit("task", JSONObject().put("deadline", deadline))
    }

    // The run was cut off (the system stopped the job, or the deadline passed).
    fun abandonRun() {
        due = null
        whenDone = null
    }

    internal fun taskEvery(): Long? = if (tasks.has("every") && !tasks.isNull("every")) tasks.optLong("every") else null

    internal fun taskLastRun(): Long? = if (tasks.has("lastRun") && !tasks.isNull("lastRun")) tasks.optLong("lastRun") else null

    // The receiver that shows a notification is enabled only in a build that declares them.
    private val noticesBuilt: Boolean by lazy {
        try {
            context.packageManager.getReceiverInfo(ComponentName(context, NoticeReceiver::class.java), 0).enabled
        } catch (e: PackageManager.NameNotFoundException) {
            false
        }
    }

    // Settings, in their own preferences, each value as JSON so a number stays a number.
    // Android has no settings page of its own for an app: the gear on its App info screen
    // opens the app (MainActivity), which asks the page to show them. What was stored when the
    // page last heard, to tell a change from outside (another shell, a debug write) from the
    // page's own; the listener is held here because SharedPreferences holds it only weakly.
    private val settingsStore: SharedPreferences =
        context.getSharedPreferences("tosijs-native.settings", Context.MODE_PRIVATE)
    internal var settingsShowPending = false
    /*
      A link to the app's site the system opened the app with (an App Link): kept for the page to
      ask for once (`appLinks.initial`) when it launched the app, before the page had loaded;
      after, sent to the page as it comes (`appLink`), which the API keeps for a first listener.
      Only a link the config's appLinks claim; the answer says whether it was taken.
    */
    internal var launchLink: String? = null
    internal var pageLoaded = false
    internal fun appLink(link: String, launching: Boolean): Boolean {
        val appLinks = capabilities.optJSONObject("appLinks") ?: return false
        if (allowedAppLink(link, appLinks) == null) return false
        if (launching) launchLink = link else emit("appLink", JSONObject().put("url", link))
        return true
    }
    // The build wrote the app's App Links filter (build.gradle.kts): a link the bundled config
    // claims finds this app. Whether Android has verified the site's assetlinks.json (so the link
    // opens the app without asking) is the system's to know, and is not asked here.
    private fun appLinksBuilt(): Boolean {
        val appLinks = bundled.optJSONObject("appLinks") ?: return false
        val domain = appLinks.optJSONArray("domains")?.optString(0) ?: return false
        val path = appLinks.optJSONArray("paths")?.optString(0) ?: return false
        val probe = Intent(Intent.ACTION_VIEW, Uri.parse("https://$domain$path"))
            .addCategory(Intent.CATEGORY_BROWSABLE)
            .setPackage(context.packageName)
        return context.packageManager.queryIntentActivities(probe, 0).isNotEmpty()
    }
    private var settingsSeen: Map<String, String> = emptyMap()
    private val settingsListener = SharedPreferences.OnSharedPreferenceChangeListener { _, _ -> settingsMayHaveChanged() }
    internal fun settingKinds() = declaredSettingKinds(capabilities.optJSONObject("settings"))

    private fun storedSettings(): Map<String, String> =
        settingKinds().keys.mapNotNull { key -> settingsStore.getString(key, null)?.let { key to it } }.toMap()

    internal fun settingsMayHaveChanged() {
        val now = storedSettings()
        val keys = settingKinds().keys.filter { now[it] != settingsSeen[it] }.sorted()
        settingsSeen = now
        if (keys.isNotEmpty()) emit("settings.changed", JSONObject().put("keys", JSONArray(keys)))
    }

    // A value as the page sees it: no check, as the system's own page would store it (debug).
    internal fun storeSetting(key: String, value: Any?) {
        val edit = settingsStore.edit()
        if (value == null || value == JSONObject.NULL) edit.remove(key) else edit.putString(key, JSONArray().put(value).toString())
        edit.commit()
    }

    // The declared settings, and those of `next` (a contract case's config), unset.
    internal fun resetSettings(next: JSONObject) {
        val edit = settingsStore.edit()
        (settingKinds().keys + declaredSettingKinds(next.optJSONObject("settings")).keys).forEach { edit.remove(it) }
        edit.commit()
        settingsShowPending = false
    }

    internal fun settingsReset() {
        settingsSeen = storedSettings()
    }

    init {
        settingsStore.registerOnSharedPreferenceChangeListener(settingsListener)
        settingsSeen = storedSettings()
        try {
            val data = JSONObject(file.readText())
            saves = data.optJSONObject("saves") ?: JSONObject()
            achievements = data.optJSONArray("achievements") ?: JSONArray()
            tasks = data.optJSONObject("tasks") ?: JSONObject()
        } catch (e: Exception) {
            // No save file yet, or one that cannot be read: start empty.
        }
        Notices.emit = emit
        Downloads.emit = emit
        // Fixes are announced to the page the player sees, not a headless one; so is its player.
        if (!headless) {
            Location.emit = emit
            Playback.emit = emit
        }
        if (built("notifications")) Notices.rearm(context)
        folder.mkdirs()
        picture = snapshot()
        val events = FileObserver.CLOSE_WRITE or FileObserver.MOVED_TO or FileObserver.MOVED_FROM or FileObserver.DELETE
        @Suppress("DEPRECATION") // the File constructor needs API 29
        watcher = object : FileObserver(folder.path, events) {
            override fun onEvent(event: Int, path: String?) {
                main.post { noticeFiles() }
            }
        }
        watcher.startWatching()
    }

    fun close() {
        watcher.stopWatching()
        billing.close()
        Notices.emit = null
        if (Location.emit === emit) Location.emit = null
        if (Downloads.emit === emit) Downloads.emit = null
        if (Playback.emit === emit) Playback.emit = null
    }

    private fun networkEntries(): List<String> {
        val list = capabilities.optJSONArray("network") ?: JSONArray()
        return (0 until list.length()).mapNotNull { list.opt(it) as? String }
    }

    /*
      What the shell's player opens for a source, or null if it may not: a download by its src
      (the file), one of the app's own files (the page's origin: the APK's assets), or an address
      the network allows (allowedMediaLink, as downloads.start). Where the network allows less
      than all of https, the address's redirects are followed and checked first. As
      playbackSource in the Swift shell.
    */
    internal fun playbackSource(src: String): Playback.Source? {
        val address = android.net.Uri.parse(src)
        Downloads.nameOf(address)?.let { name ->
            val file = Downloads.file(context, name)?.takeIf { it.isFile } ?: return null
            return Playback.Source.Kept(file)
        }
        if (ownOrigin(address)) {
            val path = address.path?.removePrefix("/")?.takeIf { it.isNotEmpty() } ?: return null
            if (path.split('/').any { it == ".." || it == "." || it.isEmpty() }) return null
            val exists = try {
                context.assets.openFd(path).close()
                true
            } catch (e: IOException) {
                false
            }
            return if (exists) Playback.Source.Asset(path) else null
        }
        val entries = networkEntries()
        val cleartext = capabilities.optBoolean("cleartextMedia", false)
        if (!allowedMediaLink(src, entries, cleartext)) return null
        return Playback.Source.Remote(src, !entries.contains("https://"), entries, cleartext)
    }

    private fun declares(capability: String) = !capabilities.isNull(capability)

    // --- capabilities and permissions ----------------------------------------------------

    private fun built(capability: String): Boolean = when (capability) {
        "camera" -> Manifest.permission.CAMERA in requested
        "location" -> Manifest.permission.ACCESS_COARSE_LOCATION in requested
        "microphone" -> Manifest.permission.RECORD_AUDIO in requested
        "notifications" -> noticesBuilt
        "tasks" -> tasksBuilt
        // An app whose config declares no network is not given the permission to use one.
        "network" -> Manifest.permission.INTERNET in requested
        else -> true
    }

    // The review card comes from the Play Store, so an install without it has no reviews.
    private fun playStore(): Boolean = try {
        context.packageManager.getPackageInfo("com.android.vending", 0)
        true
    } catch (e: PackageManager.NameNotFoundException) {
        false
    }

    private fun feature(vararg names: String) = names.any { context.packageManager.hasSystemFeature(it) }

    // Whether this build's manifest turns Auto Backup on (cloudSaves or deviceBackup, decided once by
    // the build): the backup rules say what goes, the flag whether anything does.
    private fun backedUp() = context.applicationInfo.flags and ApplicationInfo.FLAG_ALLOW_BACKUP != 0

    // The declared capabilities this install really has. Never cloudSaves: Android does not
    // sync live. A capture permission needs its line in the manifest and the hardware.
    internal fun has(): List<String> {
        val has = mutableListOf("files", "keepAwake", "openExternal", "settings", "share")
        if (built("camera") && feature(PackageManager.FEATURE_CAMERA_ANY)) has.add("camera")
        if (built("microphone") && feature(PackageManager.FEATURE_MICROPHONE)) has.add("microphone")
        if (feature(PackageManager.FEATURE_SENSOR_ACCELEROMETER, PackageManager.FEATURE_SENSOR_GYROSCOPE)) has.add("motion")
        if (built("notifications")) has.add("notifications")
        if (built("network")) has.add("network")
        if (built("tasks")) has.add("tasks")
        if (Media.built(context)) has.add("backgroundAudio")
        // Fetched by the shell: only with the network the build was given.
        if (built("network")) has.add("downloads")
        if (Reviews.BUILT && playStore()) has.add("reviews")
        if (built("location") && feature(PackageManager.FEATURE_LOCATION)) has.add("location")
        if (appLinksBuilt()) has.add("appLinks")
        if (backedUp()) has.add("deviceBackup")
        return has.filter { declares(it) }.sorted()
    }

    // The Android permission behind one of ours, where there is one. Motion has none, and
    // notifications had none before Android 13.
    private fun androidPermission(name: String): String? = when (name) {
        "camera" -> Manifest.permission.CAMERA
        "microphone" -> Manifest.permission.RECORD_AUDIO
        "notifications" -> if (Build.VERSION.SDK_INT >= 33) Manifest.permission.POST_NOTIFICATIONS else null
        // Coarse is granted whenever fine is, so its state is location's.
        "location" -> Manifest.permission.ACCESS_COARSE_LOCATION
        else -> null
    }

    // What one dialog asks for: location asks for fine too, where the build has it, so the
    // player chooses precise or approximate (Android 12 and later ignore fine asked alone).
    private fun dialogFor(name: String, permission: String): List<String> =
        if (name == "location" && Manifest.permission.ACCESS_FINE_LOCATION in requested) {
            listOf(permission, Manifest.permission.ACCESS_FINE_LOCATION)
        } else {
            listOf(permission)
        }

    // What the player has granted: "granted", "denied", "prompt" (not asked yet, or may be
    // asked again) or "unavailable" (this install has no such thing).
    internal fun permission(name: String): String {
        if (name !in has()) return "unavailable"
        androidPermission(name)?.let { return platform.permission(it) }
        if (name != "notifications") return "granted"
        val enabled = context.getSystemService(NotificationManager::class.java).areNotificationsEnabled()
        return if (enabled) "granted" else "denied"
    }

    // Write then rename, so a crash mid-write cannot leave a truncated save.
    internal fun persist() {
        val tmp = File(file.path + ".tmp")
        try {
            tmp.writeText(
                // `owned` stays in the file's shape, always empty: ownership comes from the store
                // alone (Billing), never from a file a backup could restore (the 0.8.0 review).
                JSONObject().put("saves", saves).put("owned", JSONArray()).put("achievements", achievements)
                    .put("tasks", tasks).toString(),
            )
            if (!tmp.renameTo(file)) throw IOException("rename failed")
        } catch (e: IOException) {
            throw BridgeError("could not write the save file: ${e.message}")
        }
    }

    // --- the app's folder ----------------------------------------------------------------

    internal fun listing(): List<File> =
        (folder.listFiles() ?: emptyArray()).filter { it.isFile && plainName(it.name) != null }.sortedBy { it.name }

    private fun snapshot() = listing().associate { it.name to (it.length() to it.lastModified()) }

    // The app changed its folder itself: this is how it left it.
    internal fun ownChange() {
        picture = snapshot()
    }

    // The folder may have changed: tell the page if it no longer matches the last picture.
    fun noticeFiles() {
        val now = snapshot()
        if (now == picture) return
        picture = now
        if (declares("files")) emit("files.changed", JSONObject())
    }

    private fun named(method: String, args: JSONObject): File =
        File(folder, plainName(args.opt("name")) ?: throw BridgeError("$method: that is not a plain file name"))

    // Replaces the whole file or leaves the old one: written beside it, then renamed.
    internal fun writeFile(target: File, bytes: ByteArray) {
        folder.mkdirs()
        val tmp = File(folder, ".tmp-${UUID.randomUUID()}")
        try {
            tmp.writeBytes(bytes)
            if (!tmp.renameTo(target)) throw IOException("rename failed")
        } catch (e: IOException) {
            throw BridgeError("could not write \"${target.name}\": ${e.message}")
        } finally {
            tmp.delete()
        }
    }

    // --- the protocol --------------------------------------------------------------------

    // `fail` is for what turns out later not to be answerable; anything known at once throws.
    fun call(method: String, args: JSONObject, fail: (String) -> Unit = {}, answer: (JSONObject) -> Unit) {
        fun arg(name: String): String =
            args.opt(name) as? String ?: throw BridgeError("missing string argument \"$name\"")
        methodCapability[method]?.let {
            if (!declares(it)) throw BridgeError("$method: \"$it\" is not declared in config.capabilities")
        }
        when (method) {
            "info" -> {
                // With cloudSaves or deviceBackup the manifest turns on Auto Backup of the save
                // file: it comes back with a reinstall or a new phone, if the player has backups on.
                val said = JSONObject().put("target", "android").put("shell", "kotlin")
                    .put("durability", if (backedUp()) "backup" else "device")
                    .put("headless", headless)
                    .put("capabilities", JSONArray(has()))
                    .put("textScale", textScale())
                // The shell plays audio itself (Playback.kt): for a page with a window only.
                if (!headless) said.put("playback", "native")
                answer(said)
            }
            // Google Play Billing (src/billing), or no store (src/nobilling): Billing.kt.
            "products.owned" -> billing.owned { answer(JSONObject().put("owned", it)) }
            "products.restore" -> billing.restore({ answer(JSONObject().put("owned", it)) }, fail)
            "products.purchase" -> {
                val productId = arg("productId")
                // The account a purchase is for: a UUID (src/bridge.tjs ACCOUNT_TOKEN), checked
                // before anything else, store or no store.
                val account = args.opt("account")
                if (account != null && account != JSONObject.NULL &&
                    !(account is String && ACCOUNT_TOKEN.matches(account))
                ) throw BridgeError("products.purchase: account $account is not a UUID")
                billing.purchase(platform.purchaseActivity(), productId, account as? String, answer)
            }
            "products.proofs" -> billing.proofs({ answer(JSONObject().put("proofs", it)) }, fail)
            "products.prices" -> billing.prices { answer(JSONObject().put("prices", it)) }
            "products.manage" -> billing.managePage(arg("productId")) { page ->
                answer(JSONObject().put("opened", page != null && (Debug.unattended(context) || platform.open(page))))
            }
            "achievements.unlocked" -> answer(JSONObject().put("unlocked", achievements))
            "achievements.unlock" -> {
                val id = arg("achievementId")
                if ((0 until achievements.length()).none { achievements.opt(it) == id }) {
                    achievements.put(id)
                    persist()
                }
                answer(JSONObject().put("unlocked", achievements))
            }
            "store.get" -> answer(JSONObject().put("value", saves.opt(arg("key")) ?: JSONObject.NULL))
            "store.set" -> {
                saves.put(arg("key"), arg("value"))
                persist()
                answer(JSONObject())
            }
            "store.remove" -> {
                saves.remove(arg("key"))
                persist()
                answer(JSONObject())
            }
            "store.keys" -> answer(JSONObject().put("keys", JSONArray(saves.keys().asSequence().sorted().toList())))
            "splash.hide" -> {
                platform.hideSplash()
                answer(JSONObject())
            }
            "lifecycle.settled" -> answer(JSONObject())
            "awake.set" -> {
                val on = args.opt("on") as? Boolean ?: throw BridgeError("awake.set: \"on\" must be true or false")
                answer(JSONObject().put("on", platform.keepAwake(on)))
            }
            "links.open" -> {
                val link = arg("url")
                val list = capabilities.optJSONArray("openExternal") ?: JSONArray()
                val entries = (0 until list.length()).mapNotNull { list.opt(it) as? String }
                if (!allowedLink(link, entries)) throw BridgeError("links.open: \"$link\" is not an allowed link")
                if (!Debug.unattended(context) && !platform.open(link)) {
                    throw BridgeError("links.open: the system would not open \"$link\"")
                }
                answer(JSONObject())
            }
            "share.open" -> share(args, answer)
            // The link that launched the app, asked once: the page has it now.
            // Nothing here asks for what the page can play yet (Android Auto, #5798), and `has`
            // says so: accepted, and never asked.
            "library.set", "library.answer" -> answer(JSONObject())
            "library.asked" -> answer(JSONObject().put("ask", JSONObject.NULL))
            "appLinks.initial" -> {
                val link = launchLink
                launchLink = null
                answer(JSONObject().put("url", link ?: JSONObject.NULL))
            }
            // Files fetched straight to disk and served back at their own origin (Downloads.kt).
            "downloads.start" -> {
                val link = arg("url")
                val entries = networkEntries()
                val cleartext = capabilities.optBoolean("cleartextMedia", false)
                if (!allowedMediaLink(link, entries, cleartext)) {
                    throw BridgeError("downloads.start: \"$link\" is not an address the config's network (or cleartextMedia) allows")
                }
                val name = plainName(args.opt("name"))?.takeIf { Downloads.file(context, it) != null }
                    ?: throw BridgeError("downloads.start: that is not a plain file name")
                var bytes: LongArray? = null
                if (args.has("bytes") && !args.isNull("bytes")) {
                    val pair = args.optJSONArray("bytes")
                    val first = (pair?.opt(0) as? Number)?.toLong()
                    val last = (pair?.opt(1) as? Number)?.toLong()
                    if (pair == null || pair.length() != 2 || first == null || last == null || first < 0 || last < first) {
                        throw BridgeError("downloads.start: bytes is [first, last]")
                    }
                    bytes = longArrayOf(first, last)
                }
                if ("downloads" !in has()) return answer(JSONObject().put("status", "unavailable"))
                answer(JSONObject().put("status", Downloads.start(context, link, name, bytes, entries, cleartext)))
            }
            "downloads.list" -> answer(JSONObject().put("files", if ("downloads" in has()) Downloads.list(context) else JSONArray()))
            "downloads.remove" -> {
                val name = plainName(args.opt("name"))?.takeIf { Downloads.file(context, it) != null }
                    ?: throw BridgeError("downloads.remove: that is not a plain file name")
                Downloads.remove(context, name)
                answer(JSONObject())
            }
            "net.text" -> {
                val link = arg("url")
                val list = capabilities.optJSONArray("network") ?: JSONArray()
                val entries = (0 until list.length()).mapNotNull { list.opt(it) as? String }
                if (!link.startsWith("https://") || !allowedLink(link, entries)) {
                    throw BridgeError("net.text: \"$link\" is not an https address the config's network allows")
                }
                // Android allows no network on the main thread: read on another, answer on this.
                val have = args.opt("have") as? String
                Thread {
                    val result = readText(link, entries, have)
                    main.post { answer(result) }
                }.start()
            }
            "media.update" -> {
                if (arg("title").isEmpty() || args.opt("playing") !is Boolean) {
                    throw BridgeError("media.update: a title, and playing true or false")
                }
                // The shell fetches the artwork, so it is held to the config's network, as net.text is.
                if (args.has("artwork")) {
                    val link = args.opt("artwork") as? String ?: ""
                    if (!link.startsWith("https://") || !allowedLink(link, networkEntries())) {
                        throw BridgeError("media.update: artwork \"$link\" is not an https address the config's network allows")
                    }
                }
                answer(JSONObject().put("status", Media.update(context, args, networkEntries(), emit)))
            }
            "media.stop" -> {
                Media.stop(context)
                answer(JSONObject())
            }
            // The shell's own player (Playback.kt). A page with no window (a task) has none: the
            // windowed page's is the app's one.
            "playback.load", "playback.play", "playback.pause", "playback.seek", "playback.rate",
            "playback.volume", "playback.unload" -> {
                if (headless) return answer(JSONObject().put("status", "unavailable"))
                when (method) {
                    "playback.load" -> {
                        val src = arg("src")
                        val source = playbackSource(src)
                            ?: throw BridgeError("playback.load: \"$src\" is not an address the config's network (or cleartextMedia) allows, nor one of the app's own")
                        Playback.taken(args)
                        Playback.speech = capabilities.opt("backgroundAudio") == "speech"
                        Playback.load(context, src, source)
                        return answer(JSONObject().put("status", "loading"))
                    }
                    "playback.seek" -> {
                        val position = (args.opt("position") as? Number)?.toDouble()?.takeIf { it.isFinite() && it >= 0 }
                            ?: throw BridgeError("playback.seek: position is a number of seconds, 0 or more")
                        Playback.taken(args)
                        Playback.seek(position)
                    }
                    "playback.rate" -> {
                        val rate = (args.opt("rate") as? Number)?.toDouble()?.takeIf { it > 0 && it <= 4 }
                            ?: throw BridgeError("playback.rate: rate is the speed, more than 0 and at most 4")
                        Playback.taken(args)
                        Playback.setRate(rate)
                    }
                    "playback.volume" -> {
                        val volume = (args.opt("volume") as? Number)?.toDouble()?.takeIf { it >= 0 && it <= 1 }
                            ?: throw BridgeError("playback.volume: volume is from 0 to 1")
                        Playback.taken(args)
                        Playback.setVolume(volume)
                    }
                    "playback.play" -> {
                        Playback.taken(args)
                        Playback.play()
                    }
                    "playback.pause" -> {
                        Playback.taken(args)
                        Playback.pause()
                    }
                    else -> {
                        Playback.taken(args)
                        Playback.unload()
                    }
                }
                answer(JSONObject().put("status", "ok"))
            }
            "playback.state" ->
                answer(JSONObject().put("state", if (headless || !Playback.loaded) JSONObject.NULL else Playback.state()))
            "location.current" -> {
                if ("location" !in has()) return answer(JSONObject().put("fix", JSONObject.NULL))
                Location.current(context) { fix -> answer(JSONObject().put("fix", fix ?: JSONObject.NULL)) }
            }
            "location.watch" -> {
                val distance = (args.opt("distance") as? Number)?.toFloat()?.takeIf { it >= 0f }
                    ?: throw BridgeError("location.watch: distance is a number of metres, 0 or more")
                val background = capabilities.optJSONObject("location")?.optBoolean("background") == true
                val status = if ("location" in has()) Location.watch(context, distance, background) else "unavailable"
                answer(JSONObject().put("status", status))
            }
            "location.stop" -> {
                Location.stop(context)
                answer(JSONObject())
            }
            "location.fixes" -> answer(JSONObject().put("fixes", Location.take(context)))
            "tasks.schedule" -> {
                val every = (args.opt("every") as? Number)?.toLong()
                    ?: throw BridgeError("tasks.schedule: every is a number of ms")
                if (every < TaskJob.MIN_INTERVAL) throw BridgeError("tasks.schedule: every is at least 15 minutes")
                tasks.put("every", every)
                persist()
                answer(JSONObject().put("status", if (TaskJob.schedule(context, every, args.optBoolean("network"))) "background" else "foreground"))
            }
            "tasks.cancel" -> {
                tasks.put("every", JSONObject.NULL)
                persist()
                TaskJob.cancel(context)
                answer(JSONObject())
            }
            "tasks.info" -> answer(
                JSONObject().put("every", taskEvery() ?: JSONObject.NULL).put("lastRun", taskLastRun() ?: JSONObject.NULL),
            )
            "tasks.due" -> {
                val deadline = due
                due = null
                answer(
                    if (deadline == null) JSONObject().put("due", false).put("deadline", JSONObject.NULL)
                    else JSONObject().put("due", true).put("deadline", deadline),
                )
            }
            "tasks.done" -> {
                due = null
                tasks.put("lastRun", System.currentTimeMillis())
                persist()
                val tell = whenDone
                whenDone = null
                tell?.invoke(args.optBoolean("ok", true))
                answer(JSONObject())
            }
            "reviews.request" -> when {
                "reviews" !in has() -> answer(JSONObject().put("status", "unavailable"))
                // Unattended, nobody would see the card: the shell answers as Play would.
                Debug.unattended(context) -> answer(JSONObject().put("status", "requested"))
                else -> platform.requestReview { asked ->
                    answer(JSONObject().put("status", if (asked) "requested" else "unavailable"))
                }
            }
            "reviews.open" -> {
                val opened = "reviews" in has() &&
                    (Debug.unattended(context) || platform.open("market://details?id=${context.packageName}"))
                answer(JSONObject().put("opened", opened))
            }
            "permissions.settings" -> {
                val name = arg("name")
                if (name !in permissionNames) throw BridgeError("$method: \"$name\" is not a permission")
                if (!declares(name)) throw BridgeError("$method: \"$name\" is not declared in config.capabilities")
                // Where the player can change what stands in the way: location switched off for
                // the whole device is not the app's to grant.
                val page = when {
                    name == "location" && !Location.switchedOn(context) -> "location"
                    name == "notifications" -> "notifications"
                    else -> "app"
                }
                val opened = name in has() && (Debug.unattended(context) || platform.openSettings(page))
                answer(JSONObject().put("opened", opened))
            }
            "permissions.query", "permissions.request" -> {
                val name = arg("name")
                if (name !in permissionNames) throw BridgeError("$method: \"$name\" is not a permission")
                if (!declares(name)) throw BridgeError("$method: \"$name\" is not declared in config.capabilities")
                val state = { answer(JSONObject().put("state", permission(name))) }
                val dialog = androidPermission(name)
                // Asks the player if the system still would, except in a run with nobody there
                // to answer. The answer comes when the dialog closes; other calls go on meanwhile.
                val ask = method == "permissions.request" && dialog != null && permission(name) == "prompt"
                if (ask && !Debug.unattended(context)) platform.ask(dialogFor(name, dialog!!), state) else state()
            }
            "notifications.schedule" -> {
                val id = arg("id")
                val title = arg("title")
                val at = (args.opt("at") as? Number)?.toLong()
                    ?: throw BridgeError("notifications.schedule: \"at\" must be a time in ms")
                if (id.isEmpty()) throw BridgeError("notifications.schedule: \"id\" must not be empty")
                // Not allowed is an answer, never an error: the game carries on without it.
                val status = when (permission("notifications")) {
                    "granted" -> "scheduled".also { Notices.schedule(context, id, title, args.opt("body") as? String ?: "", at) }
                    "unavailable" -> "unavailable"
                    else -> "denied"
                }
                answer(JSONObject().put("status", status))
            }
            "notifications.cancel" -> {
                Notices.cancel(context, arg("id"))
                answer(JSONObject())
            }
            "notifications.pending" -> answer(JSONObject().put("ids", JSONArray(Notices.pending(context))))
            "notifications.opened" -> answer(JSONObject().put("ids", JSONArray(Notices.takeOpened())))
            "files.info" -> answer(JSONObject().put("kind", "private").put("visible", false).put("synced", false))
            "files.list" -> answer(
                JSONObject().put(
                    "files",
                    JSONArray(listing().map { JSONObject().put("name", it.name).put("size", it.length()).put("modified", it.lastModified()) }),
                )
            )
            "files.read" -> {
                val target = named(method, args)
                val bytes = if (target.isFile) target.readBytes() else null
                answer(JSONObject().put("base64", bytes?.let { Base64.encodeToString(it, Base64.NO_WRAP) } ?: JSONObject.NULL))
            }
            "files.write" -> {
                val target = named(method, args)
                val bytes = base64(args.opt("base64")) ?: throw BridgeError("files.write: \"${target.name}\" is not base64")
                writeFile(target, bytes)
                ownChange()
                answer(JSONObject())
            }
            "files.remove" -> {
                val target = named(method, args)
                if (target.isFile && !target.delete()) throw BridgeError("files.remove: could not remove \"${target.name}\"")
                ownChange()
                answer(JSONObject())
            }
            "settings.values" -> {
                val values = JSONObject()
                for ((key, json) in storedSettings()) {
                    try {
                        values.put(key, JSONArray(json).get(0))
                    } catch (e: Exception) {
                        // Not ours to read: left out, so the page reads the default.
                    }
                }
                val show = settingsShowPending
                settingsShowPending = false
                answer(JSONObject().put("values", values).put("show", show))
            }
            "settings.set" -> {
                val key = args.opt("key") as? String ?: throw BridgeError("missing string argument \"key\"")
                val kind = settingKinds()[key] ?: throw BridgeError("settings.set: \"$key\" is not a declared setting")
                val value = args.opt("value")
                val fits = when (kind) {
                    "toggle" -> value is Boolean
                    "number" -> value is Number
                    "choice" -> value is String || value is Number
                    else -> value is String
                }
                if (!fits) throw BridgeError("settings.set: that is the wrong kind of value for \"$key\"")
                val json = JSONArray().put(value).toString()
                // What the page will be told it changed: nothing, since it made the change.
                settingsSeen = storedSettings() + (key to json)
                settingsStore.edit().putString(key, json).commit()
                answer(JSONObject())
            }
            // debug.* exists only in the debug build's Debug (src/debug); the release one has none.
            else -> if (!Debug.call(this, method, args, answer)) throw BridgeError("unknown method \"$method\"")
        }
    }

    // Checks what the page wants shared, writes its files where the sheet can read them, and
    // presents the sheet. Unattended, it stops after the checks.
    private fun share(args: JSONObject, answer: (JSONObject) -> Unit) {
        var text = (args.opt("text") as? String).orEmpty()
        (args.opt("url") as? String)?.let { link ->
            if (!link.startsWith("https://")) throw BridgeError("share.open: url must be an https link (got \"$link\")")
            // Android has no field for a link: it goes at the end of the text.
            text = if (text.isEmpty()) link else "$text\n$link"
        }
        val files = mutableListOf<Triple<String, String, ByteArray>>()
        val list = args.optJSONArray("files") ?: JSONArray()
        for (i in 0 until list.length()) {
            val entry = list.optJSONObject(i) ?: throw BridgeError("share.open: a file is { name, type, base64 }")
            val name = plainName(entry.opt("name"))
                ?: throw BridgeError("share.open: a file name must be a plain name, not a path")
            val bytes = base64(entry.opt("base64")) ?: throw BridgeError("share.open: file \"$name\" is not base64")
            files.add(Triple(name, entry.opt("type") as? String ?: "", bytes))
        }
        if (text.isEmpty() && files.isEmpty()) throw BridgeError("share.open: nothing to share")
        if (Debug.unattended(context)) return answer(JSONObject().put("status", "cancelled"))
        val written = try {
            // A fresh folder per share, so a name cannot land on anything that exists.
            val fresh = File(File(context.cacheDir, "share"), UUID.randomUUID().toString())
            if (files.isNotEmpty()) fresh.mkdirs()
            files.map { (name, type, bytes) -> File(fresh, name).also { it.writeBytes(bytes) } to type }
        } catch (e: IOException) {
            throw BridgeError("share.open: could not write the files to share: ${e.message}")
        }
        platform.share(args.opt("title") as? String, text, written) { status ->
            answer(JSONObject().put("status", status))
        }
    }
}
