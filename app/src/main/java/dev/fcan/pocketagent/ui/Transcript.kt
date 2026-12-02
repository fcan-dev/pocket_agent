package dev.fcan.pocketagent.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.DragInteraction
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import dev.fcan.pocketagent.NoticePart
import dev.fcan.pocketagent.Part
import dev.fcan.pocketagent.TextPart
import dev.fcan.pocketagent.ThinkingPart
import dev.fcan.pocketagent.ToolPart
import dev.fcan.pocketagent.YouPart

/**
 * The transcript, rendered from the ordered parts the brain sends.
 *
 * Assistant text is printed plainly (no bubble), thinking and tools are
 * subordinate cards: the shape pi TUI uses, adapted to a phone.
 */
@Composable
fun Transcript(
	parts: List<Part>,
	streaming: Boolean,
	modifier: Modifier = Modifier,
) {
	val listState = rememberLazyListState(
		initialFirstVisibleItemIndex = parts.lastIndex.coerceAtLeast(0),
	)
	// Following the tail is the reader's decision, not the stream's. It starts on,
	// and a drag away from the bottom turns it off until the bottom is reached
	// again — the programmatic scroll below never counts as a drag, so keeping the
	// tail in view cannot switch following off by itself.
	var follow by remember { mutableStateOf(true) }

	LaunchedEffect(listState) {
		listState.interactionSource.interactions.collect { interaction ->
			if (interaction is DragInteraction.Start && listState.canScrollForward) follow = false
		}
	}
	LaunchedEffect(listState) {
		snapshotFlow { listState.canScrollForward }.collect { canScrollForward ->
			if (!canScrollForward) follow = true
		}
	}

	// New parts, and a screen that was just opened, land on the latest line.
	// Coming back from Settings creates this list again, so it opens on the last
	// message rather than at the first one. Once the reader has scrolled away, it
	// stays where they left it.
	LaunchedEffect(parts, follow) {
		if (!follow || parts.isEmpty()) return@LaunchedEffect
		listState.scrollToItem(parts.lastIndex)
		listState.scroll { scrollBy(Float.MAX_VALUE) }
	}

	Box(modifier = modifier.fillMaxWidth()) {
		LazyColumn(
			state = listState,
			modifier = Modifier.fillMaxSize(),
			contentPadding = PaddingValues(horizontal = 16.dp, vertical = 8.dp),
			verticalArrangement = Arrangement.spacedBy(8.dp),
		) {
			itemsIndexed(parts, key = { _, part -> part.id }) { index, part ->
				// One `agent` label opens the reply; a tool round in the middle of a run
				// does not repeat it.
				val showLabel = isAssistant(part) && !isAssistant(parts.getOrNull(index - 1))
				Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
					if (showLabel) {
						Text(
							text = "agent",
							style = MaterialTheme.typography.labelSmall,
							color = TextFaint,
							modifier = Modifier.padding(start = 2.dp),
						)
					}
					PartView(part, tail = streaming && index == parts.lastIndex)
				}
			}
		}
		if (!follow) {
			Row(
				modifier = Modifier
					.align(Alignment.BottomCenter)
					.padding(bottom = 10.dp)
					.clip(ShapeScale.pill)
					.background(CardSurface)
					.border(1.dp, Outline, ShapeScale.pill)
					.clickable { follow = true }
					.padding(horizontal = 14.dp, vertical = 7.dp),
				verticalAlignment = Alignment.CenterVertically,
			) {
				Text("↓ Latest", style = MaterialTheme.typography.labelLarge, color = Accent)
			}
		}
	}
}

private fun isAssistant(part: Part?): Boolean = part is ThinkingPart || part is TextPart || part is ToolPart

@Composable
private fun PartView(part: Part, tail: Boolean) {
	when (part) {
		is YouPart -> YouView(part)
		is ThinkingPart -> ThinkingView(part, tail)
		is TextPart -> TextView(part, tail)
		is ToolPart -> ToolView(part)
		is NoticePart -> NoticeView(part)
	}
}

