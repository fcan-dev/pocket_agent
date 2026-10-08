package dev.fcan.pocketagent.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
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
import dev.fcan.pocketagent.Msg

/**
 * The conversation, full screen.
 *
 * Everything else the old sidebar carried has a home now: brain health and
 * restart live in Settings → Brain, the prompt in Settings → Prompt, the push
 * flow in Git. Here there is only the transcript and the composer.
 */
@Composable
fun ChatScreen(
	messages: List<Msg>,
	input: String,
	busy: Boolean,
	onInput: (String) -> Unit,
	onSend: () -> Unit,
	modifier: Modifier = Modifier,
) {
	Column(modifier = modifier) {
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
				modifier = Modifier.weight(1f).fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
				verticalArrangement = Arrangement.spacedBy(10.dp),
			) {
				itemsIndexed(messages) { index, message ->
					// The placeholder belongs to the live bubble only; finished bubbles
					// that ended with nothing say so with a dot, not a spinner.
					MessageBubble(message, working = busy && index == messages.lastIndex)
				}
			}
		}
		Composer(input = input, busy = busy, onInput = onInput, onSend = onSend)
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
		Button(
			enabled = !busy && input.isNotBlank(),
			onClick = onSend,
			shape = ShapeScale.pill,
		) {
			Text(if (busy) "Sending" else "Send")
		}
	}
}
