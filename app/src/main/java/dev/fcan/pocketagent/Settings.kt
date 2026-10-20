package dev.fcan.pocketagent

import android.content.Context

data class Settings(
	val brainUrl: String = "http://127.0.0.1:8787",
	val provider: String = "openai",
	val model: String = "gpt-4o-mini",
	val apiKey: String = "",
	val repoUrl: String = "",
	val repoToken: String = "",
) {
	val isConfigured: Boolean get() = apiKey.isNotBlank()
}

class SettingsStore(context: Context) {
	private val prefs = context.getSharedPreferences("pocket_agent", Context.MODE_PRIVATE)

	/** True once the user, or first-run adoption, has written a repo URL. */
	fun hasRepoChoice(): Boolean = prefs.contains("repoUrl")

	fun load(): Settings = Settings(
		brainUrl = prefs.getString("brainUrl", null) ?: "http://127.0.0.1:8787",
		provider = prefs.getString("provider", null) ?: "openai",
		model = prefs.getString("model", null) ?: "gpt-4o-mini",
		apiKey = prefs.getString("apiKey", null) ?: "",
		repoUrl = prefs.getString("repoUrl", null) ?: "",
		repoToken = prefs.getString("repoToken", null) ?: "",
	)

	fun save(s: Settings) {
		prefs.edit()
			.putString("brainUrl", s.brainUrl)
			.putString("provider", s.provider)
			.putString("model", s.model)
			.putString("apiKey", s.apiKey)
			.putString("repoUrl", s.repoUrl)
			.putString("repoToken", s.repoToken)
			.apply()
	}
}
