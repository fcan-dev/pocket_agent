package dev.fcan.pocketagent.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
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
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import dev.fcan.pocketagent.Health
import dev.fcan.pocketagent.Msg
import dev.fcan.pocketagent.RepoSummary
import dev.fcan.pocketagent.Update
import dev.fcan.pocketagent.pushStripVisible

/**
 * Whether the sidebar is showing.
 *
 * Deliberately plain Kotlin with no Android dependencies, so the one piece of sidebar
 * logic is a unit test rather than an instrumented one.
 */
class SidebarState {
	var isOpen by mutableStateOf(false)
		private set

	fun open() {
		isOpen = true
	}

	fun close() {
		isOpen = false
	}
}

/**
 * The chat sidebar.
 *
 * This is the only place the agent is driven from, so the conversation, the brain's
 * health, the update and the push flow all live here rather than scattered across the
 * app. The canvas stays free of shell furniture.
 */
@Composable
fun ChatPanel(
	health: Health?,
	startNote: String,
	logTail: String,
	update: Update?,
	updateBusy: Boolean,
	updateNote: String,
	messages: List<Msg>,
	input: String,
	busy: Boolean,
	baseUrl: String,
	repoToken: String,
	repoUrl: String,
	summaries: List<RepoSummary>,
	onRepoChanged: () -> Unit,
	onInput: (String) -> Unit,
	onSend: () -> Unit,
	onRestart: () -> Unit,
	onInstall: () -> Unit,
	onOpenSettings: () -> Unit,
	modifier: Modifier = Modifier,
) {
	Column(
		modifier = modifier
			.fillMaxSize()
			.background(SurfaceColor),
	) {
		Row(
			modifier = Modifier.fillMaxWidth().padding(start = 20.dp, end = 8.dp, top = 16.dp, bottom = 8.dp),
			verticalAlignment = Alignment.CenterVertically,
		) {
			Text(
				text = "Chat",
				style = MaterialTheme.typography.titleLarge,
				color = TextPrimary,
				modifier = Modifier.weight(1f),
			)
			TextButton(onClick = onOpenSettings) { Text("Settings", color = Accent) }
		}

		BrainHealth(health = health, startNote = startNote, logTail = logTail, onRestart = onRestart)

		PromptSection(baseUrl = baseUrl)

		update?.let {
			UpdateStrip(update = it, busy = updateBusy, note = updateNote, onInstall = onInstall)
		}

		LazyColumn(
			modifier = Modifier.weight(1f).fillMaxWidth().padding(horizontal = 16.dp),
			verticalArrangement = Arrangement.spacedBy(10.dp),
		) {
			itemsIndexed(messages) { index, message ->
				// The placeholder belongs to the live bubble only; finished bubbles
				// that ended with nothing say so with a dot, not a spinner.
				MessageBubble(message, working = busy && index == messages.lastIndex)
			}
		}

		// Both lanes, in order of consequence: the shell one builds an APK, so it comes
		// first. Each appears only when its repo actually has something to push.
		summaries.filter { pushStripVisible(it) }.forEach { summary ->
			PushStrip(
				baseUrl = baseUrl,
				repoUrl = repoUrl,
				summary = summary,
				token = repoToken,
				onChanged = onRepoChanged,
			)
		}

		Row(
			modifier = Modifier.fillMaxWidth().padding(16.dp),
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
}

/**
 * Brain health, as a quiet line rather than a loud banner.
 *
 * A status that is fine most of the time should not shout every time it is fine. It
 * earns colour only when something is wrong, and shows the log only then.
 */
@Composable
private fun BrainHealth(health: Health?, startNote: String, logTail: String, onRestart: () -> Unit) {
	val ok = health != null
	val label = when {
		!ok -> "Brain not responding"
		!health.keySet -> "Running · ${health.node} · no API key"
		else -> "Running · ${health.node} · ${health.provider}/${health.model}"
	}

	Column(modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp)) {
		Row(verticalAlignment = Alignment.CenterVertically) {
			Box(
				modifier = Modifier
					.size(6.dp)
					.clip(ShapeScale.pill)
					.background(if (ok) Accent else Danger),
			)
			Text(
				text = label,
				style = MaterialTheme.typography.labelSmall,
				color = if (ok) TextMuted else Danger,
				modifier = Modifier.weight(1f).padding(start = 8.dp),
			)
			TextButton(onClick = onRestart) {
				Text("Restart", color = Accent, style = MaterialTheme.typography.labelSmall)
			}
		}
		if (!ok) {
			Text(startNote, style = MaterialTheme.typography.labelSmall, color = TextFaint)
			if (logTail.isNotBlank()) {
				Text(
					text = logTail.takeLast(1200),
					style = MaterialTheme.typography.labelSmall,
					color = TextFaint,
					fontFamily = FontFamily.Monospace,
					modifier = Modifier.padding(top = 4.dp),
				)
			}
		}
	}
}

@Composable
private fun UpdateStrip(update: Update, busy: Boolean, note: String, onInstall: () -> Unit) {
	Column(
		modifier = Modifier
			.fillMaxWidth()
			.padding(horizontal = 16.dp, vertical = 6.dp)
			.clip(ShapeScale.cardShape)
			.border(1.dp, Outline, ShapeScale.cardShape)
			.padding(12.dp),
	) {
		Row(verticalAlignment = Alignment.CenterVertically) {
			Text(
				text = "Update available · build ${update.versionCode}",
				style = MaterialTheme.typography.labelLarge,
				color = TextPrimary,
				modifier = Modifier.weight(1f),
			)
			Button(enabled = !busy, onClick = onInstall, shape = ShapeScale.pill) {
				Text(if (busy) "Installing" else "Install")
			}
		}
		if (note.isNotBlank()) {
			Text(note, style = MaterialTheme.typography.labelSmall, color = TextFaint)
		}
	}
}

/**
 * A message. The user's side carries the accent tint, the agent's side does not, so a
 * transcript can be scanned by shape and colour without reading it.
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
