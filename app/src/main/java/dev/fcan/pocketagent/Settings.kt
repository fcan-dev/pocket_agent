package dev.fcan.pocketagent

import android.content.Context

data class Settings(
	val brainUrl: String = "http://127.0.0.1:8787",
	val provider: String = "openai",
	val model: String = "gpt-4o-mini",
	val apiKey: String = "",
) {
	val isConfigured: Boolean get() = apiKey.isNotBlank()
}

class SettingsStore(context: Context) {
	private val prefs = context.getSharedPreferences("pocket_agent", Context.MODE_PRIVATE)

	fun load(): Settings = Settings(
		brainUrl = prefs.getString("brainUrl", null) ?: "http://127.0.0.1:8787",
		provider = prefs.getString("provider", null) ?: "openai",
		model = prefs.getString("model", null) ?: "gpt-4o-mini",
		apiKey = prefs.getString("apiKey", null) ?: "",
	)

	fun save(s: Settings) {
		prefs.edit()
			.putString("brainUrl", s.brainUrl)
			.putString("provider", s.provider)
			.putString("model", s.model)
			.putString("apiKey", s.apiKey)
			.apply()
	}
}
