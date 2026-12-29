// Downloads (the `downloads` capability) on Android: files the shell fetches straight to disk, in
// the app's private files (filesDir/tosijs-downloads), not its cache, which Android empties when
// space runs short: what was kept for offline would be gone when it was needed. Never backed up:
// every backup rule names what it includes (the save file; with deviceBackup also the files folder
// and the settings), and with neither cloudSaves nor deviceBackup nothing goes (res/xml). The shell's own player (Playback.kt) plays one from the file; the page reads one at
// its own address (`src`), served by Page.kt with byte ranges, at an origin of its own.
//
// The same contract as the Swift shell's Downloads.swift: held to the config's `network` (plain
// http too with cleartextMedia, allowedMediaLink), every redirect checked before it is followed;
// a byte range when asked (`bytes: [first, last]`), the whole file's size from the Content-Range;
// a sidecar per file (<name>.download.json) with its type, total, whether it is a range, and
// where it came from; and a `downloads` event at each end.

package net.tosijs.shell

import android.content.Context
import android.net.Uri
import android.os.Handler
import android.os.Looper
import java.io.File
import java.io.IOException
import org.json.JSONArray
import org.json.JSONObject

// Where downloads are served: an origin of their own, never the page's, so what another host
// sent is never the app (a download served as HTML and navigated to would have the bridge). A
// host under .invalid, which never resolves anywhere (RFC 6761): the web view's requests for it
// are answered here (Page.kt) and nowhere else. The page's policy lists it for media, images and
// fetch only (DOWNLOADS_ORIGINS in src/config.tjs).
internal const val DOWNLOADS_HOST = "downloads.tosijs.invalid"
internal const val DOWNLOADS_ORIGIN = "https://$DOWNLOADS_HOST"

object Downloads {
    internal const val SIDECAR = ".download.json"
    private val main = Handler(Looper.getMainLooper())

    // Each download running, by name: removed while running, it is cancelled.
    private class Running(@Volatile var cancelled: Boolean = false)
    private val running = mutableMapOf<String, Running>()

    // The page to tell when a download ends (the windowed page's shell sets it).
    var emit: ((String, JSONObject) -> Unit)? = null

    fun folder(context: Context): File = File(context.filesDir, "tosijs-downloads").apply { mkdirs() }

    // The file a name stands for, if it is a plain name (no path, no leading dot) and no sidecar.
    fun file(context: Context, name: Any?): File? =
        plainName(name)?.takeIf { !it.endsWith(SIDECAR) }?.let { File(folder(context), it) }

    // Where the page reads it.
    fun src(name: String): String = "$DOWNLOADS_ORIGIN/${Uri.encode(name)}"

    // The name a served address stands for, or null if it is not one of ours.
    fun nameOf(address: Uri): String? =
        if (address.scheme == "https" && address.host == DOWNLOADS_HOST && address.port == -1) {
            address.path?.removePrefix("/")?.takeIf { it.isNotEmpty() && !it.contains('/') }
        } else {
            null
        }

    /** What the sidecar says of a kept file: { type, total, ranged, url }. */
    fun meta(context: Context, name: String): JSONObject = try {
        JSONObject(File(folder(context), name + SIDECAR).readText())
    } catch (e: Exception) {
        JSONObject()
    }

    /**
     * The type a download is served as: audio, video or an image (not SVG, which can hold
     * script), as its host said or its name's extension says; anything else is opaque bytes.
     * The same rule as servedType in Downloads.swift.
     */
    fun servedType(said: String?, name: String): String {
        val byName = MEDIA_TYPES[name.substringAfterLast('.', "").lowercase()]
        for (candidate in listOf(said, byName)) {
            val type = candidate?.lowercase()?.substringBefore(';')?.trim() ?: continue
            if (type.isEmpty() || type.contains("octet-stream")) continue
            if (type.startsWith("audio/") || type.startsWith("video/")) return type
            if (type.startsWith("image/") && !type.contains("svg")) return type
        }
        return "application/octet-stream"
    }

    fun describe(context: Context, name: String, size: Long): JSONObject {
        val meta = meta(context, name)
        return JSONObject().put("name", name).put("size", size)
            .put("total", if (meta.has("total")) meta.optLong("total") else size)
            .put("ranged", meta.optBoolean("ranged", false))
            .put("type", meta.optString("type", ""))
            .put("src", src(name))
    }

    fun start(context: Context, link: String, name: String, bytes: LongArray?, entries: List<String>, cleartext: Boolean): String {
        if (running.containsKey(name)) return "started"
        val job = Running()
        running[name] = job
        val app = context.applicationContext
        Thread {
            val result = fetch(app, link, name, bytes, entries, cleartext, job)
            main.post {
                if (running[name] === job) running.remove(name)
                emit?.invoke("downloads", result)
            }
        }.start()
        return "started"
    }

