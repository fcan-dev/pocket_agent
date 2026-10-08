package dev.fcan.pocketagent

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The brain streams both the chat and the canvas reloads as SSE. This parser is
 * the only thing standing between a text stream and the UI, so the frame rules
 * are pinned here: `event:` then `data:` then a blank line, comments ignored.
 */
class SseTest {

	@Test
	fun `parses a standard frame`() {
		val parser = SseParser()
		assertNull(parser.feed("event: delta"))
		assertNull(parser.feed("data: {\"kind\":\"text\",\"delta\":\"hi\"}"))
		val event = parser.feed("")
		assertEquals("delta", event?.name)
		assertEquals("hi", event?.data?.optString("delta"))
	}

	@Test
	fun `defaults the event name to message`() {
		val event = SseParser().let {
			it.feed("data: {\"x\":1}")
			it.feed("")
		}
		assertEquals("message", event?.name)
	}

	@Test
	fun `ignores comment lines`() {
		val parser = SseParser()
		assertNull(parser.feed(": connected"))
		parser.feed("data: {\"x\":1}")
		val event = parser.feed("")
		assertEquals(1, event?.data?.optInt("x"))
	}

	@Test
	fun `parses several frames from one stream`() {
		val parser = SseParser()
		val lines = listOf(
			"event: delta", "data: {\"kind\":\"text\",\"delta\":\"a\"}", "",
			"event: correct", "data: {\"text\":\"ab\",\"thinking\":\"\"}", "",
			"event: done", "data: {}", "",
		)
		val events = lines.map { parser.feed(it) }.filterNotNull()
		assertEquals(listOf("delta", "correct", "done"), events.map { it.name })
		assertEquals("ab", events[1].data.optString("text"))
	}

	@Test
	fun `an event without data completes nothing`() {
		val parser = SseParser()
		assertNull(parser.feed("event: done"))
		assertNull(parser.feed(""))
	}

	@Test
	fun `a malformed data line is dropped, not fatal`() {
		val parser = SseParser()
		parser.feed("event: delta")
		parser.feed("data: {not json")
		assertNull(parser.feed(""))
		// the parser stays usable
		parser.feed("data: {\"ok\":true}")
		assertEquals(true, parser.feed("")?.data?.optBoolean("ok"))
		assertTrue(true)
	}
}
