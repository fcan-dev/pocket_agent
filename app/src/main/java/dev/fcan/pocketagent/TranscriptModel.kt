package dev.fcan.pocketagent

import org.json.JSONArray
import org.json.JSONObject

/**
 * One piece of the transcript, in the order it happened. The brain folds
 * pi-durable's durable entries into these, both for history and while streaming,
 * so the app renders one ordered list whichever way the data arrived.
 */
sealed interface Part {
	val id: String
}

/** A message from the user. */
data class YouPart(override val id: String, val text: String) : Part

/** The model's private reasoning, shown collapsed. */
data class ThinkingPart(
	override val id: String,
	val messageId: String,
	val text: String,
	val truncated: Boolean = false,
) : Part

/** Visible assistant text. */
data class TextPart(
	override val id: String,
	val messageId: String,
	val text: String,
	val truncated: Boolean = false,
) : Part

/** A tool call and its result, merged under one [callId]. */
data class ToolPart(
	override val id: String,
	val callId: String,
	val name: String,
	val summary: String,
	val argsJson: String,
	val messageId: String = "",
	val status: String = "running",
	val output: String = "",
	val diff: String? = null,
	val isError: Boolean = false,
	val truncated: Boolean = false,
) : Part

/** A run failure or a note from the app itself. */
data class NoticePart(override val id: String, val text: String, val isError: Boolean = true) : Part

/** The argument that names what a call touched, for the tool card's one-line header. */
private val SUMMARY_KEYS = listOf("path", "command", "query", "pattern", "url")

fun toolSummary(args: JSONObject?): String {
	if (args == null) return ""
	for (key in SUMMARY_KEYS) {
		val value = args.opt(key)
		if (value is String && value.isNotEmpty()) return value
	}
	val keys = args.keys()
	while (keys.hasNext()) {
		val value = args.opt(keys.next())
		if (value is String && value.isNotEmpty()) return value
	}
	return ""
}

private fun toolPart(
	id: String,
	callId: String,
	name: String,
	messageId: String = "",
	args: JSONObject? = null,
	status: String = "running",
	output: String = "",
	diff: String? = null,
	isError: Boolean = false,
	truncated: Boolean = false,
): ToolPart = ToolPart(
	id = id,
	callId = callId,
	name = name,
	summary = toolSummary(args),
	argsJson = args?.toString(2) ?: "",
	messageId = messageId,
	status = status,
	output = output,
	diff = diff,
	isError = isError,
	truncated = truncated,
)

/**
 * The brain's history payload. A malformed payload means "nothing to show"
 * rather than an exception: history is a convenience the UI loads at launch, and
 * it must never look like a crash.
 */
fun parseParts(json: String): List<Part> =
	runCatching {
		val arr = JSONObject(json).optJSONArray("parts") ?: return@runCatching emptyList()
		(0 until arr.length()).mapNotNull { i -> partFrom(arr.optJSONObject(i) ?: return@mapNotNull null) }
	}.getOrDefault(emptyList())

private fun partFrom(o: JSONObject): Part? = when (o.optString("kind")) {
	"you" -> YouPart(o.getString("id"), o.optString("text"))
	"thinking" -> ThinkingPart(o.getString("id"), o.optString("messageId"), o.optString("text"), o.optBoolean("truncated", false))
	"text" -> TextPart(o.getString("id"), o.optString("messageId"), o.optString("text"), o.optBoolean("truncated", false))
	"tool" -> toolPart(
		id = o.getString("id"),
		callId = o.optString("callId"),
		name = o.optString("name"),
		messageId = o.optString("messageId"),
		args = o.optJSONObject("args"),
		status = o.optString("status", "running"),
		output = o.optString("output"),
		diff = o.optString("diff").ifEmpty { null },
		isError = o.optBoolean("isError", false),
		truncated = o.optBoolean("truncated", false),
	)
	"notice" -> NoticePart(o.getString("id"), o.optString("text"), o.optBoolean("isError", true))
	else -> null
}

/** Append an app-authored note ("Add your API key in Settings first."). */
fun notice(parts: List<Part>, text: String, isError: Boolean = true): List<Part> =
	parts + NoticePart("n:${parts.size}", text, isError)

/** The user stopped the run: no tool is still running, and a calm note says so. */
fun stopped(parts: List<Part>): List<Part> =
	stopRunningTools(parts) + NoticePart("n:${parts.size}", "Stopped.", isError = false)

/**
 * Apply one server frame to the transcript. Pure, so the streaming and
 * reconciliation rules are pinned by plain JVM tests: `part_start`/`part_delta`
 * grow a part, `message` replaces a whole assistant message with the
 * authoritative one, and the `tool_*` frames follow one call by `callId`.
 */
fun reduce(parts: List<Part>, event: String, data: JSONObject): List<Part> = when (event) {
	"part_start" -> parts + startPart(data)
	"part_delta" -> appendDelta(parts, data)
	"message" -> applyMessage(parts, data)
	"tool_start" -> applyToolStart(parts, data)
	"tool_delta" -> applyToolDelta(parts, data)
	"tool_end" -> applyToolEnd(parts, data)
	"error" -> stopRunningTools(notice(parts, data.optString("detail").ifBlank { data.optString("error") }.ifBlank { "run failed" }))
	"done" -> stopRunningTools(parts)
	else -> parts
}

