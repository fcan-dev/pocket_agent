package dev.fcan.pocketagent

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class MainActivity : ComponentActivity() {
	override fun onCreate(savedInstanceState: Bundle?) {
		super.onCreate(savedInstanceState)
		setContent {
			MaterialTheme(
				colorScheme = if (isSystemInDarkTheme()) darkColorScheme() else lightColorScheme(),
			) {
				PocketAgentApp()
			}
		}
	}
}

data class Msg(val from: String, val text: String)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PocketAgentApp() {
	val context = LocalContext.current
	val store = remember { SettingsStore(context) }

	var settings by remember { mutableStateOf(store.load()) }
	var showSettings by remember { mutableStateOf(false) }
	var showChanges by remember { mutableStateOf(false) }
	var update by remember { mutableStateOf<Update?>(null) }
	var updateBusy by remember { mutableStateOf(false) }
	var updateNote by remember { mutableStateOf("") }
	var messages by remember { mutableStateOf(listOf(Msg("agent", "Talk to me."))) }
	var input by remember { mutableStateOf("") }
	var busy by remember { mutableStateOf(false) }
	var health by remember { mutableStateOf<Health?>(null) }
	var startNote by remember { mutableStateOf("starting…") }
	var logTail by remember { mutableStateOf("") }
	var restartKey by remember { mutableStateOf(0) }
	val scope = rememberCoroutineScope()

	// Attach to a brain that is already running; otherwise start the bundled one.
	LaunchedEffect(settings.brainUrl, restartKey) {
		health = null
		startNote = withContext(Dispatchers.IO) {
			if (Brain.health(settings.brainUrl) != null) "attached to the running brain"
			else BrainProcess.start(context)
		}
		while (true) {
			health = Brain.health(settings.brainUrl)
			logTail = withContext(Dispatchers.IO) { BrainProcess.tailLog(context) }
			delay(2000)
		}
	}

	// Poll the rolling release so a new build can install itself.
	LaunchedEffect(settings.repoUrl, settings.repoToken) {
		while (true) {
			runCatching { Updater.check(context, settings.repoUrl, settings.repoToken) }
				.getOrNull()
				?.let { update = it }
			delay(60_000)
		}
	}

	Scaffold(
		topBar = {
			TopAppBar(
				title = { Text("Pocket Agent") },
				actions = {
					TextButton(onClick = { showChanges = true }) { Text("Changes") }
					TextButton(onClick = { showSettings = true }) { Text("Settings") }
				},
			)
		},
	) { padding ->
		Column(modifier = Modifier.padding(padding).fillMaxSize()) {
			BrainStatus(
				health = health,
				startNote = startNote,
				logTail = logTail,
				onRestart = {
					BrainProcess.stop()
					restartKey += 1
				},
			)

			update?.let { pending ->
				UpdateBanner(
					update = pending,
					busy = updateBusy,
					note = updateNote,
					onInstall = {
						updateBusy = true
						updateNote = ""
						scope.launch {
							updateNote = runCatching {
								if (!Updater.canInstall(context)) {
									Updater.openInstallSettings(context)
									"Allow installs from Pocket Agent, then tap Install again."
								} else {
									val apk = Updater.download(context, settings.repoUrl, settings.repoToken, pending)
									Updater.install(context, apk)
									"Opening the installer..."
								}
							}.getOrElse { it.message ?: "Update failed" }
							updateBusy = false
						}
					},
				)
			}

			LazyColumn(
				modifier = Modifier.weight(1f).fillMaxWidth().padding(horizontal = 12.dp),
				verticalArrangement = Arrangement.spacedBy(8.dp),
			) {
				items(messages) { m -> MessageBubble(m) }
			}

			Row(
				modifier = Modifier.fillMaxWidth().padding(12.dp),
				verticalAlignment = Alignment.CenterVertically,
			) {
				OutlinedTextField(
					value = input,
					onValueChange = { input = it },
					modifier = Modifier.weight(1f),
					placeholder = { Text("Message") },
					enabled = !busy,
				)
				Spacer(Modifier.width(8.dp))
				Button(
					enabled = !busy && input.isNotBlank(),
					onClick = {
						val text = input.trim()
						input = ""
						messages = messages + Msg("you", text)
						busy = true
						scope.launch {
							val reply = when {
								settings.apiKey.isBlank() -> "Add your API key in Settings first."
								else -> try {
									Brain.chat(settings, text)
								} catch (e: Exception) {
									e.message ?: e.toString()
								}
							}
							messages = messages + Msg("agent", reply)
							busy = false
						}
					},
				) {
					Text(if (busy) "..." else "Send")
				}
			}
		}
	}

