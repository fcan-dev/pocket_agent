package dev.fcan.pocketagent.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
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
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import dev.fcan.pocketagent.Brain
import dev.fcan.pocketagent.BuildState
import dev.fcan.pocketagent.BuildStatus
import dev.fcan.pocketagent.RepoSummary
import dev.fcan.pocketagent.fetchBuildStatus
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * The two permanent lanes, as a screen rather than a strip that comes and goes.
 *
 * Every lane always shows a designed state: not cloned, dirty, unpushed, or
 * clean. A commit no longer makes the push disappear — unpushed commits are
 * their own state, counted by the brain.
 */
@Composable
fun GitScreen(
	baseUrl: String,
	repoUrl: String,
	repoToken: String,
	shell: RepoSummary?,
	canvas: RepoSummary?,
	onRepoChanged: () -> Unit,
	onOpenSettings: () -> Unit,
	modifier: Modifier = Modifier,
) {
	Column(
		modifier = modifier
			.fillMaxSize()
			.padding(20.dp)
			.verticalScroll(rememberScrollState()),
		verticalArrangement = Arrangement.spacedBy(12.dp),
	) {
		LaneCard(
			summary = shell,
			title = "Shell",
			subtitle = "Its own source · pushing builds an APK",
			isShell = true,
			baseUrl = baseUrl,
			repoUrl = repoUrl,
			token = repoToken,
			onChanged = onRepoChanged,
			onOpenSettings = onOpenSettings,
		)
		LaneCard(
			summary = canvas,
			title = "Canvas",
			subtitle = "The widgets · pushing is backup only",
			isShell = false,
			baseUrl = baseUrl,
			repoUrl = repoUrl,
			token = repoToken,
			onChanged = onRepoChanged,
			onOpenSettings = onOpenSettings,
		)
	}
}

