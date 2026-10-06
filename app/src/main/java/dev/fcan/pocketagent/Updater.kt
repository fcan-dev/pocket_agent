package dev.fcan.pocketagent

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

data class Update(val versionCode: Int, val assetId: Long, val assetName: String)

/**
 * In-app updates from the rolling `latest` GitHub release. The asset is named
 * `pocket-agent-<versionCode>.apk`, so the phone can tell whether the published
 * build is newer than the one it is running.
 */
object Updater {
	private const val TAG_PREFIX = "pocket-agent-"
	private const val USER_AGENT = "PocketAgent"

	fun installedVersionCode(context: Context): Int {
		val info = context.packageManager.getPackageInfo(context.packageName, 0)
		return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
			info.longVersionCode.toInt()
		} else {
			@Suppress("DEPRECATION")
			info.versionCode
		}
	}

	/** "https://github.com/owner/repo.git" -> owner to repo */
	fun parseRepo(url: String): Pair<String, String>? {
		val match = Regex("""github\.com[:/]+([^/]+)/([^/.]+)""").find(url) ?: return null
		return match.groupValues[1] to match.groupValues[2]
	}

	private fun open(url: String, method: String, accept: String, token: String): HttpURLConnection =
		(URL(url).openConnection() as HttpURLConnection).apply {
			requestMethod = method
			connectTimeout = 10_000
			readTimeout = 30_000
			setRequestProperty("Accept", accept)
			setRequestProperty("User-Agent", USER_AGENT)
			if (token.isNotBlank()) setRequestProperty("Authorization", "Bearer $token")
		}

	suspend fun check(context: Context, repoUrl: String, token: String): Update? = withContext(Dispatchers.IO) {
		val (owner, repo) = parseRepo(repoUrl) ?: return@withContext null
		val conn = open(
			"https://api.github.com/repos/$owner/$repo/releases/tags/latest",
			"GET",
			"application/vnd.github+json",
			token,
		)
		try {
			if (conn.responseCode !in 200..299) return@withContext null
			val json = JSONObject(conn.inputStream.bufferedReader().use { it.readText() })
			val assets = json.optJSONArray("assets") ?: return@withContext null
			var newest: Update? = null
			for (index in 0 until assets.length()) {
				val asset = assets.getJSONObject(index)
				val name = asset.optString("name")
				val code = Regex("""$TAG_PREFIX(\d+)\.apk""").find(name)?.groupValues?.get(1)?.toIntOrNull()
				if (code == null) continue
				if (newest == null || code > newest.versionCode) {
					newest = Update(code, asset.optLong("id"), name)
				}
			}
			val installed = installedVersionCode(context)
			newest?.takeIf { it.versionCode > installed }
		} catch (t: Throwable) {
			null
		} finally {
			conn.disconnect()
		}
	}

	/** Download the release asset into the cache dir, following the signed redirect by hand. */
	suspend fun download(context: Context, repoUrl: String, token: String, update: Update): File =
		withContext(Dispatchers.IO) {
			val (owner, repo) = parseRepo(repoUrl) ?: error("cannot parse repo url")
			val target = File(context.cacheDir, "updates").apply { mkdirs() }
			val apk = File(target, "update.apk")

			val asset = open(
				"https://api.github.com/repos/$owner/$repo/releases/assets/${update.assetId}",
				"GET",
				"application/octet-stream",
				token,
			).apply { instanceFollowRedirects = false }

			var stream: java.io.InputStream
			try {
				val code = asset.responseCode
				stream = when (code) {
					in 200..299 -> asset.inputStream
					301, 302, 303, 307, 308 -> {
						val location = asset.getHeaderField("Location") ?: error("redirect without location")
						// The signed URL carries its own credentials.
						(URL(location).openConnection() as HttpURLConnection).apply {
							connectTimeout = 10_000
							readTimeout = 60_000
							setRequestProperty("User-Agent", USER_AGENT)
						}.inputStream
					}
					else -> error("download failed: HTTP $code")
				}
			} finally {
				asset.disconnect()
			}

			stream.use { input -> apk.outputStream().use { input.copyTo(it) } }
			apk
		}

	fun canInstall(context: Context): Boolean =
		context.packageManager.canRequestPackageInstalls()

	fun openInstallSettings(context: Context) {
		context.startActivity(
			Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}"))
				.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
		)
	}

	fun install(context: Context, apk: File) {
		val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", apk)
		context.startActivity(
			Intent(Intent.ACTION_VIEW)
				.setDataAndType(uri, "application/vnd.android.package-archive")
				.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
				.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
		)
	}
}
