// What Now Playing's artwork is fetched and kept by (Pictures.kt), with no device: `bun run test:android`.
// Opening a picture is the system's, so what its header says stands in for it here.

package net.tosijs.shell

import java.io.ByteArrayInputStream
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.util.concurrent.CountDownLatch
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

private const val LINK = "https://pictures.example/a.png"
private val EVERYWHERE = listOf("https://")

class PicturesTest {
    private val folder = File.createTempFile("pictures", "").also { it.delete() }

    @After fun clear() {
        folder.deleteRecursively()
        open.forEach { it.close() }
    }

    @Test fun `a body is read whole up to the limit, and no further`() {
        assertEquals(1000, readCapped(ByteArrayInputStream(ByteArray(1000)), 1000)!!.size)
        assertNull(readCapped(ByteArrayInputStream(ByteArray(1001)), 1000))
        // One with no end, as a hostile host's: not read past the limit.
        var given = 0L
        val endless = object : InputStream() {
            override fun read() = 0
            override fun read(into: ByteArray, from: Int, most: Int): Int { given += most; return most }
        }
        assertNull(readCapped(endless, PICTURE_LIMIT))
        assertTrue(given <= PICTURE_LIMIT + 64 * 1024)
    }

    @Test fun `one that trickles is let go when its time is up`() {
        var turns = 0
        val slow = object : InputStream() {
            override fun read() = 0
            override fun read(into: ByteArray, from: Int, most: Int): Int { turns += 1; return 1 }
        }
        assertThrows(IOException::class.java) { readCapped(slow, PICTURE_LIMIT) { turns > 5 } }
        assertEquals(6, turns)
        // Closed for being late, its end isn't a picture's.
        assertThrows(IOException::class.java) { readCapped(ByteArrayInputStream(ByteArray(10)), PICTURE_LIMIT) { true } }
    }

    // A host on this machine, saying `answer` to whatever asks, and what it was asked for.
    private inner class Server(private val answer: (String, OutputStream) -> Unit) {
        private val socket = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1")).also { open += it }
        val asked = CopyOnWriteArrayList<String>()
        fun link(path: String) = "http://127.0.0.1:${socket.localPort}/$path"

        init {
            thread(isDaemon = true) {
                while (!socket.isClosed) {
                    val peer = runCatching { socket.accept() }.getOrNull() ?: break
                    thread(isDaemon = true) {
                        runCatching {
                            peer.use {
                                val lines = it.getInputStream().bufferedReader()
                                val path = lines.readLine().split(' ')[1].removePrefix("/")
                                while (lines.readLine().isNotEmpty()) Unit
                                asked += path
                                answer(path, it.getOutputStream())
                            }
                        }
                    }
                }
            }
        }
    }

    private val open = mutableListOf<ServerSocket>()

    private fun OutputStream.say(text: String) { write(text.toByteArray()); flush() }

    // What never ends, a byte at a time: each well inside any limit on one silence.
    private fun OutputStream.trickle(text: String) { while (true) { say(text); Thread.sleep(50) } }

    @Test(timeout = 60_000) fun `however a host is slow, it is let go when the time is up`() {
        val slow = Server { path, out ->
            when (path) {
                "headers" -> { out.say("HTTP/1.1 200 OK\r\nX-Slow: "); out.trickle("a") }
                "continue" -> out.trickle("HTTP/1.1 100 Continue\r\n\r\n")
                "body" -> { out.say("HTTP/1.1 200 OK\r\nContent-Length: 100000\r\n\r\n"); out.trickle("a") }
                "endless" -> { out.say("HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n"); out.trickle("a") }
                "silent" -> Thread.sleep(60_000)
                else -> out.say("HTTP/1.1 200 OK\r\nContent-Length: 7\r\n\r\nPicture")
            }
        }
        assertArrayEquals("Picture".toByteArray(), fetchPicture(slow.link("good"), EVERYWHERE, 1000))
        for (path in listOf("headers", "continue", "body", "endless", "silent")) {
            val start = System.nanoTime()
            assertNull(path, fetchPicture(slow.link(path), EVERYWHERE, 1000))
            val took = (System.nanoTime() - start) / 1_000_000
            assertTrue("$path took $took ms", took in 900..4000)
        }
    }

