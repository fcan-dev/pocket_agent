package dev.fcan.pocketagent

import android.content.Context
import java.io.File
import java.nio.file.Files

/**
 * git, assembled out of the APK's native libs.
 *
 * Android 10+ refuses to execute a file an app wrote, and it executes what the
 * APK's lib directory was extracted to. So the build carries git as `libgit.so`
 * (plus its HTTPS helper and the shared libraries it needs), and this creates the
 * two names git looks for — `bin/git` and `libexec/git-core/git-remote-https` —
 * as symlinks into that directory. The symlink resolves to the native lib, which
 * is the file the kernel actually checks.
 *
 * Absent from a build that did not run `tools/prepare-git.sh`: `available` is
 * false, and the brain is told nothing, so the shell simply has no git.
 */
object GitRuntime {

	data class Paths(val bin: File, val exec: File) {
		val git: File get() = File(bin, "git")
		val available: Boolean get() = git.exists()
	}

	fun ensure(context: Context): Paths {
		val native = File(context.applicationInfo.nativeLibraryDir)
		val base = File(context.filesDir, "git")
		val bin = File(base, "bin").apply { mkdirs() }
		val exec = File(base, "libexec/git-core").apply { mkdirs() }

		link(File(native, "libgit.so"), File(bin, "git"))
		// git's HTTPS transport is a separate program. Termux ships it once, under
		// the http name, with https symlinked to it.
		link(File(native, "libgit-remote-http.so"), File(exec, "git-remote-http"))
		link(File(native, "libgit-remote-http.so"), File(exec, "git-remote-https"))

		return Paths(bin, exec)
	}

	/** Idempotent: a symlink that already points at the right file is replaced, not stacked. */
	private fun link(target: File, at: File) {
		if (!target.exists()) return
		runCatching {
			val link = at.toPath()
			Files.deleteIfExists(link)
			Files.createSymbolicLink(link, target.toPath())
		}
	}
}
