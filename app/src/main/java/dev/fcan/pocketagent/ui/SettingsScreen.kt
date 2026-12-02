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
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExposedDropdownMenuBox
import androidx.compose.material3.ExposedDropdownMenuDefaults
import androidx.compose.material3.LinearProgressIndicator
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
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import dev.fcan.pocketagent.Brain
import dev.fcan.pocketagent.Endpoint
import dev.fcan.pocketagent.Health
import dev.fcan.pocketagent.Settings
import dev.fcan.pocketagent.Update
import dev.fcan.pocketagent.UpdateDownload
import dev.fcan.pocketagent.Provisioning
import dev.fcan.pocketagent.catalogLabel
import dev.fcan.pocketagent.parseEndpoints
import dev.fcan.pocketagent.parseProvisioning
import dev.fcan.pocketagent.parsePromptSections
import dev.fcan.pocketagent.parseSystemPrompt
import dev.fcan.pocketagent.sourceLabel
import dev.fcan.pocketagent.slug
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

/**
 * Settings, as a screen with its own tabs.
 *
 * The brain URL is not among them on purpose: the brain always runs at one
 * address on this device, and a setting nobody should ever change is not a
 * setting. What is here: the endpoint the model comes from, the brain itself
 * (status, restart, the app update), the prompt the agent works from, and the
 * remote the Git screen pushes to.
 */
private enum class SettingsTab { Endpoint, Brain, Prompt, Repo }

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SettingsScreen(
	settings: Settings,
	baseUrl: String,
	providers: List<String>?,
	configJson: String?,
	health: Health?,
	startNote: String,
	logTail: String,
	update: Update?,
	updateProgress: UpdateDownload.State?,
	updateNote: String,
	onSaveSettings: (Settings) -> Unit,
	onConfigChanged: () -> Unit,
	onRestart: () -> Unit,
	onInstall: () -> Unit,
	modifier: Modifier = Modifier,
) {
	var tab by remember { mutableStateOf(SettingsTab.Endpoint) }
	val scope = rememberCoroutineScope()

	Column(modifier = modifier.fillMaxSize()) {
		// The settings tabs sit where the screen content starts: quiet text,
		// an accent bar under the selection, like the top bar above.
		Row(
			modifier = Modifier.fillMaxWidth().padding(start = 20.dp, end = 12.dp, top = 4.dp),
		) {
			SettingsTab.entries.forEach { t ->
				SettingsTabLabel(t.name, selected = tab == t) { tab = t }
			}
		}

		Column(
			modifier = Modifier
				.weight(1f)
				.fillMaxWidth()
				.padding(20.dp)
				.verticalScroll(rememberScrollState()),
			verticalArrangement = Arrangement.spacedBy(12.dp),
		) {
			when (tab) {
				SettingsTab.Endpoint -> EndpointTab(
					settings = settings,
					baseUrl = baseUrl,
					providers = providers,
					endpoints = parseEndpoints(configJson ?: ""),
					provisioning = parseProvisioning(configJson ?: ""),
					onSaveSettings = onSaveSettings,
					onConfigChanged = onConfigChanged,
					onSaveEndpoints = { list ->
						scope.launch {
							val arr = JSONArray()
							list.forEach { e ->
								arr.put(JSONObject().put("name", e.name).put("baseUrl", e.baseUrl).put("apiKey", e.apiKey))
							}
							runCatching { Brain.saveConfig(baseUrl, JSONObject().put("endpoints", arr)) }
							onConfigChanged()
						}
					},
				)
				SettingsTab.Brain -> BrainTab(
					health = health,
					startNote = startNote,
					logTail = logTail,
					update = update,
					updateProgress = updateProgress,
					updateNote = updateNote,
					onRestart = onRestart,
					onInstall = onInstall,
				)
				SettingsTab.Prompt -> PromptTab(
					configJson = configJson,
					onSave = { prompt ->
						scope.launch {
							runCatching { Brain.saveConfig(baseUrl, JSONObject().put("systemPrompt", prompt)) }
							onConfigChanged()
						}
					},
				)
				SettingsTab.Repo -> RepoTab(
					settings = settings,
					onSaveSettings = onSaveSettings,
				)
			}
		}
	}
}

