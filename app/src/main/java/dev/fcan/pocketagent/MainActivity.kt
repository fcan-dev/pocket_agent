package dev.fcan.pocketagent

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.spring
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import dev.fcan.pocketagent.ui.Accent
import dev.fcan.pocketagent.ui.CanvasScreen
import dev.fcan.pocketagent.ui.ChatPanel
import dev.fcan.pocketagent.ui.Outline
import dev.fcan.pocketagent.ui.PocketAgentTheme
import dev.fcan.pocketagent.ui.ShapeScale
import dev.fcan.pocketagent.ui.SidebarState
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
 * One chat line. [thinking] is the model's private reasoning: shown in a
 * collapsible block, hidden by default, exactly like the coding agent.
 */
data class Msg(val from: String, val text: String, val thinking: String = "")

/** True when the bubble has nothing in it yet. */
fun Msg.isEmpty() = text.isEmpty() && thinking.isEmpty()

/**
 * One screen, plus a sidebar over it.
 *
 * Material's navigation drawer is start-edge only, so the sidebar is a small
 * hand-rolled overlay instead: it enters from the trailing edge, which is what the
 * design calls for, and the canvas underneath is never recreated, so opening the chat
 * does not disturb whatever an item was doing.
 */
@Composable
fun PocketAgentApp() {
	val context = LocalContext.current
	val store = remember { SettingsStore(context) }
	val configuration = LocalConfiguration.current
	val sidebarWidth = (configuration.screenWidthDp * 0.88f).dp

	var settings by remember { mutableStateOf(store.load()) }
	var showSettings by remember { mutableStateOf(false) }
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
	var dragged by remember { mutableStateOf(0f) }
	var shellSummary by remember { mutableStateOf<RepoSummary?>(null) }
	var canvasSummary by remember { mutableStateOf<RepoSummary?>(null) }
	var repoTick by remember { mutableStateOf(0) }

	val sidebar = remember { SidebarState() }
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
			if (settings.apiKey.isBlank()) {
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

	// Both lanes, polled while the sidebar is open. The strip is a state of the sidebar,
	// so there is no reason to watch the repos when nobody is looking at it.
	LaunchedEffect(settings.brainUrl, repoTick, sidebar.isOpen) {
		while (sidebar.isOpen) {
			runCatching { Brain.repoStatus(settings.brainUrl, RepoTarget.Shell) }.getOrNull()
				?.let { shellSummary = it }
			runCatching { Brain.repoStatus(settings.brainUrl, RepoTarget.Canvas) }.getOrNull()
				?.let { canvasSummary = it }
			delay(4_000)
		}
	}

	BackHandler(enabled = sidebar.isOpen) { sidebar.close() }

	// statusBarsPadding last: the background still fills under the notification
	// bar, only the content starts below it.
	Box(modifier = Modifier.fillMaxSize().background(dev.fcan.pocketagent.ui.Background).statusBarsPadding()) {
		CanvasScreen(brainUrl = settings.brainUrl)

		// The handle: tap opens the sidebar, drag from the edge opens it too.
		if (!sidebar.isOpen) {
			val handleInteraction = remember { MutableInteractionSource() }
			val pressed by handleInteraction.collectIsPressedAsState()
			Box(
				modifier = Modifier
					.align(Alignment.CenterEnd)
					.fillMaxHeight()
					.width(24.dp)
					.pointerInput(Unit) {
						detectHorizontalDragGestures(
							onDragEnd = {
								if (dragged < -40f) sidebar.open()
								dragged = 0f
							},
							onHorizontalDrag = { _, amount -> dragged += amount },
						)
					},
				contentAlignment = Alignment.CenterEnd,
			) {
				Box(
					modifier = Modifier
						.padding(end = 6.dp)
						// Press feedback on a control this thin cannot be a ripple; it has to be
						// the thing itself changing. Thicker and amber while held.
						.width(if (pressed) 8.dp else 5.dp)
						.height(52.dp)
						.clip(ShapeScale.pill)
						.background(if (pressed) Accent else Outline)
						.clickable(interactionSource = handleInteraction, indication = null) {
							sidebar.open()
						},
				)
			}
		}

		AnimatedVisibility(
			visible = sidebar.isOpen,
			enter = slideInHorizontally(
				initialOffsetX = { it },
				animationSpec = spring(dampingRatio = Spring.DampingRatioLowBouncy, stiffness = Spring.StiffnessMediumLow),
			),
			exit = slideOutHorizontally(
				targetOffsetX = { it },
				animationSpec = spring(dampingRatio = Spring.DampingRatioNoBouncy, stiffness = Spring.StiffnessMedium),
			),
			modifier = Modifier.fillMaxSize(),
		) {
			Box(modifier = Modifier.fillMaxSize()) {
				// Scrim: the sidebar is dismissible by tapping away from it.
				Box(
					modifier = Modifier
						.fillMaxSize()
						.background(Color.Black.copy(alpha = 0.5f))
						.clickable(interactionSource = remember { MutableInteractionSource() }, indication = null) {
							sidebar.close()
						},
				)

				ChatPanel(
					health = health,
					startNote = startNote,
					logTail = logTail,
					update = update,
					updateBusy = updateBusy,
					updateNote = updateNote,
					messages = messages,
					input = input,
					busy = busy,
					baseUrl = settings.brainUrl,
					repoToken = settings.repoToken,
					repoUrl = settings.repoUrl,
					summaries = listOfNotNull(shellSummary, canvasSummary),
					onRepoChanged = { repoTick += 1 },
					onInput = { input = it },
					onSend = { send() },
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
					onOpenSettings = { showSettings = true },
					modifier = Modifier
						.align(Alignment.CenterEnd)
						.width(sidebarWidth)
						.fillMaxHeight(),
				)
			}
		}
	}

	if (showSettings) {
		SettingsDialog(
			initial = settings,
			baseUrl = settings.brainUrl,
			onDismiss = { showSettings = false },
			onSave = { updated ->
				store.save(updated)
				settings = updated
				showSettings = false
			},
		)
	}
}
