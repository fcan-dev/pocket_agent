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

data class Update(
	val versionCode: Int,
	val assetId: Long,
	val assetName: String,
	val versionName: String? = null,
)

/**
 * In-app updates from the `latest` GitHub release. The APK asset keeps a
 * constant name; the published versionCode is read from the notes the workflow
 * writes ("Automated build N …"), and the version name from its own line.
 */
object Updater {
	private const val ASSET_NAME = "pocket-agent.apk"
	private val VERSION_IN_NOTES = Regex("""Automated build (\d+)""")
	private val VERSION_NAME_IN_NOTES = Regex("""(?m)^(\d+\.\d+\.\d+)\s*$""")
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
			parseUpdate(conn.inputStream.bufferedReader().use { it.readText() }, installedVersionCode(context))
		} catch (t: Throwable) {
			null
		} finally {
			conn.disconnect()
		}
	}

	/**
	 * The rolling release's JSON to an update, or null when it is not newer. A
	 * payload with no version note or no APK asset means "no update" rather than an
	 * exception: a bad response must never look like a crash.
	 */
	fun parseUpdate(releaseJson: String, installed: Int): Update? = runCatching {
		val release = JSONObject(releaseJson)
		val code = VERSION_IN_NOTES.find(release.optString("body"))?.groupValues?.get(1)?.toIntOrNull()
			?: return@runCatching null
		val assets = release.optJSONArray("assets") ?: return@runCatching null
		val asset = (0 until assets.length())
			.map { assets.getJSONObject(it) }
			.firstOrNull { it.optString("name") == ASSET_NAME }
			?: return@runCatching null
		if (code <= installed) return@runCatching null
		val name = VERSION_NAME_IN_NOTES.find(release.optString("body"))?.groupValues?.get(1)
		Update(code, asset.optLong("id"), ASSET_NAME, name)
	}.getOrNull()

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
