package dev.fcan.pocketagent

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.material3.MaterialTheme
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import dev.fcan.pocketagent.ui.Accent
import dev.fcan.pocketagent.ui.BubbleChip
import dev.fcan.pocketagent.ui.BubbleSheet
import dev.fcan.pocketagent.ui.Background
import dev.fcan.pocketagent.ui.ChatScreen
import dev.fcan.pocketagent.ui.CanvasScreen
import dev.fcan.pocketagent.ui.GitScreen
import dev.fcan.pocketagent.ui.PocketAgentTheme
import dev.fcan.pocketagent.ui.Screen
import dev.fcan.pocketagent.ui.SettingsScreen
import dev.fcan.pocketagent.ui.TopBar
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class MainActivity : ComponentActivity() {
	override fun onCreate(savedInstanceState: Bundle?) {
		super.onCreate(savedInstanceState)
		setContent {
			PocketAgentTheme {
				PocketAgentApp()
			}
		}
	}
}

/**
 * The shell: four screens under one top bar — Canvas, Chat, Git, Settings —
 * plus the quick-ask bubble that lives on the canvas.
 *
 * The conversation is one list owned here: the Chat tab and the bubble are two
 * views of it, so a reply started in the bubble streams in the tab, and history
 * comes from the brain, not from memory.
 */