    @Test(timeout = 60_000) fun `one larger than the limit is empty, which is no picture, and none of it is kept`() {
        val large = Server { path, out ->
            out.say(if (path == "said") "HTTP/1.1 200 OK\r\nContent-Length: ${PICTURE_LIMIT + 1}\r\n\r\n" else "HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n")
            val some = ByteArray(1024 * 1024)
            while (true) out.write(some)
        }
        assertEquals(0, fetchPicture(large.link("said"), EVERYWHERE)!!.size)
        assertEquals(0, fetchPicture(large.link("unsaid"), EVERYWHERE)!!.size)
    }

    // #5153: until 0.12.0 any redirect was followed. What is asked of a link's own host is the caller's to check.
    @Test fun `a redirect to where the network doesn't allow is not followed`() {
        val elsewhere = Server { _, out -> out.say("HTTP/1.1 200 OK\r\nContent-Length: 7\r\n\r\nPicture") }
        val host = Server { path, out ->
            val to = when (path) {
                "http" -> elsewhere.link("secret")
                "host" -> "https://elsewhere.example/secret"
                "file" -> "file:///etc/hosts"
                else -> "/again"
            }
            out.say("HTTP/1.1 302 Found\r\nLocation: $to\r\nContent-Length: 0\r\n\r\n")
        }
        val only = listOf("https://pictures.example/")
        for (path in listOf("http", "host", "file", "relative")) assertNull(path, fetchPicture(host.link(path), only))
        assertEquals(listOf("http", "host", "file", "relative"), host.asked.toList())
        assertEquals(emptyList<String>(), elsewhere.asked.toList())
        // The same server, where plain http is allowed: it is the rule that stopped it.
        assertEquals(200, openChecked(host.link("http"), EVERYWHERE, true, null)!!.second)
        assertEquals(listOf("secret"), elsewhere.asked.toList())
    }

    @Test(timeout = 60_000) fun `one kept waits for no host, and one slow host holds up no other`() {
        PictureFolder(folder).write("https://pictures.example/kept", "Pi".toByteArray())
        val hang = CountDownLatch(1)
        val store = PictureStore(PictureFolder(folder), fetch = { link, _ ->
            if (link.endsWith("slow")) hang.await()
            "Picture".toByteArray()
        }, shrink = { it.copyOf(2) })
        val came = CopyOnWriteArrayList<String>()
        val both = CountDownLatch(2)
        store.ask("https://pictures.example/slow", EVERYWHERE, { true }) { came += "slow" }
        store.ask("https://pictures.example/kept", EVERYWHERE, { true }) { came += "kept"; both.countDown() }
        store.ask("https://pictures.example/good", EVERYWHERE, { true }) { came += "good"; both.countDown() }
        assertTrue(both.await(5, TimeUnit.SECONDS))
        assertEquals(setOf("kept", "good"), came.toSet())
        hang.countDown()
    }

    @Test fun `only a picture of a stated size that fits in memory is opened`() {
        assertTrue(mayOpen("image/png", 3000, 3000))
        assertTrue(mayOpen("image/jpeg", 5000, 5000))
        assertFalse(mayOpen("image/png", 12000, 12000))
        assertFalse(mayOpen("image/png", 5001, 5000))
        // Past what an Int holds.
        assertFalse(mayOpen("image/png", 65536, 65536))
        assertFalse(mayOpen("image/png", -1, -1))
        assertFalse(mayOpen(null, 100, 100))
        assertFalse(mayOpen("application/pdf", 100, 100))
        // What a system opens beside what hosts send: a camera's raw file.
        assertFalse(mayOpen("image/x-adobe-dng", 100, 100))
        for (kind in listOf("webp", "gif", "heif", "avif", "x-ico", "bmp")) assertTrue(kind, mayOpen("image/$kind", 100, 100))
    }

    @Test fun `it is opened no larger than it has to be, and never smaller than it is kept`() {
        for ((side, step) in listOf(100 to 1, 512 to 1, 1023 to 1, 1024 to 2, 3000 to 4, 5000 to 8)) {
            assertEquals("$side", step, stepFor(side, side / 2, KEPT_SIDE))
            if (side >= KEPT_SIDE) assertTrue(side / step >= KEPT_SIDE)
        }
    }