    fun list(context: Context): JSONArray {
        val names = folder(context).list()?.sorted() ?: emptyList()
        return JSONArray(
            names.mapNotNull { name ->
                val file = file(context, name)?.takeIf { it.isFile && !running.containsKey(name) } ?: return@mapNotNull null
                describe(context, name, file.length())
            },
        )
    }

    fun remove(context: Context, name: String) {
        running.remove(name)?.cancelled = true
        file(context, name)?.delete()
        File(folder(context), name + SIDECAR).delete()
    }

    // Removes everything the suite kept (debug.reset): only its own names.
    internal fun removeContractFiles(context: Context) {
        folder(context).list()?.filter { it.startsWith("contract") }?.forEach { File(folder(context), it).delete() }
    }

    // The whole size from a Content-Range ("bytes 0-99/1234"), if it says.
    internal fun total(range: String?): Long? = range?.substringAfterLast('/', "")?.trim()?.toLongOrNull()

    /** Fetches one download, blocking: call it off the main thread. Answers its `downloads` event. */
    private fun fetch(
        context: Context,
        link: String,
        name: String,
        bytes: LongArray?,
        entries: List<String>,
        cleartext: Boolean,
        job: Running,
    ): JSONObject {
        fun failed(reason: String) = JSONObject().put("name", name).put("status", "failed").put("reason", reason)
        fun cancelled() = JSONObject().put("name", name).put("status", "cancelled")
        val dest = file(context, name) ?: return failed("that is not a plain file name")
        if (!allowedMediaLink(link, entries, cleartext)) {
            return failed("$link is not an address the config's network (or cleartextMedia) allows")
        }
        val temp = File(folder(context), ".part-${java.util.UUID.randomUUID()}")
        return try {
            // Every redirect checked before it is followed: nothing from a host the network
            // forbids is fetched, let alone written to disk.
            // Whether it came, at its address or any hop, over plain HTTP (cleartextMedia): served to
            // the page as media only, never readable (Page.serveDownload).
            var plain = false
            val (connection, code) = openChecked(link, entries, cleartext, bytes?.let { "bytes=${it[0]}-${it[1]}" }) {
                if (it.startsWith("http://")) plain = true
            } ?: return failed("it redirected to a host the network does not allow")
            try {
                if (code !in 200..299) return failed("its host answered $code")
                val ranged = code == 206
                connection.inputStream.use { input ->
                    temp.outputStream().use { output ->
                        val chunk = ByteArray(64 * 1024)
                        while (true) {
                            if (job.cancelled) return cancelled()
                            val read = input.read(chunk)
                            if (read < 0) break
                            output.write(chunk, 0, read)
                        }
                    }
                }
                if (job.cancelled) return cancelled()
                dest.delete()
                if (!temp.renameTo(dest)) throw IOException("could not move it into place")
                val size = dest.length()
                val total = if (ranged) total(connection.getHeaderField("Content-Range")) ?: size else size
                val type = connection.contentType?.substringBefore(';')?.trim() ?: ""
                File(folder(context), name + SIDECAR).writeText(
                    JSONObject().put("type", type).put("total", total).put("ranged", ranged).put("url", link)
                        .put("plain", plain).toString(),
                )
                describe(context, name, size).put("status", "done")
            } finally {
                connection.disconnect()
            }
        } catch (e: Exception) {
            if (job.cancelled) cancelled() else failed(e.message ?: e.javaClass.simpleName)
        } finally {
            temp.delete()
        }
    }
}

/*
  Opens an address the network allows, following each redirect only after checking it
  (allowedMediaLink: https the network allows, plain http too with cleartextMedia): the
  connection and its status, or null if a hop went somewhere the network does not allow.
  Blocking. `range` is a Range header to send. Shared by downloads, the shell's player, and Pictures.kt.
*/
internal fun openChecked(
    link: String,
    entries: List<String>,
    cleartext: Boolean,
    range: String?,
    // How long a silence may be.
    patience: Int = 60_000,
    // Given each connection before it is asked for anything, to close if it takes too long (Pictures.kt).
    opened: (java.net.HttpURLConnection) -> Unit = {},
    // Told each address it asks, the first and every redirect's (a download notes a plain one).
    onHop: (String) -> Unit = {},
): Pair<java.net.HttpURLConnection, Int>? {
    var current = link
    var hops = 0
    while (true) {
        onHop(current)
        val connection = java.net.URL(current).openConnection() as java.net.HttpURLConnection
        connection.connectTimeout = minOf(30_000, patience)
        connection.readTimeout = patience
        connection.instanceFollowRedirects = false
        connection.useCaches = false
        if (range != null) connection.setRequestProperty("Range", range)
        opened(connection)
        val code = connection.responseCode
        if (code !in 300..399) return connection to code
        val location = connection.getHeaderField("Location")
        connection.disconnect()
        val next = location?.let { runCatching { java.net.URL(java.net.URL(current), it).toString() }.getOrNull() } ?: return null
        if (!allowedMediaLink(next, entries, cleartext)) return null
        current = next
        if (++hops > 10) throw IOException("it redirected more than 10 times")
    }
}
