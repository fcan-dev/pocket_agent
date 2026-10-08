package dev.fcan.pocketagent.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import dev.fcan.pocketagent.Msg

/**
 * A message. The user's side carries the accent tint, the agent's side does not, so a
 * transcript can be scanned by shape and colour without reading it.
 *
 * The Chat screen and the canvas bubble both render with this, so a conversation
 * promoted from one to the other looks exactly the same.
 */
@Composable
fun MessageBubble(message: Msg, working: Boolean = false) {
	val isUser = message.from == "you"
	Row(
		modifier = Modifier.fillMaxWidth(),
		horizontalArrangement = if (isUser) Arrangement.End else Arrangement.Start,
	) {
		Column(
			modifier = Modifier
				.clip(ShapeScale.cardShape)
				.background(if (isUser) Accent else CardSurface)
				.padding(horizontal = 12.dp, vertical = 10.dp),
		) {
			Text(
				text = if (isUser) "you" else "agent",
				style = MaterialTheme.typography.labelSmall,
				color = if (isUser) OnAccent else TextFaint,
			)
			if (!isUser && message.thinking.isNotBlank()) ThinkingBlock(message.thinking)
			Text(
				text = when {
					message.text.isNotEmpty() -> message.text
					working -> "Working…"
					else -> "…"
				},
				style = MaterialTheme.typography.bodyLarge,
				color = if (isUser) OnAccent else if (message.text.isEmpty()) TextFaint else TextPrimary,
			)
		}
	}
}

/**
 * The model's reasoning, collapsed by default — the bubble must stay readable,
 * and the thinking is there when asked for. Tapping the header toggles it.
 */
@Composable
private fun ThinkingBlock(text: String) {
	val expanded = remember { mutableStateOf(false) }
	Column(
		modifier = Modifier
			.fillMaxWidth()
			.padding(top = 6.dp)
			.clip(ShapeScale.cardShape)
			.background(SurfaceColor)
			.clickable { expanded.value = !expanded.value }
			.padding(horizontal = 8.dp, vertical = 6.dp),
	) {
		Text(
			text = if (expanded.value) "Thinking ▾" else "Thinking ▸",
			style = MaterialTheme.typography.labelSmall,
			color = TextFaint,
		)
		AnimatedVisibility(visible = expanded.value) {
			Text(
				text = text,
				style = MaterialTheme.typography.labelSmall,
				color = TextMuted,
				fontFamily = FontFamily.Monospace,
			)
		}
	}
}