@Composable
fun PocketAgentApp() {
	val context = LocalContext.current
	val store = remember { SettingsStore(context) }

	var settings by remember { mutableStateOf(store.load()) }
	var screen by remember { mutableStateOf(Screen.Canvas) }
	var bubbleOpen by remember { mutableStateOf(false) }

	// The conversation.
	var messages by remember { mutableStateOf<List<Msg>>(emptyList()) }
	var historyLoaded by remember { mutableStateOf(false) }
	var input by remember { mutableStateOf("") }
	var busy by remember { mutableStateOf(false) }

	// Brain supervision.
	var health by remember { mutableStateOf<Health?>(null) }
	var startNote by remember { mutableStateOf("starting…") }
	var logTail by remember { mutableStateOf("") }
	var restartKey by remember { mutableStateOf(0) }

	// Self-update.
	var update by remember { mutableStateOf<Update?>(null) }
	var updateBusy by remember { mutableStateOf(false) }
	var updateNote by remember { mutableStateOf("") }

	// Canvas manual refresh (the live SSE reload is inside CanvasScreen).
	var canvasReload by remember { mutableStateOf(0) }

	// Git lanes.
	var shellSummary by remember { mutableStateOf<RepoSummary?>(null) }
	var canvasSummary by remember { mutableStateOf<RepoSummary?>(null) }
	var repoTick by remember { mutableStateOf(0) }

	// Settings data.
	var providers by remember { mutableStateOf<List<String>?>(null) }
	var configJson by remember { mutableStateOf<String?>(null) }
	var settingsTick by remember { mutableStateOf(0) }

	val scope = rememberCoroutineScope()

	// Attach to a brain of this build; otherwise reap any older one and start fresh.
	// An app update leaves the previous brain process alive, and it is running old code.
	LaunchedEffect(settings.brainUrl, restartKey) {
		health = null
		startNote = withContext(Dispatchers.IO) {
			val running = Brain.health(settings.brainUrl)
			if (running != null && BrainProcess.isCurrentBuild(context, running.build)) {
				"attached to the running brain"
			} else {
				BrainProcess.start(context)
			}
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

	// The transcript survives app restarts because it lives in the brain; load it
	// once the brain answers, and never clobber a conversation already on screen.
	// The config comes along: send() needs to know whether the chosen provider is
	// a local endpoint (no key required) before the user has ever opened Settings.
	LaunchedEffect(health, historyLoaded) {
		if (health != null && !historyLoaded) {
			if (messages.isEmpty()) {
				messages = runCatching { Brain.chatHistory(settings.brainUrl) }.getOrDefault(emptyList())
			}
			if (configJson == null) {
				configJson = runCatching { Brain.fetchConfig(settings.brainUrl) }.getOrNull()
			}
			historyLoaded = true
		}
	}

	// The lanes, polled while the Git tab is looking.
	LaunchedEffect(screen, settings.brainUrl, repoTick) {
		while (screen == Screen.Git) {
			runCatching { Brain.repoStatus(settings.brainUrl, RepoTarget.Shell) }.getOrNull()
				?.let { shellSummary = it }
			runCatching { Brain.repoStatus(settings.brainUrl, RepoTarget.Canvas) }.getOrNull()
				?.let { canvasSummary = it }
			delay(4_000)
		}
	}

	// Settings data: the provider list and the brain's config, fetched when the
	// tab opens and re-fetched after anything the tab changed.
	LaunchedEffect(screen, settings.brainUrl, settingsTick) {
		if (screen == Screen.Settings) {
			providers = runCatching { Brain.providers(settings.brainUrl) }.getOrNull()
			configJson = runCatching { Brain.fetchConfig(settings.brainUrl) }.getOrNull()
		}
	}

	fun send() {
		val text = input.trim()
		if (text.isEmpty() || busy) return
		input = ""
		messages = messages + Msg("you", text) + Msg("agent", "", "")
		busy = true
		// The reply streams into that trailing bubble as it is produced.
		val index = messages.size - 1
		fun patch(transform: (Msg) -> Msg) {
			if (index < messages.size) messages = messages.mapIndexed { i, m -> if (i == index) transform(m) else m }
		}
		scope.launch {
			// Local endpoints need no key; built-in providers do.
			val isLocal = settings.provider in parseEndpoints(configJson ?: "").map { slug(it.name) }
			if (settings.apiKey.isBlank() && !isLocal) {
				patch { if (it.isEmpty()) it.copy(text = "Add your API key in Settings first.") else it }
			} else {
				try {
					Brain.chatStream(
						baseUrl = settings.brainUrl,
						provider = settings.provider,
						model = settings.model,
						apiKey = settings.apiKey,
						message = text,
						onDelta = { kind, delta ->
							patch { m ->
								if (kind == "thinking") m.copy(thinking = m.thinking + delta) else m.copy(text = m.text + delta)
							}
						},
						onCorrect = { reply, thinking ->
							patch { m -> m.copy(text = reply, thinking = thinking) }
						},
					)
				} catch (e: Exception) {
					// An error that replaces nothing keeps whatever streamed; one that
					// replaces nothing at all becomes the bubble's text.
					patch { m -> if (m.isEmpty()) m.copy(text = e.message ?: e.toString()) else m }
				}
			}
			busy = false
		}
	}

	// Back closes the bubble first; with the bubble gone it exits, as tabs should.
	BackHandler(enabled = bubbleOpen) { bubbleOpen = false }

	// statusBarsPadding last: the background still fills under the notification
	// bar, only the content starts below it. imePadding is what actually makes
	// the content rise for the keyboard: under targetSdk 36 the manifest's
	// adjustResize is a no-op, so the IME inset has to be consumed in the layout.
	Box(modifier = Modifier.fillMaxSize().background(Background).statusBarsPadding().imePadding()) {
		Column(modifier = Modifier.fillMaxSize()) {
			TopBar(
				selected = screen,
				onSelect = { s ->
					if (s != Screen.Canvas) bubbleOpen = false
					screen = s
				},
				trailing = {
					if (screen == Screen.Canvas) {
						TextButton(onClick = { canvasReload += 1 }) {
							Text("Refresh", color = Accent, style = MaterialTheme.typography.labelSmall)
						}
					}
				},
			)

			// The canvas stays mounted under everything, the way the old sidebar
			// sat over it: leaving a tab and coming back finds whatever a tile
			// was doing. The other screens are opaque overlays.
			Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
				CanvasScreen(
					brainUrl = settings.brainUrl,
					manualRefresh = canvasReload,
					modifier = Modifier.fillMaxSize(),
				)

				when (screen) {
					Screen.Canvas -> {
						if (bubbleOpen) {
							BubbleSheet(
								messages = messages,
								input = input,
								busy = busy,
								onInput = { input = it },
								onSend = { send() },
								onOpenInChat = {
									bubbleOpen = false
									screen = Screen.Chat
								},
								onDismiss = { bubbleOpen = false },
							)
						} else {
							BubbleChip(
								busy = busy,
								onClick = { bubbleOpen = true },
								modifier = Modifier
									.align(Alignment.BottomCenter)
									.padding(bottom = 24.dp),
							)
						}
					}

					Screen.Chat ->
						ChatScreen(
							messages = messages,
							input = input,
							busy = busy,
							onInput = { input = it },
							onSend = { send() },
							modifier = Modifier.fillMaxSize().background(Background),
						)

					Screen.Git ->
						GitScreen(
							baseUrl = settings.brainUrl,
							repoUrl = settings.repoUrl,
							repoToken = settings.repoToken,
							shell = shellSummary,
							canvas = canvasSummary,
							onRepoChanged = { repoTick += 1 },
							onOpenSettings = { screen = Screen.Settings },
							modifier = Modifier.fillMaxSize().background(Background),
						)

					Screen.Settings ->
						SettingsScreen(
							settings = settings,
							baseUrl = settings.brainUrl,
							providers = providers,
							configJson = configJson,
							health = health,
							startNote = startNote,
							logTail = logTail,
							update = update,
							updateBusy = updateBusy,
							updateNote = updateNote,
							onSaveSettings = { updated ->
								store.save(updated)
								settings = updated
							},
							onConfigChanged = { settingsTick += 1 },
							onRestart = {
								BrainProcess.stop()
								restartKey += 1
							},
							onInstall = {
								updateBusy = true
								updateNote = ""
								scope.launch {
									updateNote = runCatching {
										if (!Updater.canInstall(context)) {
											Updater.openInstallSettings(context)
											"Allow installs from Pocket Agent, then tap Install again."
										} else {
											val pending = update ?: return@runCatching "Nothing to install."
											val apk = Updater.download(context, settings.repoUrl, settings.repoToken, pending)
											Updater.install(context, apk)
											"Opening the installer..."
										}
									}.getOrElse { it.message ?: "Update failed" }
									updateBusy = false
								}
							},
							modifier = Modifier.fillMaxSize().background(Background),
						)
				}
			}
		}
	}
}