@Composable
private fun SettingsTabLabel(label: String, selected: Boolean, onClick: () -> Unit) {
	Column(
		modifier = Modifier
			.padding(horizontal = 10.dp, vertical = 6.dp)
			.clickable(onClick = onClick),
		horizontalAlignment = Alignment.CenterHorizontally,
	) {
		Text(
			text = label,
			style = if (selected) MaterialTheme.typography.titleMedium else MaterialTheme.typography.labelLarge,
			color = if (selected) TextPrimary else TextMuted,
		)
		Box(
			modifier = Modifier
				.padding(top = 2.dp)
				.width(20.dp)
				.height(2.dp)
				.clip(ShapeScale.pill)
				.background(if (selected) Accent else androidx.compose.ui.graphics.Color.Transparent),
		)
	}
}

// --------------------------------------------------------------------------- Endpoint

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun EndpointTab(
	settings: Settings,
	baseUrl: String,
	providers: List<String>?,
	endpoints: List<Endpoint>,
	provisioning: Provisioning,
	onSaveSettings: (Settings) -> Unit,
	onConfigChanged: () -> Unit,
	onSaveEndpoints: (List<Endpoint>) -> Unit,
) {
	var provider by remember { mutableStateOf(settings.provider) }
	var model by remember { mutableStateOf(settings.model) }
	var apiKey by remember { mutableStateOf(settings.apiKey) }
	var models by remember { mutableStateOf<List<String>?>(null) }
	var providerExpanded by remember { mutableStateOf(false) }
	var modelExpanded by remember { mutableStateOf(false) }
	var syncing by remember { mutableStateOf(false) }
	var syncNote by remember { mutableStateOf("") }
	val scope = rememberCoroutineScope()

	// A provider's model list is a property of the server: ask for it when the
	// selection changes. Built-ins answer from the catalog; custom endpoints
	// probe their /models.
	LaunchedEffect(provider, baseUrl) {
		models = runCatching { Brain.models(baseUrl, provider) }.getOrNull()
	}

	val customSlugs = endpoints.map { slug(it.name) }
	val isCustom = provider in customSlugs

	Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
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
				modifier = Modifier.fillMaxWidth().menuAnchor(),
				shape = ShapeScale.cardShape,
			)
			ExposedDropdownMenu(
				expanded = providerExpanded,
				onDismissRequest = { providerExpanded = false },
			) {
				providers?.forEachIndexed { i, name ->
					val customItem = name in customSlugs
					// One divider before the first custom entry: a group label, not
					// a second list to keep in sync.
					if (customItem && (i == 0 || providers[i - 1] !in customSlugs)) {
						DropdownMenuItem(
							text = { Text("Local endpoints", color = TextFaint, style = MaterialTheme.typography.labelSmall) },
							onClick = {},
						)
					}
					DropdownMenuItem(
						// firstOrNull: a stale config must degrade to the slug, not crash the menu.
						text = { Text(endpoints.firstOrNull { slug(it.name) == name }?.name ?: name) },
						onClick = {
							provider = name
							providerExpanded = false
						},
					)
				}
			}
		}

		val modelList = models
		if (!modelList.isNullOrEmpty()) {
			ExposedDropdownMenuBox(
				expanded = modelExpanded,
				onExpandedChange = { modelExpanded = it },
			) {
				OutlinedTextField(
					value = model,
					onValueChange = {},
					readOnly = true,
					label = { Text("Model") },
					trailingIcon = { ExposedDropdownMenuDefaults.TrailingIcon(expanded = modelExpanded) },
					modifier = Modifier.fillMaxWidth().menuAnchor(),
					shape = ShapeScale.cardShape,
				)
				ExposedDropdownMenu(
					expanded = modelExpanded,
					onDismissRequest = { modelExpanded = false },
				) {
					modelList.forEach { m ->
						DropdownMenuItem(
							text = { Text(m) },
							onClick = {
								model = m
								modelExpanded = false
							},
						)
					}
				}
			}
		} else {
			OutlinedTextField(
				value = model,
				onValueChange = { model = it },
				label = { Text("Model") },
				modifier = Modifier.fillMaxWidth(),
				shape = ShapeScale.cardShape,
			)
		}

		OutlinedTextField(
			value = apiKey,
			onValueChange = { apiKey = it },
			label = { Text("API key" + if (isCustom) " (not needed for local endpoints)" else "") },
			supportingText = { Text(if (apiKey.isBlank()) "empty keeps the key already in use" else "saving replaces it") },
			modifier = Modifier.fillMaxWidth(),
			shape = ShapeScale.cardShape,
			singleLine = true,
			visualTransformation = PasswordVisualTransformation(),
			keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
		)

		// Where each value is coming from. A fork build reads its model key off
		// the repo's Actions variables, so the screen has to say so — otherwise a
		// field that looks empty is a mystery, and a value that will not budge
		// looks like a bug.
		val prov = provisioning
		Row(
			modifier = Modifier.fillMaxWidth(),
			horizontalArrangement = Arrangement.SpaceBetween,
			verticalAlignment = Alignment.CenterVertically,
		) {
			Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
				Text(
					"key: ${sourceLabel(prov, "apiKey", prov.keySet)}   model: ${sourceLabel(prov, "model", model.isNotBlank())}",
					style = MaterialTheme.typography.labelSmall,
					color = TextFaint,
				)
				catalogLabel(prov.catalogGeneratedAt).takeIf { it.isNotEmpty() }?.let {
					Text(it, style = MaterialTheme.typography.labelSmall, color = TextFaint)
				}
				// A warning is a thing to fix, so it wears the same colour the app
				// uses everywhere something is wrong.
				prov.warnings.forEach {
					Text(it, style = MaterialTheme.typography.labelSmall, color = Danger)
				}
				if (syncNote.isNotEmpty()) {
					Text(syncNote, style = MaterialTheme.typography.labelSmall, color = TextMuted)
				}
			}
			TextButton(
				enabled = !syncing,
				onClick = {
					syncing = true
					scope.launch {
						val report = runCatching { Brain.syncSecrets(baseUrl) }
						syncing = false
						syncNote = report.getOrNull()?.let { raw ->
							val p = parseProvisioning(raw)
							listOfNotNull(
								p.variables.takeIf { it.isNotEmpty() }?.let { "read ${it.joinToString(", ")}" },
								p.warnings.firstOrNull(),
							).joinToString(" · ")
						} ?: "the repo could not be read"
					}
				},
			) { Text("Sync") }
		}
		if (prov.overridden.isNotEmpty()) {
			TextButton(
				onClick = {
					syncing = true
					scope.launch {
						runCatching { Brain.saveConfig(baseUrl, JSONObject().put("overridden", JSONArray())) }
						syncing = false
						onConfigChanged()
						syncNote = "GitHub's values are in charge again"
					}
				},
			) { Text("Follow GitHub again") }
		}

		Button(
			shape = ShapeScale.pill,
			onClick = { onSaveSettings(settings.copy(provider = provider, model = model, apiKey = apiKey)) },
		) { Text("Save") }

		Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
			Text("Local endpoints", style = MaterialTheme.typography.titleMedium, color = TextPrimary)
			Text(
				text = "An OpenAI-compatible server on your network, e.g. llama.cpp: http://192.168.1.50:8080/v1",
				style = MaterialTheme.typography.labelSmall,
				color = TextFaint,
			)
			endpoints.forEach { e ->
				Row(
					modifier = Modifier
						.fillMaxWidth()
						.clip(ShapeScale.cardShape)
						.border(1.dp, Outline, ShapeScale.cardShape)
						.padding(12.dp),
					verticalAlignment = Alignment.CenterVertically,
				) {
					Column(modifier = Modifier.weight(1f)) {
						Text(e.name, style = MaterialTheme.typography.labelLarge, color = TextPrimary)
						Text(e.baseUrl, style = MaterialTheme.typography.labelSmall, color = TextFaint)
					}
					TextButton(onClick = { onSaveEndpoints(endpoints.filter { it.name != e.name }) }) {
						Text("Remove", color = Danger, style = MaterialTheme.typography.labelSmall)
					}
				}
			}
			AddEndpointForm(
				baseUrl = baseUrl,
				onAdd = { e -> onSaveEndpoints(endpoints + e) },
			)
		}
	}
}

