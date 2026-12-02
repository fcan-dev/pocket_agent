package dev.fcan.pocketagent

import android.content.Context
import android.os.Process as AndroidProcess
import java.io.BufferedInputStream
import java.io.File
import java.io.InputStream
import java.security.SecureRandom
import java.util.Base64
import java.util.zip.ZipInputStream

/**
 * Runs and supervises the Node runtime bundled inside the APK, so the user never
 * touches Termux. Node lives in the app's native lib dir (the only place Android
 * lets us execute from) and the bundled brain JS is unpacked from assets.
 */
object BrainProcess {
	const val PORT = 8787

	@Volatile
	private var process: Process? = null

	/**
	 * Handed to the brain at launch and required on the routes that give a
	 * credential back. The brain listens on 127.0.0.1, which any app on the phone
	 * can reach, so the GitHub token is only ever released to the app that started
	 * this particular brain.
	 */
	@Volatile
	var localToken = ""
		private set

	private fun newLocalToken(): String {
		val bytes = ByteArray(24)
		SecureRandom().nextBytes(bytes)
		// A url-safe alphabet, because it travels in a header the brain compares.
		return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)
	}

	private fun nativeDir(context: Context) = File(context.applicationInfo.nativeLibraryDir)
	private fun nodeBinary(context: Context) = File(nativeDir(context), "libnode.so")
	private fun dataDir(context: Context) = File(context.filesDir, "brain").apply { mkdirs() }
	/** The agent's working directory. Once a repo is cloned, this is the repo root. */
	fun workspaceDir(context: Context) = File(context.filesDir, "workspace").apply { mkdirs() }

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
		copyAssetTree(context, "node", target) // the CA bundle the brain's HTTPS needs
	}

	/**
	 * The GitHub token this APK was baked with, when the fork set the Actions
	 * secret. It mirrors the asset rather than being a first-run seed: a rotated
	 * token arrives with the next APK and lands here, and anything the user set in
	 * Settings still wins, because that lives in the brain's config.json.
	 */
	private fun mirrorBootstrap(context: Context) {
		val target = File(dataDir(context), "bootstrap.json")
		val wanted = runCatching {
			context.assets.open("secrets/bootstrap.json").use { it.readBytes() }
		}.getOrNull() ?: return // a local build, or a fork that set no secret
		if (target.exists() && target.readBytes().contentEquals(wanted)) return
		runCatching { target.outputStream().use { it.write(wanted) } }
	}

	/** Copies an asset directory recursively. */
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

	/**
	 * A fresh install has no clone yet. The APK carries the source it was built
	 * from; unpack it once, and never over a workspace the user already has.
	 */
	private fun ensureWorkspace(context: Context) {
		val workspace = File(context.filesDir, "workspace")
		if (File(workspace, ".git").isDirectory) return
		if (workspace.exists() && !workspace.list().isNullOrEmpty()) return
		val staging = File(context.filesDir, "workspace.staging")
		staging.deleteRecursively()
		staging.mkdirs()
		try {
			context.assets.open("source/workspace.zip").use { unzip(it, staging) }
		} catch (_: Throwable) {
			staging.deleteRecursively()
			workspace.mkdirs()
			return
		}
		if (!File(staging, ".git").isDirectory) {
			staging.deleteRecursively()
			workspace.mkdirs()
			return
		}
		if (workspace.exists() && !workspace.delete()) {
			staging.deleteRecursively()
			return
		}
		if (!staging.renameTo(workspace)) {
			staging.copyRecursively(workspace, overwrite = true)
			staging.deleteRecursively()
		}
	}

	private fun unzip(input: InputStream, dest: File) {
		val root = dest.canonicalFile
		ZipInputStream(BufferedInputStream(input)).use { zip ->
			while (true) {
				val entry = zip.nextEntry ?: break
				val name = entry.name.removePrefix("./").trimStart('/')
				if (name.isBlank() || name == ".") {
					zip.closeEntry()
					continue
				}
				val out = File(root, name).canonicalFile
				if (out != root && !out.path.startsWith(root.path + File.separator)) {
					zip.closeEntry()
					continue
				}
				if (entry.isDirectory || name.endsWith("/")) {
					out.mkdirs()
				} else {
					out.parentFile?.mkdirs()
					out.outputStream().use { zip.copyTo(it) }
				}
				zip.closeEntry()
			}
		}
	}

	/** Idempotent: seeds the workspace, unpacks assets and launches node once. */
	@Synchronized
	fun start(context: Context): String {
		val binary = nodeBinary(context)
		if (!binary.exists()) return "missing native runtime: ${binary.absolutePath}"
		ensureWorkspace(context)
		if (isRunning()) return "already running"

		return try {
			extractAssets(context)
			mirrorBootstrap(context)
			reapPrevious(context)
			// The agent's shell gets a real git, with the repo token as its
			// credential. A build without it simply reports nothing.
			val git = runCatching { GitRuntime.ensure(context) }.getOrNull()
			val script = File(dataDir(context), "main.mjs")
			val pb = ProcessBuilder(binary.absolutePath, script.absolutePath)
			pb.directory(dataDir(context))
			pb.redirectErrorStream(true)
			pb.redirectOutput(ProcessBuilder.Redirect.to(logFile(context)))
			pb.environment()["LD_LIBRARY_PATH"] = nativeDir(context).absolutePath
			pb.environment()["PORT"] = PORT.toString()
			pb.environment()["WORKSPACE"] = workspaceDir(context).absolutePath
			pb.environment()["BRAIN_BUILD"] = currentBuild(context)
			// Android has no bash; use the system shell for the agent's bash tool.
			pb.environment()["SHELL_PATH"] = "/system/bin/sh"
			// git lives in files/git, symlinked at the native libs it is made of.
			if (git?.available == true) {
				pb.environment()["POCKET_GIT_BIN"] = git.bin.absolutePath
				pb.environment()["POCKET_GIT_EXEC"] = git.exec.absolutePath
			}
			// git wants somewhere for a global config; the brain's own directory is
			// writable and is wiped with it.
			pb.environment()["HOME"] = dataDir(context).absolutePath
			// Android has no OpenSSL cert path; the vendored bundle is the only one.
			val ca = File(dataDir(context), "ca-bundle.crt")
			if (ca.exists()) pb.environment()["NODE_EXTRA_CA_CERTS"] = ca.absolutePath
			localToken = newLocalToken()
			pb.environment()["BRAIN_LOCAL_TOKEN"] = localToken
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
