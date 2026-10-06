package dev.fcan.pocketagent

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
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
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch

/**
 * The review step: what the agent changed, with commit and push kept in the
 * user's hands. Git is the safety net, so nothing lands without a tap here.
 */
@Composable
fun ChangesDialog(
	baseUrl: String,
	repoUrl: String,
	token: String,
	onDismiss: () -> Unit,
	onChanged: () -> Unit,
	onTokenSaved: (String) -> Unit,
) {
	var status by remember { mutableStateOf<RepoStatus?>(null) }
	var diff by remember { mutableStateOf("") }
	var url by remember { mutableStateOf(repoUrl) }
	var tokenField by remember { mutableStateOf(token) }
	var message by remember { mutableStateOf("") }
	var busy by remember { mutableStateOf(false) }
	var note by remember { mutableStateOf("") }
	val scope = rememberCoroutineScope()

	suspend fun refresh() {
		val next = runCatching { Brain.repoStatus(baseUrl) }.getOrNull()
		status = next
		diff = if (next?.cloned == true) runCatching { Brain.repoDiff(baseUrl) }.getOrDefault("") else ""
	}

	LaunchedEffect(baseUrl) { refresh() }

	AlertDialog(
		onDismissRequest = onDismiss,
		title = { Text("Your changes") },
		text = {
			Column(
				modifier = Modifier.heightIn(max = 420.dp).verticalScroll(rememberScrollState()),
				verticalArrangement = Arrangement.spacedBy(8.dp),
			) {
				val current = status
				when {
					current == null -> Text("Brain not reachable.")

					!current.cloned -> {
						Text("No copy of the repo on the phone yet. Clone it once and the agent can edit its own source.")
						OutlinedTextField(url, { url = it }, label = { Text("Repo URL") }, modifier = Modifier.fillMaxWidth())
						OutlinedTextField(
							tokenField,
							{ tokenField = it },
							label = { Text("GitHub token (needed for a private repo)") },
							modifier = Modifier.fillMaxWidth(),
						)
						Button(
							enabled = !busy,
							onClick = {
								busy = true
								scope.launch {
									note = runCatching {
										Brain.repoClone(baseUrl, url.trim(), tokenField.trim())
										// Also keep it in app settings: the in-app updater needs it to
										// read the private repo's releases.
										onTokenSaved(tokenField.trim())
										refresh()
										onChanged()
										"Cloned."
									}.getOrElse { it.message ?: "Clone failed" }
									busy = false
								}
							},
						) { Text(if (busy) "Cloning..." else "Clone repo") }
					}

					else -> {
						Text("branch ${current.branch ?: "?"} · ${current.files.size} changed file(s)")
						current.files.forEach { file ->
							Text(
								"${file.state}: ${file.path}",
								fontFamily = FontFamily.Monospace,
								style = MaterialTheme.typography.labelSmall,
							)
						}
						if (diff.isBlank()) {
							Text("No changes yet. Ask the agent to change something.")
						} else {
							Text(
								diff.take(20_000),
								fontFamily = FontFamily.Monospace,
								style = MaterialTheme.typography.labelSmall,
							)
						}
						OutlinedTextField(
							message,
							{ message = it },
							label = { Text("Commit message") },
							modifier = Modifier.fillMaxWidth(),
						)
						Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
							Button(
								enabled = !busy && current.files.isNotEmpty(),
								onClick = {
									busy = true
									scope.launch {
										note = runCatching {
											Brain.repoCommit(baseUrl, message)
											message = ""
											refresh()
											onChanged()
											"Committed."
										}.getOrElse { it.message ?: "Commit failed" }
										busy = false
									}
								},
							) { Text("Commit") }
							TextButton(
								enabled = !busy,
								onClick = {
									busy = true
									scope.launch {
										note = runCatching {
											Brain.repoPush(baseUrl, tokenField.trim())
											onChanged()
											"Pushed. GitHub Actions is building the new APK."
										}.getOrElse { it.message ?: "Push failed" }
										busy = false
									}
								},
							) { Text("Push") }
						}
					}
				}
				if (note.isNotBlank()) {
					Text(note, style = MaterialTheme.typography.labelMedium)
				}
			}
		},
		confirmButton = { TextButton(onClick = onDismiss) { Text("Close") } },
	)
}
