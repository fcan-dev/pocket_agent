package dev.fcan.pocketagent

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import dev.fcan.pocketagent.ui.Background
import dev.fcan.pocketagent.ui.ChatScreen
import dev.fcan.pocketagent.ui.GitScreen
import dev.fcan.pocketagent.ui.PocketAgentTheme
import dev.fcan.pocketagent.ui.Screen
import dev.fcan.pocketagent.ui.SettingsScreen
import dev.fcan.pocketagent.ui.TopBar
import kotlin.coroutines.coroutineContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class MainActivity : ComponentActivity() {
	private val notifications = registerForActivityResult(ActivityResultContracts.RequestPermission()) { }

	/**
	 * The download finishes in a service, which cannot open the installer; its
	 * notification brings us back here with the APK's path.
	 */
	override fun onNewIntent(intent: Intent) {
		super.onNewIntent(intent)
		setIntent(intent)
		installFrom(intent)
	}

	private fun installFrom(intent: Intent?) {
		val path = intent?.getStringExtra(UpdateService.EXTRA_INSTALL)?.takeIf { it.isNotBlank() } ?: return
		val apk = java.io.File(path)
		// Only something this app downloaded, in the directory it downloads to.
		if (!apk.isFile || !apk.canonicalPath.startsWith(cacheDir.canonicalPath + java.io.File.separator)) return
		runCatching { Updater.install(this, apk) }
	}

	override fun onCreate(savedInstanceState: Bundle?) {
		super.onCreate(savedInstanceState)
		// The service owns the brain, so a reply keeps going after this activity
		// leaves the screen. Asking for notifications lets that show up as "Thinking…".
		AgentService.start(this)
		if (Build.VERSION.SDK_INT >= 33 &&
			checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
		) {
			notifications.launch(Manifest.permission.POST_NOTIFICATIONS)
		}
		installFrom(intent)
		setContent {
			PocketAgentTheme {
				PocketAgentApp()
			}
		}
	}
}

/**
 * The shell: Chat, Git, and Settings under one top bar.
 *
 * Chat is where the agent edits its own source. Git is where that change is
 * reviewed, committed, and pushed. Settings is where a finished GitHub Actions
 * build is installed. The conversation lives in the brain, so it survives a restart.
 */
