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

	/**
	 * One streaming chat turn. [onDelta] appends text or thinking as it is produced;
	 * [onCorrect] replaces the whole bubble if the brain's authoritative transcript
	 * disagrees with what streamed. Throws when the run fails.
	 *
	 * The callbacks run on the IO dispatcher, so callers must touch only
	 * thread-safe state (Compose snapshot state is).
	 */
	suspend fun chatStream(
		baseUrl: String,
		provider: String,
		model: String,
		apiKey: String,
		message: String,
		onDelta: (kind: String, delta: String) -> Unit,
		onCorrect: (text: String, thinking: String) -> Unit,
	) = withContext(Dispatchers.IO) {
		val body = JSONObject()
			.put("message", message)
			.put("provider", provider)
			.put("model", model)
			.put("apiKey", apiKey)
		val conn = open("${baseUrl.trimEnd('/')}/chat/stream", "POST", 600_000)
		var failure: String? = null
		try {
			conn.doOutput = true
			conn.outputStream.use { it.write(body.toString().toByteArray()) }
			if (conn.responseCode !in 200..299) throw Exception("HTTP ${conn.responseCode}")
			val parser = SseParser()
			val reader = conn.inputStream.bufferedReader()
			while (true) {
				val line = reader.readLine() ?: break
				parser.feed(line)?.let { event ->
					val data = event.data
					when (event.name) {
						"delta" -> onDelta(data.optString("kind"), data.optString("delta"))
						"correct" -> onCorrect(data.optString("text"), data.optString("thinking"))
						"error" ->
							failure = data
								.optString("detail")
								.ifBlank { data.optString("error") }
								.ifBlank { "chat failed" }
					}
				}
			}
		} finally {
			conn.disconnect()
		}
		failure?.let { throw Exception(it) }
	}

	/**
	 * Subscribes to canvas reload events. [onEvent] receives the changed path
	 * relative to the canvas root. Returns when the stream closes (for example
	 * when the brain restarts); the caller reconnects.
	 */
	suspend fun canvasEvents(baseUrl: String, onEvent: (path: String) -> Unit) {
		withContext(Dispatchers.IO) {
			val conn = open("${baseUrl.trimEnd('/')}/canvas/events", "GET", 0)
			try {
				val parser = SseParser()
				val reader = conn.inputStream.bufferedReader()
				while (true) {
					val line = reader.readLine() ?: break
					parser.feed(line)?.let { event ->
						if (event.name == "reload") onEvent(event.data.optString("path"))
					}
				}
			} finally {
				conn.disconnect()
			}
		}
	}

	/** The providers this brain build knows, or null when the brain does not answer. */
	suspend fun providers(baseUrl: String): List<String>? {
		val json = runCatching { JSONObject(call(baseUrl, "/providers", "GET", null, 8_000)) }.getOrNull() ?: return null
		val arr = json.optJSONArray("providers") ?: return null
		return (0 until arr.length()).map { arr.getString(it) }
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

	suspend fun repoStatus(baseUrl: String, target: RepoTarget): RepoSummary {
		val json = JSONObject(call(baseUrl, "/repo/${target.slug}/status", "GET"))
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
			ahead = json.optInt("ahead", 0),
		)
	}

	/** The committed transcript, for the Chat screen at launch. */
	suspend fun chatHistory(baseUrl: String): List<Msg> =
		parseHistory(call(baseUrl, "/chat/history", "GET", null, 10_000))

	/** Model ids a provider offers; null when the brain does not answer. */
	suspend fun models(baseUrl: String, provider: String): List<String>? {
		val json = runCatching {
			JSONObject(call(baseUrl, "/models?provider=${java.net.URLEncoder.encode(provider, "UTF-8")}", "GET", null, 15_000))
		}.getOrNull() ?: return null
		val arr = json.optJSONArray("models") ?: return null
		return (0 until arr.length()).map { arr.getString(it) }
	}

	/** Probes an endpoint's model list; throws when it cannot be reached. */
	suspend fun probeEndpoint(baseUrl: String, endpointUrl: String): List<String> {
		val json = JSONObject(call(baseUrl, "/endpoints/probe", "POST", JSONObject().put("baseUrl", endpointUrl), 15_000))
		val arr = json.getJSONArray("models")
		return (0 until arr.length()).map { arr.getString(it) }
	}

	suspend fun saveConfig(baseUrl: String, body: JSONObject): String =
		call(baseUrl, "/config", "POST", body, 15_000)

	/** The brain's config, raw: endpoints and the prompt preview live here. */
	suspend fun fetchConfig(baseUrl: String): String =
		call(baseUrl, "/config", "GET", null, 10_000)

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
