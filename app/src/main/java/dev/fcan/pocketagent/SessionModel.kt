package dev.fcan.pocketagent

import org.json.JSONArray
import org.json.JSONObject

/** One chat tab, as the brain lists it. */
data class RemoteSession(
	val id: String,
	val title: String,
	val busy: Boolean,
	val phase: String,
)

data class SessionList(val active: String?, val sessions: List<RemoteSession>)

/**
 * A tab on screen. [localRun] is a send this process is streaming itself;
 * while it is set, a poll must not clear the busy flag or replace the title
 * the user just saw appear.
 */
data class ChatTab(
	val id: String,
	val title: String,
	val parts: List<Part> = emptyList(),
	val input: String = "",
	val busy: Boolean = false,
	val stopping: Boolean = false,
	val loaded: Boolean = false,
	val localRun: Boolean = false,
	val phase: String = "idle",
	val runToken: Int = 0,
)

/** The seeded names, before the first message has named the tab. */
fun isPlaceholderTitle(title: String): Boolean =
	title.isBlank() || title == "New chat" || title == "Chat"

/** One line for a tab, matching the brain's cap. */
fun clipTitle(text: String): String {
	val line = text.replace(Regex("\\s+"), " ").trim()
	if (line.isEmpty()) return ""
	return if (line.length > 28) line.take(27) + "…" else line
}

/**
 * Idle, or — while a run is on screen — thinking until visible text or a tool
 * call shows up, and responding after that.
 */
fun runPhase(parts: List<Part>, busy: Boolean): String {
	if (!busy) return "idle"
	val last = parts.lastOrNull { it is ThinkingPart || it is TextPart || it is ToolPart }
	return when (last) {
		is TextPart, is ToolPart -> "responding"
		else -> "thinking"
	}
}

/** The ongoing notification. Thinking wins when any tab is still reasoning. */
fun agentStatusLabel(phases: Collection<String>): String = when {
	phases.any { it == "thinking" } -> "Thinking…"
	phases.any { it == "responding" } -> "Responding…"
	else -> "Pocket Agent is running"
}

fun parseSessionList(json: String): SessionList = runCatching {
	val obj = JSONObject(json)
	val arr = obj.optJSONArray("sessions") ?: JSONArray()
	val sessions = (0 until arr.length()).mapNotNull { index ->
		val session = arr.optJSONObject(index) ?: return@mapNotNull null
		val id = session.optString("id")
		if (id.isBlank()) return@mapNotNull null
		val busy = session.optBoolean("busy", false)
		RemoteSession(
			id = id,
			title = session.optString("title").ifBlank { "New chat" },
			busy = busy,
			phase = session.optString("phase").ifBlank { if (busy) "thinking" else "idle" },
		)
	}
	SessionList(active = obj.optString("active").ifBlank { null }, sessions = sessions)
}.getOrDefault(SessionList(null, emptyList()))

fun parseRemoteSession(json: String): RemoteSession {
	val session = JSONObject(json)
	val busy = session.optBoolean("busy", false)
	return RemoteSession(
		id = session.getString("id"),
		title = session.optString("title").ifBlank { "New chat" },
		busy = busy,
		phase = session.optString("phase").ifBlank { if (busy) "thinking" else "idle" },
	)
}

/**
 * Fold the brain's tab list into the tabs on screen.
 *
 * Parts, drafts, and a run this process is streaming stay. The returned id is
 * the tab the brain last created; the caller keeps the tab the user is looking
 * at when that tab is still open.
 */
fun mergeSessions(local: List<ChatTab>, remote: SessionList): Pair<List<ChatTab>, String?> {
	if (remote.sessions.isEmpty()) {
		val active = when {
			remote.active != null && local.any { it.id == remote.active } -> remote.active
			else -> local.firstOrNull()?.id
		}
		return local to active
	}
	val byId = local.associateBy { it.id }
	val merged = remote.sessions.map { remoteSession ->
		val existing = byId[remoteSession.id]
		if (existing == null) {
			ChatTab(
				id = remoteSession.id,
				title = remoteSession.title.ifBlank { "New chat" },
				busy = remoteSession.busy,
				phase = remoteSession.phase,
			)
		} else {
			val title = when {
				isPlaceholderTitle(remoteSession.title) && !isPlaceholderTitle(existing.title) -> existing.title
				remoteSession.title.isNotBlank() -> remoteSession.title
				else -> existing.title
			}
			existing.copy(
				title = title,
				busy = if (existing.localRun) true else remoteSession.busy,
				phase = if (existing.localRun) existing.phase else remoteSession.phase,
				stopping = if (existing.localRun) existing.stopping else false,
			)
		}
	}
	return merged to suggestedActive(remote.active, merged)
}

/** The tab to show when the one on screen has gone away. */
fun keepActive(current: String?, suggested: String?, tabs: List<ChatTab>): String? = when {
	current != null && tabs.any { it.id == current } -> current
	suggested != null && tabs.any { it.id == suggested } -> suggested
	else -> tabs.firstOrNull()?.id
}

private fun suggestedActive(active: String?, tabs: List<ChatTab>): String? = when {
	active != null && tabs.any { it.id == active } -> active
	else -> tabs.firstOrNull()?.id
}
