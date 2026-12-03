package dev.fcan.pocketagent

import org.json.JSONObject

/**
 * What the brain's provisioning report says, as the settings screen reads it.
 *
 * The brain never returns a key over its local port, so this is provenance
 * rather than secrets: which GitHub variable a value came from, which choice on
 * the phone is outranking one, and what went wrong if the fork could not be
 * reached.
 */
data class Provisioning(
	/** what asked for the read: "startup" or a tap on Sync */
	val source: String = "none",
	val bootstrap: Boolean = false,
	val variables: List<String> = emptyList(),
	/** config key -> the variable it came from, e.g. "apiKey" -> "POCKET_MODEL_KEY" */
	val sources: Map<String, String> = emptyMap(),
	val warnings: List<String> = emptyList(),
	/** config keys a save in Settings has taken over from GitHub */
	val overridden: List<String> = emptyList(),
	val keySet: Boolean = false,
	val catalogGeneratedAt: String = "",
)

/** A malformed report means "no provenance to show", never a crash. */
fun parseProvisioning(json: String): Provisioning =
	runCatching {
		val root = JSONObject(json)
		val report = root.optJSONObject("provisioning") ?: JSONObject()
		val sources = report.optJSONObject("sources") ?: JSONObject()
		Provisioning(
			source = report.optString("source", "none"),
			bootstrap = report.optBoolean("bootstrap", false),
			variables = report.optJSONArray("variables").toStringList(),
			// The brain names the variable behind a value, as an object today and as
			// a bare name in older builds; the label only ever wants the name.
			sources = sources.keys().asSequence().associateWith { key ->
				sources.optJSONObject(key)?.optString("name") ?: sources.optString(key)
			}.toMap(),
			warnings = report.optJSONArray("warnings").toStringList(),
			overridden = root.optJSONArray("overridden").toStringList(),
			keySet = root.optBoolean("keySet", false),
			catalogGeneratedAt = root.optString("catalogGeneratedAt", ""),
		)
	}.getOrDefault(Provisioning())

private fun org.json.JSONArray?.toStringList(): List<String> {
	val arr = this ?: return emptyList()
	return (0 until arr.length()).map { arr.optString(it) }
}

/**
 * The one line under a field: where its value is coming from. A key from a
 * variable and a key typed on the phone are different states, and the user has
 * to be able to tell them apart to know where to fix it.
 */
fun sourceLabel(provisioning: Provisioning, key: String, set: Boolean): String = when {
	provisioning.sources[key]?.startsWith("POCKET") == true -> "from ${provisioning.sources[key]}"
	provisioning.sources[key] == "the build" -> "baked into this build"
	provisioning.overridden.contains(key) -> "set on this phone"
	set -> "set in Settings"
	else -> "not set"
}

/** pi's model catalog is data inside the app; its date makes a stale list visible. */
fun catalogLabel(generatedAt: String): String =
	if (generatedAt.length < 10) "" else "model list from pi, ${generatedAt.take(10)}"
