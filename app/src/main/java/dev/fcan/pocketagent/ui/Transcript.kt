package dev.fcan.pocketagent.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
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
 * The transcript, rendered from the ordered parts the brain sends. One renderer
 * serves the Chat tab and the canvas bubble, so a conversation promoted from one
 * to the other looks exactly the same.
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
	val listState = rememberLazyListState()
	// "Following" means the newest part is on screen. A reader who scrolls up to
	// older parts turns it off, and coming back turns it on. This is index-based
	// on purpose: a single tall streaming answer always has more below it, so
	// `canScrollForward` would read as "the reader scrolled up" and never follow.
	val following by remember {
		derivedStateOf {
			val info = listState.layoutInfo
			val last = info.visibleItemsInfo.lastOrNull() ?: return@derivedStateOf true
			last.index >= info.totalItemsCount - 1
		}
	}
	LaunchedEffect(parts, following) {
		// The offset bottom-aligns the last part; offset 0 would put its top at the
		// viewport top and hide a long streaming answer below the fold.
		if (following && parts.isNotEmpty()) listState.scrollToItem(parts.lastIndex, Int.MAX_VALUE / 2)
	}
	LazyColumn(
		state = listState,
		modifier = modifier.fillMaxWidth(),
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

@Composable
private fun TextView(part: TextPart, tail: Boolean) {
	Column(modifier = Modifier.fillMaxWidth()) {
		Text(
			text = part.text + if (tail) " ▍" else "",
			style = MaterialTheme.typography.bodyLarge,
			color = TextPrimary,
		)
		if (part.truncated) TruncatedNote()
	}
}

@Composable
private fun ThinkingView(part: ThinkingPart, tail: Boolean) {
	// Persist the toggle across list recycling by keying on the part id.
	var expanded by rememberSaveable(part.id) { mutableStateOf(false) }
	Column(
		modifier = Modifier
			.fillMaxWidth()
			.clip(ShapeScale.cardShape)
			.background(SurfaceColor)
			.clickable { expanded = !expanded }
			.padding(horizontal = 10.dp, vertical = 8.dp),
	) {
		Text(
			text = if (expanded) "Thinking ▾" else "Thinking ▸",
			style = MaterialTheme.typography.labelSmall,
			color = TextFaint,
		)
		if (expanded) {
			Text(
				text = part.text + if (tail) " ▍" else "",
				style = MaterialTheme.typography.labelSmall,
				color = TextMuted,
				fontFamily = FontFamily.Monospace,
				modifier = Modifier.padding(top = 6.dp),
			)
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
			.clickable { expanded = !expanded }
			.padding(horizontal = 10.dp, vertical = 8.dp),
	) {
		Row(verticalAlignment = Alignment.CenterVertically) {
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
		} else {
			if (part.argsJson.isNotBlank()) {
				Text(
					text = part.argsJson,
					style = MaterialTheme.typography.labelSmall,
					color = TextFaint,
					fontFamily = FontFamily.Monospace,
					modifier = Modifier.padding(top = 6.dp).horizontalScroll(rememberScrollState()),
				)
			}
			part.diff?.let { diff ->
				DiffView(diff, modifier = Modifier.padding(top = 6.dp))
			}
			if (part.output.isNotBlank()) {
				Text(
					text = part.output,
					style = MaterialTheme.typography.labelSmall,
					color = if (part.isError) Danger else TextMuted,
					fontFamily = FontFamily.Monospace,
					modifier = Modifier.padding(top = 6.dp).horizontalScroll(rememberScrollState()),
				)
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
		Text(
			text = part.text,
			style = MaterialTheme.typography.labelLarge,
			color = if (part.isError) Danger else TextMuted,
		)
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
