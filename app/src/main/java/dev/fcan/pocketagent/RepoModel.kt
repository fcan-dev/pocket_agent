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

data class RepoSummary(
	val target: RepoTarget,
	val cloned: Boolean,
	val branch: String?,
	val hasRemote: Boolean,
	val files: List<RepoFile>,
)

/**
 * The strip exists only when there is something to push.
 *
 * Push is a state of the sidebar rather than a screen, so this is the whole rule for
 * when it appears: a repo that was never cloned has nothing to show, and a clean repo
 * has nothing to say.
 */
fun pushStripVisible(summary: RepoSummary): Boolean = summary.cloned && summary.files.isNotEmpty()

/** A canvas with no remote is still a working repo; it just has nowhere to push yet. */
fun canPush(summary: RepoSummary): Boolean = summary.hasRemote
