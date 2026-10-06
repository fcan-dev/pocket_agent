package dev.fcan.pocketagent.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import dev.fcan.pocketagent.Brain
import kotlinx.coroutines.launch

/**
 * The system prompt, next to the conversation it governs.
 *
 * Burying this in a settings screen would separate a change from its effect, which is
 * the opposite of what you want when tuning how an agent behaves. It stays collapsed
 * until asked for, so it costs the sidebar nothing when unused.
 *
 * Note that replacing the prompt replaces the *instructions*. The facts the agent needs
 * about where things live are supplied separately and are not editable here, so a user
 * rewriting the voice cannot accidentally take away the agent's sense of place.
 */
@Composable
fun PromptSection(
	baseUrl: String,
	modifier: Modifier = Modifier,
) {
	var expanded by remember { mutableStateOf(false) }
	var text by remember { mutableStateOf("") }
	var loaded by remember { mutableStateOf(false) }
	var busy by remember { mutableStateOf(false) }
	var note by remember { mutableStateOf("") }
	val scope = rememberCoroutineScope()

	LaunchedEffect(baseUrl, expanded) {
		if (expanded && !loaded) {
			text = Brain.fetchSystemPrompt(baseUrl)
			loaded = true
		}
	}

	Column(modifier = modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp)) {
		Row(verticalAlignment = Alignment.CenterVertically) {
			Text(
				text = "System prompt",
				style = MaterialTheme.typography.labelSmall,
				color = TextMuted,
				modifier = Modifier.weight(1f),
			)
			TextButton(onClick = { expanded = !expanded }) {
				Text(if (expanded) "Close" else "Edit", color = Accent, style = MaterialTheme.typography.labelSmall)
			}
		}

		AnimatedVisibility(visible = expanded) {
			Column(
				modifier = Modifier
					.fillMaxWidth()
					.clip(ShapeScale.cardShape)
					.border(1.dp, Outline, ShapeScale.cardShape)
					.padding(10.dp),
				verticalArrangement = Arrangement.spacedBy(8.dp),
			) {
				Text(
					text = "Leave empty to use the built-in prompt.",
					style = MaterialTheme.typography.labelSmall,
					color = TextFaint,
				)
				OutlinedTextField(
					value = text,
					onValueChange = { text = it },
					modifier = Modifier
						.fillMaxWidth()
						.heightIn(min = 120.dp, max = 260.dp)
						.verticalScroll(rememberScrollState()),
					shape = ShapeScale.cardShape,
					textStyle = MaterialTheme.typography.bodyMedium.copy(fontFamily = FontFamily.Monospace),
				)
				Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
					TextButton(
						enabled = !busy,
						onClick = {
							busy = true
							scope.launch {
								note = runCatching {
									Brain.saveSystemPrompt(baseUrl, text)
									"Saved. The next message uses it."
								}.getOrElse { it.message ?: "Could not save" }
								busy = false
							}
						},
					) { Text("Save", color = Accent) }
					TextButton(
						enabled = !busy,
						onClick = {
							busy = true
							scope.launch {
								note = runCatching {
									Brain.saveSystemPrompt(baseUrl, "")
									text = ""
									"Reset to the built-in prompt."
								}.getOrElse { it.message ?: "Could not reset" }
								busy = false
							}
						},
					) { Text("Reset", color = TextFaint) }
				}
				if (note.isNotBlank()) {
					Text(note, style = MaterialTheme.typography.labelSmall, color = TextMuted)
				}
			}
		}
	}
}
