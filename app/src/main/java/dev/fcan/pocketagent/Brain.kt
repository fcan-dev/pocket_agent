package dev.fcan.pocketagent

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.BufferedReader
import java.net.HttpURLConnection
import java.net.URL

/** Talks to the pi-durable brain running on the phone (Termux) at [Settings.brainUrl]. */
object Brain {
	suspend fun chat(settings: Settings, message: String): String = withContext(Dispatchers.IO) {
		val url = URL("${settings.brainUrl.trimEnd('/')}/chat")
		val conn = (url.openConnection() as HttpURLConnection).apply {
			requestMethod = "POST"
			connectTimeout = 15_000
			readTimeout = 300_000
			doOutput = true
			setRequestProperty("Content-Type", "application/json")
		}
		try {
			val body = JSONObject()
				.put("message", message)
				.put("provider", settings.provider)
				.put("model", settings.model)
				.put("apiKey", settings.apiKey)
				.toString()
			conn.outputStream.use { it.write(body.toByteArray()) }

			val code = conn.responseCode
			val stream = if (code in 200..299) conn.inputStream else conn.errorStream
			val text = stream?.bufferedReader()?.use(BufferedReader::readText).orEmpty()
			if (code !in 200..299) error("brain returned HTTP $code: $text")
			JSONObject(text).optString("reply", text)
		} finally {
			conn.disconnect()
		}
	}
}