@Composable
fun PocketAgentApp() {
	val context = LocalContext.current
	val store = remember { SettingsStore(context) }
	val prefs = remember { context.getSharedPreferences("pocket_agent", android.content.Context.MODE_PRIVATE) }

	var settings by remember { mutableStateOf(store.load()) }
	var screen by remember { mutableStateOf(Screen.Chat) }

	// One tab per conversation. A run keeps its own job, so switching to Git,
	// Settings, or another tab does not cancel it.
	val gate = remember { Any() }
	var tabs by remember { mutableStateOf<List<ChatTab>>(emptyList()) }
	var activeId by remember { mutableStateOf(prefs.getString("activeSession", null)) }
	val jobs = remember { mutableMapOf<String, Job>() }
	var localSeq by remember { mutableStateOf(0) }

	// Brain supervision.
	var health by remember { mutableStateOf<Health?>(null) }
	var startNote by remember { mutableStateOf("starting…") }
	var logTail by remember { mutableStateOf("") }
	var restartKey by remember { mutableStateOf(0) }

	// Self-update. The download lives in a service; this is its progress as the
	// screen sees it, so leaving Settings and coming back does not lose the bar.
	var update by remember { mutableStateOf<Update?>(null) }
	var updateProgress by remember { mutableStateOf<UpdateDownload.State?>(null) }
	var updateNote by remember { mutableStateOf("") }
	LaunchedEffect(Unit) {
		UpdateDownload.state.collect { updateProgress = it }
	}

	// The working copy, polled while the Git tab is looking.
	var shellSummary by remember { mutableStateOf<RepoSummary?>(null) }
	var repoTick by remember { mutableStateOf(0) }

	// Settings data.
	var providers by remember { mutableStateOf<List<String>?>(null) }
	var configJson by remember { mutableStateOf<String?>(null) }
	// The repo token the brain holds — baked into this APK by the fork's Actions
	// secret, or typed in Settings. The app asks for it once per brain launch,
	// with the token it generated when it started that brain.
	var brainToken by remember { mutableStateOf("") }
	var settingsTick by remember { mutableStateOf(0) }

	val scope = rememberCoroutineScope()

	fun updateTab(id: String, block: (ChatTab) -> ChatTab) {
		synchronized(gate) {
			tabs = tabs.map { if (it.id == id) block(it) else it }
		}
	}

	/**
	 * Read the conversation onto the tab, then follow a run that is still going.
	 * A tab that already shows a finished stream is left alone. A busy one is
	 * read again first, so a watch never appends a second copy onto a partial
	 * a dead stream left behind.
	 */
	fun attach(id: String) {
		val tab = tabs.find { it.id == id } ?: return
		if (tab.loaded && !tab.busy) return
		if (jobs[id]?.isActive == true) return
		jobs[id] = scope.launch {
			val mine = coroutineContext[Job]
			var watched = false
			var sawDone = false
			var cancelled = false
			try {
				val current = tabs.find { it.id == id } ?: return@launch
				if (!current.localRun && (!current.loaded || current.busy)) {
					val history = runCatching { Brain.chatHistory(settings.brainUrl, id) }.getOrNull()
					val remote = runCatching {
						Brain.sessions(settings.brainUrl).sessions.find { it.id == id }
					}.getOrNull()
					ensureActive()
					updateTab(id) { cur -> adoptTranscript(cur, history, remote) }
				}
				ensureActive()
				val after = tabs.find { it.id == id } ?: return@launch
				if (!after.busy || !after.loaded || after.localRun) return@launch
				watched = true
				Brain.watchSession(settings.brainUrl, id) { name, data ->
					if (name == "done") sawDone = true
					updateTab(id) { cur ->
						if (cur.localRun) return@updateTab cur
						if (cur.stopping && name != "done" && name != "status") return@updateTab cur
						when (name) {
							"status" -> {
								val busy = data.optBoolean("busy")
								val phase = data.optString("phase").ifBlank { if (busy) "thinking" else "idle" }
								cur.copy(busy = busy, phase = phase, stopping = if (busy) cur.stopping else false)
							}
							else -> {
								val parts = reduce(cur.parts, name, data)
								val busy = if (name == "done") false else cur.busy
								cur.copy(
									parts = parts,
									busy = busy,
									stopping = if (name == "done") false else cur.stopping,
									phase = runPhase(parts, busy),
								)
							}
						}
					}
				}
				// `done` means the run is committed. Read it back so a watch that
				// attached after the reply was stored cannot keep the earlier history.
				if (sawDone) {
					val history = runCatching { Brain.chatHistory(settings.brainUrl, id) }.getOrNull()
					if (history != null) {
						updateTab(id) { cur ->
							if (cur.localRun) cur
							else cur.copy(
								parts = reconcileTranscript(cur.parts, history),
								loaded = true,
								busy = false,
								stopping = false,
								phase = "idle",
							)
						}
					}
				}
			} catch (e: CancellationException) {
				cancelled = true
				throw e
			} catch (_: Exception) {
				// The next poll attaches again while the server still says the run is busy.
			} finally {
				val replaced = jobs[id] != null && jobs[id] !== mine
				if (jobs[id] === mine) jobs.remove(id)
				if (watched && !sawDone && !cancelled && !replaced) {
					updateTab(id) { cur -> if (cur.localRun) cur else cur.copy(loaded = false) }
				}
			}
		}
	}

	suspend fun refreshSessions() {
		val remote = runCatching { Brain.sessions(settings.brainUrl) }.getOrNull() ?: return
		if (remote.sessions.isEmpty()) return
		val (focus, busyIds) = synchronized(gate) {
			val (merged, suggested) = mergeSessions(tabs, remote)
			tabs = merged
			activeId = keepActive(activeId, suggested, tabs)
			activeId to tabs.filter { it.busy }.map { it.id }
		}
		if (focus != null) attach(focus)
		for (id in busyIds) if (id != focus) attach(id)
	}

	// Attach to a brain of this build; otherwise reap any older one and start fresh.
	// An app update leaves the previous brain process alive, and it is running old code.
	// The foreground service starts the same process; start() is idempotent.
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
			if (health != null) refreshSessions()
			delay(2000)
		}
	}

	LaunchedEffect(activeId) {
		if (activeId != null) prefs.edit().putString("activeSession", activeId).apply()
	}

	// The APK's working copy already points at the repo it was built from.
	// A fork build therefore starts on that fork, until Settings says otherwise.
	LaunchedEffect(health?.repoUrl) {
		if (store.hasRepoChoice()) return@LaunchedEffect
		val discovered = health?.repoUrl?.takeIf { it.isNotBlank() } ?: return@LaunchedEffect
		settings = settings.copy(repoUrl = discovered)
		store.save(settings)
	}

	// Chat pushes with the token the brain has. Copy it across once the brain is
	// up, and again when Settings changes it. A blank token is not sent.
	LaunchedEffect(settings.brainUrl, settings.repoUrl, settings.repoToken, health != null) {
		if (health == null || settings.repoUrl.isBlank()) return@LaunchedEffect
		runCatching { Brain.saveRepo(settings.brainUrl, settings.repoUrl, settings.repoToken) }
	}

	// Take the token back from the brain: a fork build carries one, so the app
	// reads its own private release and pushes without the user ever pasting it.
	LaunchedEffect(health?.build, settings.brainUrl) {
		if (health == null) return@LaunchedEffect
		brainToken = Brain.githubToken(settings.brainUrl, BrainProcess.localToken)
	}

	// Settings wins when the user typed a token; otherwise the brain's is used.
	val pushToken = settings.repoToken.ifBlank { brainToken }

	// Poll the rolling release so a new build can install itself.
	LaunchedEffect(settings.repoUrl, pushToken) {
		while (true) {
			runCatching { Updater.check(context, settings.repoUrl, pushToken) }
				.getOrNull()
				?.let { update = it }
			delay(60_000)
		}
	}

	// send() needs to know whether the chosen provider is a local endpoint
	// (no key required) before the user has ever opened Settings.
	LaunchedEffect(health) {
		if (health != null && configJson == null) {
			configJson = runCatching { Brain.fetchConfig(settings.brainUrl) }.getOrNull()
		}
	}

	LaunchedEffect(screen, settings.brainUrl, repoTick) {
		while (screen == Screen.Git) {
			runCatching { Brain.repoStatus(settings.brainUrl, RepoTarget.Shell) }.getOrNull()
				?.let { shellSummary = it }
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
		val id = activeId ?: return
		val tab = tabs.find { it.id == id } ?: return
		val text = tab.input.trim()
		if (text.isEmpty() || tab.busy) return
		val placeholder = Job()
		val previous = jobs.put(id, placeholder)
		previous?.cancel()
		localSeq += 1
		val token = localSeq
		val you = YouPart("u:local:$token", text)
		updateTab(id) { cur ->
			val named = cur.parts.any { it is YouPart }
			cur.copy(
				input = "",
				busy = true,
				stopping = false,
				loaded = true,
				localRun = true,
				phase = "thinking",
				runToken = token,
				title = if (named) cur.title else clipTitle(text).ifBlank { cur.title },
				parts = cur.parts + you,
			)
		}
		val job = scope.launch {
			val mine = coroutineContext[Job]
			// Local endpoints need no key; built-in providers do. The brain answers
			// with the endpoint it is using, so this reads the brain, not a copy the
			// app kept from before the fork provisioned a key.
			val provider = health?.provider ?: settings.provider
			val isLocal = provider in parseEndpoints(configJson ?: "").map { slug(it.name) }
			var streamed = false
			var sawDone = false
			var cancelled = false
			try {
				if (health?.keySet == false && !isLocal) {
					updateTab(id) { cur -> cur.copy(parts = notice(cur.parts, "Add your API key in Settings first.")) }
				} else {
					streamed = true
					Brain.chatStream(
						baseUrl = settings.brainUrl,
						message = text,
						sessionId = id,
						onFrame = { name, data ->
							if (name == "done") sawDone = true
							// A stop is a deliberate end: drop the aborted run's own frames so it
							// does not stack a scary notice on top of the calm "Stopped." one.
							updateTab(id) { cur ->
								if (cur.stopping && name != "done") return@updateTab cur
								val parts = reduce(cur.parts, name, data)
								val still = name != "done"
								cur.copy(
									parts = parts,
									busy = still,
									localRun = still,
									stopping = if (still) cur.stopping else false,
									phase = runPhase(parts, still),
								)
							}
						},
					)
				}
			} catch (e: CancellationException) {
				cancelled = true
				throw e
			} catch (e: Exception) {
				// A request that never framed still owes the user an answer.
				updateTab(id) { cur ->
					if (cur.stopping) cur else cur.copy(parts = notice(cur.parts, e.message ?: e.toString()))
				}
			} finally {
				val stillMine = synchronized(gate) {
					!cancelled && tabs.find { it.id == id }?.runToken == token
				}
				if (jobs[id] === mine) jobs.remove(id)
				if (stillMine && streamed && !sawDone) {
					// The socket died before `done`. The parts on screen are a partial,
					// and the conversation may already hold the finished turn.
					updateTab(id) { cur ->
						if (cur.runToken != token) cur else cur.copy(localRun = false, loaded = false)
					}
					attach(id)
				} else if (stillMine) {
					updateTab(id) { cur ->
						if (cur.runToken != token) cur
						else cur.copy(busy = false, stopping = false, localRun = false, phase = "idle")
					}
				}
			}
		}
		jobs[id] = job
		placeholder.complete()
	}

	fun stop() {
		val id = activeId ?: return
		val tab = tabs.find { it.id == id } ?: return
		if (!tab.busy || tab.stopping) return
		updateTab(id) { it.copy(stopping = true, parts = stopped(it.parts)) }
		// If the brain cannot take the abort, resume the live frames instead of
		// silently swallowing the rest of a run that is still going.
		scope.launch {
			if (runCatching { Brain.abortChat(settings.brainUrl, id) }.isFailure) {
				updateTab(id) { it.copy(stopping = false) }
			}
		}
	}

	fun newSession() {
		scope.launch {
			val created = runCatching { Brain.createSession(settings.brainUrl) }.getOrElse { error ->
				val id = activeId
				if (id != null) updateTab(id) { it.copy(parts = notice(it.parts, error.message ?: "Could not open a chat")) }
				return@launch
			}
			synchronized(gate) {
				if (tabs.none { it.id == created.id }) {
					tabs = tabs + ChatTab(id = created.id, title = created.title, loaded = true)
				}
				activeId = created.id
			}
		}
	}

	fun closeSession(id: String) {
		jobs.remove(id)?.cancel()
		synchronized(gate) {
			tabs = tabs.filter { it.id != id }
			activeId = keepActive(if (activeId == id) null else activeId, tabs.lastOrNull()?.id, tabs)
		}
		scope.launch {
			val remote = runCatching { Brain.closeSession(settings.brainUrl, id) }.getOrNull() ?: return@launch
			val focus = synchronized(gate) {
				val (merged, suggested) = mergeSessions(tabs, remote)
				tabs = merged
				activeId = keepActive(activeId, suggested, tabs)
				activeId
			}
			if (focus != null) attach(focus)
		}
	}

	// statusBarsPadding last: the background still fills under the notification
	// bar, only the content starts below it. imePadding is what actually makes
	// the content rise for the keyboard: under targetSdk 36 the manifest's
	// adjustResize is a no-op, so the IME inset has to be consumed in the layout.
	Box(modifier = Modifier.fillMaxSize().background(Background).statusBarsPadding().imePadding()) {
		Column(modifier = Modifier.fillMaxSize()) {
			TopBar(selected = screen, onSelect = { screen = it })

			Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
				when (screen) {
					Screen.Chat -> {
						val active = tabs.find { it.id == activeId }
						val provisioning = parseProvisioning(configJson ?: "")
						ChatScreen(
							firstRun = firstRunState(health, provisioning, configLoaded = configJson != null),
							firstRunWarnings = provisioning.warnings,
							onOpenSettings = { screen = Screen.Settings },
							sessions = tabs,
							activeId = active?.id ?: "",
							parts = active?.parts ?: emptyList(),
							input = active?.input ?: "",
							busy = active?.busy == true,
							phase = active?.phase ?: "idle",
							stopping = active?.stopping == true,
							onInput = { value ->
								val id = activeId
								if (id != null) updateTab(id) { it.copy(input = value) }
							},
							onSend = { send() },
							onStop = { stop() },
							onSelect = { id ->
								activeId = id
								attach(id)
							},
							onNew = { newSession() },
							onClose = { id -> closeSession(id) },
							modifier = Modifier.fillMaxSize().background(Background),
						)
					}

					Screen.Git ->
						GitScreen(
							baseUrl = settings.brainUrl,
							repoUrl = settings.repoUrl,
							repoToken = pushToken,
							shell = shellSummary,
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
							updateProgress = updateProgress,
							updateNote = updateNote,
							onSaveSettings = { updated ->
								store.save(updated)
								settings = updated
							},
							onConfigChanged = { settingsTick += 1 },
							onRestart = {
								AgentService.start(context, restart = true)
								restartKey += 1
							},
							onInstall = {
								updateNote = ""
								val pending = update
								when {
									pending == null -> updateNote = "Nothing to install."
									!Updater.canInstall(context) -> {
										Updater.openInstallSettings(context)
										updateNote = "Allow installs from Pocket Agent, then tap Install again."
									}
									// A finished download, or one from before the app was closed:
									// the bytes are already on disk, so go straight to the installer.
									updateProgress?.done == true || Updater.downloaded(context, pending) != null -> {
										runCatching { Updater.install(context, Updater.apkFile(context, pending.versionCode)) }
											.onFailure { updateNote = it.message ?: "Could not open the installer" }
									}
									else -> {
										UpdateService.start(context, settings.repoUrl, pushToken, pending)
										updateNote = "Downloading in the background. You can leave this screen."
									}
								}
							},
							modifier = Modifier.fillMaxSize().background(Background),
						)
				}
			}
		}
	}
}
