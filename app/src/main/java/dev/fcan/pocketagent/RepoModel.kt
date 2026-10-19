package dev.fcan.pocketagent

/**
 * The working copy of this repo, on `main`. Pushing it builds an APK.
 */
enum class RepoTarget(val slug: String, val triggersBuild: Boolean) {
	Shell("shell", true),
}

data class RepoFile(val path: String, val state: String)

/**
 * One lane's state at a moment: the dirty working tree and the commits the remote
 * does not have yet.
 *
 * Those are different things, and the app must keep them apart: after a commit the
 * working tree is clean, but the commits are still unpushed, and the push must
 * remain reachable. ([ahead] is counted by the brain; zero when the lane is not a
 * repo.)
 */
data class RepoSummary(
	val target: RepoTarget,
	val cloned: Boolean,
	val branch: String?,
	val hasRemote: Boolean,
	val files: List<RepoFile>,
	val ahead: Int,
	/** The commit a push just sent, from the Git screen or from chat, so the build can be watched. */
	val pushedSha: String? = null,
) {
	/** Working-tree changes that can be committed. */
	val isDirty: Boolean get() = cloned && files.isNotEmpty()

	/** Commits that exist locally but not on the remote. */
	val hasUnpushed: Boolean get() = cloned && ahead > 0

	/** Cloned, and nothing to commit or push: the card says "Up to date". */
	val isClean: Boolean get() = cloned && !isDirty && !hasUnpushed

	val canCommit: Boolean get() = isDirty

	/** Pushing moves committed work; uncommitted files are not pushable. */
	val canPush: Boolean get() = hasRemote && ahead > 0
}