    // A host, and how often it was asked; a "picture" is what starts with P, and small is its first two bytes.
    private inner class Host(var answers: ByteArray?) {
        var asked = 0
        var time = System.currentTimeMillis()
        val store = PictureStore(
            PictureFolder(folder),
            fetch = { _, _ -> asked += 1; answers },
            shrink = { if (it.firstOrNull() == 'P'.code.toByte()) it.copyOf(2) else null },
            now = { time },
        )
    }

    @Test fun `each is fetched once, and kept small, on disk`() {
        val host = Host("Picture".toByteArray())
        assertArrayEquals("Pi".toByteArray(), host.store.get(LINK, EVERYWHERE))
        assertArrayEquals("Pi".toByteArray(), host.store.get(LINK, EVERYWHERE))
        assertEquals(1, host.asked)
        // Another launch.
        val later = Host(null)
        assertArrayEquals("Pi".toByteArray(), later.store.get(LINK, EVERYWHERE))
        assertEquals(0, later.asked)
    }

    @Test fun `one that didn't come is asked for again in five minutes, and one that is no picture in a day`() {
        val away = Host(null)
        assertNull(away.store.get(LINK, EVERYWHERE))
        assertNull(away.store.get(LINK, EVERYWHERE))
        assertEquals(1, away.asked)
        away.time += FAILED_FOR + 1
        away.answers = "Picture".toByteArray()
        assertNotNull(away.store.get(LINK, EVERYWHERE))
        assertEquals(2, away.asked)

        val junk = Host("<html>".toByteArray())
        val other = "https://pictures.example/b.png"
        assertNull(junk.store.get(other, EVERYWHERE))
        junk.time += FAILED_FOR + 1
        assertNull(junk.store.get(other, EVERYWHERE))
        assertEquals(1, junk.asked)
        junk.time += REFUSED_FOR
        assertNull(junk.store.get(other, EVERYWHERE))
        assertEquals(2, junk.asked)

        // More than the limit is a day too, not all of it again in five minutes.
        val large = Host(ByteArray(0))
        val third = "https://pictures.example/c.png"
        assertNull(large.store.get(third, EVERYWHERE))
        large.time += FAILED_FOR + 1
        assertNull(large.store.get(third, EVERYWHERE))
        assertEquals(1, large.asked)
    }

    @Test fun `an address the network doesn't allow is never asked for, nor drawn from what is kept`() {
        val host = Host("Picture".toByteArray())
        assertNotNull(host.store.get(LINK, EVERYWHERE))
        assertNull(host.store.get(LINK, listOf("https://elsewhere.example/")))
        assertNull(host.store.get("http://pictures.example/a.png", EVERYWHERE))
        assertNull(host.store.get("file:///data/data/net.tosijs/files/save", EVERYWHERE))
        assertEquals(1, host.asked)
    }

    @Test fun `one kept a month ago is fetched again, and the old one stays if that fails`() {
        val host = Host("Picture".toByteArray())
        host.store.get(LINK, EVERYWHERE)
        host.store.freshen(LINK, EVERYWHERE)
        assertEquals(1, host.asked)
        host.time += PICTURE_FRESH + 60_000
        host.answers = null
        host.store.freshen(LINK, EVERYWHERE)
        assertEquals(2, host.asked)
        assertArrayEquals("Pi".toByteArray(), host.store.get(LINK, EVERYWHERE))
        host.time += FAILED_FOR + 1
        host.answers = "Pxcture".toByteArray()
        host.store.freshen(LINK, EVERYWHERE)
        assertArrayEquals("Px".toByteArray(), host.store.get(LINK, EVERYWHERE))
    }

    @Test fun `the longest kept go once there is more than the limit`() {
        val kept = PictureFolder(folder, limit = 250)
        for (at in 1..3) {
            kept.write("https://pictures.example/$at", ByteArray(100) { 1 })
            folder.listFiles()!!.forEach { it.setLastModified(it.lastModified() - 10_000) }
        }
        assertNull(kept.read("https://pictures.example/1"))
        assertNotNull(kept.read("https://pictures.example/2"))
        assertNotNull(kept.read("https://pictures.example/3"))
        assertEquals(2, folder.listFiles()!!.size)
    }
}
