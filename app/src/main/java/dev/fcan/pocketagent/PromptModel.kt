package dev.fcan.pocketagent

import org.json.JSONObject

/**
 * Read the system prompt out of a config response.
 *
 * This is the user's own writing, so a missing field or a malformed reply yields an
 * empty string rather than an exception: an error here must never look like the prompt
 * was lost.
 */
fun parseSystemPrompt(json: String): String =
	runCatching { JSONObject(json).optString("systemPrompt") }.getOrDefault("")
