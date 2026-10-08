package dev.fcan.pocketagent.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import dev.fcan.pocketagent.Msg

/**
 * The quick ask, in two pieces.
 *
 * [BubbleChip] floats over the canvas: the affordance that the agent is here,
 * one tap away, without leaving the screen. [BubbleSheet] is what it opens —
 * the same conversation the Chat tab shows, in a sheet that can be dismissed
 * or promoted ("Open in chat"), never lost.
 */
@Composable
fun BubbleChip(
	busy: Boolean,
	onClick: () -> Unit,
	modifier: Modifier = Modifier,
) {
	Row(
		modifier = modifier
			.clip(ShapeScale.pill)
			.border(1.dp, Outline, ShapeScale.pill)
			.background(SurfaceColor)
			.clickable(onClick = onClick)
			.padding(horizontal = 18.dp, vertical = 12.dp),
		verticalAlignment = Alignment.CenterVertically,
	) {
		Box(
			modifier = Modifier
				.size(6.dp)
				.clip(ShapeScale.pill)
				.background(Accent),
		)
		Spacer(Modifier.width(10.dp))
		Text(
			text = if (busy) "Working…" else "Ask…",
			style = MaterialTheme.typography.labelLarge,
			color = TextMuted,
		)
	}
}

@Composable
fun BubbleSheet(
	messages: List<Msg>,
	input: String,
	busy: Boolean,
	onInput: (String) -> Unit,
	onSend: () -> Unit,
	onOpenInChat: () -> Unit,
	onDismiss: () -> Unit,
	modifier: Modifier = Modifier,
) {
	val configuration = LocalConfiguration.current
	var dragY by remember { mutableStateOf(0f) }

	Box(modifier = modifier.fillMaxSize()) {
		// Scrim: tapping the canvas closes the sheet.
		Box(
			modifier = Modifier
				.fillMaxSize()
				.background(Color.Black.copy(alpha = 0.5f))
				.clickable(
					interactionSource = remember { MutableInteractionSource() },
					indication = null,
				) { onDismiss() },
		)

		// The sheet: header, the same transcript, the same composer. A drag down
		// past the threshold closes it, like the scrim does.
		Column(
			modifier = Modifier
				.align(Alignment.BottomCenter)
				.fillMaxWidth()
				.height((configuration.screenHeightDp * 0.62f).dp)
				.offset { IntOffset(0, dragY.toInt()) }
				.clip(RoundedCornerShape(20.dp, 20.dp, 0.dp, 0.dp))
				.background(SurfaceColor)
				.pointerInput(Unit) {
					detectVerticalDragGestures(
						onDragEnd = {
							if (dragY > 60f) onDismiss() else dragY = 0f
						},
						onDragCancel = { dragY = 0f },
						onVerticalDrag = { _, amount -> dragY = (dragY + amount).coerceAtLeast(0f) },
					)
				},
		) {
			Row(
				modifier = Modifier.fillMaxWidth().padding(start = 20.dp, end = 8.dp, top = 14.dp, bottom = 6.dp),
				verticalAlignment = Alignment.CenterVertically,
			) {
				Text(
					text = "Chat with agent",
					style = MaterialTheme.typography.titleMedium,
					color = TextPrimary,
					modifier = Modifier.weight(1f),
				)
				TextButton(onClick = onOpenInChat) {
					Text("Open in chat →", color = Accent, style = MaterialTheme.typography.labelLarge)
				}
			}

			if (messages.isEmpty()) {
				Box(modifier = Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.Center) {
					Text(
						text = "Start conversation",
						style = MaterialTheme.typography.titleMedium,
						color = TextFaint,
					)
				}
			} else {
				LazyColumn(
					modifier = Modifier.weight(1f).fillMaxWidth().padding(horizontal = 16.dp),
					verticalArrangement = Arrangement.spacedBy(10.dp),
				) {
					itemsIndexed(messages) { index, message ->
						MessageBubble(message, working = busy && index == messages.lastIndex)
					}
				}
			}

			Composer(input = input, busy = busy, onInput = onInput, onSend = onSend)
		}
	}
}
