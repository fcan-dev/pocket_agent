package dev.fcan.pocketagent

import android.content.Context
import java.io.File

/**
 * Runs and supervises the Node runtime bundled inside the APK, so the user never
 * touches Termux. Node lives in the app's native lib dir (the only place Android
 * lets us execute from) and the brain JS is unpacked from assets on first launch.
 */
object BrainProcess {
	const val PORT = 8787

	@Volatile
	private var process: Process? = null

	private fun nativeDir(context: Context) = File(context.applicationInfo.nativeLibraryDir)
	private fun nodeBinary(context: Context) = File(nativeDir(context), "libnode.so")
	private fun dataDir(context: Context) = File(context.filesDir, "brain").apply { mkdirs() }
	private fun logFile(context: Context) = File(dataDir(context), "brain.log")

	fun isRunning(): Boolean = process?.isAlive == true

	@Synchronized
	fun stop() {
		process?.destroy()
		process = null
	}

	private fun extractAssets(context: Context) {
		val target = dataDir(context)
		for (name in context.assets.list("brain").orEmpty()) {
			context.assets.open("brain/$name").use { input ->
				File(target, name).outputStream().use { input.copyTo(it) }
			}
		}
	}

	/** Idempotent: extracts assets and launches node once. Returns a human-readable result. */
	@Synchronized
	fun start(context: Context): String {
		val binary = nodeBinary(context)
		if (!binary.exists()) return "missing native runtime: ${binary.absolutePath}"
		if (isRunning()) return "already running"

		return try {
			extractAssets(context)
			val script = File(dataDir(context), "boot.js")
			val pb = ProcessBuilder(binary.absolutePath, script.absolutePath)
			pb.directory(dataDir(context))
			pb.redirectErrorStream(true)
			pb.redirectOutput(ProcessBuilder.Redirect.appendTo(logFile(context)))
			pb.environment()["LD_LIBRARY_PATH"] = nativeDir(context).absolutePath
			pb.environment()["PORT"] = PORT.toString()
			val started = pb.start()
			process = started
			"started"
		} catch (t: Throwable) {
			"launch failed: ${t.message}"
		}
	}

	fun tailLog(context: Context, lines: Int = 12): String {
		val file = logFile(context)
		if (!file.exists()) return "(no log yet)"
		return runCatching { file.readLines().takeLast(lines).joinToString("\n") }.getOrDefault("(unreadable log)")
	}

	fun clearLog(context: Context) {
		runCatching { logFile(context).writeText("") }
	}
}