@Composable
private fun YouView(part: YouPart) {
	Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
		SelectionContainer {
			Column(
				modifier = Modifier
					.clip(ShapeScale.cardShape)
					.background(Accent)
					.padding(horizontal = 12.dp, vertical = 10.dp),
			) {
				Text("you", style = MaterialTheme.typography.labelSmall, color = OnAccent)
				Text(part.text, style = MaterialTheme.typography.bodyLarge, color = OnAccent)
			}
		}
	}
}

@Composable
private fun TextView(part: TextPart, tail: Boolean) {
	// Keyed on the text, so a finished part parses once and only the block still
	// being written re-parses as it grows.
	val blocks = remember(part.text, tail) { Markdown.parse(part.text, streaming = tail) }
	Column(modifier = Modifier.fillMaxWidth()) {
		MarkdownView(if (tail) blocks.withCursor() else blocks)
		if (part.truncated) TruncatedNote()
	}
}

/** The streaming cursor, kept inside the last paragraph so it reads as one line. */
private fun List<MdBlock>.withCursor(): List<MdBlock> {
	val last = lastOrNull() ?: return listOf(MdBlock.Paragraph(listOf(MdInline.Text("▍"))))
	return when (last) {
		is MdBlock.Paragraph -> dropLast(1) + last.copy(inlines = last.inlines + MdInline.Text(" ▍"))
		is MdBlock.Heading -> dropLast(1) + last.copy(inlines = last.inlines + MdInline.Text(" ▍"))
		else -> this + MdBlock.Paragraph(listOf(MdInline.Text("▍")))
	}
}

@Composable
private fun ThinkingView(part: ThinkingPart, tail: Boolean) {
	// Persist the toggle across list recycling by keying on the part id.
	var expanded by rememberSaveable(part.id) { mutableStateOf(false) }
	// A thinking block that is being written opens itself, so the run is visible
	// without a tap. Collapsing it stays collapsed.
	LaunchedEffect(tail) { if (tail) expanded = true }
	Column(
		modifier = Modifier
			.fillMaxWidth()
			.clip(ShapeScale.cardShape)
			.background(SurfaceColor)
			.padding(horizontal = 10.dp, vertical = 8.dp),
	) {
		Text(
			text = if (expanded) "Thinking ▾" else "Thinking ▸",
			style = MaterialTheme.typography.labelSmall,
			color = TextFaint,
			modifier = Modifier.clickable { expanded = !expanded },
		)
		if (expanded) {
			SelectionContainer {
				Text(
					text = part.text + if (tail) " ▍" else "",
					style = MaterialTheme.typography.labelSmall,
					color = TextMuted,
					fontFamily = FontFamily.Monospace,
					modifier = Modifier.padding(top = 6.dp),
				)
			}
			if (part.truncated) TruncatedNote()
		}
	}
}