	if (showSettings) {
		SettingsDialog(
			initial = settings,
			onDismiss = { showSettings = false },
			onSave = { s ->
				store.save(s)
				settings = s
				showSettings = false
			},
		)
	}

	if (showChanges) {
		ChangesDialog(
			baseUrl = settings.brainUrl,
			repoUrl = settings.repoUrl,
			token = settings.repoToken,
			onDismiss = { showChanges = false },
			onChanged = { restartKey += 1 },
			onTokenSaved = { saved ->
				val next = settings.copy(repoToken = saved)
				store.save(next)
				settings = next
			},
		)
	}
}

@Composable
fun BrainStatus(health: Health?, startNote: String, logTail: String, onRestart: () -> Unit) {
	val ok = health != null
	val label = when {
		!ok -> "Brain not responding"
		!health.keySet -> "Brain running · ${health.node} · no API key"
		else -> "Brain running · ${health.node} · ${health.provider}/${health.model}"
	}
	val tone = if (ok) MaterialTheme.colorScheme.secondaryContainer else MaterialTheme.colorScheme.errorContainer

	Column(
		modifier = Modifier
			.fillMaxWidth()
			.padding(horizontal = 12.dp, vertical = 6.dp)
			.background(tone, RoundedCornerShape(10.dp))
			.padding(10.dp),
	) {
		Row(verticalAlignment = Alignment.CenterVertically) {
			Text(label, modifier = Modifier.weight(1f), style = MaterialTheme.typography.labelLarge)
			TextButton(onClick = onRestart) { Text("Restart") }
		}
		if (ok) {
			val repoLine = if (health.repoCloned) {
				"repo: ${health.repoBranch ?: "?"} · " +
					if (health.changedFiles == 0) "no changes" else "${health.changedFiles} changed"
			} else {
				"repo: not cloned — open Changes"
			}
			Text(repoLine, style = MaterialTheme.typography.labelSmall)
		}
		if (!ok) {
			Text("launch: $startNote", style = MaterialTheme.typography.labelSmall)
			if (logTail.isNotBlank()) {
				Text(
					logTail,
					style = MaterialTheme.typography.labelSmall,
					fontFamily = FontFamily.Monospace,
					modifier = Modifier.padding(top = 4.dp),
				)
			}
		}
	}
}

@Composable
fun UpdateBanner(update: Update, busy: Boolean, note: String, onInstall: () -> Unit) {
	Column(
		modifier = Modifier
			.fillMaxWidth()
			.padding(horizontal = 12.dp, vertical = 6.dp)
			.background(MaterialTheme.colorScheme.tertiaryContainer, RoundedCornerShape(10.dp))
			.padding(10.dp),
	) {
		Row(verticalAlignment = Alignment.CenterVertically) {
			Text(
				"Update available · build ${update.versionCode}",
				modifier = Modifier.weight(1f),
				style = MaterialTheme.typography.labelLarge,
			)
			Button(enabled = !busy, onClick = onInstall) { Text(if (busy) "..." else "Install") }
		}
		if (note.isNotBlank()) {
			Text(note, style = MaterialTheme.typography.labelSmall)
		}
	}
}

@Composable
fun MessageBubble(m: Msg) {
	val isUser = m.from == "you"
	Row(
		modifier = Modifier.fillMaxWidth(),
		horizontalArrangement = if (isUser) Arrangement.End else Arrangement.Start,
	) {
		Column(
			modifier = Modifier
				.background(
					color = if (isUser) MaterialTheme.colorScheme.primaryContainer
					else MaterialTheme.colorScheme.surfaceVariant,
					shape = RoundedCornerShape(12.dp),
				)
				.padding(horizontal = 12.dp, vertical = 8.dp),
		) {
			Text(
				text = if (isUser) "you" else "agent",
				style = MaterialTheme.typography.labelSmall,
				fontWeight = FontWeight.Bold,
			)
			Text(text = m.text, style = MaterialTheme.typography.bodyMedium)
		}
	}
}
