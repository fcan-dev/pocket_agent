package dev.fcan.pocketagent.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp

/**
 * The drawing half of the markdown split: a tree in, Composables out.
 *
 * Everything here uses the app's own tokens, so a reply looks like the rest of
 * the screen rather than like a library that happens to be installed.
 */
@Composable
fun MarkdownView(blocks: List<MdBlock>, modifier: Modifier = Modifier) {
	Column(modifier = modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
		blocks.forEach { BlockView(it) }
	}
}

@Composable
private fun BlockView(block: MdBlock) {
	when (block) {
		is MdBlock.Heading -> SelectionContainer {
			Text(
				text = annotated(block.inlines),
				style = when (block.level) {
					1 -> MaterialTheme.typography.headlineSmall
					2 -> MaterialTheme.typography.titleMedium
					else -> MaterialTheme.typography.bodyLarge
				},
				fontWeight = FontWeight.Bold,
				color = TextPrimary,
			)
		}

		is MdBlock.Paragraph -> SelectionContainer {
			Text(text = annotated(block.inlines), style = MaterialTheme.typography.bodyLarge, color = TextPrimary)
		}

		is MdBlock.ListBlock -> Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
			block.items.forEachIndexed { index, item ->
				Row(modifier = Modifier.fillMaxWidth()) {
					Text(
						text = if (block.ordered) "${block.start + index}." else "•",
						style = MaterialTheme.typography.bodyLarge,
						color = TextMuted,
						modifier = Modifier.width(if (block.ordered) 26.dp else 16.dp),
					)
					Column(
						modifier = Modifier.weight(1f),
						verticalArrangement = Arrangement.spacedBy(4.dp),
					) {
						item.blocks.forEach { BlockView(it) }
					}
				}
			}
		}

		is MdBlock.Quote -> Row(modifier = Modifier.fillMaxWidth()) {
			Box(
				modifier = Modifier
					.width(2.dp)
					.background(Accent)
					.padding(vertical = 2.dp),
			) { Spacer(Modifier.height(1.dp)) }
			Spacer(Modifier.width(10.dp))
			Column(
				modifier = Modifier.weight(1f),
				verticalArrangement = Arrangement.spacedBy(6.dp),
			) {
				block.blocks.forEach { BlockView(it) }
			}
		}

		is MdBlock.Code -> CodeCard(block)
		is MdBlock.Table -> TableCard(block)
		MdBlock.Rule -> HorizontalDivider(color = Outline)
	}
}

/** A fenced block: language on the left, copy on the right, no wrapping. */
@Composable
private fun CodeCard(block: MdBlock.Code) {
	val clipboard = LocalClipboardManager.current
	Column(
		modifier = Modifier
			.fillMaxWidth()
			.clip(ShapeScale.cardShape)
			.border(1.dp, Outline, ShapeScale.cardShape)
			.background(SurfaceColor),
	) {
		Row(
			modifier = Modifier.fillMaxWidth().padding(start = 10.dp, end = 4.dp, top = 2.dp),
			verticalAlignment = Alignment.CenterVertically,
		) {
			Text(
				text = block.language ?: "code",
				style = MaterialTheme.typography.labelSmall,
				color = TextFaint,
				modifier = Modifier.weight(1f),
			)
			Text(
				text = "Copy",
				style = MaterialTheme.typography.labelSmall,
				color = Accent,
				modifier = Modifier
					.clickable { clipboard.setText(AnnotatedString(block.text)) }
					.padding(horizontal = 8.dp, vertical = 6.dp),
			)
		}
		SelectionContainer {
			Text(
				text = block.text.trimEnd('\n'),
				style = MaterialTheme.typography.labelSmall,
				color = TextPrimary,
				fontFamily = FontFamily.Monospace,
				modifier = Modifier
					.horizontalScroll(rememberScrollState())
					.padding(start = 10.dp, end = 10.dp, bottom = 10.dp),
			)
		}
	}
}

/** Monospace, not columns: a phone screen has no room to lay a table out. */
@Composable
private fun TableCard(block: MdBlock.Table) {
	val text = block.rows.joinToString("\n") { row -> row.joinToString("  ") }
	Column(
		modifier = Modifier
			.fillMaxWidth()
			.clip(ShapeScale.cardShape)
			.border(1.dp, Outline, ShapeScale.cardShape)
			.background(SurfaceColor)
			.padding(10.dp),
	) {
		SelectionContainer {
			Text(
				text = text,
				style = MaterialTheme.typography.labelSmall,
				color = TextMuted,
				fontFamily = FontFamily.Monospace,
				modifier = Modifier.horizontalScroll(rememberScrollState()),
			)
		}
	}
}

/** Inline styles, in one pass. Links become tappable through [LinkAnnotation]. */
fun annotated(inlines: List<MdInline>): AnnotatedString = buildAnnotatedString { appendInlines(inlines) }

private fun AnnotatedString.Builder.appendInlines(inlines: List<MdInline>) {
	inlines.forEach { inline ->
		when (inline) {
			is MdInline.Text -> append(inline.text)
			is MdInline.Code -> withStyle(
				SpanStyle(fontFamily = FontFamily.Monospace, background = CardSurface),
			) { append(inline.text) }

			is MdInline.Strong -> withStyle(SpanStyle(fontWeight = FontWeight.SemiBold)) {
				appendInlines(inline.children)
			}

			is MdInline.Em -> withStyle(SpanStyle(fontStyle = FontStyle.Italic)) {
				appendInlines(inline.children)
			}

			is MdInline.Strike -> withStyle(SpanStyle(textDecoration = TextDecoration.LineThrough)) {
				appendInlines(inline.children)
			}

			is MdInline.Link -> withLink(
				LinkAnnotation.Url(
					inline.url,
					TextLinkStyles(SpanStyle(color = Accent, textDecoration = TextDecoration.Underline)),
				),
			) { appendInlines(inline.children) }

			is MdInline.Image -> append(inline.alt.ifBlank { inline.url })
			MdInline.Break -> append("\n")
		}
	}
}
