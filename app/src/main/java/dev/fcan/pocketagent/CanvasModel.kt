package dev.fcan.pocketagent

import org.json.JSONArray
import org.json.JSONObject

/**
 * One thing on the canvas.
 *
 * The canvas is a free container: the shell does not decide what may live on it, it
 * only decides what it currently knows how to draw. [kind] is the contract. A kind the
 * shell does not recognise is kept, because the agent is allowed to stage work that
 * needs a newer build, and hiding it would make that work look like it never happened.
 */
data class CanvasItem(val id: String, val kind: String, val title: String, val size: String)

/** The kinds this build can render. Anything else becomes a placeholder. */
private val KNOWN_KINDS = setOf("webview")
private val KNOWN_SIZES = setOf("1x1", "2x1", "2x2")
private val ID_PATTERN = Regex("^[A-Za-z0-9._-]+$")

fun isKnownKind(kind: String): Boolean = kind in KNOWN_KINDS

/**
 * Parse `canvas.json`.
 *
 * Mirrors `parseManifest` in `brain/canvas.mjs` exactly, because the two sides must
 * agree about the same file. Nothing here throws: the agent writes this file
 * unattended, so a bad entry is dropped and a bad file is an empty canvas rather than
 * a blank screen.
 */
fun parseItems(json: String): List<CanvasItem> {
	val list: JSONArray = runCatching { JSONObject(json).optJSONArray("items") }.getOrNull() ?: return emptyList()

	val seen = mutableSetOf<String>()
	val items = mutableListOf<CanvasItem>()

	for (index in 0 until list.length()) {
		val entry = list.optJSONObject(index) ?: continue
		if (entry.isNull("id")) continue

		val id = entry.optString("id").trim()
		if (id.isEmpty() || id in seen || !ID_PATTERN.matches(id)) continue
		seen += id

		val kind = entry.optString("kind").takeIf { it.isNotEmpty() } ?: "webview"
		val title = entry.optString("title").takeIf { it.isNotEmpty() } ?: id
		val size = entry.optString("size").takeIf { it in KNOWN_SIZES } ?: "1x1"

		items += CanvasItem(id = id, kind = kind, title = title, size = size)
	}

	return items
}
