package dev.fcan.pocketagent

import android.content.Context
import android.os.Process as AndroidProcess
import java.io.File

/**
 * Runs and supervises the Node runtime bundled inside the APK, so the user never
 * touches Termux. Node lives in the app's native lib dir (the only place Android
 * lets us execute from) and the bundled brain JS is unpacked from assets.
 */
object BrainProcess {
	const val PORT = 8787

	@Volatile
	private var process: Process? = null

	private fun nativeDir(context: Context) = File(context.applicationInfo.nativeLibraryDir)
	private fun nodeBinary(context: Context) = File(nativeDir(context), "libnode.so")
	private fun dataDir(context: Context) = File(context.filesDir, "brain").apply { mkdirs() }
	/** The agent's working directory. Once a repo is cloned, this is the repo root. */
	fun workspaceDir(context: Context) = File(context.filesDir, "workspace").apply { mkdirs() }

	/** The hot layer: everything on the canvas. Held directly under files/ so it sits
	 * beside the brain rather than inside it, and survives replacing the brain build. */
	fun canvasDir(context: Context) = File(context.filesDir, "canvas").apply { mkdirs() }
	private fun logFile(context: Context) = File(dataDir(context), "brain.log")
	private fun pidFile(context: Context) = File(dataDir(context), "brain.pid")

	fun isRunning(): Boolean = process?.isAlive == true

	/** The installed app's version code, which doubles as the brain's build id. */
	fun currentBuild(context: Context): String =
		runCatching {
			val info = context.packageManager.getPackageInfo(context.packageName, 0)
			(if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.P) info.longVersionCode else info.versionCode.toLong()).toString()
		}.getOrDefault("unknown")

	/**
	 * A brain from a previous install keeps running across an app update, and it is
	 * running the old code. Attaching to it would leave the new app talking to routes
	 * that do not exist, so a mismatch means replace rather than reuse.
	 */
	fun isCurrentBuild(context: Context, healthBuild: String?): Boolean =
		healthBuild != null && healthBuild == currentBuild(context)

	private fun extractAssets(context: Context) {
		val target = dataDir(context)
		File(target, "boot.js").delete() // removed in v0.3.0
		copyAssetTree(context, "brain", target)
	}

	/** Copies an asset directory recursively, so subdirectories like starter/ ship too. */
	private fun copyAssetTree(context: Context, assetPath: String, target: File) {
		target.mkdirs()
		for (name in context.assets.list(assetPath).orEmpty()) {
			val child = "$assetPath/$name"
			val nested = context.assets.list(child).orEmpty()
			if (nested.isEmpty()) {
				context.assets.open(child).use { input ->
					File(target, name).outputStream().use { input.copyTo(it) }
				}
			} else {
				copyAssetTree(context, child, File(target, name))
			}
		}
	}

	/**
	 * A brain started by a previous launch outlives the app process. It runs under
	 * our own UID, so we are allowed to reap it before starting a fresh one.
	 */
	private fun reapPrevious(context: Context) {
		val file = pidFile(context)
		if (!file.exists()) return
		val pid = file.readText().trim().toIntOrNull()
		if (pid != null && pid > 0) {
			runCatching { AndroidProcess.killProcess(pid) }
			Thread.sleep(400) // let the port free up before rebinding
		}
		file.delete()
	}

	@Synchronized
	fun stop() {
		process?.destroy()
		process = null
	}

	/** Idempotent: resets the log, unpacks assets and launches node once. */
	@Synchronized
	fun start(context: Context): String {
		val binary = nodeBinary(context)
		if (!binary.exists()) return "missing native runtime: ${binary.absolutePath}"
		if (isRunning()) return "already running"

		return try {
			extractAssets(context)
			reapPrevious(context)
			val script = File(dataDir(context), "main.mjs")
			val pb = ProcessBuilder(binary.absolutePath, script.absolutePath)
			pb.directory(dataDir(context))
			pb.redirectErrorStream(true)
			pb.redirectOutput(ProcessBuilder.Redirect.to(logFile(context)))
			pb.environment()["LD_LIBRARY_PATH"] = nativeDir(context).absolutePath
			pb.environment()["PORT"] = PORT.toString()
			pb.environment()["WORKSPACE"] = workspaceDir(context).absolutePath
			pb.environment()["CANVAS_DIR"] = canvasDir(context).absolutePath
			pb.environment()["BRAIN_BUILD"] = currentBuild(context)
			// Android has no bash; use the system shell for the agent's bash tool.
			pb.environment()["SHELL_PATH"] = "/system/bin/sh"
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
