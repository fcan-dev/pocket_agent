package dev.fcan.pocketagent

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The shell must agree with the brain about what a manifest means.
 *
 * Both sides validate the same file, and the agent writes it unattended, so the
 * rules are pinned here as well as in `brain/test/canvas.test.mjs`: nothing throws,
 * a bad entry is dropped, and an unknown kind is kept rather than hidden.
 */
class CanvasModelTest {

	@Test
	fun `parses items`() {
		val json = """{"items":[{"id":"clock","kind":"webview","title":"Clock","size":"2x1"}]}"""
		assertEquals(listOf(CanvasItem("clock", "webview", "Clock", "2x1")), parseItems(json))
	}

	@Test
	fun `defaults kind and title`() {
		val json = """{"items":[{"id":"clock"}]}"""
		assertEquals(CanvasItem("clock", "webview", "clock", "1x1"), parseItems(json).first())
	}

	@Test
	fun `keeps an unknown kind so it can be shown as pending a build`() {
		val json = """{"items":[{"id":"g","kind":"native-gauge"}]}"""
		assertEquals("native-gauge", parseItems(json).first().kind)
		assertFalse(isKnownKind("native-gauge"))
		assertTrue(isKnownKind("webview"))
	}

	@Test
	fun `a malformed manifest is an empty canvas, not an error`() {
		assertTrue(parseItems("{not json").isEmpty())
		assertTrue(parseItems("null").isEmpty())
		assertTrue(parseItems("""{"items":"nope"}""").isEmpty())
		assertTrue(parseItems("""{"items":[null,7,"x"]}""").isEmpty())
	}

	@Test
	fun `drops an entry with no usable id`() {
		val json = """{"items":[{"kind":"webview"},{"id":""},{"id":"../../etc"},{"id":"ok"}]}"""
		assertEquals(listOf("ok"), parseItems(json).map { it.id })
	}

	@Test
	fun `keeps the first of a duplicate id`() {
		val json = """{"items":[{"id":"a","title":"first"},{"id":"a","title":"second"}]}"""
		assertEquals(1, parseItems(json).size)
		assertEquals("first", parseItems(json).first().title)
	}

	@Test
	fun `falls back to 1x1 for an unknown size`() {
		val json = """{"items":[{"id":"a","size":"9x9"}]}"""
		assertEquals("1x1", parseItems(json).first().size)
	}
}