@Composable
private fun AddEndpointForm(baseUrl: String, onAdd: (Endpoint) -> Unit) {
	var expanded by remember { mutableStateOf(false) }
	var name by remember { mutableStateOf("") }
	var url by remember { mutableStateOf("") }
	var key by remember { mutableStateOf("") }
	var busy by remember { mutableStateOf(false) }
	var note by remember { mutableStateOf("") }
	val scope = rememberCoroutineScope()

	// The app owns the list of endpoints and posts it whole, so removals and
	// additions are the same shape of change.
	Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
		if (!expanded) {
			TextButton(onClick = { expanded = true }) { Text("Add endpoint", color = Accent) }
		} else {
			Column(
				modifier = Modifier
					.fillMaxWidth()
					.clip(ShapeScale.cardShape)
					.border(1.dp, Outline, ShapeScale.cardShape)
					.padding(10.dp),
				verticalArrangement = Arrangement.spacedBy(8.dp),
			) {
				OutlinedTextField(
					value = name,
					onValueChange = { name = it },
					label = { Text("Name") },
					placeholder = { Text("e.g. Local Mac", color = TextFaint) },
					// A placeholder vanishes on the first keystroke; the example has to
					// survive it, or there is nothing to copy from while typing.
					supportingText = if (name.isNotEmpty()) {
						{ Text("e.g. Local Mac", color = TextFaint) }
					} else null,
					modifier = Modifier.fillMaxWidth(),
					shape = ShapeScale.cardShape,
				)
				OutlinedTextField(
					value = url,
					onValueChange = { url = it },
					label = { Text("Base URL") },
					placeholder = { Text("http://192.168.1.50:8080/v1", color = TextFaint) },
					supportingText = if (url.isNotEmpty()) {
						{ Text("Example: http://192.168.1.50:8080/v1", color = TextFaint) }
					} else null,
					modifier = Modifier.fillMaxWidth(),
					shape = ShapeScale.cardShape,
				)
				OutlinedTextField(
					value = key,
					onValueChange = { key = it },
					label = { Text("API key (optional)") },
					modifier = Modifier.fillMaxWidth(),
					shape = ShapeScale.cardShape,
				)
				Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
					Button(
						enabled = !busy && name.isNotBlank() && url.isNotBlank(),
						shape = ShapeScale.pill,
						onClick = {
							busy = true
							note = ""
							scope.launch {
								// Probe before saving: an unreachable server is an error
								// here, not a dead dropdown entry later.
								val ok = runCatching { Brain.probeEndpoint(baseUrl, url) }.isSuccess
								if (ok) {
									onAdd(Endpoint(name.trim(), url.trim(), key.trim()))
									name = ""
									url = ""
									key = ""
									expanded = false
								} else {
									note = "Cannot reach that server. Is it running, and on the same network?"
								}
								busy = false
							}
						},
					) { Text(if (busy) "Checking…" else "Add") }
					TextButton(enabled = !busy, onClick = { expanded = false }) { Text("Cancel", color = TextFaint) }
				}
				if (note.isNotBlank()) {
					Text(note, style = MaterialTheme.typography.labelSmall, color = Danger)
				}
			}
		}
	}
}

