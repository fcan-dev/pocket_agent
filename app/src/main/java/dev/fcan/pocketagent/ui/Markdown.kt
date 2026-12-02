package dev.fcan.pocketagent.ui

import org.commonmark.ext.gfm.strikethrough.Strikethrough
import org.commonmark.ext.gfm.strikethrough.StrikethroughExtension
import org.commonmark.ext.gfm.tables.TableBlock
import org.commonmark.ext.gfm.tables.TableCell
import org.commonmark.ext.gfm.tables.TableRow
import org.commonmark.ext.gfm.tables.TablesExtension
import org.commonmark.node.BlockQuote
import org.commonmark.node.BulletList
import org.commonmark.node.Code
import org.commonmark.node.Emphasis
import org.commonmark.node.FencedCodeBlock
import org.commonmark.node.HardLineBreak
import org.commonmark.node.Heading
import org.commonmark.node.HtmlBlock
import org.commonmark.node.HtmlInline
import org.commonmark.node.Image
import org.commonmark.node.IndentedCodeBlock
import org.commonmark.node.Link
import org.commonmark.node.ListItem
import org.commonmark.node.Node
import org.commonmark.node.OrderedList
import org.commonmark.node.Paragraph as MdParagraph
import org.commonmark.node.SoftLineBreak
import org.commonmark.node.StrongEmphasis
import org.commonmark.node.Text
import org.commonmark.node.ThematicBreak
import org.commonmark.parser.Parser

/**
 * Markdown in, a small tree out. No Compose imports: this half is parsed and
 * tested on plain JVM, and the drawing half never sees a commonmark node.
 *
 * This is the split pi's TUI uses — a real parser, our own renderer — because
 * the parser is the part worth borrowing and the look is the part worth owning.
 */
sealed interface MdBlock {
	data class Heading(val level: Int, val inlines: List<MdInline>) : MdBlock
	data class Paragraph(val inlines: List<MdInline>) : MdBlock
	data class ListBlock(val ordered: Boolean, val start: Int, val items: List<ListItem>) : MdBlock {
		data class ListItem(val blocks: List<MdBlock>)
	}
	data class Quote(val blocks: List<MdBlock>) : MdBlock
	data class Code(val text: String, val language: String?) : MdBlock
	/** Rendered as monospace text: a phone has no room for real columns. */
	data class Table(val rows: List<List<String>>) : MdBlock
	data object Rule : MdBlock
}

sealed interface MdInline {
	data class Text(val text: String) : MdInline
	data class Code(val text: String) : MdInline
	data class Strong(val children: List<MdInline>) : MdInline
	data class Em(val children: List<MdInline>) : MdInline
	data class Strike(val children: List<MdInline>) : MdInline
	data class Link(val url: String, val children: List<MdInline>) : MdInline
	/** Shown as its alt text: a phone transcript is not a place for images. */
	data class Image(val url: String, val alt: String) : MdInline
	data object Break : MdInline
}

object Markdown {

	private val parser: Parser = Parser.builder()
		.extensions(listOf(TablesExtension.create(), StrikethroughExtension.create()))
		.build()

	/**
	 * @param streaming true for the block still being written. A half-typed `**`
	 *   or an unclosed backtick is closed before parsing, so the reader sees the
	 *   style rather than the syntax while the model is still typing.
	 */
	fun parse(markdown: String, streaming: Boolean = false): List<MdBlock> {
		val text = if (streaming) closeOpenMarkers(markdown) else markdown
		return blocks(parser.parse(text))
	}

	/** The markers that change how the text looks once their pair arrives. */
	private fun closeOpenMarkers(text: String): String {
		var out = text
		for (marker in listOf("```", "**", "__", "~~")) {
			if (count(out, marker) % 2 == 1) out += marker
		}
		if (count(out, "`") % 2 == 1) out += "`"
		return out
	}

	private fun count(text: String, marker: String): Int {
		var n = 0
		var at = text.indexOf(marker)
		while (at >= 0) {
			n += 1
			at = text.indexOf(marker, at + marker.length)
		}
		return n
	}

