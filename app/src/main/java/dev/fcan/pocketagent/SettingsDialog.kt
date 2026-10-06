package dev.fcan.pocketagent

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

@Composable
fun SettingsDialog(
	initial: Settings,
	onDismiss: () -> Unit,
	onSave: (Settings) -> Unit,
) {
	var brainUrl by remember { mutableStateOf(initial.brainUrl) }
	var provider by remember { mutableStateOf(initial.provider) }
	var model by remember { mutableStateOf(initial.model) }
	var apiKey by remember { mutableStateOf(initial.apiKey) }
	var repoUrl by remember { mutableStateOf(initial.repoUrl) }
	var repoToken by remember { mutableStateOf(initial.repoToken) }

	AlertDialog(
		onDismissRequest = onDismiss,
		title = { Text("Connect endpoint") },
		text = {
			Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
				OutlinedTextField(
					value = brainUrl,
					onValueChange = { brainUrl = it },
					label = { Text("Brain URL") },
					modifier = Modifier.fillMaxWidth(),
				)
				OutlinedTextField(
					value = provider,
					onValueChange = { provider = it },
					label = { Text("Provider (openai, anthropic, ...)") },
					modifier = Modifier.fillMaxWidth(),
				)
				OutlinedTextField(
					value = model,
					onValueChange = { model = it },
					label = { Text("Model") },
					modifier = Modifier.fillMaxWidth(),
				)
				OutlinedTextField(
					value = apiKey,
					onValueChange = { apiKey = it },
					label = { Text("API key") },
					modifier = Modifier.fillMaxWidth(),
				)
				OutlinedTextField(
					value = repoUrl,
					onValueChange = { repoUrl = it },
					label = { Text("Repo URL (its own source)") },
					modifier = Modifier.fillMaxWidth(),
				)
				OutlinedTextField(
					value = repoToken,
					onValueChange = { repoToken = it },
					label = { Text("GitHub token (to push)") },
					modifier = Modifier.fillMaxWidth(),
				)
			}
		},
		confirmButton = {
			TextButton(onClick = {
				onSave(Settings(brainUrl.trim(), provider.trim(), model.trim(), apiKey.trim(), repoUrl.trim(), repoToken.trim()))
			}) { Text("Save") }
		},
		dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
	)
}
