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
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.fcan.pocketagent.ChatTab
import dev.fcan.pocketagent.FirstRunState
import dev.fcan.pocketagent.Part

/**
 * The conversation, full screen, with one tab per session.
 *
 * Everything else the old sidebar carried has a home now: brain health and
 * restart live in Settings → Brain, the prompt in Settings → Prompt, the push
 * flow in Git. Here there is the session strip, the transcript and the composer.
 */
@Composable
fun ChatScreen(
	sessions: List<ChatTab>,
	activeId: String,
	parts: List<Part>,
	input: String,
	busy: Boolean,
	phase: String,
	stopping: Boolean,
	onInput: (String) -> Unit,
	onSend: () -> Unit,
	onStop: () -> Unit,
	onSelect: (String) -> Unit,
	onNew: () -> Unit,
	onClose: (String) -> Unit,
	firstRun: FirstRunState = FirstRunState.None,
	firstRunWarnings: List<String> = emptyList(),
	onOpenSettings: () -> Unit = {},
	modifier: Modifier = Modifier,
) {
	Column(modifier = modifier) {
		FirstRunBanner(
			state = firstRun,
			warnings = firstRunWarnings,
			onOpenSettings = onOpenSettings,
		)
		SessionBar(
			sessions = sessions,
			activeId = activeId,
			onSelect = onSelect,
			onNew = onNew,
			onClose = onClose,
		)
		Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
			key(activeId) {
				if (parts.isEmpty() && !busy) {
					Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
						Text(
							text = "Start conversation",
							style = MaterialTheme.typography.titleMedium,
							color = TextFaint,
						)
					}
				} else {
					Transcript(parts = parts, streaming = busy, modifier = Modifier.fillMaxSize())
				}
			}
		}
		if (busy) {
			RunStatus(phase = phase, stopping = stopping)
		}
		Composer(input = input, busy = busy, onInput = onInput, onSend = onSend, onStop = onStop)
	}
}

/** Tabs for the open sessions. + is pinned so a new chat is always one tap away. */
@Composable
private fun SessionBar(
	sessions: List<ChatTab>,
	activeId: String,
	onSelect: (String) -> Unit,
	onNew: () -> Unit,
	onClose: (String) -> Unit,
) {
	Row(
		modifier = Modifier.fillMaxWidth().padding(start = 12.dp, end = 8.dp, top = 4.dp, bottom = 4.dp),
		verticalAlignment = Alignment.CenterVertically,
	) {
		Row(
			modifier = Modifier.weight(1f).horizontalScroll(rememberScrollState()),
			horizontalArrangement = Arrangement.spacedBy(8.dp),
			verticalAlignment = Alignment.CenterVertically,
		) {
			sessions.forEach { session ->
				val selected = session.id == activeId
				Row(
					modifier = Modifier
						.clip(ShapeScale.pill)
						.background(if (selected) SurfaceColor else Background)
						.border(1.dp, if (selected) Accent else Outline, ShapeScale.pill)
						.clickable { onSelect(session.id) }
						.padding(start = 12.dp, end = 4.dp, top = 6.dp, bottom = 6.dp),
					verticalAlignment = Alignment.CenterVertically,
				) {
					if (session.busy) {
						CircularProgressIndicator(
							modifier = Modifier.size(10.dp),
							strokeWidth = 1.5.dp,
							color = Accent,
						)
						Spacer(Modifier.width(6.dp))
					}
					Text(
						text = session.title,
						style = MaterialTheme.typography.labelLarge,
						color = if (selected) TextPrimary else TextMuted,
						maxLines = 1,
						overflow = TextOverflow.Ellipsis,
						modifier = Modifier.widthIn(max = 140.dp),
					)
					Text(
						text = "×",
						style = MaterialTheme.typography.labelLarge,
						color = TextFaint,
						modifier = Modifier
							.semantics { contentDescription = "Close ${session.title}" }
							.clickable { onClose(session.id) }
							.padding(horizontal = 8.dp, vertical = 2.dp),
					)
				}
			}
		}
		Text(
			text = "+",
			style = MaterialTheme.typography.titleMedium,
			color = Accent,
			modifier = Modifier
				.semantics { contentDescription = "New chat" }
				.clip(ShapeScale.pill)
				.clickable(onClick = onNew)
				.padding(horizontal = 12.dp, vertical = 4.dp),
		)
	}
}

/** Thinking until the model is writing or calling a tool, then responding. */
@Composable
private fun RunStatus(phase: String, stopping: Boolean) {
	Row(
		modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp),
		verticalAlignment = Alignment.CenterVertically,
	) {
		CircularProgressIndicator(
			modifier = Modifier.size(14.dp),
			strokeWidth = 2.dp,
			color = Accent,
		)
		Spacer(Modifier.width(8.dp))
		Text(
			text = when {
				stopping -> "Stopping…"
				phase == "responding" -> "Responding…"
				else -> "Thinking…"
			},
			style = MaterialTheme.typography.labelLarge,
			color = TextMuted,
		)
	}
}

/** The composer at the bottom of the Chat screen. */
@Composable
fun Composer(
	input: String,
	busy: Boolean,
	onInput: (String) -> Unit,
	onSend: () -> Unit,
	onStop: () -> Unit,
	modifier: Modifier = Modifier,
) {
	Row(
		modifier = modifier.fillMaxWidth().padding(16.dp),
		verticalAlignment = Alignment.CenterVertically,
	) {
		OutlinedTextField(
			value = input,
			onValueChange = onInput,
			modifier = Modifier.weight(1f),
			placeholder = { Text("Message", color = TextFaint) },
			enabled = !busy,
			shape = ShapeScale.cardShape,
			keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
			keyboardActions = KeyboardActions(onSend = { if (input.isNotBlank() && !busy) onSend() }),
		)
		Spacer(Modifier.width(10.dp))
		if (busy) {
			// A run that is retrying a slow model request can look frozen; Stop is the way out.
			Button(onClick = onStop, shape = ShapeScale.pill) {
				Text("Stop")
			}
		} else {
			Button(
				enabled = input.isNotBlank(),
				onClick = onSend,
				shape = ShapeScale.pill,
			) {
				Text("Send")
			}
		}
	}
}