	private fun blocks(parent: Node): List<MdBlock> {
		val out = mutableListOf<MdBlock>()
		var child = parent.firstChild
		while (child != null) {
			block(child)?.let { out += it }
			child = child.next
		}
		return out
	}

	private fun block(node: Node): MdBlock? = when (node) {
		is Heading -> MdBlock.Heading(node.level, inlines(node))
		is MdParagraph -> MdBlock.Paragraph(inlines(node))
		is BulletList -> MdBlock.ListBlock(
			ordered = false,
			start = 1,
			items = items(node),
		)
		is OrderedList -> MdBlock.ListBlock(
			ordered = true,
			start = node.markerStartNumber ?: 1,
			items = items(node),
		)
		is BlockQuote -> MdBlock.Quote(blocks(node))
		is FencedCodeBlock -> MdBlock.Code(node.literal.orEmpty(), node.info?.trim()?.ifBlank { null })
		is IndentedCodeBlock -> MdBlock.Code(node.literal.orEmpty(), null)
		is ThematicBreak -> MdBlock.Rule
		is TableBlock -> MdBlock.Table(tableRows(node))
		// Raw HTML has no renderer here; its text is the honest fallback.
		is HtmlBlock -> MdBlock.Paragraph(listOf(MdInline.Text(node.literal.orEmpty().trim())))
		else -> {
			// An unknown container still has readable children; an unknown leaf is text.
			val inner = blocks(node)
			if (inner.isNotEmpty()) inner.first() else null
		}
	}

	private fun items(list: Node): List<MdBlock.ListBlock.ListItem> {
		val out = mutableListOf<MdBlock.ListBlock.ListItem>()
		var child = list.firstChild
		while (child != null) {
			if (child is ListItem) out += MdBlock.ListBlock.ListItem(blocks(child))
			child = child.next
		}
		return out
	}

	private fun tableRows(table: Node): List<List<String>> {
		val rows = mutableListOf<List<String>>()
		var section = table.firstChild
		while (section != null) {
			var row = section.firstChild
			if (section is TableRow) row = section
			while (row != null) {
				if (row is TableRow) {
					val cells = mutableListOf<String>()
					var cell = row.firstChild
					while (cell != null) {
						if (cell is TableCell) cells += plain(cell).trim()
						cell = cell.next
					}
					rows += cells
				}
				row = row.next
			}
			section = section.next
		}
		return rows
	}

	/** A node's text without any styling, for cells and alt text. */
	private fun plain(node: Node): String {
		val out = StringBuilder()
		var child = node.firstChild
		while (child != null) {
			when (child) {
				is Text -> out.append(child.literal)
				is Code -> out.append(child.literal)
				is SoftLineBreak, is HardLineBreak -> out.append(' ')
				else -> out.append(plain(child))
			}
			child = child.next
		}
		return out.toString()
	}

	private fun inlines(parent: Node): List<MdInline> {
		val out = mutableListOf<MdInline>()
		var child = parent.firstChild
		while (child != null) {
			inline(child)?.let { out += it }
			child = child.next
		}
		return out
	}

	private fun inline(node: Node): MdInline? = when (node) {
		is Text -> MdInline.Text(node.literal)
		is Code -> MdInline.Code(node.literal)
		is StrongEmphasis -> MdInline.Strong(inlines(node))
		is Emphasis -> MdInline.Em(inlines(node))
		is Strikethrough -> MdInline.Strike(inlines(node))
		is Link -> MdInline.Link(node.destination, inlines(node))
		is Image -> MdInline.Image(node.destination, plain(node).ifBlank { node.title.orEmpty() })
		is SoftLineBreak -> MdInline.Text(" ")
		is HardLineBreak -> MdInline.Break
		is HtmlInline -> MdInline.Text(node.literal)
		else -> {
			val inner = inlines(node)
			if (inner.isNotEmpty()) inner.first() else null
		}
	}
}
