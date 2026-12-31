// net.text's mark: what may be sent back to a server as a header, and what tells one text from another.
package net.tosijs.shell

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class TextMarkTest {
    @Test fun `a header is sent back only as printable ASCII, and not long`() {
        assertEquals("\"abc\"", TextMark.header("\"abc\""))
        for (bad in listOf(null, "", "a\r\nX-Injected: 1", "caf\u00e9", "a".repeat(401))) assertNull(TextMark.header(bad))
    }

    @Test fun `one letter different is another text`() {
        val here = "https://feeds.example.com/"
        val one = TextMark.of("a feed".toByteArray(), here, "\"1\"", null)
        assertEquals(one.hash, TextMark.of("a feed".toByteArray(), here, null, null).hash)
        assertNotEquals(one.hash, TextMark.of("a feee".toByteArray(), here, null, null).hash)
        assertEquals(64, one.hash.length)
    }

    @Test fun `a server is asked only with its own mark, and only where it gave something to compare`() {
        val here = "https://feeds.example.com/"
        assertTrue(TextMark.of(ByteArray(0), here, "\"1\"", null).asks(here))
        assertTrue(TextMark.of(ByteArray(0), here, null, "Thu, 31 Dec 2026 09:45:00 GMT").asks(here))
        assertFalse(TextMark.of(ByteArray(0), here, "\"1\"", null).asks("https://elsewhere.example.com/"))
        assertFalse(TextMark.of(ByteArray(0), here, null, null).asks(here))
    }
}