@Composable
private fun ToolView(part: ToolPart) {
	var expanded by rememberSaveable(part.id) { mutableStateOf(false) }
	val tint = if (part.isError) Danger else TextPrimary
	Column(
		modifier = Modifier
			.fillMaxWidth()
			.clip(ShapeScale.cardShape)
			.border(1.dp, if (part.isError) Danger else Outline, ShapeScale.cardShape)
			.background(SurfaceColor)
			.padding(horizontal = 10.dp, vertical = 8.dp),
	) {
		Row(
			modifier = Modifier.clickable { expanded = !expanded },
			verticalAlignment = Alignment.CenterVertically,
		) {
			StatusGlyph(part.status)
			Spacer(Modifier.width(8.dp))
			Text(
				text = part.name,
				style = MaterialTheme.typography.labelLarge,
				color = tint,
				fontFamily = FontFamily.Monospace,
			)
			if (part.summary.isNotBlank()) {
				Text(
					text = " · ${part.summary}",
					style = MaterialTheme.typography.labelSmall,
					color = TextMuted,
					maxLines = 1,
					overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis,
					modifier = Modifier.weight(1f),
				)
			} else {
				Spacer(Modifier.weight(1f))
			}
			Text(if (expanded) "▾" else "▸", style = MaterialTheme.typography.labelSmall, color = TextFaint)
		}

		if (!expanded) {
			val preview = part.diff ?: part.output
			if (preview.isNotBlank()) {
				SelectionContainer {
					Text(
						text = preview,
						style = MaterialTheme.typography.labelSmall,
						color = TextFaint,
						fontFamily = FontFamily.Monospace,
						maxLines = 3,
						overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis,
						modifier = Modifier.padding(top = 6.dp),
					)
				}
			}
		} else {
			if (part.argsJson.isNotBlank()) {
				SelectionContainer {
					Text(
						text = part.argsJson,
						style = MaterialTheme.typography.labelSmall,
						color = TextFaint,
						fontFamily = FontFamily.Monospace,
						modifier = Modifier.padding(top = 6.dp).horizontalScroll(rememberScrollState()),
					)
				}
			}
			part.diff?.let { diff ->
				SelectionContainer { DiffView(diff, modifier = Modifier.padding(top = 6.dp)) }
			}
			if (part.output.isNotBlank()) {
				SelectionContainer {
					Text(
						text = part.output,
						style = MaterialTheme.typography.labelSmall,
						color = if (part.isError) Danger else TextMuted,
						fontFamily = FontFamily.Monospace,
						modifier = Modifier.padding(top = 6.dp).horizontalScroll(rememberScrollState()),
					)
				}
			}
			if (part.truncated) TruncatedNote()
		}
	}
}

@Composable
private fun NoticeView(part: NoticePart) {
	Column(
		modifier = Modifier
			.fillMaxWidth()
			.clip(ShapeScale.cardShape)
			.border(1.dp, if (part.isError) Danger else Outline, ShapeScale.cardShape)
			.background(SurfaceColor)
			.padding(horizontal = 10.dp, vertical = 8.dp),
	) {
		SelectionContainer {
			Text(
				text = part.text,
				style = MaterialTheme.typography.labelLarge,
				color = if (part.isError) Danger else TextMuted,
			)
		}
	}
}

@Composable
private fun StatusGlyph(status: String) {
	when (status) {
		"running" -> CircularProgressIndicator(
			modifier = Modifier.size(12.dp),
			strokeWidth = 1.5.dp,
			color = TextFaint,
		)
		"error" -> Text("✗", style = MaterialTheme.typography.labelLarge, color = Danger)
		else -> Text("✓", style = MaterialTheme.typography.labelLarge, color = TextFaint)
	}
}

/**
 * A unified diff, one line per row: removals in danger, additions in the accent,
 * hunk headers muted, context faint. Keeps the app's one-accent palette instead
 * of introducing a second colour.
 */
@Composable
private fun DiffView(diff: String, modifier: Modifier = Modifier) {
	val text = buildAnnotatedString {
		diff.lineSequence().forEachIndexed { index, line ->
			if (index > 0) append("\n")
			val color = when {
				line.startsWith("+++") || line.startsWith("---") -> TextMuted
				line.startsWith("@@") -> TextMuted
				line.startsWith("+") -> Accent
				line.startsWith("-") -> Danger
				else -> TextFaint
			}
			withStyle(SpanStyle(color = color, fontWeight = if (line.startsWith("+") || line.startsWith("-")) FontWeight.Medium else FontWeight.Normal)) {
				append(line)
			}
		}
	}
	Text(
		text = text,
		style = MaterialTheme.typography.labelSmall.copy(fontFamily = FontFamily.Monospace),
		modifier = modifier.horizontalScroll(rememberScrollState()),
	)
}

@Composable
private fun TruncatedNote() {
	Text(
		text = "… truncated",
		style = MaterialTheme.typography.labelSmall,
		color = TextFaint,
		modifier = Modifier.padding(top = 4.dp),
	)
}
