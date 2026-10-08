package dev.fcan.pocketagent

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExposedDropdownMenuBox
import androidx.compose.material3.ExposedDropdownMenuDefaults
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

/** [this] plus a custom provider that is set but absent from the list. */
private fun List<String>.plusCustom(provider: String): List<String> {
	val custom = provider.takeIf { it.isNotBlank() && it !in this }
	return if (custom == null) this else this + custom
}

/**
 * The providers the brain does not answer for: first launch before the brain
 * is up, or the brain down while the dialog is open. Mirrors `ENV_BY_PROVIDER`
 * in `brain/server.mjs`; when the brain is reachable it wins, and any custom
 * provider already configured is kept in the list either way.
 */
private val FALLBACK_PROVIDERS = listOf(
	"openai", "anthropic", "google", "openrouter", "groq", "deepseek",
	"mistral", "xai", "together", "fireworks", "cerebras",
)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SettingsDialog(
	initial: Settings,
	baseUrl: String,
	onDismiss: () -> Unit,
	onSave: (Settings) -> Unit,
) {
	var brainUrl by remember { mutableStateOf(initial.brainUrl) }
	var provider by remember { mutableStateOf(initial.provider) }
	var model by remember { mutableStateOf(initial.model) }
	var apiKey by remember { mutableStateOf(initial.apiKey) }
	var repoUrl by remember { mutableStateOf(initial.repoUrl) }
	var repoToken by remember { mutableStateOf(initial.repoToken) }

	// Free entry is deliberately gone: a mistyped provider id fails deep inside
	// the provider with a cryptic error. The list comes from the brain itself, so
	// a provider the agent adds there appears here without a second list in sync.
	var providerExpanded by remember { mutableStateOf(false) }
	var providers by remember { mutableStateOf(FALLBACK_PROVIDERS.plusCustom(provider)) }
	LaunchedEffect(baseUrl) {
		Brain.providers(baseUrl)?.takeIf { it.isNotEmpty() }?.let { providers = it.plusCustom(provider) }
	}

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
				ExposedDropdownMenuBox(
					expanded = providerExpanded,
					onExpandedChange = { providerExpanded = it },
				) {
					OutlinedTextField(
						value = provider,
						onValueChange = {},
						readOnly = true,
						label = { Text("Provider") },
						trailingIcon = { ExposedDropdownMenuDefaults.TrailingIcon(expanded = providerExpanded) },
						modifier = Modifier
							.fillMaxWidth()
							.menuAnchor(),
					)
					ExposedDropdownMenu(
						expanded = providerExpanded,
						onDismissRequest = { providerExpanded = false },
					) {
						providers.forEach { name ->
							DropdownMenuItem(
								text = { Text(name) },
								onClick = {
									provider = name
									providerExpanded = false
								},
							)
						}
					}
				}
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
