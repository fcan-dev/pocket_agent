package dev.fcan.pocketagent

import org.json.JSONObject

/**
 * One part of the assembled system prompt, as the settings screen shows it.
 */
data class PromptSection(val title: String, val text: String, val locked: Boolean)

/** A local LLM endpoint the user has added (OpenAI-compatible, e.g. llama.cpp). */
data class Endpoint(val name: String, val baseUrl: String, val apiKey: String = "")

fun parsePromptSections(json: String): List<PromptSection> =
	runCatching {
		val arr = JSONObject(json).optJSONArray("promptPreview") ?: return@runCatching emptyList()
		(0 until arr.length()).map { i ->
			val s = arr.getJSONObject(i)
			PromptSection(s.optString("title"), s.optString("text"), s.optBoolean("locked", false))
		}
	}.getOrDefault(emptyList())

fun parseEndpoints(json: String): List<Endpoint> =
	runCatching {
		val arr = JSONObject(json).optJSONArray("endpoints") ?: return@runCatching emptyList()
		(0 until arr.length()).map { i ->
			val e = arr.getJSONObject(i)
			Endpoint(e.optString("name"), e.optString("baseUrl"), e.optString("apiKey", ""))
		}
	}.getOrDefault(emptyList())

/**
 * The provider id the brain registers a custom endpoint under. Must stay in
 * lockstep with `slugify` in `brain/providers.mjs`: the app uses it to recognise
 * its own providers in the dropdown and to know when a key is optional.
 */
fun slug(name: String): String {
	val s = name.lowercase().replace(Regex("[^a-z0-9]+"), "-").trim('-')
	return s.ifEmpty { "endpoint" }
}
