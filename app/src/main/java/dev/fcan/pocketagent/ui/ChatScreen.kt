package dev.fcan.pocketagent.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import dev.fcan.pocketagent.Part

/**
 * The conversation, full screen.
 *
 * Everything else the old sidebar carried has a home now: brain health and
 * restart live in Settings → Brain, the prompt in Settings → Prompt, the push
 * flow in Git. Here there is only the transcript and the composer.
 */
@Composable
fun ChatScreen(
	parts: List<Part>,
	input: String,
	busy: Boolean,
	onInput: (String) -> Unit,
	onSend: () -> Unit,
	onStop: () -> Unit,
	modifier: Modifier = Modifier,
) {
	Column(modifier = modifier) {
		if (parts.isEmpty()) {
			Box(modifier = Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.Center) {
				Text(
					text = "Start conversation",
					style = MaterialTheme.typography.titleMedium,
					color = TextFaint,
				)
			}
		} else {
			Transcript(parts = parts, streaming = busy, modifier = Modifier.weight(1f))
		}
		Composer(input = input, busy = busy, onInput = onInput, onSend = onSend, onStop = onStop)
	}
}

/**
 * The composer, shared by the Chat screen and the canvas bubble: the same field,
 * the same send rule, in both places.
 */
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