// --------------------------------------------------------------------------- Brain

@Composable
private fun BrainTab(
	health: Health?,
	startNote: String,
	logTail: String,
	update: Update?,
	updateProgress: UpdateDownload.State?,
	updateNote: String,
	onRestart: () -> Unit,
	onInstall: () -> Unit,
) {
	val ok = health != null
	val label = when {
		!ok -> "Brain not responding"
		!health.keySet -> "Running · ${health.node} · no API key"
		else -> "Running · ${health.node} · ${health.provider}/${health.model}"
	}

	Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
		Row(verticalAlignment = Alignment.CenterVertically) {
			Box(
				modifier = Modifier
					.size(6.dp)
					.clip(ShapeScale.pill)
					.background(if (ok) Accent else Danger),
			)
			Text(
				text = label,
				style = MaterialTheme.typography.labelLarge,
				color = if (ok) TextPrimary else Danger,
				modifier = Modifier.weight(1f).padding(start = 8.dp),
			)
			TextButton(onClick = onRestart) {
				Text("Restart", color = Accent, style = MaterialTheme.typography.labelLarge)
			}
		}

		if (ok) {
			Text(
				text = "Build ${health.build} · up ${health.uptimeMs / 60_000}m",
				style = MaterialTheme.typography.labelSmall,
				color = TextFaint,
			)
		} else {
			Text(startNote, style = MaterialTheme.typography.labelSmall, color = TextFaint)
			if (logTail.isNotBlank()) {
				Text(
					text = logTail.takeLast(1200),
					style = MaterialTheme.typography.labelSmall,
					color = TextFaint,
					fontFamily = FontFamily.Monospace,
				)
			}
		}

		update?.let {
			UpdateStrip(update = it, progress = updateProgress, note = updateNote, onInstall = onInstall)
		}
	}
}

@Composable
private fun UpdateStrip(update: Update, progress: UpdateDownload.State?, note: String, onInstall: () -> Unit) {
	val running = progress?.running == true
	Column(
		modifier = Modifier
			.fillMaxWidth()
			.clip(ShapeScale.cardShape)
			.border(1.dp, Outline, ShapeScale.cardShape)
			.padding(12.dp),
		verticalArrangement = Arrangement.spacedBy(8.dp),
	) {
		Row(verticalAlignment = Alignment.CenterVertically) {
			Text(
				text = update.versionName?.let { "Update available · $it" }
					?: "Update available · build ${update.versionCode}",
				style = MaterialTheme.typography.labelLarge,
				color = TextPrimary,
				modifier = Modifier.weight(1f),
			)
			Button(enabled = !running, onClick = onInstall, shape = ShapeScale.pill) {
				Text(
					when {
						running -> progress?.percent?.let { "$it%" } ?: "Downloading"
						progress?.done == true -> "Install"
						else -> "Install"
					},
				)
			}
		}
		if (running) {
			val fraction = progress?.fraction
			// No Content-Length means no honest percentage: an indeterminate bar
			// still says "working", a fake number would lie.
			if (fraction != null) {
				LinearProgressIndicator(
					progress = { fraction },
					modifier = Modifier.fillMaxWidth(),
					color = Accent,
					trackColor = Outline,
				)
			} else {
				LinearProgressIndicator(
					modifier = Modifier.fillMaxWidth(),
					color = Accent,
					trackColor = Outline,
				)
			}
		}
		if (note.isNotBlank()) {
			Text(note, style = MaterialTheme.typography.labelSmall, color = TextFaint)
		}
	}
}

