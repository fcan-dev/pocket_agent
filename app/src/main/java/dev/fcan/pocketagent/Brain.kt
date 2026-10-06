package dev.fcan.pocketagent

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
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

	suspend fun health(baseUrl: String): Health? = withContext(Dispatchers.IO) {
		val conn = open("${baseUrl.trimEnd('/')}/health", "GET", 3_000)
		try {
			val (code, text) = read(conn)
			if (code !in 200..299) return@withContext null
			val json = JSONObject(text)
			if (!json.optBoolean("ok")) return@withContext null
			Health(
				node = json.optString("node", "?"),
				pid = json.optInt("pid", -1),
				bundled = json.optBoolean("bundled", false),
				uptimeMs = json.optLong("uptimeMs", 0),
				provider = json.optString("provider", "?"),
				model = json.optString("model", "?"),
				keySet = json.optBoolean("keySet", false),
			)
		} catch (t: Throwable) {
			null
		} finally {
			conn.disconnect()
		}
	}

	suspend fun chat(settings: Settings, message: String): String = withContext(Dispatchers.IO) {
		val conn = open("${settings.brainUrl.trimEnd('/')}/chat", "POST", 300_000).apply { doOutput = true }
		try {
			val body = JSONObject()
				.put("message", message)
				.put("provider", settings.provider)
				.put("model", settings.model)
				.put("apiKey", settings.apiKey)
				.toString()
			conn.outputStream.use { it.write(body.toByteArray()) }

			val (code, text) = read(conn)
			if (code !in 200..299) {
				val json = runCatching { JSONObject(text) }.getOrNull()
				val detail = json?.optString("detail").orEmpty()
				val reason = json?.optString("reason").orEmpty()
				error(detail.ifBlank { reason }.ifBlank { "brain returned HTTP $code: $text" })
			}
			JSONObject(text).optString("reply", text)
		} finally {
			conn.disconnect()
		}
	}
}
