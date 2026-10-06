package dev.fcan.pocketagent

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

enum class BuildState { Queued, Running, Success, Failure, Unknown }

data class BuildStatus(val state: BuildState, val detail: String, val runUrl: String?)

/**
 * Read a run out of the Actions API.
 *
 * GitHub may report a sha shorter than the one we pushed, so the match is a prefix in
 * either direction. A malformed or empty response is [BuildState.Unknown] rather than
 * an exception: not knowing yet is a normal thing for a build to be.
 */
fun parseBuildStatus(json: String, sha: String): BuildStatus {
	val runs = runCatching { JSONObject(json).optJSONArray("workflow_runs") }.getOrNull()
		?: return BuildStatus(BuildState.Unknown, "no run reported yet", null)

	for (index in 0 until runs.length()) {
		val run = runs.optJSONObject(index) ?: continue
		val head = run.optString("head_sha")
		if (head.isEmpty()) continue
		if (!head.startsWith(sha) && !sha.startsWith(head)) continue

		val status = run.optString("status")
		val conclusion = if (run.isNull("conclusion")) null else run.optString("conclusion")
		val url = run.optString("html_url").ifBlank { null }

		val state = when {
			status == "queued" || status == "requested" -> BuildState.Queued
			status == "in_progress" -> BuildState.Running
			status == "completed" && conclusion == "success" -> BuildState.Success
			// Anything else that completed did not ship: failure, cancelled, timed out.
			status == "completed" -> BuildState.Failure
			else -> BuildState.Unknown
		}

		return BuildStatus(state, if (conclusion != null) "$status · $conclusion" else status, url)
	}

	return BuildStatus(BuildState.Unknown, "no run for this commit yet", null)
}

/**
 * Poll once for the run that built [sha].
 *
 * The app holds this query rather than the brain: the brain has no business carrying a
 * GitHub token on the app's behalf, and it already does not.
 */
suspend fun fetchBuildStatus(repoUrl: String, token: String, sha: String): BuildStatus? =
	withContext(Dispatchers.IO) {
		val (owner, repo) = Updater.parseRepo(repoUrl) ?: return@withContext null
		val connection = (URL("https://api.github.com/repos/$owner/$repo/actions/runs?head_sha=$sha&per_page=5")
			.openConnection() as HttpURLConnection).apply {
			requestMethod = "GET"
			connectTimeout = 10_000
			readTimeout = 20_000
			setRequestProperty("Accept", "application/vnd.github+json")
			setRequestProperty("User-Agent", "PocketAgent")
			if (token.isNotBlank()) setRequestProperty("Authorization", "Bearer $token")
		}

		try {
			if (connection.responseCode !in 200..299) return@withContext null
			parseBuildStatus(connection.inputStream.bufferedReader().use { it.readText() }, sha)
		} catch (t: Throwable) {
			null
		} finally {
			connection.disconnect()
		}
	}
