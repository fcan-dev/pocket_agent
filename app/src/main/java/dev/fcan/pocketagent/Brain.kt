package dev.fcan.pocketagent

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.net.HttpURLConnection
import java.net.URL

data class Health(
	val node: String,
	val pid: Int,
	val bundled: Boolean,
	val uptimeMs: Long,
	val provider: String,
	val model: String,
	val keySet: Boolean,
	val cwd: String,
	val repoCloned: Boolean,
	val repoBranch: String?,
	val changedFiles: Int,
	val build: String,
)

data class RepoStatus(val cloned: Boolean, val branch: String?, val files: List<RepoFile>)
/** Talks to the brain running on the phone at [Settings.brainUrl]. */
object Brain {
	private fun open(url: String, method: String, readTimeoutMs: Int): HttpURLConnection =
		(URL(url).openConnection() as HttpURLConnection).apply {
			requestMethod = method
			connectTimeout = 5_000
			readTimeout = readTimeoutMs
			setRequestProperty("Content-Type", "application/json")
		}

	private fun read(conn: HttpURLConnection): Pair<Int, String> {
		val code = conn.responseCode
		val stream = if (code in 200..299) conn.inputStream else conn.errorStream
		return code to (stream?.bufferedReader()?.use(BufferedReader::readText).orEmpty())
	}

	private suspend fun call(
		baseUrl: String,
		path: String,
		method: String,
		body: JSONObject? = null,
		readTimeoutMs: Int = 30_000,
	): String = withContext(Dispatchers.IO) {
		val conn = open("${baseUrl.trimEnd('/')}$path", method, readTimeoutMs)
		try {
			if (body != null) {
				conn.doOutput = true
				conn.outputStream.use { it.write(body.toString().toByteArray()) }
			}
			val (code, text) = read(conn)
			if (code !in 200..299) {
				val json = runCatching { JSONObject(text) }.getOrNull()
				val detail = json?.optString("detail").orEmpty()
				val reason = json?.optString("reason").orEmpty()
				val error = json?.optString("error").orEmpty()
				error(detail.ifBlank { reason }.ifBlank { error }.ifBlank { "HTTP $code: $text" })
			}
			text
		} finally {
			conn.disconnect()
		}
	}

	suspend fun health(baseUrl: String): Health? = withContext(Dispatchers.IO) {
		try {
			val json = JSONObject(call(baseUrl, "/health", "GET", null, 3_000))
			if (!json.optBoolean("ok")) return@withContext null
			Health(
				node = json.optString("node", "?"),
				pid = json.optInt("pid", -1),
				bundled = json.optBoolean("bundled", false),
				uptimeMs = json.optLong("uptimeMs", 0),
				provider = json.optString("provider", "?"),
				model = json.optString("model", "?"),
				keySet = json.optBoolean("keySet", false),
				cwd = json.optString("cwd", ""),
				repoCloned = json.optBoolean("repoCloned", false),
				repoBranch = json.optString("repoBranch").ifBlank { null },
				changedFiles = json.optInt("changedFiles", 0),
				build = json.optString("build", ""),
			)
		} catch (t: Throwable) {
			null
		}
	}

	suspend fun chat(settings: Settings, message: String): String {
		val body = JSONObject()
			.put("message", message)
			.put("provider", settings.provider)
			.put("model", settings.model)
			.put("apiKey", settings.apiKey)
		return JSONObject(call(settings.brainUrl, "/chat", "POST", body, 600_000)).optString("reply", "")
	}

	suspend fun canvasItems(baseUrl: String): List<CanvasItem> =		// A canvas that cannot read its manifest still draws: the empty state is a
		// better answer than an exception on the only screen in the app.
		runCatching { parseItems(call(baseUrl, "/canvas/manifest.json", "GET", null, 8_000)) }
			.getOrDefault(emptyList())

	/** The user's system prompt, as the brain currently has it. */
	suspend fun fetchSystemPrompt(baseUrl: String): String =
		runCatching { parseSystemPrompt(call(baseUrl, "/config", "GET", null, 8_000)) }.getOrDefault("")

	/** Writing it through means the next turn uses it, with no restart. */
	suspend fun saveSystemPrompt(baseUrl: String, prompt: String): String =
		call(baseUrl, "/config", "POST", JSONObject().put("systemPrompt", prompt))

	suspend fun repoStatus(baseUrl: String, target: RepoTarget): RepoSummary {		val json = JSONObject(call(baseUrl, "/repo/${target.slug}/status", "GET"))
		val files = json.optJSONArray("files") ?: JSONArray()
		return RepoSummary(
			target = target,
			cloned = json.optBoolean("cloned", false),
			branch = json.optString("branch").ifBlank { null },
			hasRemote = json.optBoolean("hasRemote", false),
			files = (0 until files.length()).map { index ->
				val file = files.getJSONObject(index)
				RepoFile(file.optString("path"), file.optString("state"))
			},
		)
	}

	suspend fun repoDiff(baseUrl: String, target: RepoTarget): String =
		call(baseUrl, "/repo/${target.slug}/diff", "GET", null, 60_000)

	suspend fun repoClone(baseUrl: String, target: RepoTarget, url: String, token: String): String =
		call(
			baseUrl,
			"/repo/${target.slug}/clone",
			"POST",
			JSONObject().put("url", url).put("token", token),
			300_000,
		)

	suspend fun repoCommit(baseUrl: String, target: RepoTarget, message: String): String =
		call(baseUrl, "/repo/${target.slug}/commit", "POST", JSONObject().put("message", message))

	/** Pushes, then returns the sha that was pushed, so a build can be watched. */
	suspend fun repoPush(baseUrl: String, target: RepoTarget, token: String): String {
		val response = call(baseUrl, "/repo/${target.slug}/push", "POST", JSONObject().put("token", token), 300_000)
		return runCatching { JSONObject(response).optString("sha") }.getOrDefault("")
	}
}
