package dev.fcan.pocketagent

import org.json.JSONObject

/** One parsed server-sent event. */
data class SseEvent(val name: String, val data: JSONObject)

/**
 * Incremental server-sent-event parser: feed raw lines, a blank line completes
 * the event. The brain is the only producer here, so `data` is always a single
 * JSON line; comments (`: connected`) and the unused `id`/`retry` fields are
 * ignored.
 */
class SseParser {
	private var name = "message"
	private var data: String? = null

	/** Returns the completed event when [line] was the blank line after one. */
	fun feed(line: String): SseEvent? {
		if (line.isEmpty()) return complete()
		if (line.startsWith("event:")) name = line.removePrefix("event:").trim()
		else if (line.startsWith("data:")) data = line.removePrefix("data:").trimStart()
		return null
	}

	private fun complete(): SseEvent? {
		val eventName = name
		val raw = data
		name = "message"
		data = null
		if (raw == null) return null
		return runCatching { SseEvent(eventName, JSONObject(raw)) }.getOrNull()
	}
}