/**
 * A run that ended (done or error) invalidates every tool still marked running:
 * no result is coming, so a spinner must not outlive the run.
 */
private fun stopRunningTools(parts: List<Part>): List<Part> = parts.map { part ->
	if (part is ToolPart && part.status == "running") {
		part.copy(status = "error", isError = true, output = part.output.ifBlank { "The run ended before this tool finished." })
	} else {
		part
	}
}

private fun startPart(data: JSONObject): Part {
	val id = data.optString("id")
	val messageId = data.optString("messageId")
	return if (data.optString("kind") == "thinking") ThinkingPart(id, messageId, "") else TextPart(id, messageId, "")
}

private fun appendDelta(parts: List<Part>, data: JSONObject): List<Part> {
	val id = data.optString("id")
	val delta = data.optString("delta")
	if (id.isEmpty() || delta.isEmpty()) return parts
	return parts.map { part ->
		when {
			part.id != id -> part
			part is TextPart -> part.copy(text = part.text + delta)
			part is ThinkingPart -> part.copy(text = part.text + delta)
			else -> part
		}
	}
}

private fun applyMessage(parts: List<Part>, data: JSONObject): List<Part> {
	val messageId = data.optString("messageId")
	val blocks = data.optJSONArray("blocks") ?: JSONArray()
	val fresh = ArrayList<Part>(blocks.length())
	for (i in 0 until blocks.length()) {
		val block = blocks.optJSONObject(i) ?: continue
		when (block.optString("type")) {
			"thinking" -> fresh += ThinkingPart("$messageId:$i", messageId, block.optString("text"))
			"text" -> fresh += TextPart("$messageId:$i", messageId, block.optString("text"))
			"tool" -> {
				val callId = block.optString("callId")
				val status = block.optString("status", "running")
				fresh += toolPart(
					id = "t:$callId",
					callId = callId,
					name = block.optString("name"),
					messageId = messageId,
					args = block.optJSONObject("args"),
					status = status,
					output = block.optString("output"),
					isError = status == "error",
				)
			}
		}
	}
	val belongs = { part: Part ->
		(part is ThinkingPart && part.messageId == messageId) ||
			(part is TextPart && part.messageId == messageId) ||
			(part is ToolPart && part.messageId == messageId)
	}
	val first = parts.indexOfFirst { belongs(it) }
	val kept = parts.filterNot { belongs(it) }
	if (first < 0) return kept + fresh
	val at = first.coerceAtMost(kept.size)
	return kept.subList(0, at) + fresh + kept.subList(at, kept.size)
}

private fun applyToolStart(parts: List<Part>, data: JSONObject): List<Part> {
	val callId = data.optString("callId")
	val args = data.optJSONObject("args")
	val index = parts.indexOfFirst { it is ToolPart && it.callId == callId }
	val next = if (index >= 0) {
		(parts[index] as ToolPart).copy(
			name = data.optString("name"),
			argsJson = args?.toString(2) ?: "",
			summary = toolSummary(args),
			status = "running",
		)
	} else {
		toolPart("t:$callId", callId, data.optString("name"), args = args)
	}
	if (index < 0) return parts + next
	return parts.toMutableList().also { it[index] = next }
}

private fun applyToolDelta(parts: List<Part>, data: JSONObject): List<Part> {
	val callId = data.optString("callId")
	val output = data.optJSONObject("output") ?: return parts
	return parts.map { part ->
		if (part !is ToolPart || part.callId != callId) return@map part
		val next = if (output.has("set")) {
			output.optString("set")
		} else {
			var text = part.output
			if (output.has("trimStart")) text = text.drop(output.optInt("trimStart").coerceIn(0, text.length))
			text + output.optString("append")
		}
		part.copy(output = next)
	}
}

private fun applyToolEnd(parts: List<Part>, data: JSONObject): List<Part> {
	val callId = data.optString("callId")
	val isError = data.optBoolean("isError", false)
	val index = parts.indexOfFirst { it is ToolPart && it.callId == callId }
	val next = if (index >= 0) {
		val existing = parts[index] as ToolPart
		existing.copy(
			name = data.optString("name").ifBlank { existing.name },
			status = if (isError) "error" else "ok",
			output = data.optString("output"),
			diff = data.optString("diff").ifEmpty { null },
			isError = isError,
			truncated = data.optBoolean("truncated", false),
		)
	} else {
		toolPart(
			"t:$callId",
			callId,
			data.optString("name"),
			status = if (isError) "error" else "ok",
			output = data.optString("output"),
			diff = data.optString("diff").ifEmpty { null },
			isError = isError,
			truncated = data.optBoolean("truncated", false),
		)
	}
	if (index < 0) return parts + next
	return parts.toMutableList().also { it[index] = next }
}
