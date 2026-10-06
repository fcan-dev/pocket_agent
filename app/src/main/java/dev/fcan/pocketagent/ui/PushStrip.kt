package dev.fcan.pocketagent.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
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
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import dev.fcan.pocketagent.Brain
import dev.fcan.pocketagent.BuildState
import dev.fcan.pocketagent.BuildStatus
import dev.fcan.pocketagent.RepoTarget
import dev.fcan.pocketagent.RepoSummary
import dev.fcan.pocketagent.canPush
import dev.fcan.pocketagent.fetchBuildStatus
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * Push and build as a state of the sidebar, not a screen.
 *
 * It appears when a lane has changes and disappears when it does not, so there is never
 * a place to go to push, and never a push affordance sitting there with nothing to do.
 * The diff opens in place rather than in a modal, because reviewing a change and
 * approving it are the same act and should not be separated by navigation.
 */
@Composable
fun PushStrip(
	baseUrl: String,
	repoUrl: String,
	summary: RepoSummary,
	token: String,
	onChanged: () -> Unit,
	modifier: Modifier = Modifier,
) {
	var expanded by remember { mutableStateOf(false) }
	var diff by remember { mutableStateOf("") }
	var message by remember { mutableStateOf("") }
	var busy by remember { mutableStateOf(false) }
	var note by remember { mutableStateOf("") }
	var pushedSha by remember { mutableStateOf("") }
	var build by remember { mutableStateOf<BuildStatus?>(null) }
	val scope = rememberCoroutineScope()
	val uriHandler = LocalUriHandler.current

	LaunchedEffect(baseUrl, summary.files.size, expanded) {
		if (expanded) {
			diff = runCatching { Brain.repoDiff(baseUrl, summary.target) }.getOrDefault("")
		}
	}

	// Watch the run for a pushed commit. Stops on a terminal state, and gives up after
	// fifteen minutes so a run that never appears cannot poll forever.
	LaunchedEffect(pushedSha) {
		if (pushedSha.isBlank()) return@LaunchedEffect
		val deadline = System.currentTimeMillis() + 15 * 60_000
		while (System.currentTimeMillis() < deadline) {
			val status = fetchBuildStatus(repoUrl, token, pushedSha)
			if (status != null) build = status
			if (status?.state == BuildState.Success || status?.state == BuildState.Failure) return@LaunchedEffect
			delay(5_000)
		}
	}

	Column(
		modifier = modifier
			.fillMaxWidth()
			.padding(horizontal = 16.dp, vertical = 6.dp)
			.clip(ShapeScale.cardShape)
			.border(1.dp, Outline, ShapeScale.cardShape)
			.padding(12.dp),
		verticalArrangement = Arrangement.spacedBy(8.dp),
	) {
		Row(verticalAlignment = Alignment.CenterVertically) {
			Column(modifier = Modifier.weight(1f)) {
				Text(
					text = if (summary.target.triggersBuild) "Shell has changes" else "Canvas has changes",
					style = MaterialTheme.typography.labelLarge,
					color = TextPrimary,
				)
				Text(
					text = "${summary.files.size} file(s) · ${summary.branch ?: "?"}" +
						if (summary.target.triggersBuild) " · pushing builds an APK" else " · pushing builds nothing",
					style = MaterialTheme.typography.labelSmall,
					color = TextFaint,
				)
			}
			TextButton(onClick = { expanded = !expanded }) {
				Text(if (expanded) "Hide diff" else "Show diff", color = Accent)
			}
		}

		AnimatedVisibility(visible = expanded) {
			if (diff.isBlank()) {
				Text("No textual changes.", style = MaterialTheme.typography.labelSmall, color = TextFaint)
			} else {
				Text(
					text = diff.take(20_000),
					style = MaterialTheme.typography.labelSmall,
					color = TextMuted,
					fontFamily = FontFamily.Monospace,
					modifier = Modifier
						.fillMaxWidth()
						.heightIn(max = 260.dp)
						.verticalScroll(rememberScrollState())
						.background(SurfaceColor, ShapeScale.cardShape)
						.padding(10.dp),
				)
			}
		}

		OutlinedTextField(
			value = message,
			onValueChange = { message = it },
			label = { Text("Commit message") },
			modifier = Modifier.fillMaxWidth(),
			shape = ShapeScale.cardShape,
			enabled = !busy,
		)

		Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
			Button(
				enabled = !busy,
				shape = ShapeScale.pill,
				onClick = {
					busy = true
					scope.launch {
						note = runCatching {
							Brain.repoCommit(baseUrl, summary.target, message)
							message = ""
							onChanged()
							"Committed."
						}.getOrElse { it.message ?: "Commit failed" }
						busy = false
					}
				},
			) { Text(if (busy) "Committing" else "Commit") }

			TextButton(
				enabled = !busy && canPush(summary),
				onClick = {
					busy = true
					scope.launch {
						note = runCatching {
							val sha = Brain.repoPush(baseUrl, summary.target, token)
							if (summary.target.triggersBuild && sha.isNotBlank()) {
								pushedSha = sha
								build = null
								"Pushed. Watching the build."
							} else {
								"Pushed."
							}
						}.getOrElse { it.message ?: "Push failed" }
						busy = false
					}
				},
			) { Text("Push", color = if (canPush(summary)) Accent else TextFaint) }
		}

		if (!canPush(summary)) {
			Text(
				text = if (summary.target == RepoTarget.Canvas)
					"Set a canvas remote in Settings to back this up."
				else "Clone the repo first.",
				style = MaterialTheme.typography.labelSmall,
				color = TextFaint,
			)
		}

		if (note.isNotBlank()) {
			Text(note, style = MaterialTheme.typography.labelSmall, color = TextMuted)
		}

		build?.let { status ->
			BuildRow(status) { url -> uriHandler.openUri(url) }
		}
	}
}

/** The build's state, and on failure a way to open the run rather than guess. */
@Composable
private fun BuildRow(status: BuildStatus, onOpen: (String) -> Unit) {
	val (label, colour) = when (status.state) {
		BuildState.Queued -> "Queued" to TextMuted
		BuildState.Running -> "Building" to Accent
		BuildState.Success -> "Built" to Accent
		BuildState.Failure -> "Build failed" to Danger
		BuildState.Unknown -> "Waiting for the run" to TextFaint
	}

	Row(verticalAlignment = Alignment.CenterVertically) {
		Text(label, style = MaterialTheme.typography.labelLarge, color = colour)
		Text(
			text = status.detail,
			style = MaterialTheme.typography.labelSmall,
			color = TextFaint,
			modifier = Modifier.weight(1f).padding(start = 8.dp),
		)
		if (status.runUrl != null && status.state == BuildState.Failure) {
			TextButton(onClick = { onOpen(status.runUrl) }) {
				Text("Open run", color = Accent, style = MaterialTheme.typography.labelSmall)
			}
		}
	}
}
