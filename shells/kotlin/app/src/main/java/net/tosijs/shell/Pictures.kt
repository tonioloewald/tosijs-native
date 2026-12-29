// Pictures the shell fetches for the system to draw: Now Playing's artwork (Media.kt). Held to the
// rules of the Swift shell's Pictures.swift: an https address the config's network allows and every
// redirect on the way (openChecked), at most 10 MB read as it arrives and 5000 by 5000 pixels once
// open, of a kind hosts send, and 20 seconds in all. Each is fetched once and kept on disk, made small;
// one that fails isn't asked for again for a while. Until 0.11.2 any redirect was followed and any size
// read, so a picture's host could end the app that played it (#5153).

package net.tosijs.shell

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.ThreadFactory
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference

internal const val PICTURE_LIMIT = 10 * 1024 * 1024
// A few hundred kilobytes can say they are 12000 pixels square, and take 550 MB to open.
internal const val PIXEL_LIMIT = 5000L * 5000L
internal const val PICTURE_TIME = 20_000L
/** Fetched at the same time, at most: a slow host is not the only one asked. */
private const val TOGETHER = 4
/** The longest side one is kept at: the session's metadata crosses processes, where a big bitmap is refused. */
internal const val KEPT_SIDE = 512
/** Older than this, a kept one is drawn, and fetched again behind it: a cover may change and keep its address. */
internal const val PICTURE_FRESH = 30L * 24 * 60 * 60 * 1000
/** How long until it is asked for again: one that came and can't be opened won't be any better soon. */
internal const val REFUSED_FOR = 24L * 60 * 60 * 1000
internal const val FAILED_FOR = 5L * 60 * 1000

/**
 * The kinds opened, by Android's own names for them: the Swift shell's list. The system opens others, a
 * camera's raw file among them, whose stated size says little of what opening it takes.
 */
internal val PICTURE_KINDS = setOf(
    "image/jpeg", "image/png", "image/webp", "image/gif", "image/heif", "image/avif", "image/x-ico", "image/bmp",
)

/** Whether a picture may be opened, by what its header says: a kind above, of a stated size, and not too many pixels. */
internal fun mayOpen(kind: String?, width: Int, height: Int): Boolean =
    kind in PICTURE_KINDS && width > 0 && height > 0 && width.toLong() * height <= PIXEL_LIMIT

/** How many of its pixels to step over as it is opened, so that it is no larger than it has to be to be made `side`. */
internal fun stepFor(width: Int, height: Int, side: Int): Int {
    var step = 1
    while (maxOf(width, height) / (step * 2) >= side) step *= 2
    return step
}

/** What a stream holds, or null once it is longer than `limit`. Throws once `late` says so. */
internal fun readCapped(stream: InputStream, limit: Int, late: () -> Boolean = { false }): ByteArray? {
    val bytes = ByteArrayOutputStream()
    val chunk = ByteArray(64 * 1024)
    while (true) {
        val read = stream.read(chunk)
        // Before the end is believed: a connection closed for being late can look like one that ended.
        if (late()) throw IOException("it took too long")
        if (read < 0) return bytes.toByteArray()
        if (bytes.size() + read > limit) return null
        bytes.write(chunk, 0, read)
    }
}

/** Pictures on disk, in the app's cache (the system may take them back), each in a file named by its address. */
internal class PictureFolder(private val folder: File, private val limit: Long = 60L * 1024 * 1024) {
    private fun file(link: String): File =
        File(folder, MessageDigest.getInstance("SHA-256").digest(link.toByteArray()).joinToString("") { "%02x".format(it) })

    /** The picture kept for an address, and when it was. */
    fun read(link: String): Pair<ByteArray, Long>? {
        val file = file(link)
        val bytes = runCatching { file.readBytes() }.getOrNull()?.takeIf { it.isNotEmpty() } ?: return null
        return bytes to file.lastModified()
    }

    /** Kept, whole or not at all, and the longest kept let go once there is more than the limit. */
    fun write(link: String, bytes: ByteArray) {
        runCatching {
            folder.mkdirs()
            val file = file(link)
            val making = File(folder, file.name + ".new")
            making.writeBytes(bytes)
            if (!making.renameTo(file)) making.delete()
            val all = folder.listFiles().orEmpty().sortedBy { it.lastModified() }
            var total = all.sumOf { it.length() }
            for (old in all) {
                if (total <= limit) break
                total -= old.length()
                old.delete()
            }
        }
    }
}

private fun threads(name: String) = ThreadFactory { run -> Thread(run, name).apply { isDaemon = true } }

// Closes what takes too long; as many as are fetched, since closing one can itself have to wait.
private val closer = Executors.newScheduledThreadPool(TOGETHER, threads("pictures-late"))

/**
 * What a picture's host sent: null if it didn't come within `time`, however it was slow, and empty if there
 * is more of it than the limit (as there will be the next time). Blocking.
 */
