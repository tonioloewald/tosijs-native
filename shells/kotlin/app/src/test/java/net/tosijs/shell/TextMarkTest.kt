// net.text's mark: what may be sent back to a server as a header, and what tells one text from another.
package net.tosijs.shell

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Test

class TextMarkTest {
    @Test fun `a header is sent back only as printable ASCII, and not long`() {
        assertEquals("\"abc\"", TextMark.header("\"abc\""))
        for (bad in listOf(null, "", "a\r\nX-Injected: 1", "caf\u00e9", "a".repeat(401))) assertNull(TextMark.header(bad))
    }

    @Test fun `one letter different is another text`() {
        val one = TextMark.of("a feed".toByteArray(), "\"1\"", null)
        assertEquals(one.hash, TextMark.of("a feed".toByteArray(), null, null).hash)
        assertNotEquals(one.hash, TextMark.of("a feee".toByteArray(), null, null).hash)
        assertEquals(64, one.hash.length)
    }
}
