package dev.fcan.pocketagent.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The parser half of the markdown split. If these hold, the drawing half has a
 * tree worth drawing and no commonmark node ever reaches Compose.
 */
class MarkdownTest {

	private fun one(text: String): MdBlock = Markdown.parse(text).single()

	@Test
	fun `a paragraph keeps its inline styles`() {
		val block = one("plain **bold** and *em* and `code` and ~~gone~~")
		val inlines = (block as MdBlock.Paragraph).inlines
		assertTrue(inlines.any { it is MdInline.Strong })
		assertTrue(inlines.any { it is MdInline.Em })
		assertTrue(inlines.any { it is MdInline.Code && it.text == "code" })
		assertTrue(inlines.any { it is MdInline.Strike })
		// The markers themselves must not survive into the text.
		val text = (inlines.filterIsInstance<MdInline.Text>().joinToString("") { it.text })
		assertTrue(text, !text.contains("**"))
		assertTrue(text, !text.contains("~~"))
	}

	@Test
	fun `headings keep their level`() {
		assertEquals(MdBlock.Heading(1, listOf(MdInline.Text("Title"))), one("# Title"))
		assertEquals(MdBlock.Heading(3, listOf(MdInline.Text("Small"))), one("### Small"))
	}

	@Test
	fun `bullet and ordered lists, with nesting`() {
		val bullet = one("- one\n- two") as MdBlock.ListBlock
		assertEquals(false, bullet.ordered)
		assertEquals(2, bullet.items.size)

		val ordered = one("3. three\n4. four") as MdBlock.ListBlock
		assertEquals(true, ordered.ordered)
		assertEquals("the list keeps its starting number", 3, ordered.start)

		val nested = one("- outer\n  - inner") as MdBlock.ListBlock
		val inner = nested.items.single().blocks.filterIsInstance<MdBlock.ListBlock>().single()
		assertEquals(1, inner.items.size)
	}

	@Test
	fun `a fenced block keeps its language and text`() {
		val code = one("```kotlin\nval x = 1\n```") as MdBlock.Code
		assertEquals("kotlin", code.language)
		assertEquals("val x = 1\n", code.text)
	}

	@Test
	fun `a quote contains blocks, not a string`() {
		val quote = one("> quoted **here**") as MdBlock.Quote
		val paragraph = quote.blocks.single() as MdBlock.Paragraph
		assertTrue(paragraph.inlines.any { it is MdInline.Strong })
	}

	@Test
	fun `a table becomes rows of plain cells`() {
		val table = one("| a | b |\n|---|---|\n| 1 | 2 |") as MdBlock.Table
		assertEquals(listOf("a", "b"), table.rows.first())
		assertEquals(listOf("1", "2"), table.rows.last())
	}

	@Test
	fun `a rule is a rule`() {
		assertEquals(MdBlock.Rule, one("---"))
	}

	@Test
	fun `links are tappable and images fall back to alt text`() {
		val paragraph = one("see [docs](https://example.com) and ![alt](https://example.com/x.png)") as MdBlock.Paragraph
		val link = paragraph.inlines.filterIsInstance<MdInline.Link>().single()
		assertEquals("https://example.com", link.url)
		val image = paragraph.inlines.filterIsInstance<MdInline.Image>().single()
		assertEquals("alt", image.alt)
	}

	@Test
	fun `a half-written marker is closed while streaming`() {
		val streaming = Markdown.parse("this is **bold", streaming = true)
		val paragraph = streaming.single() as MdBlock.Paragraph
		assertTrue("the reader sees the style, not the stars", paragraph.inlines.any { it is MdInline.Strong })
	}

	@Test
	fun `a finished reply is left exactly as written`() {
		// A literal `**` the model meant to print must survive when it is not streaming.
		val blocks = Markdown.parse("2 ** 3 = 8", streaming = false)
		val text = (blocks.single() as MdBlock.Paragraph).inlines
			.filterIsInstance<MdInline.Text>().joinToString("") { it.text }
		assertEquals("2 ** 3 = 8", text)
	}
}