internal fun fetchPicture(link: String, entries: List<String>, time: Long = PICTURE_TIME): ByteArray? {
    val late = AtomicBoolean()
    val open = AtomicReference<HttpURLConnection?>()
    // A connection's own limits are on one silence, so a host that sends its headers a byte a second never
    // meets them. Closed again each second: one still connecting can't be.
    val closing = closer.scheduleWithFixedDelay({ late.set(true); open.get()?.disconnect() }, time, 1000, TimeUnit.MILLISECONDS)
    return try {
        // No plain http, whatever the config says of media.
        val (connection, code) = openChecked(link, entries, false, null, time.toInt(), opened = {
            open.set(it)
            if (late.get()) throw IOException("it took too long")
        }) ?: return null
        when {
            code != 200 -> null
            connection.contentLengthLong > PICTURE_LIMIT -> ByteArray(0)
            else -> connection.inputStream.use { readCapped(it, PICTURE_LIMIT, late::get) } ?: ByteArray(0)
        }
    } catch (e: IOException) {
        null
    } finally {
        closing.cancel(false)
        open.get()?.disconnect()
    }
}

/**
 * Pictures by their address: kept, or fetched and made small. `fetch` answers null for one that didn't
 * come, and `shrink` null for one that may not be opened.
 */
internal class PictureStore(
    private val folder: PictureFolder,
    private val fetch: (String, List<String>) -> ByteArray?,
    private val shrink: (ByteArray) -> ByteArray?,
    private val now: () -> Long = System::currentTimeMillis,
) {
    private val refusedUntil = ConcurrentHashMap<String, Long>()
    // One that is kept waits for no host: those are read on a thread of their own.
    private val reading = Executors.newSingleThreadExecutor(threads("pictures"))
    private val fetching = Executors.newFixedThreadPool(TOGETHER, threads("pictures-fetch"))

    /** `get`, answered on another thread. `wanted`: whether it still is, by the time it is its turn. */
    fun ask(link: String, entries: List<String>, wanted: () -> Boolean, then: (ByteArray?) -> Unit) = reading.execute {
        if (!wanted()) return@execute
        val kept = kept(link, entries)
        if (kept != null) then(kept)
        fetching.execute {
            if (kept != null) runCatching { freshen(link, entries) }
            else if (wanted()) then(runCatching { get(link, entries) }.getOrNull())
        }
    }

    fun get(link: String, entries: List<String>): ByteArray? = kept(link, entries) ?: fetched(link, entries)

    // What the config no longer allows isn't drawn either.
    private fun kept(link: String, entries: List<String>): ByteArray? =
        if (allowedMediaLink(link, entries, false)) folder.read(link)?.first else null

    /** Fetches a picture kept long ago again, for next time. */
    fun freshen(link: String, entries: List<String>) {
        val made = folder.read(link)?.second ?: return
        if (now() - made > PICTURE_FRESH) fetched(link, entries)
    }

    private fun fetched(link: String, entries: List<String>): ByteArray? {
        if (!allowedMediaLink(link, entries, false) || (refusedUntil[link] ?: 0) > now()) return null
        val came = fetch(link, entries)
        // Opened one at a time, for the memory it takes.
        val small = synchronized(this) { came?.let(shrink)?.also { folder.write(link, it) } }
        if (small == null) refusedUntil[link] = now() + if (came != null) REFUSED_FOR else FAILED_FOR
        return small
    }
}

internal object Pictures {
    private var store: PictureStore? = null

    @Synchronized private fun store(context: Context): PictureStore =
        store ?: PictureStore(PictureFolder(File(context.applicationContext.cacheDir, "tosijs-pictures")), ::fetchPicture, ::shrink).also { store = it }

    /**
     * The picture at an address, small, or null where it may not be fetched, didn't come, or isn't one.
     * Answered off the main thread. `wanted`: whether it still is, by the time it is its turn.
     */
    fun get(context: Context, link: String, entries: List<String>, wanted: () -> Boolean, then: (Bitmap?) -> Unit) =
        store(context).ask(link, entries, wanted) { bytes ->
            then(runCatching { bytes?.let { BitmapFactory.decodeByteArray(it, 0, it.size) } }.getOrNull())
        }

    // The one place that opens what a host sent: everything else opens what this made.
    private fun shrink(bytes: ByteArray): ByteArray? = if (bytes.isEmpty()) null else try {
        val said = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, said)
        if (!mayOpen(said.outMimeType, said.outWidth, said.outHeight)) null else {
            val step = BitmapFactory.Options().apply { inSampleSize = stepFor(said.outWidth, said.outHeight, KEPT_SIDE) }
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size, step)?.let { open ->
                val scale = minOf(1f, KEPT_SIDE.toFloat() / maxOf(open.width, open.height))
                val small = if (scale == 1f) open else Bitmap.createScaledBitmap(
                    open, maxOf(1, (open.width * scale).toInt()), maxOf(1, (open.height * scale).toInt()), true,
                )
                val made = ByteArrayOutputStream()
                // A PNG where it can be seen through.
                val kind = if (small.hasAlpha()) Bitmap.CompressFormat.PNG else Bitmap.CompressFormat.JPEG
                if (small.compress(kind, 85, made)) made.toByteArray() else null
            }
        }
    } catch (e: OutOfMemoryError) {
        null
    }
}