@Composable
private fun LaneCard(
	summary: RepoSummary?,
	title: String,
	subtitle: String,
	isShell: Boolean,
	baseUrl: String,
	repoUrl: String,
	token: String,
	onChanged: () -> Unit,
	onOpenSettings: () -> Unit,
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

	LaunchedEffect(baseUrl, summary?.files?.size, summary?.ahead, expanded) {
		if (expanded && summary?.cloned == true) {
			diff = runCatching { Brain.repoDiff(baseUrl, summary.target) }.getOrDefault("")
		}
	}

	// Watch the run for a pushed commit. Stops on a terminal state, and gives up
	// after fifteen minutes so a run that never appears cannot poll forever.
	LaunchedEffect(pushedSha) {
		if (pushedSha.isBlank() || !isShell) return@LaunchedEffect
		val deadline = System.currentTimeMillis() + 15 * 60_000
		while (System.currentTimeMillis() < deadline) {
			val status = fetchBuildStatus(repoUrl, token, pushedSha)
			if (status != null) build = status
			if (status?.state == BuildState.Success || status?.state == BuildState.Failure) return@LaunchedEffect
			delay(5_000)
		}
	}

	Column(
		modifier = Modifier
			.fillMaxWidth()
			.clip(ShapeScale.cardShape)
			.border(1.dp, Outline, ShapeScale.cardShape)
			.padding(14.dp),
		verticalArrangement = Arrangement.spacedBy(10.dp),
	) {
		Row(verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
			Column(modifier = Modifier.weight(1f)) {
				Text(text = title, style = MaterialTheme.typography.titleMedium, color = TextPrimary)
				Text(
					text = subtitle,
					style = MaterialTheme.typography.labelSmall,
					color = TextFaint,
				)
			}
			if (summary != null) {
				Text(
					text = when {
						!summary.cloned -> "not cloned"
						summary.isClean -> "Up to date"
						else -> buildString {
							if (summary.isDirty) append("${summary.files.size} changed")
							if (summary.hasUnpushed) {
								if (isNotEmpty()) append(" · ")
								append("${summary.ahead} unpushed")
							}
						}
					},
					style = MaterialTheme.typography.labelLarge,
					color = if (summary.isClean) TextFaint else Accent,
				)
			}
		}

		if (summary == null) {
			Text("Waiting for the brain…", style = MaterialTheme.typography.labelLarge, color = TextFaint)
		} else if (!summary.cloned) {
			if (isShell) {
				Text(
					text = "The agent's own source is not cloned yet.",
					style = MaterialTheme.typography.labelLarge,
					color = TextMuted,
				)
				Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
					Button(
						enabled = !busy && repoUrl.isNotBlank(),
						shape = ShapeScale.pill,
						onClick = {
							busy = true
							scope.launch {
								note = runCatching {
									Brain.repoClone(baseUrl, summary.target, repoUrl, token)
									onChanged()
									"Cloned."
								}.getOrElse { it.message ?: "Clone failed" }
								busy = false
							}
						},
					) { Text(if (busy) "Cloning" else "Clone") }
					if (repoUrl.isBlank()) {
						TextButton(onClick = onOpenSettings) {
							Text("Set the repo URL in Settings", color = Accent, style = MaterialTheme.typography.labelSmall)
						}
					}
				}
			} else {
				Text(
					text = "No canvas repository yet.",
					style = MaterialTheme.typography.labelLarge,
					color = TextMuted,
				)
			}
		} else {
			if (summary.isDirty) {
				Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
					Row(verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
						Text(
							text = "Changed files",
							style = MaterialTheme.typography.labelLarge,
							color = TextPrimary,
							modifier = Modifier.weight(1f),
						)
						TextButton(onClick = { expanded = !expanded }) {
							Text(if (expanded) "Hide diff" else "Show diff", color = Accent, style = MaterialTheme.typography.labelLarge)
						}
					}
					summary.files.forEach { file ->
						Text(
							text = "${file.state} · ${file.path}",
							style = MaterialTheme.typography.labelSmall,
							color = TextMuted,
							fontFamily = FontFamily.Monospace,
						)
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
				}
			}

			if (summary.hasUnpushed) {
				Row(verticalAlignment = androidx.compose.ui.Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
					Text(
						text = "${summary.ahead} commit(s) not pushed",
						style = MaterialTheme.typography.labelLarge,
						color = TextPrimary,
						modifier = Modifier.weight(1f),
					)
					TextButton(
						enabled = !busy && summary.canPush,
						onClick = {
							busy = true
							scope.launch {
								note = runCatching {
									val sha = Brain.repoPush(baseUrl, summary.target, token)
									if (isShell && sha.isNotBlank()) {
										pushedSha = sha
										build = null
										"Pushed. Watching the build."
									} else {
										"Pushed."
									}
								}.getOrElse { it.message ?: "Push failed" }
								onChanged()
								busy = false
							}
						},
					) { Text("Push", color = if (summary.canPush && !busy) Accent else TextFaint) }
				}
				if (!summary.hasRemote) {
					Text(
						text = if (isShell) "Set the repo URL in Settings to push." else "Set a canvas remote in Settings to back this up.",
						style = MaterialTheme.typography.labelSmall,
						color = TextFaint,
					)
				}
			}

			if (summary.isClean) {
				Text("Up to date.", style = MaterialTheme.typography.labelLarge, color = TextFaint)
			}

			if (note.isNotBlank()) {
				Text(note, style = MaterialTheme.typography.labelSmall, color = TextMuted)
			}

			build?.let { status ->
				BuildRow(status) { url -> uriHandler.openUri(url) }
			}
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

	Row(verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
		Text(label, style = MaterialTheme.typography.labelLarge, color = colour)
		Text(
			text = status.detail,
			style = MaterialTheme.typography.labelSmall,
			color = TextFaint,
			modifier = Modifier.weight(1f).padding(start = 8.dp),
		)
		if (status.runUrl != null && status.state == BuildState.Failure) {
			TextButton(onClick = { onOpen(status.runUrl!!) }) {
				Text("Open run", color = Accent, style = MaterialTheme.typography.labelSmall)
			}
		}
	}
}
