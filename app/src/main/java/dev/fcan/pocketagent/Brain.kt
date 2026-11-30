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
	val repoUrl: String = "",
	/** Where the model key in use came from: a variable name, "settings", or "none". */
	val keySource: String = "none",
	val bootstrap: Boolean = false,
	val provisioned: List<String> = emptyList(),
	val catalogGeneratedAt: String = "",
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
				repoUrl = json.optString("repoUrl", ""),
				keySource = json.optString("keySource", "none"),
				bootstrap = json.optBoolean("bootstrap", false),
				provisioned = json.optJSONArray("provisioned").toStringList(),
				catalogGeneratedAt = json.optString("catalogGeneratedAt", ""),
			)
		} catch (t: Throwable) {
			null
		}
	}

	/**
	 * One non-streaming turn. It carries only the message: the brain holds the
	 * endpoint, the model and the key, and pushing a copy from the app's own
	 * preferences would quietly undo what the fork's GitHub variables say.
	 */
	suspend fun chat(baseUrl: String, message: String): String =
		JSONObject(call(baseUrl, "/chat", "POST", JSONObject().put("message", message), 600_000)).optString("reply", "")

	/**
	 * One streaming chat turn. Each server frame is handed to [onFrame] untouched
	 * (part_start / part_delta / message / tool_* / error / done); the transcript
	 * reducer decides what it means. Throws when the request itself fails.
	 *
	 * The callback runs on the IO dispatcher, so callers must touch only
	 * thread-safe state (Compose snapshot state is).
	 */
	suspend fun chatStream(
		baseUrl: String,
		message: String,
		sessionId: String? = null,
		onFrame: (name: String, data: JSONObject) -> Unit,
	) = withContext(Dispatchers.IO) {
		val body = JSONObject().put("message", message)
		val path = if (sessionId.isNullOrBlank()) "/chat/stream" else "/sessions/${enc(sessionId)}/stream"
		val conn = open("${baseUrl.trimEnd('/')}$path", "POST", 600_000)
		try {
			conn.doOutput = true
			conn.outputStream.use { it.write(body.toString().toByteArray()) }
			readSse(conn, onFrame)
		} finally {
			conn.disconnect()
		}
	}

	/**
	 * Frames of a turn that is already running. Used when the screen comes back
	 * to a session whose request outlived the previous connection.
	 */
	suspend fun watchSession(
		baseUrl: String,
		sessionId: String,
		onFrame: (name: String, data: JSONObject) -> Unit,
	) = withContext(Dispatchers.IO) {
		val conn = open("${baseUrl.trimEnd('/')}/sessions/${enc(sessionId)}/watch", "GET", 600_000)
		try {
			readSse(conn, onFrame)
		} finally {
			conn.disconnect()
		}
	}

	private fun readSse(conn: HttpURLConnection, onFrame: (name: String, data: JSONObject) -> Unit) {
		if (conn.responseCode !in 200..299) throw Exception("HTTP ${conn.responseCode}")
		val parser = SseParser()
		val reader = conn.inputStream.bufferedReader()
		while (true) {
			val line = reader.readLine() ?: break
			parser.feed(line)?.let { event -> onFrame(event.name, event.data) }
		}
	}

	private fun org.json.JSONArray?.toStringList(): List<String> {
		val arr = this ?: return emptyList()
		return (0 until arr.length()).map { arr.optString(it) }
	}

	private fun enc(id: String): String = java.net.URLEncoder.encode(id, "UTF-8")

	/** The providers this brain build knows, or null when the brain does not answer. */
	suspend fun providers(baseUrl: String): List<String>? {
		val json = runCatching { JSONObject(call(baseUrl, "/providers", "GET", null, 8_000)) }.getOrNull() ?: return null
		val arr = json.optJSONArray("providers") ?: return null
		return (0 until arr.length()).map { arr.getString(it) }
	}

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
			pushedSha = json.optString("pushedSha").ifBlank { null },
		)
	}

	/** The durable transcript as ordered parts, for the Chat screen at launch. */
	suspend fun chatHistory(baseUrl: String): List<Part> =
		parseParts(call(baseUrl, "/chat/history", "GET", null, 10_000))

	suspend fun chatHistory(baseUrl: String, sessionId: String): List<Part> =
		parseParts(call(baseUrl, "/sessions/${enc(sessionId)}/history", "GET", null, 10_000))

	/** The open tabs, and which one the brain last created. */
	suspend fun sessions(baseUrl: String): SessionList =
		parseSessionList(call(baseUrl, "/sessions", "GET", null, 10_000))

	suspend fun createSession(baseUrl: String): RemoteSession =
		parseRemoteSession(call(baseUrl, "/sessions", "POST", JSONObject(), 15_000))

	suspend fun closeSession(baseUrl: String, sessionId: String): SessionList =
		parseSessionList(call(baseUrl, "/sessions/${enc(sessionId)}/close", "POST", JSONObject(), 20_000))

	/** Stops the run in flight, so a hung or retrying request cannot hold the conversation. */
	suspend fun abortChat(baseUrl: String): String =
		call(baseUrl, "/chat/abort", "POST", JSONObject(), 15_000)

	suspend fun abortChat(baseUrl: String, sessionId: String): String =
		call(baseUrl, "/sessions/${enc(sessionId)}/abort", "POST", JSONObject(), 15_000)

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

	/**
	 * The chat push uses the token stored on the brain. A blank token is left
	 * alone, so saving other settings cannot wipe a token clone already stored.
	 */
	suspend fun saveRepo(baseUrl: String, url: String, token: String): String {
		val body = JSONObject().put("repoUrl", url)
		if (token.isNotBlank()) body.put("repoToken", token)
		return saveConfig(baseUrl, body)
	}

	/**
	 * Re-read the fork's Actions variables: what a key rotated on GitHub arrives
	 * through. Returns the report of which landed and what overrode them.
	 */
	suspend fun syncSecrets(baseUrl: String): String =
		call(baseUrl, "/secrets/sync", "POST", JSONObject(), 30_000)

	/**
	 * The repo token the brain holds, for reading a private release and pushing.
	 * It is handed out only to the app that launched this brain with a matching
	 * per-launch token, because every app on the phone can reach this port.
	 */
	suspend fun githubToken(baseUrl: String, localToken: String): String = runCatching {
		val text = withContext(Dispatchers.IO) {
			val conn = open("${baseUrl.trimEnd('/')}/auth/github-token", "GET", 8_000)
			conn.setRequestProperty("X-Pocket-Token", localToken)
			val (code, body) = read(conn)
			if (code !in 200..299) error("HTTP $code")
			body
		}
		JSONObject(text).optString("token")
	}.getOrDefault("")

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
