// What Now Playing's artwork is fetched and kept by (Pictures.kt), with no device: `bun run test:android`.
// Opening a picture is the system's, so what its header says stands in for it here.

package net.tosijs.shell

import java.io.ByteArrayInputStream
import java.io.File
import java.io.InputStream
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private const val LINK = "https://pictures.example/a.png"
private val EVERYWHERE = listOf("https://")

class PicturesTest {
    private val folder = File.createTempFile("pictures", "").also { it.delete() }

    @After fun clear() { folder.deleteRecursively() }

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
        assertNull(readCapped(slow, PICTURE_LIMIT) { turns > 5 })
        assertEquals(6, turns)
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
            shrink = { if (it[0] == 'P'.code.toByte()) it.copyOf(2) else null },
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