// --------------------------------------------------------------------------- Prompt

@Composable
private fun PromptTab(
	configJson: String?,
	onSave: (String) -> Unit,
) {
	var editing by remember { mutableStateOf(false) }
	var text by remember { mutableStateOf("") }
	var started by remember { mutableStateOf(false) }
	val sections = parsePromptSections(configJson ?: "")

	// Prefill the editor with what is actually in force: the custom prompt when
	// there is one, the built-in one otherwise — never an empty box.
	LaunchedEffect(configJson) {
		if (configJson != null && !started) {
			text = parseSystemPrompt(configJson).ifBlank { sections.firstOrNull()?.takeIf { !it.locked }?.text.orEmpty() }
			started = true
		}
	}

	Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
		sections.forEach { s ->
			Column(
				modifier = Modifier
					.fillMaxWidth()
					.clip(ShapeScale.cardShape)
					.border(1.dp, if (s.locked) Outline else Accent, ShapeScale.cardShape)
					.padding(12.dp),
			) {
				Text(
					text = s.title + if (s.locked) "  ·  locked" else "",
					style = MaterialTheme.typography.labelSmall,
					color = if (s.locked) TextFaint else Accent,
				)
				Text(
					text = s.text,
					style = MaterialTheme.typography.bodyMedium,
					color = if (s.locked) TextMuted else TextPrimary,
					fontFamily = FontFamily.Monospace,
				)
			}
		}
		if (sections.isEmpty()) {
			Text("Waiting for the brain…", style = MaterialTheme.typography.labelLarge, color = TextFaint)
		}

		if (!editing) {
			TextButton(onClick = { editing = true }) { Text("Edit prompt", color = Accent) }
		} else {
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
					TextButton(onClick = {
						onSave(text)
						editing = false
					}) { Text("Save", color = Accent) }
					TextButton(onClick = {
						onSave("")
						editing = false
					}) { Text("Reset", color = TextFaint) }
					TextButton(onClick = { editing = false }) { Text("Cancel", color = TextFaint) }
				}
			}
		}
	}
}

// --------------------------------------------------------------------------- Repo

@Composable
private fun RepoTab(
	settings: Settings,
	onSaveSettings: (Settings) -> Unit,
) {
	var repoUrl by remember { mutableStateOf(settings.repoUrl) }
	var repoToken by remember { mutableStateOf(settings.repoToken) }

	Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
		Text("Your GitHub repo", style = MaterialTheme.typography.titleMedium, color = TextPrimary)
		Text(
			text = "Pushes and app updates use this repository. Paste your fork's URL.",
			style = MaterialTheme.typography.labelSmall,
			color = TextFaint,
		)
		OutlinedTextField(
			value = repoUrl,
			onValueChange = { repoUrl = it },
			label = { Text("Repo URL") },
			placeholder = { Text("https://github.com/you/pocket_agent.git", color = TextFaint) },
			supportingText = if (repoUrl.isNotEmpty()) {
				{ Text("https://github.com/you/pocket_agent.git", color = TextFaint) }
			} else null,
			modifier = Modifier.fillMaxWidth(),
			shape = ShapeScale.cardShape,
		)
		OutlinedTextField(
			value = repoToken,
			onValueChange = { repoToken = it },
			label = { Text("GitHub token (to push)") },
			supportingText = { Text("Personal access token with contents read and write on that repo.", color = TextFaint) },
			modifier = Modifier.fillMaxWidth(),
			shape = ShapeScale.cardShape,
			singleLine = true,
			visualTransformation = PasswordVisualTransformation(),
		)
		Button(
			shape = ShapeScale.pill,
			onClick = { onSaveSettings(settings.copy(repoUrl = repoUrl, repoToken = repoToken)) },
		) { Text("Save") }
	}
}
