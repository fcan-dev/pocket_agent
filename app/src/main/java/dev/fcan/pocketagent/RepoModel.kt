package dev.fcan.pocketagent

/**
 * The two permanent lanes.
 *
 * `shell` is this repo on `main`, and pushing it builds an APK. `canvas` is the user's
 * items on a `canvas` branch, and pushing it builds nothing. Keeping them separate is
 * what lets widget work stay instant while the app itself stays deliberate.
 */
enum class RepoTarget(val slug: String, val triggersBuild: Boolean) {
	Shell("shell", true),
	Canvas("canvas", false),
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
